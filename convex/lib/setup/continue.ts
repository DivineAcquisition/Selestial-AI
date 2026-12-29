/**
 * What follows a plan bought from setup, once billing's own record was read (convex/billing.ts storeAccount calls this on
 * every sync: a webhook, a refresh, a reconciliation, late or repeated). It only moves the attempt's state and schedules
 * one build; the build itself is setup's (convex/setup.ts continueBuild). Kept apart from both files so neither imports
 * the other in a circle.
 */
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { verifiedPlan } from "../billing/access";
import { recordEvent } from "../events";
import { afterSync, setupInputsKey } from "./attempt";
import { factsOf } from "./facts";

export async function settleSetupPurchase(ctx: MutationCtx, companyId: Id<"companies">, now = Date.now()): Promise<void> {
  const setup = await ctx.db
    .query("companySetups")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
  const attempt = setup?.attempt;
  if (!setup || !attempt) return;
  const intent = await ctx.db.get(attempt.intentId);
  const company = await ctx.db.get(companyId);
  // The purchase must be this company's own: a row pointing anywhere else proves nothing.
  if (!intent || !company || intent.companyId !== companyId || intent.kind !== "plan_change" || intent.planId !== attempt.plan) return;
  const next = afterSync(attempt, {
    verified: verifiedPlan(company),
    bonuses: company.agentBonuses,
    stage: intent.stage,
    unconfirmed: intent.unconfirmed,
    problem: intent.problem,
    inputsKey: setupInputsKey(setup, await factsOf(ctx, companyId), company.name),
    setup,
    built: setup.build !== undefined,
    now,
  });
  if (next.kind === "wait") return;
  const event = (type: string, data: Record<string, string | number | boolean | null> = {}) => recordEvent(ctx, { companyId, type, actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { plan: attempt.plan, ...data } });
  if (next.kind === "failed") {
    await ctx.db.patch(setup._id, { attempt: { ...attempt, state: "failed", note: next.note.slice(0, 300), closedAt: now } });
    return;
  }
  if (next.kind === "ended") {
    // The purchase has nothing left to follow, so setup offers the plans again. The same plan bought later is its own purchase.
    await ctx.db.patch(setup._id, { attempt: undefined });
    await event("setup.plan_ended_before_build");
    return;
  }
  await event("setup.access_verified", { minutes: Math.round((now - attempt.createdAt) / 60_000), builds: next.kind === "build" });
  if (next.kind === "resume") {
    await ctx.db.patch(setup._id, { attempt: { ...attempt, state: "resume", note: next.note, verifiedAt: now } });
    return;
  }
  await ctx.db.patch(setup._id, { attempt: { ...attempt, state: "verified", verifiedAt: now, note: undefined, tries: 0 } });
  await ctx.scheduler.runAfter(0, internal.setup.runContinue, { companyId, intentId: attempt.intentId });
}
