/**
 * Enterprise contracts (lib/billing/enterprise.ts): written, offered and ended by Selestial staff admins in Staff ›
 * Finance › a company; accepted and paid by the company's Owner in Plan & Usage, through the same confirmed billing
 * request as any plan (convex/billing.ts acceptEnterprise). Nothing here charges anyone: the Owner confirms the charge,
 * and Autumn bills it.
 *
 * Every change is kept in the contract's own history, with the staff member who made it.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { billingState, customerIdFor } from "./lib/billing/access";
import { createPlan, getPlan, updateSubscription } from "./lib/billing/autumn";
import { activeContract, autumnPlanBody, autumnPlanIdFor, checkTerms, ENTERPRISE_FLOOR, isEnterpriseAutumnPlan, openContract, type ContractTerms } from "./lib/billing/enterprise";
import { syncAccount } from "./lib/billing/reserve";
import { ownerQuery, staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { recordEvent } from "./lib/events";

const termsArgs = {
  monthlyCents: v.number(),
  includedCredits: v.number(),
  limits: v.object({ office_users: v.number(), active_cleaners: v.number(), locations: v.number(), objectives: v.number() }),
  startsAt: v.number(),
  endsAt: v.optional(v.number()),
  note: v.optional(v.string()),
};

type History = Doc<"enterpriseContracts">["history"][number];
const entry = (by: History["by"], action: string, note?: string): History => ({ at: Date.now(), by, action, ...(note ? { note: note.slice(0, 500) } : {}) });

const view = (row: Doc<"enterpriseContracts">) => ({
  id: row._id,
  state: row.state,
  monthlyCents: row.monthlyCents,
  includedCredits: row.includedCredits,
  limits: row.limits,
  startsAt: row.startsAt,
  endsAt: row.endsAt ?? null,
  autumnPlanId: row.autumnPlanId ?? null,
  note: row.note ?? null,
  problem: row.problem ?? null,
  activatedAt: row.activatedAt ?? null,
  endedAt: row.endedAt ?? null,
  endReason: row.endReason ?? null,
  history: row.history.slice(-30),
});

// ── Staff ─────────────────────────────────────────────────────────────────────────────────────────

/** Every contract this company has had, newest first, and the floor a new one starts from. */
export const forCompany = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("enterpriseContracts")
      .withIndex("by_company_state", (q) => q.eq("companyId", args.companyId))
      .take(50);
    rows.sort((a, b) => b.createdAt - a.createdAt);
    return { floor: ENTERPRISE_FLOOR, connected: billingState().connected, contracts: rows.map(view) };
  },
});

/** Writes or rewrites the draft. One contract in progress at a time; an offered or active one is never edited. */
export const saveDraft = staffMutation({
  args: { companyId: v.id("companies"), contractId: v.optional(v.id("enterpriseContracts")), ...termsArgs },
  adminOnly: true,
  capability: "billing.adjust",
  handler: async (ctx, { companyId, contractId, ...input }) => {
    if (!(await ctx.db.get(companyId))) throw userError("That company was not found.", "not_found");
    const now = Date.now();
    const terms = checkTerms(input as ContractTerms, now);
    const open = await openContract(ctx, companyId);
    if (contractId) {
      const row = await ctx.db.get(contractId);
      if (!row || row.companyId !== companyId) throw userError("That contract was not found.", "not_found");
      if (row.state !== "draft") throw userError("Only a draft can be changed. End this contract and write a new one.");
      await ctx.db.patch(row._id, { ...terms, endsAt: terms.endsAt, note: terms.note, problem: undefined, updatedAt: now, history: [...row.history, entry(ctx.staff._id, "draft_changed")] });
      return row._id;
    }
    if (open) throw userError(open.state === "draft" ? "This company already has a draft. Change it instead." : "This company has an offer waiting. End it before writing another.");
    return await ctx.db.insert("enterpriseContracts", { companyId, state: "draft", ...terms, history: [entry(ctx.staff._id, "draft_written")], createdAt: now, updatedAt: now });
  },
});

/** Throws a draft away. Never an offered or active contract. */
export const discardDraft = staffMutation({
  args: { contractId: v.id("enterpriseContracts") },
  adminOnly: true,
  capability: "billing.adjust",
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.contractId);
    if (!row || row.state !== "draft") throw userError("Only a draft can be thrown away.");
    await ctx.db.patch(row._id, { state: "ended", endedAt: Date.now(), endReason: "staff", updatedAt: Date.now(), history: [...row.history, entry(ctx.staff._id, "draft_discarded")] });
  },
});

/**
 * Makes the contract's own plan in Autumn and offers it to the company's Owner. Nothing is charged: the Owner sees the
 * exact charge and confirms it in Plan & Usage.
 */
export const offer = staffMutation({
  args: { contractId: v.id("enterpriseContracts") },
  adminOnly: true,
  capability: "billing.adjust",
  handler: async (ctx, args) => {
    if (!billingState().connected) throw userError("Billing isn't connected on this deployment, so nothing can be offered.");
    const row = await ctx.db.get(args.contractId);
    if (!row || row.state !== "draft") throw userError("Only a draft can be offered.");
    checkTerms({ monthlyCents: row.monthlyCents, includedCredits: row.includedCredits, limits: row.limits, startsAt: row.startsAt, endsAt: row.endsAt }, Date.now());
    const autumnPlanId = row.autumnPlanId ?? autumnPlanIdFor(row.companyId, row._id);
    await ctx.db.patch(row._id, { state: "creating", autumnPlanId, problem: undefined, updatedAt: Date.now(), history: [...row.history, entry(ctx.staff._id, "offer_started")] });
    await ctx.scheduler.runAfter(0, internal.enterprise.createInAutumn, { contractId: row._id });
  },
});

/** Ends an offer or an active contract now. An active one is cancelled in Autumn at once; the company then has no plan. */
export const end = staffMutation({
  args: { contractId: v.id("enterpriseContracts"), reason: v.string() },
  adminOnly: true,
  capability: "billing.adjust",
  handler: async (ctx, args) => {
    const reason = args.reason.trim();
    if (reason.length < 10 || reason.length > 500) throw userError("Say why, in 10 to 500 characters. The reason is kept with the contract.");
    const row = await ctx.db.get(args.contractId);
    if (!row || (row.state !== "offered" && row.state !== "active" && row.state !== "creating")) throw userError("Only an offered or active contract can be ended.");
    await endContract(ctx, row, "staff", entry(ctx.staff._id, "ended", reason));
  },
});

async function endContract(ctx: MutationCtx, row: Doc<"enterpriseContracts">, reason: NonNullable<Doc<"enterpriseContracts">["endReason"]>, note: History) {
  const now = Date.now();
  const wasActive = row.state === "active";
  const cancels = wasActive && reason !== "subscription_ended" && reason !== "replaced" && row.autumnPlanId !== undefined;
  await ctx.db.patch(row._id, { state: "ended", endedAt: now, endReason: reason, cancelState: cancels ? "waiting" : "none", updatedAt: now, history: [...row.history, note] });
  await recordEvent(ctx, { companyId: row.companyId, type: "billing.enterprise_ended", actor: { kind: "system" }, subject: { table: "companies", id: row.companyId }, data: { reason, autumnPlanId: row.autumnPlanId ?? null } });
  // The subscription in Autumn ends too, so nothing more is billed. Sync then finds no plan; until it does, the ended
  // contract already keeps the plan from counting (onSynced). If that job dies, convex/stuckWork.ts asks again.
  if (cancels) await ctx.scheduler.runAfter(0, internal.enterprise.cancelInAutumn, { contractId: row._id });
  else if (wasActive) await ctx.scheduler.runAfter(0, internal.billing.syncCompany, { companyId: row.companyId });
}

// ── Autumn ────────────────────────────────────────────────────────────────────────────────────────

export const contractForAutumn = internalQuery({
  args: { contractId: v.id("enterpriseContracts") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.contractId);
    if (!row) return null;
    const company = await ctx.db.get(row.companyId);
    return { contract: row, companyName: company?.name ?? "Company" };
  },
});

export const createInAutumn = internalAction({
  args: { contractId: v.id("enterpriseContracts") },
  handler: async (ctx, args): Promise<void> => {
    const found = await ctx.runQuery(internal.enterprise.contractForAutumn, { contractId: args.contractId });
    if (!found || found.contract.state !== "creating" || !found.contract.autumnPlanId) return;
    const planId = found.contract.autumnPlanId;
    const made = await createPlan(autumnPlanBody(found.contract, found.companyName), `enterprise-plan:${planId}`);
    // A retry after a lost answer, or a plan made before: offered only once Autumn shows it exists.
    const ok = made.kind === "ok" || ((made.kind === "replayed" || (made.kind === "refused" && made.status === 409)) && (await getPlan(planId)).kind === "ok");
    await ctx.runMutation(internal.enterprise.afterCreate, { contractId: args.contractId, ok, problem: ok ? undefined : made.kind === "refused" ? `Autumn refused the plan: ${made.message}` : "Autumn could not be reached. Nothing was offered; try again." });
  },
});

export const afterCreate = internalMutation({
  args: { contractId: v.id("enterpriseContracts"), ok: v.boolean(), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.contractId);
    if (!row || row.state !== "creating") return;
    if (!args.ok) {
      await ctx.db.patch(row._id, { state: "draft", problem: args.problem?.slice(0, 300), updatedAt: Date.now(), history: [...row.history, entry("billing", "offer_failed", args.problem)] });
      return;
    }
    await ctx.db.patch(row._id, { state: "offered", problem: undefined, updatedAt: Date.now(), history: [...row.history, entry("billing", "offered")] });
    await recordEvent(ctx, { companyId: row.companyId, type: "billing.enterprise_offered", actor: { kind: "system" }, subject: { table: "companies", id: row.companyId }, data: { autumnPlanId: row.autumnPlanId ?? null } });
  },
});

export const cancelInAutumn = internalAction({
  args: { contractId: v.id("enterpriseContracts") },
  handler: async (ctx, args): Promise<void> => {
    const found = await ctx.runQuery(internal.enterprise.contractForAutumn, { contractId: args.contractId });
    if (!found?.contract.autumnPlanId) return;
    const answer = await updateSubscription({ customerId: customerIdFor(found.contract.companyId), planId: found.contract.autumnPlanId, cancelAction: "cancel_immediately" }, `enterprise-end:${found.contract._id}`);
    await ctx.runMutation(internal.enterprise.noteCancel, { contractId: args.contractId, ok: answer.kind === "ok" || answer.kind === "replayed" });
    await syncAccount(ctx, found.contract.companyId);
  },
});

export const noteCancel = internalMutation({
  args: { contractId: v.id("enterpriseContracts"), ok: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.contractId);
    if (!row) return;
    await ctx.db.patch(row._id, { updatedAt: Date.now(), cancelState: args.ok ? "done" : "staff", ...(args.ok ? {} : { problem: "Autumn did not confirm the cancellation. Access has ended here; cancel the subscription in Autumn." }), history: [...row.history, entry("billing", args.ok ? "cancelled_in_autumn" : "cancel_failed")] });
  },
});

/** At the contract's end date. */
export const endDue = internalMutation({
  args: { contractId: v.id("enterpriseContracts") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.contractId);
    if (!row || row.state !== "active" || row.endsAt === undefined) return;
    // Woken early (a clock skew, or the end date moved): look again at the end date.
    if (row.endsAt > Date.now()) return void (await ctx.scheduler.runAt(row.endsAt, internal.enterprise.endDue, { contractId: row._id }));
    await endContract(ctx, row, "end_date", entry("billing", "ended_at_end_date"));
  },
});

// ── Billing sync ──────────────────────────────────────────────────────────────────────────────────

/**
 * Called by billing sync with the Autumn plan the company's subscription has now. Returns whether that plan may count:
 * an Enterprise plan counts only while its contract is offered (it becomes active here) or active. Leaving an Enterprise
 * plan ends its contract.
 */
export async function onSynced(ctx: MutationCtx, companyId: Id<"companies">, autumnPlanId: string | null): Promise<{ counts: boolean }> {
  const now = Date.now();
  const active = await activeContract(ctx, companyId);
  if (!isEnterpriseAutumnPlan(autumnPlanId)) {
    if (active) await endContract(ctx, active, "subscription_ended", entry("billing", "subscription_ended"));
    return { counts: true };
  }
  const row = await ctx.db
    .query("enterpriseContracts")
    .withIndex("by_autumn_plan", (q) => q.eq("autumnPlanId", autumnPlanId!))
    .first();
  // Staff ended the offer while the Owner's payment for it was already on its way. They paid and are billed for it, so it
  // starts, as an early place that is paid late does, and staff are told on the contract. One that was ever active stays ended.
  const paidAsEnded = row?.state === "ended" && row.endReason === "staff" && row.activatedAt === undefined;
  if (!row || row.companyId !== companyId || (row.state === "ended" && !paidAsEnded) || row.state === "draft") return { counts: false };
  if (row.state === "active") return { counts: true };
  // Paid and running in Autumn: the offer becomes the company's contract, replacing any earlier one.
  if (active && active._id !== row._id) await endContract(ctx, active, "replaced", entry("billing", "replaced"));
  await ctx.db.patch(row._id, {
    state: "active",
    activatedAt: now,
    problem: paidAsEnded ? "The Owner paid for this offer just as it was ended, so it is in force. To stop it, end it again and refund the payment in Stripe." : undefined,
    ...(paidAsEnded ? { endedAt: undefined, endReason: undefined } : {}),
    updatedAt: now,
    history: [...row.history, entry("billing", "activated", paidAsEnded ? "Paid just as the offer was ended." : undefined)],
  });
  await recordEvent(ctx, { companyId, type: "billing.enterprise_activated", actor: { kind: "system" }, subject: { table: "companies", id: companyId }, data: { autumnPlanId: autumnPlanId! } });
  if (row.endsAt !== undefined) await ctx.scheduler.runAt(Math.max(now, row.endsAt), internal.enterprise.endDue, { contractId: row._id });
  return { counts: true };
}

// ── The company's Owner ───────────────────────────────────────────────────────────────────────────

/** The Enterprise offer waiting for the Owner, and the contract in force, in the Owner's words. */
export const mine = ownerQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    const now = Date.now();
    const active = await activeContract(ctx, ctx.companyId);
    const offered = await openContract(ctx, ctx.companyId);
    const shown = (row: Doc<"enterpriseContracts">) => ({ id: row._id, monthlyCents: row.monthlyCents, includedCredits: row.includedCredits, limits: row.limits, startsAt: row.startsAt, endsAt: row.endsAt ?? null });
    return {
      active: active ? shown(active) : null,
      offer: offered && offered.state === "offered" ? { ...shown(offered), opensAt: offered.startsAt, open: offered.startsAt <= now } : null,
    };
  },
});
