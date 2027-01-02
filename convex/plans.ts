/**
 * Managing a recurring plan from the customer record, Sales or Dispatch: its upcoming visits with their
 * schedule and staffing shown separately, billing, agreement and history, and changes to one visit or to
 * the series from a date. Every change says what it does to visits already made before it is applied.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { requestApproval } from "./lib/approvalQueue";
import { companyMutation, companyQuery, type MemberAccess } from "./lib/builders";
import { activeVersions, scopeAt } from "./lib/commercial/contracts";
import { neverDue } from "./lib/commercial/scope";
import { coverageOf } from "./lib/dispatch/crew";
import { crewAffected, tellCrewTogether, type Displaced } from "./lib/dispatch/displaced";
import { userError } from "./lib/errors";
import { windowWords } from "./lib/notices/facts";
import { choiceValidator, knownStart, knownStarts, previewPlanNotice, resultOf, tellPlanChanged, type Choice, type PlanChange } from "./lib/notices/visitChange";
import { addDays } from "./lib/agreements/store";
import { refreshClient } from "./lib/clients/directory";
import { joinPause, standingPause } from "./lib/clients/pauses";
import { byMember, recordEvent } from "./lib/events";
import { isOwner } from "./lib/roles";
import { cadenceValidator } from "./lib/sales/schema";
import { cadenceLabel, cadenceProblem, cadenceRate, localInstant, type Cadence } from "./lib/sales/cadence";
import { cancelVisitJob, closeDateTask, draftMonthlyInvoice, futureVisits, generateVisits, isDate, moveSoldVisits, pausedPlan, pauseOf, replaceFrom, todayIn, versionFor, versionsOf } from "./lib/sales/plans";
import { priceChoice } from "./lib/sales/pricing";
import { pricingSchedule } from "./lib/sales/cadence";
import { quoteInputValidator } from "./lib/services/schema";
import { formatCents } from "./lib/services/words";
import { optionalText, text } from "./lib/text";
import { markSales } from "./lib/recurring/project";

type Ctx = MutationCtx & MemberAccess;

const planRefOf = (plan: Pick<Doc<"recurringPlans">, "_id">) => `recurringPlans:${plan._id}`;

const STALE = "This plan changed after you opened it. Look at what the change does now, then make it again.";
/** What a change was prepared from: the plan as it was, and the visits it was said to touch. Left out by screens that don't show them. */
const preparedValidator = v.optional(v.object({ revision: v.string(), shown: v.array(v.id("jobs")) }));
type Prepared = { revision: string; shown: Id<"jobs">[] } | undefined;
function same(plan: Doc<"recurringPlans">, prepared: Prepared, touched: readonly { job: Doc<"jobs"> }[]) {
  if (!prepared) return;
  const ids = (rows: readonly string[]) => [...rows].sort().join(",");
  if (prepared.revision !== `p${plan.currentVersion}.${plan.changes ?? 0}` || ids(prepared.shown) !== ids(touched.map((row) => row.job._id))) throw userError(STALE);
}

/** A person changed the plan: whatever was prepared for it before this is out of date. */
async function changed(ctx: MutationCtx, planId: Id<"recurringPlans">) {
  const plan = await ctx.db.get(planId);
  if (!plan) return;
  await ctx.db.patch(planId, { changes: (plan.changes ?? 0) + 1 });
  await markSales(ctx, plan);
}

/** How a series reads to its client: "weekly on Tuesday, between 9 and 10 AM". */
function scheduleWords(terms: { cadence: Cadence; arrivalMinute: number; arrivalWindowMinutes: number }, day: string, timezone: string): string {
  const words = cadenceLabel(terms.cadence);
  return `${words.charAt(0).toLowerCase()}${words.slice(1)}, ${windowWords({ startsAt: localInstant(day, terms.arrivalMinute, timezone), arrivalWindowMinutes: terms.arrivalWindowMinutes }, timezone)}`;
}

/** The service's name as its client knows it, from the version in effect. */
async function serviceName(ctx: QueryCtx, plan: Doc<"recurringPlans">, day: string): Promise<string> {
  const versions = await versionsOf(ctx, plan._id);
  const version = versionFor(versions, day) ?? versions[0];
  const spec = version ? await ctx.db.get(version.versionId) : null;
  return spec?.spec.name ?? "Your service";
}

/** Tells the client once about a change to their plan, as the person making it chose. */
async function tellClient(ctx: Ctx, plan: Doc<"recurringPlans">, change: PlanChange, revision: string, choice: Choice | undefined, firstAt: number | null) {
  const customer = await ctx.db.get(plan.customerId);
  const told = await tellPlanChanged(ctx, ctx.company, { customerId: plan.customerId, service: await serviceName(ctx, plan, todayIn(plan.timezone)), change, timezone: plan.timezone, planRef: planRefOf(plan), revision, firstAt }, { actor: byMember(ctx), member: ctx.member, choice });
  return resultOf(told, customer?.name ?? "The client");
}

/** Midday on a plan's day, for saying which day it is whatever the clocks do. */
const noon = (day: string, timezone: string) => localInstant(day, 12 * 60, timezone);

/**
 * Who a change to the plan would tell, before it is made: the client's message exactly as it would read, and every cleaner
 * who would lose a visit, with the dates.
 */
export const changeNotice = companyQuery({
  args: { planId: v.id("recurringPlans"), kind: v.union(v.literal("skip"), v.literal("pause"), v.literal("resume"), v.literal("end"), v.literal("change")), from: v.string(), until: v.optional(v.string()), visitId: v.optional(v.id("planVisits")), cadence: v.optional(cadenceValidator), arrivalMinute: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const plan = await owned(ctx, args.planId);
    if (!isDate(args.from) || (args.until && !isDate(args.until))) throw userError("Choose a calendar day.");
    const tz = plan.timezone;
    const rows = await futureVisits(ctx, plan, args.kind === "skip" ? todayIn(tz) : args.from);
    const gone = rows.filter(({ visit }) => (args.kind === "skip" ? visit._id === args.visitId : args.kind === "pause" ? !args.until || visit.date <= args.until : args.kind === "end" ? visit.date > args.from : true));
    const dates = await knownStarts(ctx, gone.map(({ job }) => job));
    const versions = await versionsOf(ctx, plan._id);
    const current = versionFor(versions, args.from) ?? versions[versions.length - 1];
    let change: PlanChange | null = null;
    if (args.kind === "skip") change = dates.length ? { kind: "skip", date: dates[0] } : null;
    else if (args.kind === "pause") change = { kind: "pause", from: noon(args.from, tz), until: args.until ? noon(addDays(args.until, 1), tz) : null, dates };
    else if (args.kind === "resume") change = { kind: "resume", from: noon(args.from, tz), again: noon(args.from, tz) };
    else if (args.kind === "end") change = { kind: "end", from: noon(addDays(args.from, 1), tz), lastDay: noon(args.from, tz), dates };
    else if (current) change = { kind: "change", from: noon(args.from, tz), schedule: scheduleWords({ cadence: (args.cadence ?? current.cadence) as Cadence, arrivalMinute: args.arrivalMinute ?? current.arrivalMinute, arrivalWindowMinutes: current.arrivalWindowMinutes }, args.from, tz), dates };
    const crew = await crewAffected(ctx, ctx.company, gone.map(({ job }) => job));
    if (!change) return { client: { ready: false, words: "That visit is no longer booked.", channel: null, message: null }, crew };
    return { client: await previewPlanNotice(ctx, ctx.company, { customerId: plan.customerId, service: await serviceName(ctx, plan, args.from), change, timezone: tz, planRef: planRefOf(plan) }, byMember(ctx)), crew };
  },
});

export const get = companyQuery({
  args: { planId: v.id("recurringPlans") },
  handler: async (ctx, args) => {
    const plan = await owned(ctx, args.planId);
    const customer = await ctx.db.get(plan.customerId);
    const property = await ctx.db.get(plan.propertyId);
    const all = await ctx.db
      .query("recurringPlanVersions")
      .withIndex("by_plan_version", (q) => q.eq("planId", plan._id))
      .take(100);
    const versions = await versionsOf(ctx, plan._id);
    const today = todayIn(plan.timezone);
    const current = versionFor(versions, today) ?? versions[0] ?? null;
    const rows = await ctx.db
      .query("planVisits")
      .withIndex("by_plan_date", (q) => q.eq("planId", plan._id))
      .take(400);
    const visits = [];
    for (const row of rows.sort((a, b) => a.date.localeCompare(b.date))) {
      if (row.state === "cancelled" && row.exception?.startsWith("Replaced")) continue;
      const job = row.jobId ? await ctx.db.get(row.jobId) : null;
      const assignments = job
        ? await ctx.db
            .query("assignments")
            .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
            .take(20)
        : [];
      const coverage = job ? coverageOf(assignments, job) : null;
      visits.push({
        _id: row._id,
        date: row.date,
        state: row.state,
        first: row.first,
        version: row.version,
        exception: row.exception ?? null,
        job: job ? { _id: job._id, startsAt: job.startsAt, status: job.status, priceCents: job.priceCents ?? null, service: job.serviceSnapshot?.name ?? job.serviceType } : null,
        staffing: coverage,
      });
    }
    const booking = plan.bookingId ? await ctx.db.get(plan.bookingId) : null;
    const agreementId = booking?.requirements.agreement.agreementId;
    const agreement = agreementId ? await ctx.db.get(agreementId) : null;
    const events = await ctx.db
      .query("events")
      .withIndex("by_company_subject_at", (q) => q.eq("companyId", ctx.companyId).eq("subjectId", plan._id))
      .order("desc")
      .take(30);
    return {
      // A pause that is over is history, not something to resume.
      plan: standingPause(pauseOf(plan), today) ? plan : { ...plan, pause: undefined },
      customer: customer ? { _id: customer._id, name: customer.name } : null,
      property: property ? { label: property.label ?? null, line1: property.address.line1, city: property.address.city } : null,
      current: current ? { ...current, cadenceWords: cadenceLabel(current.cadence as Cadence), rate: cadenceRate(current.cadence as Cadence) } : null,
      pendingVersions: all.filter((row) => row.state === "pending").map((row) => ({ version: row.version, effectiveFrom: row.effectiveFrom, visitPriceCents: row.visitPriceCents, reason: row.reason ?? null })),
      upcoming: visits.filter((row) => row.date >= today).slice(0, 24),
      past: visits.filter((row) => row.date < today).slice(-12).reverse(),
      agreement: agreement ? { id: agreement._id, title: agreement.title, workflow: agreement.workflow } : null,
      billingWords: plan.billing === "per_visit" ? "Each completed visit is invoiced on its own in Revenue." : "Completed visits are gathered into one draft invoice each calendar month, for the Owner to review and issue.",
      history: events.map((event) => ({ type: event.type, at: event.at })),
      today,
    };
  },
});

export const forCustomer = companyQuery({
  args: { customerId: v.id("customers") },
  handler: async (ctx, args) => {
    const customer = await owned(ctx, args.customerId);
    const plans = await ctx.db
      .query("recurringPlans")
      .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
      .take(20);
    const out = [];
    for (const plan of plans) {
      const versions = await versionsOf(ctx, plan._id);
      const current = versionFor(versions, todayIn(plan.timezone)) ?? versions[0];
      out.push({ _id: plan._id, status: plan.status, cadence: current ? cadenceLabel(current.cadence as Cadence) : null, priceCents: current?.visitPriceCents ?? null });
    }
    return out;
  },
});

export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const out = [];
    for (const status of ["active", "paused", "pending"] as const) {
      const rows = await ctx.db
        .query("recurringPlans")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status))
        .take(200);
      for (const plan of rows) {
        const customer = await ctx.db.get(plan.customerId);
        const versions = await versionsOf(ctx, plan._id);
        const current = versionFor(versions, todayIn(plan.timezone)) ?? versions[0];
        const exceptions = await ctx.db
          .query("planVisits")
          .withIndex("by_plan_date", (q) => q.eq("planId", plan._id).gte("date", todayIn(plan.timezone)))
          .take(50);
        out.push({ _id: plan._id, customer: customer?.name ?? "Customer", status: plan.status, cadence: current ? cadenceLabel(current.cadence as Cadence) : null, priceCents: current?.visitPriceCents ?? null, exceptions: exceptions.filter((row) => row.state === "exception").length });
      }
    }
    return out;
  },
});

async function visitOf(ctx: Ctx, visitId: Id<"planVisits">) {
  const visit = await owned(ctx, visitId);
  const plan = await owned(ctx, visit.planId);
  return { visit, plan };
}

/** Skips one visit. Its job is cancelled the way Dispatch cancels one; the rest of the series is untouched. */
export const skipVisit = companyMutation({
  args: { visitId: v.id("planVisits"), reason: v.string(), client: v.optional(choiceValidator) },
  handler: async (ctx, args) => {
    const { visit, plan } = await visitOf(ctx, args.visitId);
    const reason = text(args.reason, "The reason", 300);
    if (visit.state !== "scheduled" && visit.state !== "exception") throw userError("Only an upcoming visit can be skipped.");
    let startedAt: number | null = null;
    if (visit.jobId) {
      const job = await ctx.db.get(visit.jobId);
      startedAt = job ? await knownStart(ctx, job) : null;
      if (job && job.status !== "scheduled") throw userError("This visit has started or finished, so it can't be skipped.");
      if (job) await cancelVisitJob(ctx, job, `Skipped: ${reason}`, byMember(ctx));
    }
    await ctx.db.patch(visit._id, { state: "skipped", exception: reason, updatedAt: Date.now() });
    await closeDateTask(ctx, visit, `Skipped: ${reason}`, byMember(ctx));
    await changed(ctx, plan._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recurring_plan.visit_skipped", actor: byMember(ctx), subject: { table: "recurringPlans", id: plan._id }, data: { date: visit.date } });
    const customerNotice = startedAt === null ? null : await tellClient(ctx, plan, { kind: "skip", date: startedAt }, `skip:${visit._id}`, args.client, startedAt);
    return { customerNotice, effect: plan.billing === "per_visit" ? "Nothing is billed for a skipped visit." : "A skipped visit is left out of the month's invoice." };
  },
});

/** Pauses the plan from a date: scheduled visits in the pause are cancelled, and none are made until it ends. */
export const pause = companyMutation({
  args: { planId: v.id("recurringPlans"), from: v.string(), until: v.optional(v.string()), reason: v.string(), prepared: preparedValidator, client: v.optional(choiceValidator) },
  handler: async (ctx, args) => {
    const plan = await owned(ctx, args.planId);
    if (plan.status !== "active") throw userError("Only an active plan can be paused.");
    if (!isDate(args.from) || (args.until && (!isDate(args.until) || args.until < args.from))) throw userError("Choose when the pause starts, and an end on or after it.");
    if (args.from < todayIn(plan.timezone)) throw userError("A pause starts today or later.");
    const reason = text(args.reason, "The reason", 300);
    const joined = joinPause(pauseOf(plan), { from: args.from, until: args.until ? addDays(args.until, 1) : undefined }, todayIn(plan.timezone));
    if ("refused" in joined) throw userError(joined.refused);
    same(plan, args.prepared, (await futureVisits(ctx, plan, args.from)).filter((row) => !args.until || row.visit.date <= args.until));
    let cancelled = 0;
    const displaced: Displaced[] = [];
    const dates: number[] = [];
    for (const row of await futureVisits(ctx, plan, args.from)) {
      if (args.until && row.visit.date > args.until) continue;
      await cancelVisitJob(ctx, row.job, `Plan paused: ${reason}`, byMember(ctx), displaced);
      dates.push(await knownStart(ctx, row.job));
      await ctx.db.patch(row.visit._id, { state: "skipped", exception: "Paused", updatedAt: Date.now() });
      cancelled += 1;
    }
    await ctx.db.patch(plan._id, { ...pausedPlan(plan, joined.pause, reason), updatedAt: Date.now() });
    await changed(ctx, plan._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recurring_plan.paused", actor: byMember(ctx), subject: { table: "recurringPlans", id: plan._id }, data: { from: args.from, until: args.until ?? null, cancelled } });
    await tellCrewTogether(ctx, ctx.companyId, displaced, byMember(ctx));
    const customerNotice = await tellClient(ctx, plan, { kind: "pause", from: noon(args.from, plan.timezone), until: args.until ? noon(addDays(args.until, 1), plan.timezone) : null, dates }, `pause:${plan.updatedAt}`, args.client, dates[0] ?? null);
    return { cancelled, customerNotice };
  },
});

export const resume = companyMutation({
  args: { planId: v.id("recurringPlans"), from: v.string(), prepared: preparedValidator, client: v.optional(choiceValidator) },
  handler: async (ctx, args) => {
    const plan = await owned(ctx, args.planId);
    if (!standingPause(pauseOf(plan), todayIn(plan.timezone)) && plan.status !== "paused") throw userError("This plan isn't paused.");
    if (!isDate(args.from) || args.from < todayIn(plan.timezone)) throw userError("Resume today or later.");
    if (args.prepared) same(plan, args.prepared, await futureVisits(ctx, plan, args.from));
    await ctx.db.patch(plan._id, { status: "active", pause: undefined, updatedAt: Date.now() });
    const fresh = (await ctx.db.get(plan._id))!;
    await replaceFrom(ctx, fresh, args.from, "Plan resumed", byMember(ctx));
    const made = await generateVisits(ctx, (await ctx.db.get(plan._id))!, byMember(ctx));
    await changed(ctx, plan._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recurring_plan.resumed", actor: byMember(ctx), subject: { table: "recurringPlans", id: plan._id }, data: { from: args.from, made } });
    const customerNotice = await tellClient(ctx, plan, { kind: "resume", from: noon(args.from, plan.timezone), again: noon(args.from, plan.timezone) }, `resume:${plan.updatedAt}`, args.client, null);
    return { made, customerNotice };
  },
});

/**
 * Only the time of day changes: neither how often, nor the service, nor its answers. The visits keep the price, the length and
 * the crew they have, as a Clients' plan does (servicePlans.changeSeries). Priced again, a visit agreed in a proposal took
 * the catalog's price, and one agreed last year took this year's, with nobody told.
 */
const sameWork = (args: { cadence?: unknown; serviceKey?: unknown; quoteInput?: unknown }) => args.cadence === undefined && args.serviceKey === undefined && args.quoteInput === undefined;

/** What a change from a date would do, before it is applied. */
export const changePreview = companyQuery({
  args: { planId: v.id("recurringPlans"), effectiveFrom: v.string(), serviceKey: v.optional(v.string()), quoteInput: v.optional(quoteInputValidator), cadence: v.optional(cadenceValidator) },
  handler: async (ctx, args) => {
    const plan = await owned(ctx, args.planId);
    const versions = await versionsOf(ctx, plan._id);
    const current = versionFor(versions, args.effectiveFrom) ?? versions[versions.length - 1]!;
    const cadence = (args.cadence ?? current.cadence) as Cadence;
    const priced = sameWork(args) ? null : await priceChoice(ctx, ctx.company, { key: args.serviceKey ?? current.serviceKey, input: args.quoteInput ?? current.quoteInput }, { schedule: pricingSchedule(cadence) }, null);
    const replaced = isDate(args.effectiveFrom) ? await futureVisits(ctx, plan, args.effectiveFrom) : [];
    const newPrice = sameWork(args) ? current.visitPriceCents : (priced?.quote.totalCents ?? null);
    return {
      currentPriceCents: current.visitPriceCents,
      newPriceCents: newPrice,
      outcome: sameWork(args) ? "firm" : (priced?.quote.outcome ?? null),
      cadence: cadenceLabel(cadence),
      priceChanges: newPrice !== null && newPrice !== current.visitPriceCents,
      needsApproval: newPrice !== null && newPrice !== current.visitPriceCents && !isOwner(ctx.role),
      replaced: replaced.map((row) => ({ date: row.visit.date, accepted: row.accepted })),
      keeps: "Visits before this date, completed visits, issued invoices and payments stay exactly as they are.",
    };
  },
});

/**
 * Changes the series from a date: how often, the arrival time, the service or its answers. The price is
 * the engine's on the published service; a different price waits for the Owner unless the Owner made it.
 * A new arrival time alone changes no price. The weeks the crew comes on stay as they are unless how often changes.
 */
export const changeFuture = companyMutation({
  args: {
    planId: v.id("recurringPlans"),
    effectiveFrom: v.string(),
    cadence: v.optional(cadenceValidator),
    arrivalMinute: v.optional(v.number()),
    serviceKey: v.optional(v.string()),
    quoteInput: v.optional(quoteInputValidator),
    reason: v.string(),
    prepared: preparedValidator,
    client: v.optional(choiceValidator),
  },
  handler: async (ctx, args) => {
    const plan = await owned(ctx, args.planId);
    if (plan.status === "ended") throw userError("This plan has ended.");
    if (!isDate(args.effectiveFrom) || args.effectiveFrom < todayIn(plan.timezone)) throw userError("Changes start today or later.");
    if (plan.endDate && args.effectiveFrom > plan.endDate) throw userError("That date is after the plan ends.");
    if (args.prepared) same(plan, args.prepared, await futureVisits(ctx, plan, args.effectiveFrom));
    const reason = text(args.reason, "The reason", 300);
    const versions = await versionsOf(ctx, plan._id);
    const current = versionFor(versions, args.effectiveFrom) ?? versions[versions.length - 1]!;
    const cadence = (args.cadence ?? current.cadence) as Cadence;
    const problem = cadenceProblem(cadence);
    if (problem) throw userError(problem);
    // Work promised on a day the crew would no longer come would never be done, and nobody would be told.
    if (plan.contractId && plan.contractSiteKey) {
      const lost = neverDue(scopeAt(await activeVersions(ctx, plan.contractId), plan.contractSiteKey, args.effectiveFrom) ?? [], cadence);
      if (lost.length) throw userError(`The client's contract has work on days the crew would no longer come: ${lost.join(", ")}. Change the scope of work first.`);
    }
    if (args.arrivalMinute !== undefined && (!Number.isInteger(args.arrivalMinute) || args.arrivalMinute < 0 || args.arrivalMinute >= 24 * 60)) throw userError("Choose an arrival time in the day.");
    const priced = sameWork(args) ? null : await priceChoice(ctx, ctx.company, { key: args.serviceKey ?? current.serviceKey, input: args.quoteInput ?? current.quoteInput }, { schedule: pricingSchedule(cadence) }, null);
    const newCents = sameWork(args) ? current.visitPriceCents : priced && priced.quote.outcome !== "incomplete" && priced.quote.outcome !== "walkthrough" ? priced.quote.totalCents : null;
    if (newCents === null) throw userError("The new service can't be priced from its answers. Check them in Services.");
    const priceChanges = newCents !== current.visitPriceCents;
    const all = await ctx.db
      .query("recurringPlanVersions")
      .withIndex("by_plan_version", (q) => q.eq("planId", plan._id))
      .take(200);
    const version = Math.max(...all.map((row) => row.version)) + 1;
    const pending = priceChanges && !isOwner(ctx.role);
    const versionId = await ctx.db.insert("recurringPlanVersions", {
      companyId: ctx.companyId,
      planId: plan._id,
      version,
      effectiveFrom: args.effectiveFrom,
      cadence,
      ...(args.cadence === undefined ? { anchorDate: current.anchorDate ?? current.effectiveFrom } : {}),
      arrivalMinute: args.arrivalMinute ?? current.arrivalMinute,
      arrivalWindowMinutes: current.arrivalWindowMinutes,
      ...(priced
        ? { durationMinutes: Math.max(15, priced.quote.time.elapsedMinutes), crew: priced.quote.time.crewSize, serviceKey: priced.serviceKey, versionId: priced.versionId, quoteInput: priced.input }
        : { durationMinutes: current.durationMinutes, crew: current.crew, serviceKey: current.serviceKey, versionId: current.versionId, quoteInput: current.quoteInput }),
      visitPriceCents: newCents,
      ...(current.preferredCleanerId ? { preferredCleanerId: current.preferredCleanerId } : {}),
      reason,
      state: pending ? "pending" : "active",
      createdBy: ctx.member._id,
      createdAt: Date.now(),
    });
    if (pending) {
      const customer = await ctx.db.get(plan.customerId);
      const approvalId = await requestApproval(ctx, {
        companyId: ctx.companyId,
        action: "sales.discount_out_of_band",
        summary: `Change ${customer?.name ?? "a customer"}'s recurring price from ${formatCents(current.visitPriceCents)} to ${formatCents(newCents)} per visit from ${args.effectiveFrom}`,
        reason,
        decideBy: Date.now() + 3 * 86_400_000,
        authorizes: "Using the new price for visits on and after that date. Earlier visits, invoices and payments are unchanged.",
        ifWaiting: "Visits keep the current price.",
        proposal: { kind: "plan_change", planId: plan._id, version },
        about: { table: "customers", id: plan.customerId },
      });
      // Nothing has changed for the client yet, so nobody is told until the price is approved.
      await ctx.db.patch(versionId, { approvalId });
      await changed(ctx, plan._id);
      return { applied: false, waitingForApproval: true, replaced: 0, customerNotice: null };
    }
    const dates = await knownStarts(ctx, (await futureVisits(ctx, plan, args.effectiveFrom)).map(({ job }) => job));
    const replaced = await applyVersion(ctx, plan, args.effectiveFrom, version, reason);
    // A change to what is cleaned or its price alone, at the same times, is Sales' to agree with the client, not a schedule notice.
    const retimed = args.cadence !== undefined || args.arrivalMinute !== undefined;
    const customerNotice = retimed ? await tellClient(ctx, plan, { kind: "change", from: noon(args.effectiveFrom, plan.timezone), schedule: scheduleWords({ cadence, arrivalMinute: args.arrivalMinute ?? current.arrivalMinute, arrivalWindowMinutes: current.arrivalWindowMinutes }, args.effectiveFrom, plan.timezone), dates }, `version:${version}`, args.client, dates[0] ?? null) : null;
    return { applied: true, waitingForApproval: false, replaced, customerNotice };
  },
});

async function applyVersion(ctx: MutationCtx, plan: Doc<"recurringPlans">, effectiveFrom: string, version: number, reason: string) {
  const actor = { kind: "system" as const };
  const replaced = await replaceFrom(ctx, plan, effectiveFrom, `Plan changed: ${reason}`, actor);
  const applied = (await versionsOf(ctx, plan._id)).find((row) => row.version === version);
  if (applied) await moveSoldVisits(ctx, plan, applied, actor);
  await ctx.db.patch(plan._id, { currentVersion: version, updatedAt: Date.now() });
  await generateVisits(ctx, (await ctx.db.get(plan._id))!, actor);
  await changed(ctx, plan._id);
  await recordEvent(ctx, { companyId: plan.companyId, type: "recurring_plan.changed", actor, subject: { table: "recurringPlans", id: plan._id }, data: { version, effectiveFrom, replaced } });
  return replaced;
}

/** Carries out an approval of a price change to a plan. */
export async function afterPlanDecision(ctx: MutationCtx, approval: Doc<"approvals">, decision: "approved" | "changed" | "skipped") {
  const at = Date.now();
  if (approval.proposal?.kind !== "plan_change") return { ok: false, detail: "Not a plan change.", at };
  const plan = await ctx.db.get(approval.proposal.planId);
  if (!plan || plan.companyId !== approval.companyId) return { ok: false, detail: "The plan no longer exists.", at };
  const versionNumber = approval.proposal.version;
  const row = await ctx.db
    .query("recurringPlanVersions")
    .withIndex("by_plan_version", (q) => q.eq("planId", plan._id).eq("version", versionNumber))
    .unique();
  if (!row || row.state !== "pending") return { ok: false, detail: "This change was already decided.", at };
  if (decision !== "approved") {
    await ctx.db.patch(row._id, { state: "declined" });
    return { ok: true, detail: "The price change was declined. Visits keep the current price.", at };
  }
  if (row.effectiveFrom < todayIn(plan.timezone)) {
    await ctx.db.patch(row._id, { state: "declined" });
    return { ok: false, detail: "The change's start date has passed. Make the change again with a new date.", at };
  }
  // Visits follow the newest change, so one asked for before it can't take effect any more. It read as applied, and wasn't.
  if ((await versionsOf(ctx, plan._id)).some((other) => other.version > row.version)) {
    await ctx.db.patch(row._id, { state: "declined" });
    return { ok: false, detail: "The plan was changed after this was asked, so the new price wasn't applied. Make the change again if it is still wanted.", at };
  }
  const before = versionFor(await versionsOf(ctx, plan._id), row.effectiveFrom);
  const dates = await knownStarts(ctx, (await futureVisits(ctx, plan, row.effectiveFrom)).map(({ job }) => job));
  await ctx.db.patch(row._id, { state: "active" });
  const replaced = await applyVersion(ctx, plan, row.effectiveFrom, row.version, row.reason ?? "Approved price change");
  // The times may have changed with the price. Whoever approved it wasn't shown a message, so the company's own rule decides.
  const retimed = !before || JSON.stringify(before.cadence) !== JSON.stringify(row.cadence) || before.arrivalMinute !== row.arrivalMinute;
  const company = await ctx.db.get(plan.companyId);
  const told =
    retimed && company
      ? await tellPlanChanged(ctx, company, { customerId: plan.customerId, service: await serviceName(ctx, plan, row.effectiveFrom), change: { kind: "change", from: noon(row.effectiveFrom, plan.timezone), schedule: scheduleWords({ cadence: row.cadence as Cadence, arrivalMinute: row.arrivalMinute, arrivalWindowMinutes: row.arrivalWindowMinutes }, row.effectiveFrom, plan.timezone), dates }, timezone: plan.timezone, planRef: planRefOf(plan), revision: `version:${row.version}`, firstAt: dates[0] ?? null }, { actor: { kind: "system" } })
      : null;
  return { ok: true, detail: `The new price applies from ${row.effectiveFrom}; ${replaced} scheduled visit${replaced === 1 ? " was" : "s were"} made again at it.${retimed && !told ? " The client has not been told of the new times from here." : ""}`, at };
}

/** Nobody decided in time: the change was not made, and the plan stops saying it waits for the Owner. */
export async function afterPlanExpiry(ctx: MutationCtx, approval: Doc<"approvals">): Promise<void> {
  if (approval.proposal?.kind !== "plan_change") return;
  const { planId, version } = approval.proposal;
  const row = await ctx.db
    .query("recurringPlanVersions")
    .withIndex("by_plan_version", (q) => q.eq("planId", planId).eq("version", version))
    .unique();
  if (row?.state === "pending" && row.approvalId === approval._id) await ctx.db.patch(row._id, { state: "declined" });
}

/** Ends the plan after a date. Visits after it are cancelled; nothing already done or invoiced changes. */
export const end = companyMutation({
  args: { planId: v.id("recurringPlans"), lastDate: v.string(), reason: v.string(), prepared: preparedValidator, client: v.optional(choiceValidator) },
  handler: async (ctx, args) => {
    const plan = await owned(ctx, args.planId);
    if (plan.status === "ended") return { cancelled: 0, customerNotice: null };
    if (!isDate(args.lastDate)) throw userError("Choose the last date of service.");
    if (args.prepared) same(plan, args.prepared, (await futureVisits(ctx, plan, addDays(args.lastDate, 1))).filter((row) => row.visit.date > args.lastDate));
    const reason = text(args.reason, "The reason", 300);
    let cancelled = 0;
    const displaced: Displaced[] = [];
    const dates: number[] = [];
    const after = args.lastDate < todayIn(plan.timezone) ? todayIn(plan.timezone) : args.lastDate;
    for (const row of await futureVisits(ctx, plan, after)) {
      if (row.visit.date <= args.lastDate) continue;
      await cancelVisitJob(ctx, row.job, `Plan ended: ${reason}`, byMember(ctx), displaced);
      dates.push(await knownStart(ctx, row.job));
      await ctx.db.patch(row.visit._id, { state: "cancelled", exception: "Plan ended", updatedAt: Date.now() });
      cancelled += 1;
    }
    // Dates that had no visit have nothing left to agree.
    const undecided = await ctx.db
      .query("planVisits")
      .withIndex("by_plan_date", (q) => q.eq("planId", plan._id).gt("date", args.lastDate))
      .take(200);
    for (const visit of undecided) if (visit.state === "exception") await closeDateTask(ctx, visit, `Plan ended: ${reason}`, byMember(ctx), "cancelled");
    const ended = args.lastDate <= todayIn(plan.timezone);
    await ctx.db.patch(plan._id, { endDate: args.lastDate, ...(ended ? { status: "ended" as const, endedReason: reason } : {}), updatedAt: Date.now() });
    await changed(ctx, plan._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recurring_plan.ended", actor: byMember(ctx), subject: { table: "recurringPlans", id: plan._id }, data: { lastDate: args.lastDate, cancelled } });
    await refreshClient(ctx, plan.customerId);
    await tellCrewTogether(ctx, ctx.companyId, displaced, byMember(ctx));
    const customerNotice = await tellClient(ctx, plan, { kind: "end", from: noon(addDays(args.lastDate, 1), plan.timezone), lastDay: noon(args.lastDate, plan.timezone), dates }, `end:${plan.updatedAt}`, args.client, dates[0] ?? null);
    return { cancelled, customerNotice, effect: "Completed visits, issued invoices, deposits and payments are unchanged. Anything still owed stays on its invoice." };
  },
});

/** Records a note on one visit's override, for a changed scope or extras handled on the visit in Dispatch. */
export const noteVisit = companyMutation({
  args: { visitId: v.id("planVisits"), note: v.string() },
  handler: async (ctx, args) => {
    const { visit } = await visitOf(ctx, args.visitId);
    await ctx.db.patch(visit._id, { override: { ...visit.override, note: optionalText(args.note, "Note", 500) }, updatedAt: Date.now() });
    return null;
  },
});

const SWEEP_PAGE = 100;

/** Monthly invoices look back two finished months, so a plan that ended longer ago has nothing left to draft. */
const LAST_BILLS_MS = 100 * 24 * 60 * 60 * 1000;

/**
 * The sweep: makes visits to each active plan's horizon, ends plans past their last date, and drafts
 * monthly invoices. Every active plan of every company is reached: it reads a bounded page, hands each
 * plan to its own step, and schedules itself for the next page until none are left. Only plans last
 * changed before the sweep began are read, so a plan this sweep already touched is never read twice.
 *
 * Paused plans and plans that ended lately follow, for their monthly invoices only: the visits done before a client
 * paused or left are still billed once that month is over.
 */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), before: v.optional(v.number()), pageSize: v.optional(v.number()), status: v.optional(v.union(v.literal("active"), v.literal("paused"), v.literal("ended"))) },
  handler: async (ctx, args) => {
    const before = args.before ?? Date.now();
    const status = args.status ?? "active";
    const numItems = Math.min(Math.max(Math.round(args.pageSize ?? SWEEP_PAGE), 1), SWEEP_PAGE);
    const page = await ctx.db
      .query("recurringPlans")
      .withIndex("by_status", (q) => q.eq("status", status).gte("updatedAt", status === "ended" ? before - LAST_BILLS_MS : 0).lte("updatedAt", before))
      .paginate({ numItems, cursor: args.cursor ?? null });
    for (const plan of page.page) {
      if (status !== "active") {
        if (plan.billing === "monthly_consolidated") await ctx.scheduler.runAfter(0, internal.plans.generateOne, { planId: plan._id });
        continue;
      }
      if (plan.endDate && plan.endDate < todayIn(plan.timezone)) {
        await ctx.db.patch(plan._id, { status: "ended", endedReason: "Reached its last date", updatedAt: Date.now() });
        await markSales(ctx, plan);
        await refreshClient(ctx, plan.customerId);
        continue;
      }
      // Each plan in its own step, so one plan's problem never stops the others.
      await ctx.scheduler.runAfter(0, internal.plans.generateOne, { planId: plan._id });
    }
    const next = !page.isDone ? { cursor: page.continueCursor, status } : status === "active" ? { status: "paused" as const } : status === "paused" ? { status: "ended" as const } : null;
    if (next) await ctx.scheduler.runAfter(0, internal.plans.sweep, { ...next, before, ...(args.pageSize ? { pageSize: args.pageSize } : {}) });
    return { plans: page.page.length, more: !page.isDone };
  },
});

export const generateOne = internalMutation({
  args: { planId: v.id("recurringPlans") },
  handler: async (ctx, args) => {
    const plan = await ctx.db.get(args.planId);
    if (!plan) return null;
    // A company being deleted makes no new visits or invoices (convex/companyDeletion.ts).
    const company = await ctx.db.get(plan.companyId);
    if (!company || company.closingAt !== undefined || company.deletedAt !== undefined) return null;
    await generateVisits(ctx, plan, { kind: "system" });
    await draftMonthlyInvoice(ctx, (await ctx.db.get(plan._id))!);
    return null;
  },
});

export { cadenceRate };
