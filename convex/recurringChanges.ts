/**
 * What a change to a recurring plan would do, before it is made (docs/recurring/02-changes.md). One answer for both kinds of
 * plan: the visits it touches, the crew who would lose them, the client's message, and what happens to money, in words.
 *
 * It only reads. The change itself is the source's own (servicePlans.*, plans.*, jobs.reschedule): it is sent back with
 * `revision` and the visits shown here, and refused if the plan or those visits changed since, so what was agreed to on the
 * page is what happens.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { companyQuery, type MemberAccess } from "./lib/builders";
import { upcomingPlanVisits } from "./lib/clients/plans";
import { crewAffected } from "./lib/dispatch/displaced";
import { userError } from "./lib/errors";
import { holds } from "./lib/finance/authority";
import { HOLDING } from "./lib/finance/holdRules";
import { nextMonth } from "./lib/booking/repeat";
import { requireControl } from "./lib/recurring/controls";
import { effectsOf, type Effect } from "./lib/recurring/effects";
import { expectedDays, invoicesOf } from "./lib/recurring/project";
import { loadPlan, termsOf } from "./lib/recurring/sources";
import { addDays } from "./lib/sales/cadence";
import { futureVisits, todayIn } from "./lib/sales/plans";

type Ctx = QueryCtx & MemberAccess;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const changeValidator = v.union(
  v.object({ kind: v.literal("skip"), jobId: v.id("jobs") }),
  v.object({ kind: v.literal("pause"), from: v.string(), /** The day service starts again. */ until: v.optional(v.string()) }),
  v.object({ kind: v.literal("resume"), from: v.string() }),
  v.object({ kind: v.literal("end"), /** The last day with service. */ lastDay: v.string() }),
  v.object({ kind: v.literal("series"), from: v.string() }),
);
type Change = typeof changeValidator.type;

/** The visits still to come that the change would take away or make again. */
async function touched(ctx: Ctx, found: NonNullable<Awaited<ReturnType<typeof loadPlan>>>, change: Change): Promise<{ job: Doc<"jobs">; day: string; visitId: string | null }[]> {
  const from = change.kind === "skip" ? "0000-00-00" : change.kind === "end" ? addDays(change.lastDay, 1) : change.from;
  const rows =
    found.source === "service"
      ? (await upcomingPlanVisits(ctx, found.plan, from)).map((job) => ({ job, day: job.planDate ?? "", visitId: null }))
      : (await futureVisits(ctx, found.plan, change.kind === "skip" ? todayIn(found.plan.timezone) : from)).map(({ job, visit }) => ({ job, day: visit.date, visitId: visit._id as string }));
  if (change.kind === "skip") return rows.filter((row) => row.job._id === change.jobId);
  if (change.kind === "pause") return rows.filter((row) => !change.until || row.day < change.until);
  // Starting a Clients plan again takes nothing away. A Sales plan makes the days from there on again.
  if (change.kind === "resume" && found.source === "service") return [];
  return rows;
}

export const preview = companyQuery({
  args: { ref: v.string(), change: changeValidator },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const found = await loadPlan(ctx, ctx.companyId, args.ref);
    if (!found) throw userError("Not found.", "not_found");
    const { change } = args;
    for (const day of ["from", "until", "lastDay"] as const) if (day in change && (change as Record<string, string | undefined>)[day] !== undefined && !DATE.test((change as Record<string, string>)[day]!)) throw userError("Choose a calendar day.");
    const terms = await termsOf(ctx, found, ctx.company);
    const money = holds(ctx, "read");
    const today = todayIn(terms.timezone);
    const rows = await touched(ctx, found, change);
    const jobs = rows.map((row) => row.job);
    const going = await ctx.db
      .query("jobs")
      .withIndex("by_company_property_start", (q) => q.eq("companyId", ctx.companyId).eq("propertyId", terms.propertyId).gte("startsAt", Date.now() - 86_400_000).lt("startsAt", Date.now() + 3_600_000))
      .take(20);
    const held = await Promise.all(jobs.slice(0, 40).map((job) => ctx.db.query("paymentHolds").withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id)).take(3)));
    const open = money ? (await invoicesOf(ctx, terms, 40)).filter((invoice) => invoice.status === "open") : [];
    const from = change.kind === "skip" ? (rows[0]?.day ?? today) : change.kind === "end" ? addDays(change.lastDay, 1) : change.from;
    const until = change.kind === "pause" ? (change.until ?? null) : null;
    const facts = {
      kind: change.kind,
      basis: terms.basis,
      collect: terms.collect,
      today,
      from,
      until,
      // The months that would have begun inside it, by the plan's own date.
      months: terms.basis === "monthly_fee" && terms.billsOn ? monthsIn(terms.billsOn, found.source === "service" ? (found.plan.billing?.anchorDay ?? Number(terms.billsOn.slice(8))) : 1, from, until) : [],
      cents: money ? terms.cents : null,
      visits: rows.length,
      inProgress: going.filter((job) => job.status === "in_progress" && job.recurring?.ref === terms.ref).length,
      holds: held.flat().filter((hold) => HOLDING.has(hold.state)).length,
      owedCents: money ? open.reduce((sum, invoice) => sum + Math.max(0, invoice.totals.balanceCents - invoice.totals.processingCents), 0) : null,
      onItsWayCents: money ? open.reduce((sum, invoice) => sum + invoice.totals.processingCents, 0) : null,
      benefits: await reservedFor(ctx, jobs),
    };
    const next = change.kind === "resume" ? await daysAfter(ctx, found, change.from) : change.kind === "pause" && change.until ? await daysAfter(ctx, found, change.until) : [];
    return {
      ref: terms.ref,
      /** Sent back with the change, which is refused if the plan isn't this any more. */
      revision: terms.revision,
      count: found.source === "service" ? found.plan.revision : null,
      visits: rows.map((row) => ({ jobId: row.job._id, visitId: row.visitId, day: row.day, startsAt: row.job.startsAt })),
      crew: await crewAffected(ctx, ctx.company, jobs),
      effects: effectsOf(facts) as Effect[],
      next,
      timezone: terms.timezone,
      /** Who may make it: each kind of plan keeps its own rule. */
      source: terms.source,
    };
  },
});

function monthsIn(billsOn: string, anchor: number, from: string, until: string | null): string[] {
  const out: string[] = [];
  for (let day = billsOn, turn = 0; turn < 12 && (!until || day < until); day = nextMonth(day, anchor), turn += 1) if (day >= from) out.push(day);
  return out;
}

async function reservedFor(ctx: Ctx, jobs: Doc<"jobs">[]): Promise<number> {
  let units = 0;
  for (const job of jobs.slice(0, 40)) {
    const entries = await ctx.db
      .query("membershipEntries")
      .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id as Id<"jobs">))
      .take(20);
    units += entries.reduce((sum, row) => sum + (row.kind === "reserve" ? row.units : row.kind === "release" || row.kind === "spend" ? -row.units : 0), 0);
  }
  return units;
}

/** The days service would really come back on. A pause is set aside for the asking: the days after it are the point. */
async function daysAfter(ctx: Ctx, found: NonNullable<Awaited<ReturnType<typeof loadPlan>>>, from: string): Promise<string[]> {
  const without = found.source === "service" ? { source: "service" as const, plan: { ...found.plan, state: "active" as const, pausedFrom: undefined, pausedUntil: undefined } } : { source: "sales" as const, plan: { ...found.plan, status: "active" as const, pause: undefined } };
  return (await expectedDays(ctx, without, ctx.company, from, addDays(from, 130))).slice(0, 3);
}
