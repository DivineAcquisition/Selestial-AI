/**
 * Service plans: a client's recurring service or standing arrangement (lib/clients/plans.ts has the
 * rules). Everyone reads them. Owners and Managers set them up and change them, because a plan books and
 * cancels visits on its own.
 *
 * A plan's price is worked out by the pricing engine from the service's live version, the property's own
 * approved price if it has one, and the plan's schedule. It is not typed here: changing what a client pays
 * is Services' job (a property price the Owner approves), not a plan's.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { addDays } from "./lib/agreements/store";
import { companyQuery, managerMutation, managerQuery, ownerMutation, type MemberAccess } from "./lib/builders";
import { refreshClient } from "./lib/clients/directory";
import { joinPause } from "./lib/clients/pauses";
import { bookAhead, endedNow, HORIZON_DAYS, instantOn, pausedNow, priceOn, seriesDays, upcomingPlanVisits } from "./lib/clients/plans";
import { visitSummary } from "./lib/clients/signals";
import { crewAffected, tellCrewTogether, type Displaced } from "./lib/dispatch/displaced";
import { userError } from "./lib/errors";
import { windowWords } from "./lib/notices/facts";
import { choiceValidator, knownStart, knownStarts, previewPlanNotice, resultOf, tellPlanChanged, type Choice, type PlanChange } from "./lib/notices/visitChange";
import { byMember, recordEvent } from "./lib/events";
import { cancelVisit, moveSold, soldAlready } from "./lib/jobs/visits";
import { isManager } from "./lib/roles";
import { dayOfMonth } from "./lib/booking/repeat";
import { liveInvoiceForJob, paidByFee } from "./lib/finance/ledger";
import { collectSoon } from "./lib/finance/savedCard";
import { billMonth } from "./lib/finance/planBilling";
import { quote, scheduleFacts, type QuoteInput } from "./lib/services/engine";
import { scheduleLabel } from "./lib/services/words";
import { dayOf, engineInput, priceInForce } from "./lib/services/propertyPrices";
import { quoteInputValidator } from "./lib/services/schema";
import { scheduleValidator, type Schedule } from "./lib/services/spec";
import { publishedSpec } from "./lib/services/store";
import { optionalText } from "./lib/text";
import { markService } from "./lib/recurring/project";

type Ctx = QueryCtx & MemberAccess;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const STALE = "This plan changed after you opened it. Reload to see the latest, then make your change again.";

/** The price, time and crew of a plan's visits, from the engine. Refused when the job cannot be priced firmly. */
export async function pricePlan(ctx: Ctx, input: { propertyId: Id<"properties">; serviceId: Id<"services">; cadence: Schedule | null; quoteInput: QuoteInput; startsOn: string }) {
  const property = await owned(ctx, input.propertyId);
  const service = await owned(ctx, input.serviceId);
  const live = await publishedSpec(ctx, service);
  if (!live || service.status !== "active") throw userError("Choose a live service from Services.");
  const own = await priceInForce(ctx, ctx.companyId, property._id, service._id, input.startsOn);
  const base: QuoteInput = { ...input.quoteInput, ...(input.cadence ? { schedule: input.cadence } : {}), ...(own ? { propertyPrice: engineInput(own) } : {}) };
  delete base.dayFullnessPercent;
  const regular = quote(live.spec, { ...base, firstVisit: false });
  const first = quote(live.spec, { ...base, firstVisit: true });
  if (regular.outcome === "incomplete") throw userError(`The price needs: ${regular.missing.join(", ")}.`);
  if (regular.outcome === "walkthrough" || regular.totalCents === null) throw userError("This job needs a walkthrough before it has a price. Book the walkthrough first, or give the property its own price in Services.");
  // A package's total is a month's fee, never one visit's price: a visit carries its yearly average part of it.
  const pricing = live.spec.pricing;
  const monthlyCents = pricing.method === "recurring_package" ? regular.totalCents : null;
  if (pricing.method === "recurring_package" && input.cadence && (pricing.basis !== "schedule" || pricing.schedule !== input.cadence)) throw userError(pricing.basis === "schedule" ? `This package is for visits ${scheduleLabel(pricing.schedule).toLowerCase()}. Choose that schedule.` : "This package includes a number of visits a month without set days. Book its visits one by one, or publish it with a schedule.");
  const perVisitCents = monthlyCents === null ? regular.totalCents : Math.round((monthlyCents * 12) / scheduleFacts((pricing as { schedule: Schedule }).schedule).visitsPerYear);
  const firstDiffers = monthlyCents === null && (first.totalCents !== regular.totalCents || first.time.elapsedMinutes !== regular.time.elapsedMinutes);
  return {
    property,
    service,
    version: live.version,
    perVisitCents,
    monthlyCents,
    durationMinutes: Math.max(15, regular.time.elapsedMinutes),
    crewSize: regular.time.crewSize,
    estimate: regular.outcome === "estimate",
    lines: regular.lines.map((l) => ({ label: l.label, amountCents: l.amountCents })),
    firstVisit: firstDiffers ? { priceCents: first.totalCents, durationMinutes: Math.max(15, first.time.elapsedMinutes) } : null,
    propertyPrice: own ? own.baseCents : null,
  };
}

const planInput = {
  propertyId: v.id("properties"),
  serviceId: v.id("services"),
  kind: v.union(v.literal("recurring"), v.literal("standing")),
  cadence: v.union(scheduleValidator, v.null()),
  startsOn: v.string(),
  quoteInput: quoteInputValidator,
};

/** What a plan would cost and take, before it is set up. */
export const preview = companyQuery({
  args: planInput,
  handler: async (ctx, args) => {
    const priced = await pricePlan(ctx, { ...args, cadence: args.kind === "recurring" ? args.cadence : null, quoteInput: args.quoteInput as QuoteInput });
    const days = args.kind === "recurring" && args.cadence ? seriesDays({ cadence: args.cadence, startsOn: args.startsOn, skipped: [], state: "active" }, args.startsOn, addDays(args.startsOn, 90)).slice(0, 6) : [];
    return { perVisitCents: priced.perVisitCents, monthlyCents: priced.monthlyCents, durationMinutes: priced.durationMinutes, crewSize: priced.crewSize, estimate: priced.estimate, lines: priced.lines, firstVisit: priced.firstVisit, propertyPrice: priced.propertyPrice, version: priced.version, firstDays: days };
  },
});

/** A client's plans, with what each promises and what comes next. */
export const forClient = companyQuery({
  args: { customerId: v.id("customers") },
  handler: async (ctx, args) => {
    const customer = await owned(ctx, args.customerId);
    const plans = await ctx.db
      .query("servicePlans")
      .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
      .take(100);
    const out = [];
    for (const plan of plans.sort((a, b) => Number(a.state === "ended") - Number(b.state === "ended") || b.createdAt - a.createdAt)) {
      const service = await ctx.db.get(plan.serviceId);
      const property = await ctx.db.get(plan.propertyId);
      const agreement = plan.agreementId ? await ctx.db.get(plan.agreementId) : null;
      const visits = await upcomingPlanVisits(ctx, plan, dayOf(Date.now(), ctx.company.timezone));
      const next = visits[0] ?? null;
      out.push({
        id: plan._id,
        kind: plan.kind,
        state: plan.state,
        cadence: plan.cadence,
        service: service?.name ?? "A service",
        serviceId: plan.serviceId,
        property: property ? property.label?.trim() || property.address.line1 : "A property",
        propertyId: plan.propertyId,
        startsOn: plan.startsOn,
        startTime: plan.startTime,
        durationMinutes: plan.durationMinutes,
        arrivalWindowMinutes: plan.arrivalWindowMinutes,
        crewSize: plan.crewSize,
        priceCents: plan.priceCents,
        firstVisit: plan.firstVisit,
        scopeNote: plan.scopeNote,
        billing: plan.billing ? { kind: plan.billing.kind, cents: plan.billing.cents, collect: plan.billing.collect, nextOn: plan.billing.nextOn ?? null, words: plan.billing.words ?? null, online: plan.billing.sessionId !== undefined } : null,
        agreement: agreement && agreement.companyId === ctx.companyId ? { id: agreement._id, title: agreement.title, workflow: agreement.workflow } : null,
        bookedThrough: plan.bookedThrough ?? null,
        pausedFrom: plan.pausedFrom ?? null,
        pausedUntil: plan.pausedUntil ?? null,
        endsOn: plan.endsOn ?? null,
        skipped: plan.skipped,
        next: next ? await visitSummary(ctx, ctx.company, next, () => (property ? property.label?.trim() || property.address.line1 : "")) : null,
        booked: visits.length,
        revision: plan.revision,
        createdAt: plan.createdAt,
      });
    }
    return { plans: out, canChange: isManager(ctx.role), horizonDays: HORIZON_DAYS };
  },
});

function checkDay(day: string, label: string) {
  if (!DATE.test(day)) throw userError(`${label} must be a calendar day.`);
}

/** Sets up a plan. Started at once, a recurring plan books its visits through the horizon. */
export const create = managerMutation({
  fullPlan: true,
  args: { ...planInput, customerId: v.id("customers"), startTime: v.string(), arrivalWindowMinutes: v.number(), scopeNote: v.optional(v.string()), agreementId: v.optional(v.id("agreements")), start: v.boolean() },
  handler: async (ctx, args) => makePlan(ctx, args),
});

type NewPlan = { propertyId: Id<"properties">; serviceId: Id<"services">; kind: "recurring" | "standing"; cadence: Schedule | null; startsOn: string; quoteInput: unknown; customerId: Id<"customers">; startTime: string; arrivalWindowMinutes: number; scopeNote?: string; agreementId?: Id<"agreements">; start: boolean; /** Chosen while setting it up in Recurring. A saved card never is: only the client can allow that. */ collect?: "link" | "draft"; preferredCleanerIds?: Id<"cleaners">[] };

/** Makes the plan, whoever asks: the form in Clients, or a draft somebody reviewed in Recurring (convex/recurringEnroll.ts). */
export async function makePlan(ctx: MutationCtx & MemberAccess, args: NewPlan): Promise<{ planId: Id<"servicePlans">; booked: number; problems: string[] }> {
    const customer = await owned(ctx, args.customerId);
    const property = await owned(ctx, args.propertyId);
    if (property.customerId !== customer._id) throw userError("That property belongs to a different client.");
    if (property.status !== "active") throw userError("That property is archived.");
    if (customer.status !== "active") throw userError("Restore the client first.");
    checkDay(args.startsOn, "The first day");
    if (args.startsOn < dayOf(Date.now(), ctx.company.timezone)) throw userError("The first day cannot be in the past.");
    if (!TIME.test(args.startTime)) throw userError("The start time must be a time of day.");
    if (!Number.isInteger(args.arrivalWindowMinutes) || args.arrivalWindowMinutes < 0 || args.arrivalWindowMinutes > 720) throw userError("The arrival window must be from 0 to 720 minutes.");
    if (args.kind === "recurring" && !args.cadence) throw userError("Choose how often.");
    if (args.agreementId) {
      const agreement = await owned(ctx, args.agreementId);
      if (agreement.category !== "customer") throw userError("Link a customer agreement.");
    }
    const priced = await pricePlan(ctx, { ...args, cadence: args.kind === "recurring" ? args.cadence : null, quoteInput: args.quoteInput as QuoteInput });
    const now = Date.now();
    const planId = await ctx.db.insert("servicePlans", {
      companyId: ctx.companyId,
      customerId: customer._id,
      propertyId: property._id,
      serviceId: priced.service._id,
      kind: args.kind,
      state: args.start ? "active" : "setup",
      cadence: args.kind === "recurring" ? args.cadence : null,
      startsOn: args.startsOn,
      startTime: args.startTime,
      durationMinutes: priced.durationMinutes,
      arrivalWindowMinutes: args.arrivalWindowMinutes,
      crewSize: priced.crewSize,
      quoteInput: JSON.stringify(args.quoteInput),
      priceCents: priced.perVisitCents,
      firstVisit: priced.firstVisit ? { priceCents: priced.firstVisit.priceCents, durationMinutes: priced.firstVisit.durationMinutes, note: "" } : null,
      scopeNote: optionalText(args.scopeNote, "Notes for the crew", 1000) ?? "",
      preferredCleanerIds: args.preferredCleanerIds ?? [],
      ...(args.agreementId ? { agreementId: args.agreementId } : {}),
      // A month's fee is drafted for the Owner on the plan's own date each month. Its visits are never invoiced one by one.
      ...(priced.monthlyCents !== null && args.kind === "recurring" ? { billing: { kind: "monthly" as const, cents: priced.monthlyCents, collect: args.collect ?? ("draft" as const), nextOn: args.startsOn, anchorDay: dayOfMonth(args.startsOn) } } : args.collect === "link" && args.kind === "recurring" && priced.perVisitCents !== null ? { billing: { kind: "per_visit" as const, cents: priced.perVisitCents, collect: "link" as const } } : {}),
      skipped: [],
      revision: 1,
      createdBy: byMember(ctx),
      createdAt: now,
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.kind === "standing" ? "plan.standing_set_up" : args.start ? "plan.started" : "plan.set_up", actor: byMember(ctx), subject: { table: "customers", id: customer._id }, data: { planId, service: priced.service.name, cadence: args.cadence ?? "none" } });
    const result = args.start ? await bookAhead(ctx, (await ctx.db.get(planId))!, byMember(ctx)) : { booked: 0, problems: [] };
    await refreshClient(ctx, customer._id);
    await markService(ctx, { _id: planId, companyId: ctx.companyId });
    return { planId, ...result };
}

async function ownedPlan(ctx: Ctx, planId: Id<"servicePlans">, expectedRevision: number) {
  const plan = await owned(ctx, planId);
  if (plan.revision !== expectedRevision) throw userError(STALE);
  return plan;
}

/** Starts a plan that was set up. */
export const start = managerMutation({
  fullPlan: true,
  args: { planId: v.id("servicePlans"), expectedRevision: v.number() },
  handler: async (ctx, args) => {
    const plan = await ownedPlan(ctx, args.planId, args.expectedRevision);
    if (plan.state !== "setup") throw userError("Only a plan being set up can be started.");
    const today = dayOf(Date.now(), ctx.company.timezone);
    const startsOn = plan.startsOn < today ? today : plan.startsOn;
    // A month's fee runs from the day the service does. The dates that passed while it was set up were never billed, and
    // the next one was up to a month away: the visits until then belonged to no month and could not be invoiced either.
    const billing = plan.billing?.kind === "monthly" ? { billing: { ...plan.billing, nextOn: startsOn, anchorDay: dayOfMonth(startsOn) } } : {};
    await ctx.db.patch(plan._id, { state: "active", startsOn, ...billing, revision: plan.revision + 1, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "plan.started", actor: byMember(ctx), subject: { table: "customers", id: plan.customerId }, data: { planId: plan._id } });
    await markService(ctx, plan);
    return bookAhead(ctx, (await ctx.db.get(plan._id))!, byMember(ctx));
  },
});

/** The visits a pause, an end or a series change from a day would cancel. Shown before anything is changed. */
export const affected = managerQuery({
  args: { planId: v.id("servicePlans"), from: v.string(), until: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const plan = await owned(ctx, args.planId);
    checkDay(args.from, "The day");
    const property = await ctx.db.get(plan.propertyId);
    const visits = (await upcomingPlanVisits(ctx, plan, args.from)).filter((job) => !args.until || (job.planDate ?? "") < args.until);
    const out = await Promise.all(visits.map((job) => visitSummary(ctx, ctx.company, job, () => property?.label?.trim() || property?.address.line1 || "")));
    return { visits: out, revision: plan.revision };
  },
});

/** Cancels exactly the visits the person was shown, but the ones to keep. If the plan's visits changed since, nothing is changed. */
async function cancelShown(ctx: MutationCtx & MemberAccess, plan: Doc<"servicePlans">, from: string, until: string | undefined, shown: Id<"jobs">[], reason: string, skipped: boolean, keep: readonly Id<"jobs">[] = []) {
  const visits = (await upcomingPlanVisits(ctx, plan, from)).filter((job) => !until || (job.planDate ?? "") < until);
  const now = visits.map((j) => j._id as string).sort().join(",");
  if (now !== [...shown].map(String).sort().join(",")) throw userError("The plan's booked visits changed after you looked. Review the visits again before changing the plan.");
  const ending = visits.filter((job) => !keep.includes(job._id));
  // Each cleaner hears of all of it once, not once for every visit.
  const displaced: Displaced[] = [];
  for (const job of ending) await cancelVisit(ctx, job, reason, byMember(ctx), skipped, displaced);
  await tellCrewTogether(ctx, ctx.companyId, displaced, byMember(ctx));
  return ending;
}

/** The start of a plan's day on the company's clock. */
const at = (day: string, time: string, ctx: Pick<MemberAccess, "company">) => instantOn(day, time, ctx.company.timezone);
const planRefOf = (plan: Pick<Doc<"servicePlans">, "_id">) => `servicePlans:${plan._id}`;

/** How a series reads to its client: "every 2 weeks, between 9 and 10 AM". */
function scheduleWords(ctx: Pick<MemberAccess, "company">, terms: { cadence: Schedule | null; startTime: string; arrivalWindowMinutes: number }, day: string): string {
  const time = windowWords({ startsAt: at(day, terms.startTime, ctx), arrivalWindowMinutes: terms.arrivalWindowMinutes }, ctx.company.timezone);
  return `${terms.cadence ? `${scheduleLabel(terms.cadence).toLowerCase()}, ` : ""}${time}`;
}

/** Tells the client once about a change to their plan, as the person making it chose. */
async function tellClient(ctx: MutationCtx & MemberAccess, plan: Doc<"servicePlans">, change: PlanChange, choice: Choice | undefined, firstAt: number | null) {
  const service = await ctx.db.get(plan.serviceId);
  const customer = await ctx.db.get(plan.customerId);
  const told = await tellPlanChanged(ctx, ctx.company, { customerId: plan.customerId, service: service?.name ?? "Your service", change, timezone: ctx.company.timezone, planRef: planRefOf(plan), revision: `${change.kind}:${plan.revision + 1}`, firstAt }, { actor: byMember(ctx), member: ctx.member, choice });
  return resultOf(told, customer?.name ?? "The client");
}

/** The first visit once the plan resumes: one still booked, or the first day booking again gives it. Days the pause took stay off. */
async function firstAfterResume(ctx: QueryCtx & Pick<MemberAccess, "company">, plan: Doc<"servicePlans">): Promise<number | null> {
  const today = dayOf(Date.now(), ctx.company.timezone);
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_plan", (q) => q.eq("companyId", plan.companyId).eq("planId", plan._id))
    .take(400);
  const taken = new Set(jobs.filter((job) => job.status !== "cancelled" || job.skipped).map((job) => job.planDate));
  const day = seriesDays({ ...plan, state: "active", pausedFrom: undefined, pausedUntil: undefined }, today, addDays(today, HORIZON_DAYS)).find((one) => !taken.has(one));
  const booked = (await upcomingPlanVisits(ctx, plan, today))[0]?.startsAt;
  const starts = [...(booked === undefined ? [] : [booked]), ...(day ? [at(day, plan.startTime, ctx)] : [])];
  return starts.length ? Math.min(...starts) : null;
}

const changeKind = v.union(v.literal("skip"), v.literal("pause"), v.literal("resume"), v.literal("end"), v.literal("change"));

/**
 * Who a change to the plan would tell, before it is made: the client's message exactly as it would read, and every cleaner
 * who would lose a visit, with the dates.
 */
export const changeNotice = managerQuery({
  args: { planId: v.id("servicePlans"), kind: changeKind, from: v.string(), until: v.optional(v.string()), jobId: v.optional(v.id("jobs")), cadence: v.optional(scheduleValidator), startTime: v.optional(v.string()), arrivalWindowMinutes: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const plan = await owned(ctx, args.planId);
    checkDay(args.from, "The day");
    if (args.until) checkDay(args.until, "The day it resumes");
    const service = await ctx.db.get(plan.serviceId);
    const jobs = args.kind === "resume" ? [] : args.kind === "skip" ? (await upcomingPlanVisits(ctx, plan, "0000-00-00")).filter((job) => job._id === args.jobId) : (await upcomingPlanVisits(ctx, plan, args.from)).filter((job) => !args.until || (job.planDate ?? "") < args.until);
    const dates = await knownStarts(ctx, jobs);
    const terms = { cadence: args.cadence ?? plan.cadence, startTime: args.startTime && TIME.test(args.startTime) ? args.startTime : plan.startTime, arrivalWindowMinutes: args.arrivalWindowMinutes ?? plan.arrivalWindowMinutes };
    const change: PlanChange | null =
      args.kind === "skip" ? (dates.length ? { kind: "skip", date: dates[0] } : null)
      : args.kind === "pause" ? { kind: "pause", from: at(args.from, plan.startTime, ctx), until: args.until ? at(args.until, plan.startTime, ctx) : null, dates }
      : args.kind === "resume" ? { kind: "resume", from: (await firstAfterResume(ctx, plan)) ?? Date.now(), again: null }
      : args.kind === "end" ? { kind: "end", from: at(args.from, plan.startTime, ctx), lastDay: null, dates }
      : { kind: "change", from: at(args.from, terms.startTime, ctx), schedule: scheduleWords(ctx, terms, args.from), dates };
    const crew = await crewAffected(ctx, ctx.company, jobs);
    if (!change) return { client: { ready: false, words: "That visit is no longer booked.", channel: null, message: null }, crew };
    return { client: await previewPlanNotice(ctx, ctx.company, { customerId: plan.customerId, service: service?.name ?? "Your service", change, timezone: ctx.company.timezone, planRef: planRefOf(plan) }, byMember(ctx)), crew };
  },
});

/** "This visit only": skips one of the plan's visits. The day is never booked again. */
export const skipVisit = managerMutation({
  fullPlan: true,
  args: { planId: v.id("servicePlans"), expectedRevision: v.number(), jobId: v.id("jobs"), reason: v.optional(v.string()), client: v.optional(choiceValidator) },
  handler: async (ctx, args) => {
    const plan = await ownedPlan(ctx, args.planId, args.expectedRevision);
    const job = await owned(ctx, args.jobId);
    if (job.planId !== plan._id || !job.planDate) throw userError("That visit is not part of this plan.");
    if (job.status !== "scheduled") throw userError("Only a visit that has not started can be skipped.");
    await cancelVisit(ctx, job, optionalText(args.reason, "The reason", 300) ?? "Skipped (this visit only).", byMember(ctx), true);
    await ctx.db.patch(plan._id, { skipped: [...new Set([...plan.skipped, job.planDate])].sort(), revision: plan.revision + 1, updatedAt: Date.now() });
    await markService(ctx, plan);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "plan.visit_skipped", actor: byMember(ctx), subject: { table: "customers", id: plan.customerId }, data: { planId: plan._id, day: job.planDate } });
    return { customerNotice: await tellClient(ctx, plan, { kind: "skip", date: await knownStart(ctx, job) }, args.client, job.startsAt) };
  },
});

/** Pauses a plan from a day, until a day or until resumed. The visits in the pause are cancelled, as shown. */
export const pause = managerMutation({
  fullPlan: true,
  args: { planId: v.id("servicePlans"), expectedRevision: v.number(), from: v.string(), until: v.optional(v.string()), shown: v.array(v.id("jobs")), reason: v.optional(v.string()), client: v.optional(choiceValidator) },
  handler: async (ctx, args) => {
    const plan = await ownedPlan(ctx, args.planId, args.expectedRevision);
    if (plan.kind !== "recurring" || plan.state !== "active") throw userError("Only a running recurring plan can be paused.");
    checkDay(args.from, "The first day of the pause");
    if (args.until) {
      checkDay(args.until, "The day it resumes");
      if (args.until <= args.from) throw userError("It must resume after the pause starts.");
    }
    const joined = joinPause(plan.pausedFrom ? { from: plan.pausedFrom, until: plan.pausedUntil } : null, { from: args.from, until: args.until }, dayOf(Date.now(), ctx.company.timezone));
    if ("refused" in joined) throw userError(joined.refused);
    const gone = await cancelShown(ctx, plan, args.from, args.until, args.shown, optionalText(args.reason, "The reason", 300) ?? "The plan is paused.", true);
    const cancelled = gone.length;
    await ctx.db.patch(plan._id, { ...pausedNow(plan, joined.pause), revision: plan.revision + 1, updatedAt: Date.now() });
    await markService(ctx, plan);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "plan.paused", actor: byMember(ctx), subject: { table: "customers", id: plan.customerId }, data: { planId: plan._id, from: args.from, until: args.until ?? "until resumed", cancelled } });
    await refreshClient(ctx, plan.customerId);
    return { cancelled, customerNotice: await tellClient(ctx, plan, { kind: "pause", from: at(args.from, plan.startTime, ctx), until: args.until ? at(args.until, plan.startTime, ctx) : null, dates: await knownStarts(ctx, gone) }, args.client, gone[0]?.startsAt ?? null) };
  },
});

/** Resumes a paused plan from today, and books ahead again. */
export const resume = managerMutation({
  fullPlan: true,
  args: { planId: v.id("servicePlans"), expectedRevision: v.number(), client: v.optional(choiceValidator) },
  handler: async (ctx, args) => {
    const plan = await ownedPlan(ctx, args.planId, args.expectedRevision);
    if (plan.state !== "paused" && !plan.pausedFrom) throw userError("This plan is not paused.");
    // Booking starts again from today. Days the pause cancelled keep their skipped visits, so they are not booked again.
    await ctx.db.patch(plan._id, { state: "active", pausedFrom: undefined, pausedUntil: undefined, bookedThrough: undefined, revision: plan.revision + 1, updatedAt: Date.now() });
    await markService(ctx, plan);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "plan.resumed", actor: byMember(ctx), subject: { table: "customers", id: plan.customerId }, data: { planId: plan._id } });
    const result = await bookAhead(ctx, (await ctx.db.get(plan._id))!, byMember(ctx));
    const next = (await upcomingPlanVisits(ctx, (await ctx.db.get(plan._id))!, dayOf(Date.now(), ctx.company.timezone)))[0];
    return { ...result, customerNotice: await tellClient(ctx, plan, { kind: "resume", from: next?.startsAt ?? Date.now(), again: null }, args.client, next?.startsAt ?? null) };
  },
});

/** Ends a plan from a day. The visits from then on are cancelled, as shown. History is kept. */
export const end = managerMutation({
  fullPlan: true,
  args: { planId: v.id("servicePlans"), expectedRevision: v.number(), from: v.string(), shown: v.array(v.id("jobs")), reason: v.string(), client: v.optional(choiceValidator) },
  handler: async (ctx, args) => {
    const plan = await ownedPlan(ctx, args.planId, args.expectedRevision);
    if (plan.state === "ended") throw userError("This plan has already ended.");
    if (plan.endsOn && plan.endsOn <= args.from) throw userError(`This plan already ends on ${plan.endsOn}.`);
    checkDay(args.from, "The day it ends");
    const reason = optionalText(args.reason, "The reason", 300);
    if (!reason) throw userError("Say why the plan ends.");
    const gone = await cancelShown(ctx, plan, args.from, undefined, args.shown, `The plan ended: ${reason}`, false);
    const cancelled = gone.length;
    await ctx.db.patch(plan._id, { state: endedNow(plan, args.from, dayOf(Date.now(), ctx.company.timezone)), endsOn: args.from, revision: plan.revision + 1, updatedAt: Date.now() });
    await markService(ctx, plan);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "plan.ended", actor: byMember(ctx), subject: { table: "customers", id: plan.customerId }, data: { planId: plan._id, from: args.from, cancelled, reason } });
    await refreshClient(ctx, plan.customerId);
    return { cancelled, customerNotice: await tellClient(ctx, plan, { kind: "end", from: at(args.from, plan.startTime, ctx), lastDay: null, dates: await knownStarts(ctx, gone) }, args.client, gone[0]?.startsAt ?? null) };
  },
});

/**
 * "This and future visits": changes the series from a day. Visits from then on that have not started
 * are cancelled, as shown, and the series is booked again with the new time, cadence or arrival window.
 * One already sold to the client (the first visit they paid for online) keeps its price, its invoice and its booking,
 * and moves with the series. The price is not changed here.
 */
export const changeSeries = managerMutation({
  fullPlan: true,
  args: { planId: v.id("servicePlans"), expectedRevision: v.number(), from: v.string(), shown: v.array(v.id("jobs")), cadence: v.optional(scheduleValidator), startTime: v.optional(v.string()), arrivalWindowMinutes: v.optional(v.number()), scopeNote: v.optional(v.string()), client: v.optional(choiceValidator) },
  handler: async (ctx, args) => {
    const plan = await ownedPlan(ctx, args.planId, args.expectedRevision);
    if (plan.kind !== "recurring" || plan.state !== "active") throw userError("Only a running recurring plan's series can be changed.");
    checkDay(args.from, "The first day of the change");
    if (args.from < dayOf(Date.now(), ctx.company.timezone)) throw userError("A change cannot start in the past.");
    if (args.startTime !== undefined && !TIME.test(args.startTime)) throw userError("The start time must be a time of day.");
    if (args.arrivalWindowMinutes !== undefined && (!Number.isInteger(args.arrivalWindowMinutes) || args.arrivalWindowMinutes < 0 || args.arrivalWindowMinutes > 720)) throw userError("The arrival window must be from 0 to 720 minutes.");
    const sold: Doc<"jobs">[] = [];
    for (const job of await upcomingPlanVisits(ctx, plan, args.from)) if (await soldAlready(ctx, job)) sold.push(job);
    const gone = await cancelShown(ctx, plan, args.from, undefined, args.shown, "Replaced by a change to the plan's series.", false, sold.map((job) => job._id));
    const cancelled = gone.length;
    // Only a new cadence starts the series again from the day of the change. A new time, window or note keeps the
    // series on its own days (platform review P3-008: Calendar's "whole series" passes today, and a Tuesday client
    // became a Monday client). Either way the days a client skipped or cancelled stay skipped: a new cadence that
    // landed on a day the client had cancelled sent a crew there.
    const restarts = args.cadence !== undefined && args.cadence !== plan.cadence;
    await ctx.db.patch(plan._id, {
      ...(args.cadence ? { cadence: args.cadence } : {}),
      ...(args.startTime ? { startTime: args.startTime } : {}),
      ...(args.arrivalWindowMinutes !== undefined ? { arrivalWindowMinutes: args.arrivalWindowMinutes } : {}),
      ...(args.scopeNote !== undefined ? { scopeNote: optionalText(args.scopeNote, "Notes for the crew", 1000) ?? "" } : {}),
      // Days before the change keep their bookings.
      ...(restarts ? { startsOn: args.from } : {}),
      bookedThrough: addDays(args.from, -1),
      revision: plan.revision + 1,
      updatedAt: Date.now(),
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "plan.series_changed", actor: byMember(ctx), subject: { table: "customers", id: plan.customerId }, data: { planId: plan._id, from: args.from, cancelled } });
    const changed = (await ctx.db.get(plan._id))!;
    // On its own day at the new time, or on the first days of a series that starts again.
    const days = restarts ? seriesDays(changed, args.from, addDays(args.from, 90)) : [];
    for (const [i, job] of sold.entries()) {
      const day = days[i] ?? job.planDate!;
      await ctx.db.patch(job._id, { planDate: day, ...(args.arrivalWindowMinutes !== undefined ? { arrivalWindowMinutes: args.arrivalWindowMinutes || undefined } : {}) });
      if (restarts || (args.startTime !== undefined && args.startTime !== plan.startTime)) await moveSold(ctx, ctx.company, (await ctx.db.get(job._id))!, instantOn(day, changed.startTime, ctx.company.timezone), byMember(ctx));
    }
    const result = await bookAhead(ctx, changed, byMember(ctx));
    // A note for the crew alone is nothing to the client. Every visit it touches counts, moved or made again.
    const theirs = args.cadence !== undefined || args.startTime !== undefined || args.arrivalWindowMinutes !== undefined;
    const dates = (await knownStarts(ctx, [...gone, ...sold])).sort((a, b) => a - b);
    const customerNotice = theirs ? await tellClient(ctx, plan, { kind: "change", from: at(args.from, changed.startTime, ctx), schedule: scheduleWords(ctx, changed, args.from), dates }, args.client, dates[0] ?? null) : null;
    return { cancelled, ...result, customerNotice };
  },
});

/**
 * A new price from a day, worked out by Services as any price is (the service as it is published, and the property's own
 * approved price). Only the Owner makes it, and says how the client agreed. Visits done, billed or already sold keep the price
 * they had. A saved card was allowed up to the old amount: a charge above it is asked for by link until the client agrees to
 * the new one themselves (lib/finance/savedCard.ts).
 */
export const newPrice = managerQuery({
  args: { planId: v.id("servicePlans"), from: v.string() },
  handler: async (ctx, args) => {
    const plan = await owned(ctx, args.planId);
    checkDay(args.from, "The first day of the new price");
    const now = priceOn(plan, args.from);
    const priced = await pricePlan(ctx, { propertyId: plan.propertyId, serviceId: plan.serviceId, cadence: plan.cadence, quoteInput: JSON.parse(plan.quoteInput) as QuoteInput, startsOn: args.from });
    const card = plan.billing?.collect === "card" ? await planPermission(ctx, plan) : null;
    const after = priced.monthlyCents ?? priced.perVisitCents;
    return { now, next: { visitCents: priced.perVisitCents, monthCents: priced.monthlyCents }, lines: priced.lines, changes: priced.perVisitCents !== now.visitCents || (now.monthCents !== null && priced.monthlyCents !== now.monthCents), overPermission: card !== null && after > card.maxCents, visits: (await unsold(ctx, plan, args.from)).length, revision: plan.revision };
  },
});

export const changePrice = ownerMutation({
  fullPlan: true,
  args: { planId: v.id("servicePlans"), expectedRevision: v.number(), from: v.string(), visitCents: v.number(), monthCents: v.optional(v.number()), agreed: v.string() },
  handler: async (ctx, args) => {
    const plan = await ownedPlan(ctx, args.planId, args.expectedRevision);
    if (plan.state === "ended") throw userError("This plan has ended.");
    checkDay(args.from, "The first day of the new price");
    if (args.from < dayOf(Date.now(), ctx.company.timezone)) throw userError("A new price starts today or later.");
    const agreed = optionalText(args.agreed, "How the client agreed", 300);
    if (!agreed) throw userError("Say how the client agreed to the new price.");
    const priced = await pricePlan(ctx, { propertyId: plan.propertyId, serviceId: plan.serviceId, cadence: plan.cadence, quoteInput: JSON.parse(plan.quoteInput) as QuoteInput, startsOn: args.from });
    // The amount comes from Services. What the page sent only says which amount the person saw.
    if (priced.perVisitCents !== args.visitCents || (priced.monthlyCents ?? undefined) !== args.monthCents) throw userError("The price in Services changed after you looked. Look again before changing the plan.");
    const now = priceOn(plan, args.from);
    if (now.visitCents === priced.perVisitCents && (now.monthCents === null || now.monthCents === priced.monthlyCents)) throw userError("That is the price this plan already has.");
    if (now.monthCents !== null && priced.monthlyCents === null) throw userError("This plan is a monthly package, and its service is now priced by the visit. End it and start a new plan instead.");
    const at = Date.now();
    const changed = await unsold(ctx, plan, args.from);
    for (const job of changed) await ctx.db.patch(job._id, { priceCents: priced.perVisitCents });
    await ctx.db.patch(plan._id, { prices: [...(plan.prices ?? []).filter((row) => row.from !== args.from), { from: args.from, visitCents: priced.perVisitCents, ...(now.monthCents !== null ? { monthCents: priced.monthlyCents! } : {}), agreed, by: ctx.member._id, at }], revision: plan.revision + 1, updatedAt: at });
    await markService(ctx, plan);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "plan.price_changed", actor: byMember(ctx), subject: { table: "customers", id: plan.customerId }, data: { planId: plan._id, from: args.from, visits: changed.length } });
    return { visits: changed.length };
  },
});

/** The plan's booked visits from a day that nobody has been billed for. */
async function unsold(ctx: QueryCtx, plan: Doc<"servicePlans">, from: string): Promise<Doc<"jobs">[]> {
  const out: Doc<"jobs">[] = [];
  for (const job of await upcomingPlanVisits(ctx, plan, from)) if (!(await liveInvoiceForJob(ctx, job)) && !(await paidByFee(ctx, job)) && !job.purchase) out.push(job);
  return out;
}

async function planPermission(ctx: QueryCtx, plan: Doc<"servicePlans">): Promise<Doc<"paymentAuthorizations"> | null> {
  const rows = await ctx.db
    .query("paymentAuthorizations")
    .withIndex("by_company_plan", (q) => q.eq("companyId", plan.companyId).eq("scope.planId", plan._id))
    .take(20);
  return rows.find((row) => row.status === "active") ?? null;
}

/** Books a plan that just started online through the horizon. Its first visit is already on it. */
export const bookPlan = internalMutation({
  args: { planId: v.id("servicePlans") },
  handler: async (ctx, args) => {
    const plan = await ctx.db.get(args.planId);
    return plan ? bookAhead(ctx, plan, { kind: "system" }) : null;
  },
});

/** Daily: plans charged by the month whose date has come. Each is billed in its own step, so one can't stop the rest. */
export const billMonths = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    // The latest calendar day anywhere: each plan's own company calendar is checked in its step.
    const latest = new Date(Date.now() + 14 * 60 * 60_000).toISOString().slice(0, 10);
    const page = await ctx.db
      .query("servicePlans")
      .withIndex("by_next_charge", (q) => q.gt("billing.nextOn", "").lte("billing.nextOn", latest))
      .paginate({ cursor: args.cursor ?? null, numItems: 200 });
    for (const plan of page.page) await ctx.scheduler.runAfter(0, internal.servicePlans.billPlanMonth, { planId: plan._id });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.servicePlans.billMonths, { cursor: page.continueCursor });
    return { due: page.page.length };
  },
});

export const billPlanMonth = internalMutation({
  args: { planId: v.id("servicePlans") },
  handler: async (ctx, args) => {
    const plan = await ctx.db.get(args.planId);
    const company = plan ? await ctx.db.get(plan.companyId) : null;
    if (!plan || !company || company.suspendedAt) return null;
    const invoiceId = await billMonth(ctx, plan._id, dayOf(Date.now(), company.timezone));
    // Months that were missed are drafts, all made now. The one that has just begun is collected as usual, today.
    if (invoiceId && (await ctx.db.get(invoiceId))?.status === "draft") await ctx.scheduler.runAfter(0, internal.servicePlans.billPlanMonth, { planId: plan._id });
    else if (invoiceId) await collectSoon(ctx, invoiceId);
    return invoiceId;
  },
});

const BOOK_COMPANIES_PER_STEP = 10;
const BOOK_PLANS_PER_STEP = 50;
/** How many plans the step that reads the plans books itself. The rest are each booked in a step of their own. */
const BOOK_HERE = 3;

/**
 * Once a day: every running recurring plan books its visits through the horizon. Companies are read a page at a
 * time, and a company with more plans than one step holds carries on in its own steps, so every company and every
 * plan is reached however many there are (platform review P5-003: it used to stop at the first 500 companies and
 * 500 plans each, all in one transaction). A plan is booked in a step of its own: about 100 plans in one step was more
 * than the backend lets a step read, and one that failed took every company after it along, every day.
 */
export const bookAll = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<{ booked: number }> => {
    const count = { booked: 0, here: 0 };
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: BOOK_COMPANIES_PER_STEP });
    for (const company of page.page) {
      if (company.suspendedAt) continue;
      await bookCompanyPlans(ctx, company, null, count);
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.servicePlans.bookAll, { cursor: page.continueCursor });
    return { booked: count.booked };
  },
});

/** The rest of one company's plans, after the plan created at `after`. */
export const bookCompany = internalMutation({
  args: { companyId: v.id("companies"), after: v.number() },
  handler: async (ctx, args): Promise<{ booked: number }> => {
    const company = await ctx.db.get(args.companyId);
    if (!company || company.suspendedAt) return { booked: 0 };
    const count = { booked: 0, here: 0 };
    await bookCompanyPlans(ctx, company, args.after, count);
    return { booked: count.booked };
  },
});

/** One running plan's visits through the horizon. A paused-until plan resumes on its own once the pause is over. */
export const bookOne = internalMutation({
  args: { planId: v.id("servicePlans") },
  handler: async (ctx, args): Promise<number> => {
    const plan = await ctx.db.get(args.planId);
    const company = plan ? await ctx.db.get(plan.companyId) : null;
    if (!plan || plan.state !== "active" || !company || company.suspendedAt) return 0;
    if (plan.pausedUntil && plan.pausedUntil <= dayOf(Date.now(), company.timezone)) await ctx.db.patch(plan._id, { pausedFrom: undefined, pausedUntil: undefined });
    return (await bookAhead(ctx, (await ctx.db.get(plan._id))!, { kind: "system" })).booked;
  },
});

async function bookCompanyPlans(ctx: MutationCtx, company: Doc<"companies">, after: number | null, count: { booked: number; here: number }): Promise<void> {
  const plans = await ctx.db
    .query("servicePlans")
    .withIndex("by_company_state", (q) => {
      const active = q.eq("companyId", company._id).eq("state", "active");
      return after === null ? active : active.gt("_creationTime", after);
    })
    .take(BOOK_PLANS_PER_STEP);
  for (const { _id: planId } of plans) {
    if (count.here >= BOOK_HERE) {
      await ctx.scheduler.runAfter(0, internal.servicePlans.bookOne, { planId });
      continue;
    }
    count.here += 1;
    try {
      count.booked += await ctx.runMutation(internal.servicePlans.bookOne, { planId });
    } catch {
      // Tried again in a step of its own, where its error is seen and stops nobody else's.
      await ctx.scheduler.runAfter(0, internal.servicePlans.bookOne, { planId });
    }
  }
  if (plans.length === BOOK_PLANS_PER_STEP) await ctx.scheduler.runAfter(0, internal.servicePlans.bookCompany, { companyId: company._id, after: plans[plans.length - 1]._creationTime });
}
