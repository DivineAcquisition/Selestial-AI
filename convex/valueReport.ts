/**
 * Settings → Plan & usage → AI credits → Cost to fulfill: the Owner's comparison of what the verified work
 * would cost done by hand (at minutes and an hourly cost they can change) against what they paid Selestial,
 * and the estimated saving (lib/value/report.ts). Owner only: it shows company-wide spending.
 *
 * The counts and the money paid come from the records. With no billing record, the money paid is "not
 * available" with the reason, never $0, and no saving is worked out. With no verified work, the report says
 * so instead of showing a zero as if that were a finding. The cost by hand and the saving are estimates.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { accountFor, billingState } from "./lib/billing/access";
import { ownerMutation, ownerQuery, type MemberAccess } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { ACTIVITY_INFO, byHandCost, checkedHourly, checkedMinutes, compared, estimatedHours, mergedHourly, mergedMinutes, paidInPeriod, VALUE_ACTIVITIES, type Counts } from "./lib/value/report";

const DAY = 86_400_000;
const SCAN = 3000;
/** One unit of messaging money is $0.0001; a cent is 100 units. */
const UNITS_PER_CENT = 100;

async function savedMinutes(ctx: QueryCtx & MemberAccess) {
  return ctx.db
    .query("valueAssumptions")
    .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
    .unique();
}

async function countWork(ctx: QueryCtx & MemberAccess, from: number, to: number): Promise<{ counts: Counts; truncated: boolean }> {
  let truncated = false;
  // Messages an agent sent that the provider reported delivered. Notices to the company's own people are left out.
  const messages = await ctx.db
    .query("messages")
    .withIndex("by_company_queued", (q) => q.eq("companyId", ctx.companyId).gte("queuedAt", from).lt("queuedAt", to))
    .take(SCAN);
  if (messages.length === SCAN) truncated = true;
  // Whose work a message was: billing writes the agent on it when billing is on; the send record names it either way.
  let messagesDelivered = 0;
  for (const row of messages) {
    if (row.purpose === "member_notice" || row.status !== "delivered") continue;
    let byAgent = row.agent !== undefined || row.draftedBy === "agent";
    if (!byAgent) {
      const intent = await ctx.db
        .query("sendIntents")
        .withIndex("by_message", (q) => q.eq("messageId", row._id))
        .first();
      byAgent = intent?.agent !== undefined;
    }
    if (byAgent) messagesDelivered += 1;
  }

  // Visits in the period: staffed when a cleaner accepted through their link (not one moved in by an import),
  // and reported when the crew sent their checklist and photos.
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", ctx.companyId).gte("startsAt", from).lt("startsAt", to))
    .take(SCAN);
  if (jobs.length === SCAN) truncated = true;
  let staffed = 0;
  let reports = 0;
  for (const job of jobs) {
    if (job.status === "cancelled") continue;
    const rows = await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
      .take(50);
    const kept = rows.filter((row: Doc<"assignments">) => row.status === "accepted" && row.respondedAt !== undefined && !row.imported);
    // An acceptance the office recorded for the cleaner (a yes on the phone) is a person's work, not the link's.
    if (kept.some((row) => row.answeredVia !== "office")) staffed += 1;
    if (kept.some((row) => row.completion !== undefined)) reports += 1;
  }

  // Bookings confirmed in the period: confirmation follows the booking's own requirements, not a person's say-so.
  const bookings = await ctx.db
    .query("bookings")
    .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "confirmed").gte("updatedAt", from))
    .take(SCAN);
  if (bookings.length === SCAN) truncated = true;
  const confirmed = bookings.filter((row) => row.confirmedAt !== undefined && row.confirmedAt >= from && row.confirmedAt < to).length;

  return { counts: { messages_delivered: messagesDelivered, visits_staffed: staffed, bookings_confirmed: confirmed, visit_reports: reports }, truncated };
}

async function costs(ctx: QueryCtx & MemberAccess, from: number, to: number) {
  const state = billingState();
  if (!state.connected) return { available: false as const, why: "Billing isn't connected on this deployment, so what you paid can't be shown." };
  const account = await accountFor(ctx, ctx.companyId, state.env);
  if (!account) return { available: false as const, why: "Your billing record hasn't been read yet. It appears once billing syncs." };
  const paid = paidInPeriod(account.invoices, from, to);
  const ai = await ctx.db
    .query("aiExecutions")
    .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gte("createdAt", from).lt("createdAt", to))
    .take(SCAN);
  const credits = ai.filter((row) => row.env === state.env && row.state === "completed").reduce((sum, row) => sum + (row.charged ?? 0), 0);
  const charges = await ctx.db
    .query("messagingCharges")
    .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gte("createdAt", from).lt("createdAt", to))
    .take(SCAN);
  const messagingUnits = charges.filter((row) => row.env === state.env && (row.state === "captured" || row.amount < 0)).reduce((sum, row) => sum + row.amount, 0);
  return {
    available: true as const,
    paidCents: paid.cents,
    paidInvoices: paid.count,
    otherCurrency: paid.otherCurrency,
    syncedAt: account.syncedAt,
    stale: account.syncProblem !== undefined,
    /** Drawn from balances already paid for: shown so the Owner sees where the money went, not added to what was paid. */
    creditsUsed: credits,
    messagingCents: Math.round(messagingUnits / UNITS_PER_CENT),
  };
}

export const view = ownerQuery({
  args: { from: v.number(), to: v.number() },
  handler: async (ctx, args) => {
    if (!Number.isFinite(args.from) || !Number.isFinite(args.to) || args.to <= args.from) throw userError("Choose a period.");
    if (args.to - args.from > 366 * DAY) throw userError("Choose a period of a year or less.");
    const saved = await savedMinutes(ctx);
    const minutes = mergedMinutes(saved?.minutes);
    const hourlyCents = mergedHourly(saved?.hourlyCents);
    const { counts, truncated } = await countWork(ctx, args.from, args.to);
    const hours = estimatedHours(counts, minutes);
    const byHand = byHandCost(counts, minutes, hourlyCents);
    const anyWork = VALUE_ACTIVITIES.some((key) => counts[key] > 0);
    const cost = await costs(ctx, args.from, args.to);
    return {
      from: args.from,
      to: args.to,
      cost,
      work: VALUE_ACTIVITIES.map((key) => ({ key, ...ACTIVITY_INFO[key], count: counts[key], minutes: minutes[key], hours: hours.byActivity[key], byHandCents: byHand.byActivity[key] })),
      anyWork,
      hours: anyWork ? hours.total : null,
      hourlyCents,
      /** What the verified work would cost by hand. Null with no verified work: there is nothing to price. */
      byHandCents: anyWork ? byHand.total : null,
      /** By hand minus paid. Null when either side is missing: no saving is shown from half a comparison. */
      comparison: anyWork && cost.available ? compared(byHand.total, cost.paidCents) : null,
      /** Whether the Owner has changed any minutes or the hourly cost from the starting values. */
      customized: Boolean(saved),
      updatedAt: saved?.updatedAt ?? null,
      truncated,
    };
  },
});

/** The Owner's minutes per item and hourly cost. Each change is recorded with who made it. */
export const saveMinutes = ownerMutation({
  args: { minutes: v.record(v.string(), v.number()), hourlyCents: v.optional(v.number()), reset: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("valueAssumptions")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .unique();
    if (args.reset) {
      if (existing) await ctx.db.delete(existing._id);
      await recordEvent(ctx, { companyId: ctx.companyId, type: "value.assumptions_reset", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
      return null;
    }
    const checked = checkedMinutes(args.minutes);
    if (!checked.ok) throw userError(checked.problem);
    let hourlyCents = existing?.hourlyCents;
    if (args.hourlyCents !== undefined) {
      const hourly = checkedHourly(args.hourlyCents);
      if (!hourly.ok) throw userError(hourly.problem);
      hourlyCents = hourly.cents;
    }
    const now = Date.now();
    const fields = { minutes: checked.minutes, ...(hourlyCents !== undefined ? { hourlyCents } : {}), updatedAt: now, updatedBy: ctx.member._id };
    if (existing) await ctx.db.patch(existing._id, fields);
    else await ctx.db.insert("valueAssumptions", { companyId: ctx.companyId, ...fields });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "value.assumptions_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { ...checked.minutes, ...(hourlyCents !== undefined ? { hourlyCents } : {}) } });
    return null;
  },
});
