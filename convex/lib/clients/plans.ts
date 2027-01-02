/**
 * Service plans keep their visits booked ahead (the owner's decision of November 18, 2026). A recurring
 * plan books each day of its series through the same path as any visit, so each one is checked, priced
 * at the plan's agreed price, and staffed by Dispatch. A standing arrangement (a short-term rental's
 * agreed turnover terms) books nothing on its own: turnovers follow guests, not a calendar.
 *
 * Nothing about a plan changes a booked visit silently. Pausing, ending or changing the series lists
 * the visits it would cancel first, and the change names the visits it was shown.
 */
import { holdPlanVisit } from "../finance/holds";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { addDays } from "../agreements/store";
import { recordEvent, type Actor } from "../events";
import { createVisit } from "../jobs/visits";
import { localInstant } from "../sales/cadence";
import { dayNumber, dayString, quote, scheduleDates, type QuoteInput } from "../services/engine";
import { dayOf, engineInput, priceInForce } from "../services/propertyPrices";
import type { Schedule } from "../services/spec";
import { publishedSpec } from "../services/store";
import { liveTaskByKey, openTask } from "../taskState";
import { refreshClient } from "./directory";
import { followVisit } from "../recurring/benefits";
import { controlOn } from "../recurring/controls";
import { markService } from "../recurring/project";
import type { Pause } from "./pauses";

/** How far ahead a running plan keeps its visits booked. */
export const HORIZON_DAYS = 28;

/**
 * "HH:MM" on the company's clock on that day, as an instant. A clock change between midnight and the
 * visit is corrected (localInstant), so a 9:00 visit on the day clocks go forward is at 9:00, not 10:00.
 */
export function instantOn(day: string, time: string, timezone: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  const minutes = match ? Number(match[1]) * 60 + Number(match[2]) : 9 * 60;
  return localInstant(day, minutes, timezone);
}

/** The days of a recurring plan's series from `from` through `through`, without skipped, paused or ended days. */
export function seriesDays(plan: Pick<Doc<"servicePlans">, "cadence" | "startsOn" | "skipped" | "pausedFrom" | "pausedUntil" | "endsOn" | "state">, from: string, through: string): string[] {
  if (!plan.cadence) return [];
  // Worked out from a start near `from`, on the plan's own days, so a plan keeps booking however long it has run
  // (platform review P3-004: the schedule was read from the plan's first day and stopped 36 months after it).
  const anchor = anchorNear(plan.cadence, plan.startsOn, from);
  const months = Math.min(36, Math.max(1, monthsBetween(anchor.start, through) + 1));
  return scheduleDates(plan.cadence, anchor.start, months, anchor.daysOfMonth).filter((day) => {
    if (day < from || day > through) return false;
    if (plan.skipped.includes(day)) return false;
    if (plan.endsOn && day >= plan.endsOn) return false;
    if (plan.pausedFrom && day >= plan.pausedFrom && (!plan.pausedUntil || day < plan.pausedUntil)) return false;
    return true;
  });
}

/**
 * What a plan holds once it is paused. A pause until resumed that starts later than the visits booked so far leaves the
 * plan running, so the days before it are still booked as they come up; bookAhead stops it when it reaches the pause.
 */
export function pausedNow(plan: Pick<Doc<"servicePlans">, "bookedThrough">, pause: Pause): { state: "active" | "paused"; pausedFrom: string; pausedUntil: string | undefined } {
  const reached = plan.bookedThrough !== undefined && pause.from <= addDays(plan.bookedThrough, 1);
  return { state: pause.until || !reached ? "active" : "paused", pausedFrom: pause.from, pausedUntil: pause.until };
}

/**
 * What a plan holds once it is to end. One that ends later than the visits booked so far goes on running, so the days before
 * its last are still booked as they come up; bookAhead ends it when it reaches the day. Ended at once, a plan told to stop in
 * eight weeks stopped after four, and nobody came for the rest.
 */
export function endedNow(plan: Pick<Doc<"servicePlans">, "bookedThrough" | "kind" | "state">, endsOn: string, today: string): "active" | "ended" {
  const reached = plan.bookedThrough !== undefined && endsOn <= addDays(plan.bookedThrough, 1);
  // Ending tomorrow is ending now: there is no day between to book.
  return plan.kind === "recurring" && plan.state === "active" && !reached && endsOn > addDays(today, 1) ? "active" : "ended";
}

/** The price agreed for a day: the plan's own, or the last change to it that had started by then. */
export function priceOn(plan: Pick<Doc<"servicePlans">, "priceCents" | "prices" | "billing">, day: string): { visitCents: number | null; monthCents: number | null } {
  const change = (plan.prices ?? []).filter((row) => row.from <= day).sort((a, b) => b.from.localeCompare(a.from) || b.at - a.at)[0];
  return { visitCents: change ? change.visitCents : plan.priceCents, monthCents: plan.billing?.kind === "monthly" ? (change?.monthCents ?? plan.billing.cents) : null };
}

/** A day on the plan's own schedule at or shortly before `from` (or its first day), and its days of the month. */
function anchorNear(cadence: Schedule, startsOn: string, from: string): { start: string; daysOfMonth?: number[] } {
  const first = dayNumber(startsOn);
  const target = dayNumber(from);
  if (first === null || target === null || target <= first) return { start: startsOn };
  const step = cadence === "every_7_days" ? 7 : cadence === "every_14_days" ? 14 : cadence === "every_28_days" ? 28 : 0;
  if (step) return { start: dayString(first + Math.floor((target - first) / step) * step) };
  // Monthly schedules keep the days the plan started on, read from its first day.
  const startDay = Number(startsOn.slice(8, 10));
  return { start: `${from.slice(0, 7)}-01`, daysOfMonth: cadence === "twice_per_month" ? [startDay, ((startDay + 13) % 28) + 1] : [startDay] };
}

function monthsBetween(a: string, b: string): number {
  const [ya, ma] = a.split("-").map(Number);
  const [yb, mb] = b.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

/** A plan's visits that have not started, from a day on: what a pause, an end or a series change would cancel. */
export async function upcomingPlanVisits(ctx: QueryCtx, plan: Doc<"servicePlans">, fromDay: string): Promise<Doc<"jobs">[]> {
  const rows = await ctx.db
    .query("jobs")
    .withIndex("by_company_plan", (q) => q.eq("companyId", plan.companyId).eq("planId", plan._id))
    .take(400);
  return rows.filter((job) => job.status === "scheduled" && (job.planDate ?? "") >= fromDay).sort((a, b) => a.startsAt - b.startsAt);
}

/**
 * The price and length of one of the plan's visits: the plan's agreed terms, unless they were worked out with the
 * property's own price and that price ended before this day. Then the day is priced as any visit would be, from the
 * service's live version and whatever price the property has that day (platform review P3-006: an offer that ended
 * kept pricing the plan's visits).
 */
async function visitTerms(ctx: MutationCtx, plan: Doc<"servicePlans">, service: Doc<"services">, day: string, first: boolean): Promise<{ priceCents: number | null; durationMinutes: number }> {
  const agreed = { priceCents: first && plan.firstVisit?.priceCents != null ? plan.firstVisit.priceCents : priceOn(plan, day).visitCents, durationMinutes: first && plan.firstVisit ? plan.firstVisit.durationMinutes : plan.durationMinutes };
  // A change the Owner made to this plan's price is what was agreed from then on, whatever the property's price does later.
  if (plan.prices?.some((row) => row.from <= day)) return agreed;
  const prices = await ctx.db
    .query("propertyPrices")
    .withIndex("by_company_property_service", (q) => q.eq("companyId", plan.companyId).eq("propertyId", plan.propertyId).eq("serviceId", plan.serviceId))
    .take(50);
  // A price the plan was priced with: approved before the plan, still in force then, and ending on or after its first day.
  const timezone = (await ctx.db.get(plan.companyId))?.timezone ?? "UTC";
  const endedBefore = prices.some(
    (row) =>
      (row.until?.kind === "end" && row.until.date < day && row.until.date >= plan.startsOn && row.approvedAt <= plan.createdAt && (row.endedAt === undefined || row.endedAt > plan.createdAt)) ||
      // Ended early by the Owner ("its next visits pay the service's price"): days after that pay as any visit would
      // (platform review P3-036: only a price's own end date was noticed).
      (row.endedAt !== undefined && row.approvedAt <= plan.createdAt && row.endedAt >= plan.createdAt && dayOf(row.endedAt, timezone) < day),
  );
  if (!endedBefore) return agreed;
  const live = await publishedSpec(ctx, service);
  if (!live) return agreed;
  const own = await priceInForce(ctx, plan.companyId, plan.propertyId, plan.serviceId, day);
  const input: QuoteInput = { ...(JSON.parse(plan.quoteInput) as QuoteInput), ...(plan.cadence ? { schedule: plan.cadence } : {}), ...(own ? { propertyPrice: engineInput(own) } : {}) };
  delete input.dayFullnessPercent;
  const priced = quote(live.spec, { ...input, firstVisit: first });
  if (priced.outcome === "incomplete" || priced.outcome === "walkthrough" || priced.totalCents === null) return agreed;
  return { priceCents: priced.totalCents, durationMinutes: Math.max(15, priced.time.elapsedMinutes) };
}

/**
 * A client cancelled one of the plan's visits (not a pause, end or series change): the plan remembers the day as
 * skipped, so a later resume or series change never books it again and sends a crew (platform review P3-007).
 */
export async function rememberCancelledDay(ctx: MutationCtx, job: Doc<"jobs">): Promise<void> {
  if (!job.planId || !job.planDate) return;
  const plan = await ctx.db.get(job.planId);
  if (!plan || plan.skipped.includes(job.planDate)) return;
  await ctx.db.patch(plan._id, { skipped: [...plan.skipped, job.planDate].sort(), revision: plan.revision + 1, updatedAt: Date.now() });
  await markService(ctx, plan);
}

/**
 * Books a running recurring plan's visits through the horizon. A day already booked is left alone, and a
 * day that cannot be booked (outside the company's hours or area, say) is not forced: one task asks a
 * person to look, and the rest of the series is still booked.
 */
export async function bookAhead(ctx: MutationCtx, plan: Doc<"servicePlans">, actor: Actor): Promise<{ booked: number; problems: string[] }> {
  if (plan.kind !== "recurring" || plan.state !== "active" || !plan.cadence || plan.migration?.held) return { booked: 0, problems: [] };
  if (!(await controlOn(ctx, plan.companyId, "book_visits"))) return { booked: 0, problems: [] };
  const company = (await ctx.db.get(plan.companyId))!;
  const service = await ctx.db.get(plan.serviceId);
  if (!service || service.status !== "active") {
    // The client's recurring service stops being booked: a person is told, once, rather than the plan going quiet
    // when the visits already booked run out (platform review P3-035).
    const key = `plan.service:${plan._id}`;
    if (!(await liveTaskByKey(ctx, plan.companyId, key))) {
      await openTask(ctx, {
        companyId: plan.companyId,
        agent: "dispatch",
        title: "A recurring plan's service is no longer offered",
        nextAction: "This client's recurring plan books no more visits because its service was archived. Restore the service, move the plan to another service, or end the plan and tell the client.",
        dueAt: Date.now() + 24 * 60 * 60 * 1000,
        completionCondition: "The plan's service is live again, the plan uses another service, or the plan is ended.",
        about: { table: "customers", id: plan.customerId },
        key,
        actor: { kind: "system" },
      });
    }
    return { booked: 0, problems: ["The plan's service is not live, so no visits were booked."] };
  }
  const today = dayOf(Date.now(), company.timezone);
  const through = addDays(today, HORIZON_DAYS);
  const after = plan.bookedThrough ? addDays(plan.bookedThrough, 1) : plan.startsOn;
  const from = [after, plan.startsOn, today].sort().pop()!;
  const existing = await ctx.db
    .query("jobs")
    .withIndex("by_company_plan", (q) => q.eq("companyId", plan.companyId).eq("planId", plan._id))
    .take(400);
  const bookedDays = new Set(existing.filter((job) => job.status !== "cancelled" || job.skipped).map((job) => job.planDate));
  // Visits that were cancelled don't count: a client who never had a visit still gets the first visit's price and
  // length (platform review P3-005).
  let isFirst = existing.every((job) => job.status === "cancelled");
  let booked = 0;
  const problems: string[] = [];
  const scoped = { ...ctx, company, companyId: company._id };
  for (const day of seriesDays(plan, from, through)) {
    if (bookedDays.has(day)) continue;
    const startsAt = instantOn(day, plan.startTime, company.timezone);
    const { durationMinutes: duration, priceCents: price } = await visitTerms(ctx, plan, service, day, isFirst);
    try {
      const jobId = await createVisit(
        scoped,
        actor,
        {
          customerId: plan.customerId,
          propertyId: plan.propertyId,
          serviceId: service.key,
          ...(price !== null ? { priceCents: price } : {}),
          startsAt,
          endsAt: startsAt + Math.max(15, duration) * 60_000,
          requiredCrew: plan.crewSize,
          arrivalWindowMinutes: plan.arrivalWindowMinutes,
          ...(isFirst && plan.firstVisit?.note ? { instructions: `First visit: ${plan.firstVisit.note}` } : plan.scopeNote ? { instructions: plan.scopeNote } : {}),
        },
        { planId: plan._id, planDate: day, priceSource: "plan", preferredCleanerIds: plan.preferredCleanerIds },
      );
      await holdPlanVisit(ctx, plan, jobId);
      await followVisit(ctx, jobId);
      booked += 1;
      isFirst = false;
    } catch (error) {
      const why = (error as { data?: { message?: string } }).data?.message ?? "It could not be booked.";
      problems.push(`${day}: ${why}`);
    }
  }
  await ctx.db.patch(plan._id, { ...(plan.pausedFrom && !plan.pausedUntil ? pausedNow({ bookedThrough: through }, { from: plan.pausedFrom }) : {}), ...(plan.endsOn && endedNow({ kind: plan.kind, state: plan.state, bookedThrough: through }, plan.endsOn, today) === "ended" ? { state: "ended" as const } : {}), bookedThrough: through, updatedAt: Date.now() });
  await markService(ctx, plan);
  if (problems.length) {
    const key = `plan.booking:${plan._id}`;
    if (!(await liveTaskByKey(ctx, plan.companyId, key))) {
      await openTask(ctx, {
        companyId: plan.companyId,
        agent: "dispatch",
        title: `Some visits of a plan could not be booked (${problems.length})`,
        nextAction: `Look at these days and book them by hand or change the plan: ${problems.slice(0, 5).join(" ")}`.slice(0, 500),
        dueAt: Date.now() + 24 * 60 * 60 * 1000,
        completionCondition: "Each day is booked by hand, skipped, or the plan is changed.",
        about: { table: "customers", id: plan.customerId },
        key,
        actor: { kind: "system" },
      });
    }
  }
  if (booked) await recordEvent(ctx, { companyId: plan.companyId, type: "plan.visits_booked", actor, subject: { table: "customers", id: plan.customerId }, data: { planId: plan._id, visits: booked } });
  await refreshClient(ctx, plan.customerId);
  return { booked, problems };
}

export type PlanId = Id<"servicePlans">;
