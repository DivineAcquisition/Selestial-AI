/**
 * Lifecycle after purchase (docs/growth/00-architecture.md, "Lifecycle"). Reads each paid account's own onboarding,
 * migration and activation records and records durable Growth events that point at them: activation started,
 * migration started and released, first useful result (an activation task that produced a real record), stalled
 * activation, subscription ended. It never changes a customer's records and needs no access to them beyond these
 * reads; Growth staff see summaries and links, not the account.
 *
 * Triggers: a paid account with no useful result 7 days after payment starts "activation_stalled" journeys once;
 * 30 days after the first useful result, "retention_check" journeys once.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { staffQuery } from "./lib/builders";
import { BLOCKED_STATES } from "./lib/activation/schema";
import { growthEvent, triggerJourneys } from "./lib/growth/records";
import { internal } from "./_generated/api";

const DAY = 86_400_000;

type Implementation = NonNullable<Doc<"prospects">["implementation"]>;

async function observe(ctx: MutationCtx, p: Doc<"prospects">, now: number) {
  const companyId = p.accountCompanyId!;
  const migration = await ctx.db
    .query("migrations")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
  if (migration && migration.status !== "open") await growthEvent(ctx, { key: `migration_started:${migration._id}`, kind: "migration_started", phase: "execution", prospectId: p._id, companyId, ref: { table: "migrations", id: migration._id }, words: "Migration started: records are being imported", at: migration.updatedAt });
  if (migration?.status === "released" && migration.releasedAt) await growthEvent(ctx, { key: `migration_released:${migration._id}`, kind: "migration_completed", phase: "outcome", prospectId: p._id, companyId, ref: { table: "migrations", id: migration._id }, words: "Migration released: the owner let agents work with the imported records", at: migration.releasedAt });

  const activation = await ctx.db
    .query("activations")
    .withIndex("by_company_started", (q) => q.eq("companyId", companyId))
    .order("desc")
    .first();
  let useful: { at: number } | null = null;
  let blocked = false;
  if (activation) {
    await growthEvent(ctx, { key: `agent_activated:${activation._id}`, kind: "agent_activated", phase: "execution", prospectId: p._id, companyId, ref: { table: "activations", id: activation._id }, words: `Agents started on the owner's focus: ${String(activation.focus).replace(/_/g, " ")}`, at: activation.startedAt });
    const tasks = await ctx.db
      .query("activationTasks")
      .withIndex("by_activation", (q) => q.eq("activationId", activation._id))
      .take(50);
    for (const t of tasks) {
      if ((t.state === "completed" || t.state === "ready_for_review") && t.outputs.length) {
        const out = t.outputs[0];
        // A useful result points at the record it produced, never at a sentence.
        await growthEvent(ctx, { key: `useful_output:${t._id}`, kind: "useful_output", phase: "outcome", prospectId: p._id, companyId, ref: { table: out.ref.table, id: out.ref.id }, words: `Useful result: ${t.title} (${out.ref.label}${out.count ? `, ${out.count}` : ""})`, at: t.finishedAt ?? t.updatedAt });
        const at = t.finishedAt ?? t.updatedAt;
        if (!useful || at < useful.at) useful = { at };
      }
      if (BLOCKED_STATES.includes(t.state) && t.updatedAt < now - 2 * DAY) blocked = true;
    }
  }
  const firstUseful = await ctx.db
    .query("growthEvents")
    .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
    .filter((q) => q.eq(q.field("kind"), "useful_output"))
    .first();
  const usefulAt = firstUseful?.at ?? useful?.at ?? null;

  const derived: Implementation = usefulAt ? "active" : blocked ? "blocked" : activation?.status === "running" ? "activating" : migration && migration.status !== "released" ? "migrating" : "onboarding";
  if (p.implementation !== derived) await ctx.db.patch(p._id, { implementation: derived, updatedAt: now });

  if (!usefulAt && p.paidAt && now - p.paidAt > 7 * DAY) await triggerJourneys(ctx, p._id, "activation_stalled", "stalled");
  if (usefulAt && now - usefulAt > 30 * DAY) await triggerJourneys(ctx, p._id, "retention_check", "retention:30");

  const accounts = await ctx.db
    .query("billingAccounts")
    .withIndex("by_company_env", (q) => q.eq("companyId", companyId).eq("env", "production"))
    .first();
  if (accounts && accounts.subscription.endsAt !== null && accounts.subscription.endsAt <= now) await growthEvent(ctx, { key: `subscription_ended:${companyId}:${accounts.subscription.endsAt}`, kind: "subscription_ended", phase: "outcome", prospectId: p._id, companyId, ref: { table: "billingAccounts", id: accounts._id }, words: "Subscription ended", at: accounts.subscription.endsAt });
}

export const sweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const page = await ctx.db
      .query("prospects")
      .withIndex("by_stage", (q) => q.eq("stage", "customer_paid"))
      .paginate({ cursor: args.cursor ?? null, numItems: 50 });
    for (const p of page.page) if (p.accountCompanyId && !p.mergedInto) await observe(ctx, p, now);
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.growthLifecycle.sweep, { cursor: page.continueCursor });
    else await ctx.scheduler.runAfter(0, internal.growthJourneys.kick, {});
    return page.page.length;
  },
});

/** Events for the Overview and Revenue funnel: what happened, in which phase, pointing at which record. */
export const recent = staffQuery({
  capability: "growth.read",
  args: { kind: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const rows = args.kind
      ? await ctx.db
          .query("growthEvents")
          .withIndex("by_kind", (q) => q.eq("kind", args.kind!))
          .order("desc")
          .take(100)
      : await ctx.db.query("growthEvents").withIndex("by_at").order("desc").take(100);
    return Promise.all(rows.map(async (e) => ({ id: e._id, kind: e.kind, phase: e.phase, words: e.words, at: e.at, ref: e.ref, prospectId: e.prospectId ?? null, title: e.prospectId ? (((await ctx.db.get(e.prospectId)) as Doc<"prospects"> | null)?.company ?? null) : null })));
  },
});
