/**
 * Recurring plans: one plan, its versions, and the visits it makes.
 *
 * - A plan is not a subscription. Nothing is charged automatically: completed visits are invoiced per
 *   visit through Finance, or gathered into one draft invoice a month for a person to review and issue.
 * - Visits are made ahead over a rolling horizon by a sweep. Each cadence date is made at most once:
 *   the (plan, date) row is checked before anything is created, in the same transaction.
 * - A change to the future is a new version from a date. Visits before that date keep the version they
 *   were made with; scheduled visits on or after it are replaced and made again from the new version.
 * - A date the company is closed is never moved silently: it becomes an exception for Dispatch.
 * - A plan does not mean every visit has a cleaner: staffing is Dispatch's, shown per visit.
 */
import { visitChanged } from "../finance/holds";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { endAssignment, tellCleanerEnded } from "../dispatch/assignmentState";
import { tellCrewTogether, type Displaced } from "../dispatch/displaced";
import { supersede } from "../notices/engine";
import { coverJob } from "../dispatch/workflow";
import { localParts } from "../availability";
import { refreshClient } from "../clients/directory";
import type { Pause } from "../clients/pauses";
import { recordEvent, type Actor } from "../events";
import { recompute, emptyTotals, invoicesCovering } from "../finance/ledger";
import type { InvoiceLine } from "../finance/schema";
import { linesTotal } from "../finance/money";
import { settingsOf, settingsRow } from "../finance/settings";
import { businessSettingsOf } from "../settings/business";
import { ACTIVE_ASSIGNMENT } from "../statuses";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { addDays, cadenceDates, dayNumber, localInstant, weekdayOf, type Cadence } from "./cadence";
import { recordOwed, visitScope } from "../commercial/contracts";
import { closedOn, facilityOf, siteTimezone } from "../commercial/facilities";
import { moveSold, soldAlready } from "../jobs/visits";
import { createVisit } from "./visits";
import { checkinDeadline, mergedDetails } from "../properties/requirements";
import { quote as runQuote, type QuoteInput } from "../services/engine";
import { controlOn } from "../recurring/controls";
import { markJob, markSales } from "../recurring/project";

export const HORIZON_DAYS = 56;
const MAX_PER_RUN = 40;

export function todayIn(timezone: string, at = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}

export async function versionsOf(ctx: QueryCtx | MutationCtx, planId: Id<"recurringPlans">): Promise<Doc<"recurringPlanVersions">[]> {
  const rows = await ctx.db
    .query("recurringPlanVersions")
    .withIndex("by_plan_version", (q) => q.eq("planId", planId))
    .take(200);
  return rows.filter((row) => (row.state ?? "active") === "active").sort((a, b) => a.version - b.version);
}

/** The version a date uses: the latest active one in effect on that date. */
export function versionFor(versions: Doc<"recurringPlanVersions">[], date: string): Doc<"recurringPlanVersions"> | null {
  let found: Doc<"recurringPlanVersions"> | null = null;
  for (const version of versions) if (version.effectiveFrom <= date) found = version;
  return found;
}

export type NewPlan = {
  customerId: Id<"customers">;
  propertyId: Id<"properties">;
  bookingId?: Id<"bookings">;
  setupId?: Id<"serviceSetups">;
  contract?: { id: Id<"serviceContracts">; siteKey: string };
  startDate: string;
  endDate?: string;
  arrivalMinute: number;
  arrivalWindowMinutes: number;
  durationMinutes: number;
  crew: number;
  cadence: Cadence;
  serviceKey: string;
  versionId: Id<"serviceVersions">;
  quoteInput: Doc<"recurringPlanVersions">["quoteInput"];
  visitPriceCents: number;
  first?: NonNullable<Doc<"recurringPlanVersions">["first"]>;
  preferredCleanerId?: Id<"cleaners">;
  billing: Doc<"recurringPlans">["billing"];
  createdBy?: Id<"members">;
};

/** Creates a plan, its first version and the visits inside the horizon. */
export async function createPlan(ctx: MutationCtx, company: Doc<"companies">, input: NewPlan, firstJobAt?: { startsAt: number; endsAt: number }): Promise<Id<"recurringPlans">> {
  const now = Date.now();
  const planId = await ctx.db.insert("recurringPlans", {
    companyId: company._id,
    customerId: input.customerId,
    propertyId: input.propertyId,
    ...(input.bookingId ? { bookingId: input.bookingId } : {}),
    ...(input.setupId ? { setupId: input.setupId } : {}),
    ...(input.contract ? { contractId: input.contract.id, contractSiteKey: input.contract.siteKey } : {}),
    status: "active",
    currentVersion: 1,
    // A contract's shifts keep the building's own clock. A booking's time was chosen on the company's.
    timezone: input.contract ? siteTimezone(await ctx.db.get(input.propertyId), company) : company.timezone,
    horizonDays: HORIZON_DAYS,
    startDate: input.startDate,
    ...(input.endDate ? { endDate: input.endDate } : {}),
    billing: input.billing,
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.db.insert("recurringPlanVersions", {
    companyId: company._id,
    planId,
    version: 1,
    effectiveFrom: input.startDate,
    cadence: input.cadence,
    arrivalMinute: input.arrivalMinute,
    arrivalWindowMinutes: input.arrivalWindowMinutes,
    durationMinutes: input.durationMinutes,
    crew: input.crew,
    serviceKey: input.serviceKey,
    versionId: input.versionId,
    quoteInput: input.quoteInput,
    visitPriceCents: input.visitPriceCents,
    ...(input.first ? { first: input.first } : {}),
    ...(input.preferredCleanerId ? { preferredCleanerId: input.preferredCleanerId } : {}),
    state: "active",
    createdBy: input.createdBy,
    createdAt: now,
  });
  await recordEvent(ctx, { companyId: company._id, type: "recurring_plan.created", actor: { kind: "system" }, subject: { table: "recurringPlans", id: planId }, data: { ...(input.bookingId ? { bookingId: input.bookingId } : {}), ...(input.setupId ? { setupId: input.setupId } : {}) } });
  await generateVisits(ctx, (await ctx.db.get(planId))!, { kind: "system" }, { firstJobAt });
  await refreshClient(ctx, input.customerId);
  return planId;
}

/** Creates the plan from a confirmed recurring booking. */
export async function createPlanFromBooking(ctx: MutationCtx, company: Doc<"companies">, booking: Doc<"bookings">): Promise<Id<"recurringPlans">> {
  if (!booking.recurring) throw new Error("The booking has no cadence.");
  const startDate = todayIn(company.timezone, booking.slot.startsAt);
  // What the clock reads, not the minutes since midnight: on a day the clocks change those are an hour apart, and every visit
  // of the plan was made an hour off the time the customer was told.
  const arrivalMinute = localParts(booking.slot.startsAt, company.timezone).minute;
  const firstMinutes = Math.round((booking.slot.endsAt - booking.slot.startsAt) / 60_000);
  // The ongoing visit's own length, from its saved quote; the first visit keeps the booked length.
  const ongoingVersion = await ctx.db.get(booking.versionId);
  const ongoingMinutes = ongoingVersion ? Math.max(15, runQuote(ongoingVersion.spec, booking.quoteInput as QuoteInput).time.elapsedMinutes) : firstMinutes;
  return createPlan(
    ctx,
    company,
    {
      customerId: booking.customerId,
      propertyId: booking.propertyId,
      bookingId: booking._id,
      startDate,
      ...(booking.recurring.endDate ? { endDate: booking.recurring.endDate } : {}),
      arrivalMinute,
      arrivalWindowMinutes: booking.slot.arrivalWindowMinutes,
      durationMinutes: booking.first ? ongoingMinutes : firstMinutes,
      crew: booking.slot.crew,
      cadence: booking.recurring.cadence,
      serviceKey: booking.serviceKey,
      versionId: booking.versionId,
      quoteInput: booking.quoteInput,
      visitPriceCents: booking.priceCents,
      ...(booking.first ? { first: { serviceKey: booking.first.serviceKey, versionId: booking.first.versionId, quoteInput: booking.first.quoteInput, priceCents: booking.first.priceCents, durationMinutes: firstMinutes, crew: booking.slot.crew } } : {}),
      ...(booking.preferredCleanerId ? { preferredCleanerId: booking.preferredCleanerId } : {}),
      billing: booking.recurring.billing,
      createdBy: booking.createdBy,
    },
    booking.slot,
  );
}

/** The plan's pause with the day service starts again; a stored `until` is the last paused day. */
export function pauseOf(plan: Pick<Doc<"recurringPlans">, "pause">): Pause | null {
  return plan.pause ? { from: plan.pause.from, ...(plan.pause.until ? { until: addDays(plan.pause.until, 1) } : {}) } : null;
}

/**
 * What a plan holds once it is paused. A pause until resumed that starts later than the visits made so far leaves the
 * plan active, so the dates before it are still made as they come up; generateVisits stops it when it reaches the pause.
 */
export function pausedPlan(plan: Pick<Doc<"recurringPlans">, "generatedThrough">, pause: Pause, reason: string): Pick<Doc<"recurringPlans">, "pause"> & { status: "active" | "paused" } {
  const reached = plan.generatedThrough !== undefined && pause.from <= addDays(plan.generatedThrough, 1);
  return { status: pause.until || !reached ? "active" : "paused", pause: { from: pause.from, ...(pause.until ? { until: addDays(pause.until, -1) } : {}), reason } };
}

/**
 * Makes the plan's visits from where it left off to the horizon. Safe to run again at any time: a date
 * that already has a visit is passed over. Returns how many visits it made.
 */
export async function generateVisits(ctx: MutationCtx, plan: Doc<"recurringPlans">, actor: Actor, options: { firstJobAt?: { startsAt: number; endsAt: number } } = {}): Promise<number> {
  if (plan.status !== "active" || !(await controlOn(ctx, plan.companyId, "book_visits"))) return 0;
  const company = await ctx.db.get(plan.companyId);
  if (!company) return 0;
  const versions = await versionsOf(ctx, plan._id);
  if (!versions.length) return 0;
  const today = todayIn(plan.timezone);
  const from = plan.generatedThrough ? addDays(plan.generatedThrough, 1) : plan.startDate;
  let until = addDays(today, plan.horizonDays);
  if (plan.endDate && plan.endDate < until) until = plan.endDate;
  if (from > until) return 0;
  const hours = businessSettingsOf(company).hours;
  const closed = new Set(hours.length ? [0, 1, 2, 3, 4, 5, 6].filter((d) => !hours.some((h) => h.weekday === d)) : []);
  const facility = await facilityOf(ctx, plan.companyId, plan.propertyId);
  // Dates from each version's own anchor, kept only where that version is the one in effect.
  const anchorOf = (version: Doc<"recurringPlanVersions">) => version.anchorDate ?? version.effectiveFrom;
  const dates = new Set<string>();
  for (const version of versions) {
    for (const date of cadenceDates(version.cadence as Cadence, anchorOf(version), from < version.effectiveFrom ? version.effectiveFrom : from, until, 400)) {
      // A change that starts before the service does brings nothing forward.
      if (date >= plan.startDate && versionFor(versions, date)?._id === version._id) dates.add(date);
    }
  }
  let made = 0;
  let through = plan.generatedThrough ?? addDays(plan.startDate, -1);
  for (const date of [...dates].sort()) {
    if (made >= MAX_PER_RUN) break;
    const existing = await ctx.db
      .query("planVisits")
      .withIndex("by_plan_date", (q) => q.eq("planId", plan._id).eq("date", date))
      .take(10);
    if (existing.some((row) => !(row.state === "cancelled" && row.exception?.startsWith("Replaced")))) {
      through = date;
      continue;
    }
    const version = versionFor(versions, date)!;
    const first = date === plan.startDate && Boolean(version.first) && version.version === 1;
    const paused = plan.pause && date >= plan.pause.from && (!plan.pause.until || date <= plan.pause.until);
    const now = Date.now();
    // What the client's contract owes on this date, a day without a visit included.
    const scope = await visitScope(ctx, plan, date, { cadence: version.cadence as Cadence, from: anchorOf(version) });
    if (paused) {
      await recordOwed(ctx, plan, scope, date, null, actor);
      await ctx.db.insert("planVisits", { companyId: plan.companyId, planId: plan._id, date, state: "skipped", version: version.version, first, exception: "Paused", createdAt: now, updatedAt: now });
    } else if (closedOn(facility, date)) {
      const closure = closedOn(facility, date)!;
      await recordOwed(ctx, plan, scope, date, null, actor);
      const visitId = await ctx.db.insert("planVisits", { companyId: plan.companyId, planId: plan._id, date, state: "exception", version: version.version, first, exception: `The building is closed: ${closure.reason}. Move this visit or skip it.`.slice(0, 300), createdAt: now, updatedAt: now });
      await openTask(ctx, { companyId: plan.companyId, agent: "dispatch", title: "A recurring visit falls on a day the building is closed", nextAction: `Agree another day for the ${date} visit with the client, or skip it. The building is closed: ${closure.reason}.`.slice(0, 500), dueAt: now + 2 * 86_400_000, completionCondition: "The visit has a new day, or is skipped.", about: { table: "properties", id: plan.propertyId }, key: `plan.closed:${visitId}`, actor });
    } else if (closed.has(weekdayOf(date))) {
      await recordOwed(ctx, plan, scope, date, null, actor);
      const visitId = await ctx.db.insert("planVisits", { companyId: plan.companyId, planId: plan._id, date, state: "exception", version: version.version, first, exception: "The company is closed this weekday. Agree another day with the customer.", createdAt: now, updatedAt: now });
      await openTask(ctx, { companyId: plan.companyId, agent: "dispatch", title: "A recurring visit falls on a closed day", nextAction: `Agree another day for the ${date} visit with the customer, or skip it.`, dueAt: now + 2 * 86_400_000, completionCondition: "The visit is moved or skipped.", about: { table: "customers", id: plan.customerId }, key: `plan-exception:${visitId}`, actor });
    } else {
      const startsAt = first && options.firstJobAt ? options.firstJobAt.startsAt : localInstant(date, version.arrivalMinute, plan.timezone);
      const length = first && version.first ? version.first.durationMinutes : version.durationMinutes;
      const crew = first && version.first ? version.first.crew : version.crew;
      // The day monthly or quarterly work falls on is booked longer by the time it was given.
      const extra = Math.ceil((scope?.owed ?? []).reduce((sum, { task }) => sum + (task.minutes ?? 0), 0) / crew);
      const endsAt = first && options.firstJobAt ? options.firstJobAt.endsAt : startsAt + (length + extra) * 60_000;
      const jobId = await createVisit(ctx, {
        company,
        customerId: plan.customerId,
        propertyId: plan.propertyId,
        versionId: first && version.first ? version.first.versionId : version.versionId,
        serviceKey: first && version.first ? version.first.serviceKey : version.serviceKey,
        priceCents: first && version.first ? version.first.priceCents : version.visitPriceCents,
        startsAt,
        endsAt,
        crew,
        arrivalWindowMinutes: version.arrivalWindowMinutes,
        ...(version.preferredCleanerId ? { preferredCleanerIds: [version.preferredCleanerId] } : {}),
        ...(await planPlace(ctx, plan.propertyId, startsAt, plan.timezone)),
        ...(scope ? { checklist: scope.items } : {}),
        actor,
        from: "plan",
      });
      await recordOwed(ctx, plan, scope, date, jobId, actor);
      await ctx.db.insert("planVisits", { companyId: plan.companyId, planId: plan._id, date, state: "scheduled", version: version.version, first, jobId, createdAt: now, updatedAt: now });
      await markJob(ctx, jobId);
    }
    made += 1;
    through = date;
  }
  // Only claim the whole window when every date in it was handled.
  const finished = made < MAX_PER_RUN;
  const generatedThrough = finished ? until : through;
  await ctx.db.patch(plan._id, { ...(plan.pause && !plan.pause.until ? pausedPlan({ generatedThrough }, { from: plan.pause.from }, plan.pause.reason) : {}), generatedThrough, updatedAt: Date.now() });
  await markSales(ctx, plan);
  return made;
}

/** The to-do about a date with no visit (the building or the company is closed). It ends once that date is decided. */
export async function closeDateTask(ctx: MutationCtx, visit: Pick<Doc<"planVisits">, "_id" | "companyId">, outcome: string, actor: Actor, to: "done" | "cancelled" = "done"): Promise<void> {
  for (const key of [`plan.closed:${visit._id}`, `plan-exception:${visit._id}`]) {
    const task = await liveTaskByKey(ctx, visit.companyId, key);
    if (task) await setTaskState(ctx, task, to, { outcome, closedAt: Date.now(), withPersonSince: null }, actor);
  }
}

/**
 * Cancels one scheduled visit the way Dispatch does: its offers and acceptances end, with the reason, and everyone who had
 * the place is told. A change that cancels several passes `displaced` and tells each cleaner once (lib/dispatch/displaced.ts).
 */
export async function cancelVisitJob(ctx: MutationCtx, job: Doc<"jobs">, reason: string, actor: Actor, displaced?: Displaced[]): Promise<boolean> {
  if (job.status !== "scheduled") return false;
  await ctx.db.patch(job._id, { status: "cancelled", cancelReason: reason.slice(0, 500) });
  await recordEvent(ctx, { companyId: job.companyId, type: "job.cancelled", actor, subject: { table: "jobs", id: job._id }, data: { from: job.status, reason: reason.slice(0, 200) } });
  await supersede(ctx, job.companyId, { jobId: job._id }, "The visit was cancelled before this went.");
  const assignments = await ctx.db
    .query("assignments")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(50);
  for (const assignment of assignments) {
    if (!ACTIVE_ASSIGNMENT.includes(assignment.status)) continue;
    await endAssignment(ctx, assignment, "cancelled", actor, { endReason: reason.slice(0, 200), endCause: "job_cancelled", data: { cause: "job_cancelled" } });
    if (displaced) displaced.push(assignment);
    else await tellCleanerEnded(ctx, assignment, actor);
  }
  await visitChanged(ctx, job);
  await coverJob(ctx, job._id);
  return true;
}

/** A person changed the plan: whatever was prepared for it before this is out of date, and Recurring works it out again. */
export async function salesPlanChanged(ctx: MutationCtx, planId: Id<"recurringPlans">) {
  const plan = await ctx.db.get(planId);
  if (!plan) return;
  await ctx.db.patch(planId, { changes: (plan.changes ?? 0) + 1 });
  await markSales(ctx, plan);
}

/**
 * What changing the future from `effectiveFrom` does to visits already made: the scheduled ones it
 * replaces and whether a cleaner had accepted each. Completed visits and their invoices are never touched.
 */
export async function futureVisits(ctx: QueryCtx | MutationCtx, plan: Doc<"recurringPlans">, effectiveFrom: string) {
  const rows = await ctx.db
    .query("planVisits")
    .withIndex("by_plan_date", (q) => q.eq("planId", plan._id).gte("date", effectiveFrom))
    .take(200);
  const out = [];
  for (const row of rows) {
    if (row.state !== "scheduled" || !row.jobId) continue;
    const job = await ctx.db.get(row.jobId);
    if (!job || job.status !== "scheduled") continue;
    const assignments = await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", plan.companyId).eq("jobId", job._id))
      .take(20);
    out.push({ visit: row, job, accepted: assignments.filter((a) => a.status === "accepted").length });
  }
  return out;
}

/** The first visit when it is a service of its own (a deep clean), or any visit the client was already billed for. */
async function soldVisit(ctx: MutationCtx, row: { visit: Doc<"planVisits">; job: Doc<"jobs"> }): Promise<boolean> {
  return row.visit.first || soldAlready(ctx, row.job);
}

/**
 * Takes the visits that were already sold along with a change: on their own day at the new arrival time, or on the first
 * dates of a series that comes on other days. They keep their service, price and invoice. Made again, a first deep clean
 * became an ordinary visit, and one paid for with the booking was invoiced a second time.
 */
export async function moveSoldVisits(ctx: MutationCtx, plan: Doc<"recurringPlans">, version: Doc<"recurringPlanVersions">, actor: Actor): Promise<void> {
  const company = (await ctx.db.get(plan.companyId))!;
  const versions = await versionsOf(ctx, plan._id);
  const from = version.effectiveFrom < plan.startDate ? plan.startDate : version.effectiveFrom;
  const dates = cadenceDates(version.cadence as Cadence, version.anchorDate ?? version.effectiveFrom, from, plan.endDate ?? addDays(from, 366), 60);
  let next = 0;
  for (const row of await futureVisits(ctx, plan, version.effectiveFrom)) {
    if (!(await soldVisit(ctx, row))) continue;
    const date = dates.includes(row.visit.date) ? row.visit.date : (dates[next++] ?? row.visit.date);
    // Somebody may have moved this one visit on its own: a change to anything but the day or the time leaves it there.
    const stays = date === row.visit.date && versions.find((other) => other.version === row.visit.version)?.arrivalMinute === version.arrivalMinute;
    await ctx.db.patch(row.visit._id, { date, version: version.version, updatedAt: Date.now() });
    if (stays) continue;
    await moveSold(ctx, { ...company, timezone: plan.timezone }, row.job, localInstant(date, version.arrivalMinute, plan.timezone), actor);
  }
}

/**
 * Replaces the scheduled visits from a date so the next sweep makes them again from the plan's current versions. One already
 * sold on its own stays as it is (moveSoldVisits).
 */
export async function replaceFrom(ctx: MutationCtx, plan: Doc<"recurringPlans">, effectiveFrom: string, reason: string, actor: Actor): Promise<number> {
  let replaced = 0;
  const displaced: Displaced[] = [];
  for (const row of await futureVisits(ctx, plan, effectiveFrom)) {
    if (await soldVisit(ctx, row)) continue;
    await cancelVisitJob(ctx, row.job, reason, actor, displaced);
    await ctx.db.patch(row.visit._id, { state: "cancelled", exception: `Replaced: ${reason}`.slice(0, 300), updatedAt: Date.now() });
    replaced += 1;
  }
  await tellCrewTogether(ctx, plan.companyId, displaced, actor);
  // Dates that were skipped or excepted from the date on are also made again.
  const others = await ctx.db
    .query("planVisits")
    .withIndex("by_plan_date", (q) => q.eq("planId", plan._id).gte("date", effectiveFrom))
    .take(200);
  for (const row of others) {
    if (!(row.state === "skipped" && row.exception === "Paused") && row.state !== "exception") continue;
    if (row.state === "exception") await closeDateTask(ctx, row, `Replaced: ${reason}`.slice(0, 300), actor, "cancelled");
    await ctx.db.patch(row._id, { state: "cancelled", exception: `Replaced: ${reason}`.slice(0, 300), updatedAt: Date.now() });
  }
  const before = addDays(effectiveFrom, -1);
  const generatedThrough = plan.generatedThrough && plan.generatedThrough < before ? plan.generatedThrough : before;
  // A pause until resumed may still be ahead of the visits just replaced: the days before it are made again.
  const ahead = plan.status === "paused" && plan.pause && !plan.pause.until ? pausedPlan({ generatedThrough }, { from: plan.pause.from }, plan.pause.reason) : {};
  await ctx.db.patch(plan._id, { ...ahead, generatedThrough, updatedAt: Date.now() });
  await markSales(ctx, plan);
  return replaced;
}

function monthBefore(month: string): string {
  const [y, m] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/**
 * Monthly consolidated billing: a draft invoice per plan per finished calendar month, listing the
 * visits completed in it. A draft only: an Owner reviews and issues it in Finance.
 *
 * Every visit a monthly invoice bills is recorded on it (`coveredJobIds`), so Finance never offers the
 * visit for an invoice of its own. A visit marked complete after its month was drafted is not lost:
 * each run looks again at the last two finished months and adds what is still unbilled to that month's
 * draft, or to a new draft when the first was already issued. A visit on a monthly invoice the Owner
 * discarded is not drafted again; it shows in Finance as not invoiced.
 */
export async function draftMonthlyInvoice(ctx: MutationCtx, plan: Doc<"recurringPlans">): Promise<Id<"invoices"> | null> {
  if (plan.billing !== "monthly_consolidated" || !(await controlOn(ctx, plan.companyId, "make_invoices"))) return null;
  const lastMonth = monthBefore(todayIn(plan.timezone).slice(0, 7));
  const startMonth = plan.startDate.slice(0, 7);
  if (startMonth > lastMonth) return null;
  const from = startMonth > monthBefore(lastMonth) ? lastMonth : monthBefore(lastMonth);
  const visits = await ctx.db
    .query("planVisits")
    .withIndex("by_plan_date", (q) => q.eq("planId", plan._id).gte("date", `${from}-01`).lte("date", `${lastMonth}-31`))
    .take(200);
  const settings = settingsOf(await settingsRow(ctx, plan.companyId));
  const months = new Map<string, { lines: InvoiceLine[]; jobIds: Id<"jobs">[]; covered: { lineId: string; jobId: Id<"jobs"> }[] }>();
  for (const visit of visits) {
    if (!visit.jobId) continue;
    const job = await ctx.db.get(visit.jobId);
    if (!job || job.status !== "completed") continue;
    // A visit already invoiced on its own is never billed twice.
    const own = await ctx.db
      .query("invoices")
      .withIndex("by_company_job", (q) => q.eq("companyId", plan.companyId).eq("jobId", job._id))
      .take(5);
    if (own.some((invoice) => invoice.status !== "void")) continue;
    const lineId = `${visit._id}`.slice(-12);
    // Nor one a monthly invoice already lists, whatever became of that invoice.
    if ((await invoicesCovering(ctx, job)).length) continue;
    // Monthly invoices made before visits were recorded on them are recognized by the line made for the visit.
    const month = visit.date.slice(0, 7);
    if (plan.billedThrough && plan.billedThrough >= month && (await legacyMonthlyLine(ctx, plan, job, lineId))) continue;
    const price = job.priceCents ?? 0;
    const entry = months.get(month) ?? { lines: [], jobIds: [], covered: [] };
    entry.lines.push({ id: lineId, kind: "service" as const, description: `${job.serviceSnapshot?.name ?? job.serviceType} · ${visit.date}`, quantity: 1, unitCents: price, amountCents: price, taxable: job.serviceSnapshot?.serviceId ? settings.taxableServiceIds.includes(job.serviceSnapshot.serviceId) : false, serviceId: job.serviceSnapshot?.serviceId });
    entry.jobIds.push(job._id);
    entry.covered.push({ lineId, jobId: job._id });
    months.set(month, entry);
  }
  if (!plan.billedThrough || plan.billedThrough < lastMonth) await ctx.db.patch(plan._id, { billedThrough: lastMonth, updatedAt: Date.now() });
  let latest: Id<"invoices"> | null = null;
  for (const month of [...months.keys()].sort()) {
    const { lines, jobIds, covered } = months.get(month)!;
    const now = Date.now();
    const drafts = await ctx.db
      .query("invoices")
      .withIndex("by_company_customer", (q) => q.eq("companyId", plan.companyId).eq("customerId", plan.customerId))
      .order("desc")
      .take(100);
    const open = drafts.find((invoice) => invoice.status === "draft" && invoice.monthly?.planId === plan._id && invoice.monthly.month === month);
    if (open) {
      // The month's draft is still a draft: the late visits join it. The revision moves so an open editor can't save over them.
      await ctx.db.patch(open._id, { lines: [...open.lines, ...lines], coveredJobIds: [...(open.coveredJobIds ?? []), ...jobIds], coveredLines: [...(open.coveredLines ?? []), ...covered], revision: open.revision + 1, updatedAt: now });
      await recompute(ctx, open._id);
      await recordEvent(ctx, { companyId: plan.companyId, type: "invoice.visits_added", actor: { kind: "system" }, subject: { table: "invoices", id: open._id }, data: { planId: plan._id, month, visits: jobIds.length } });
      latest = open._id;
      continue;
    }
    const base = linesTotal(lines, settings.taxRateBps ?? 0);
    const invoiceId = await ctx.db.insert("invoices", { companyId: plan.companyId, customerId: plan.customerId, propertyId: plan.propertyId, status: "draft", lines, taxRateBps: settings.taxRateBps ?? 0, taxLabel: settings.taxLabel, totals: { ...emptyTotals(), ...base, balanceCents: base.totalCents }, memo: `Visits in ${month} under the recurring plan.`, revision: 0, coveredJobIds: jobIds, coveredLines: covered, monthly: { planId: plan._id, month }, createdBy: plan.createdBy, createdAt: now, updatedAt: now });
    await recompute(ctx, invoiceId);
    await recordEvent(ctx, { companyId: plan.companyId, type: "invoice.created", actor: { kind: "system" }, subject: { table: "invoices", id: invoiceId }, data: { planId: plan._id, month } });
    latest = invoiceId;
  }
  return latest;
}

/** A monthly invoice made before `coveredJobIds` existed has one line per visit, with the visit's id as the line id. */
async function legacyMonthlyLine(ctx: MutationCtx, plan: Doc<"recurringPlans">, job: Doc<"jobs">, lineId: string): Promise<boolean> {
  const since = await ctx.db
    .query("invoices")
    .withIndex("by_company_customer", (q) => q.eq("companyId", plan.companyId).eq("customerId", plan.customerId).gte("createdAt", Math.floor(job._creationTime)))
    .take(300);
  return since.some((invoice) => !invoice.jobId && !invoice.coveredJobIds && invoice.lines.some((line) => line.id === lineId));
}

export function isDate(value: string): boolean {
  return dayNumber(value) !== null;
}

/** Each plan visit carries the property's details as they are when the visit is made, and an STR's check-in as its deadline. */
async function planPlace(ctx: MutationCtx, propertyId: Id<"properties">, startsAt: number, timezone: string) {
  const property = await ctx.db.get(propertyId);
  if (!property?.details) return {};
  const placeDetails = mergedDetails(property.details, undefined);
  const hardDeadlineAt = checkinDeadline(property.kind, placeDetails, startsAt, timezone, localInstant);
  return { placeDetails, ...(hardDeadlineAt !== undefined ? { hardDeadlineAt } : {}) };
}
