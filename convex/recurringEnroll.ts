/**
 * Setting up a recurring plan in four steps (docs/recurring/02-changes.md): who and what, when, how it is billed, and a last
 * look. A draft books and bills nothing. Everything it costs is worked out here from Services each time it is read, and what is
 * started is exactly what somebody looked at: the review keeps a hash of it, and any change takes the review away.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { sha256 } from "./lib/agreements/hash";
import { nextMonth } from "./lib/booking/repeat";
import { managerMutation, managerQuery, type MemberAccess } from "./lib/builders";
import { bookAhead, seriesDays } from "./lib/clients/plans";
import { recurringCoverage } from "./lib/dispatch/recurring";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { controlOn, requireControl } from "./lib/recurring/controls";
import { addDays, weekdayOf } from "./lib/sales/cadence";
import { todayIn } from "./lib/sales/plans";
import { scheduleFacts, type QuoteInput } from "./lib/services/engine";
import { quoteInputValidator } from "./lib/services/schema";
import { scheduleValidator } from "./lib/services/spec";
import { publishedSpec } from "./lib/services/store";
import { enroll, keepUp } from "./memberships";
import { makePlan, pricePlan } from "./servicePlans";

type Ctx = (QueryCtx | MutationCtx) & MemberAccess;
const fields = {
  step: v.number(),
  customerId: v.optional(v.id("customers")),
  propertyId: v.optional(v.id("properties")),
  serviceId: v.optional(v.id("services")),
  cadence: v.optional(scheduleValidator),
  startsOn: v.optional(v.string()),
  startTime: v.optional(v.string()),
  arrivalWindowMinutes: v.optional(v.number()),
  quoteInput: v.optional(quoteInputValidator),
  scopeNote: v.optional(v.string()),
  preferredCleanerIds: v.optional(v.array(v.id("cleaners"))),
  collect: v.optional(v.union(v.literal("link"), v.literal("draft"), v.literal("by_hand"))),
  offerVersionId: v.optional(v.id("membershipVersions")),
  agreementId: v.optional(v.id("agreements")),
};
const STALE = "Someone changed this draft after you opened it. Reload to see it.";

/** Saves what has been chosen so far. Each save counts, so an older tab can't write over a newer one. */
export const save = managerMutation({
  fullPlan: true,
  args: { draftId: v.optional(v.id("recurringDrafts")), expectedRevision: v.optional(v.number()), ...fields },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "create");
    const { draftId, expectedRevision, ...chosen } = args;
    if (!Number.isInteger(chosen.step) || chosen.step < 1 || chosen.step > 4) throw userError("Choose a step.");
    for (const id of [chosen.customerId, chosen.propertyId, chosen.serviceId, chosen.agreementId, chosen.offerVersionId, ...(chosen.preferredCleanerIds ?? [])]) if (id) await owned(ctx, id as Id<"customers">);
    if (chosen.propertyId && chosen.customerId && (await owned(ctx, chosen.propertyId)).customerId !== chosen.customerId) throw userError("That property belongs to a different client.");
    const now = Date.now();
    if (!draftId) {
      const id = await ctx.db.insert("recurringDrafts", { companyId: ctx.companyId, status: "open", revision: 1, ...chosen, createdBy: ctx.member._id, createdAt: now, updatedAt: now });
      return { draftId: id, revision: 1 };
    }
    const draft = await owned(ctx, draftId);
    if (draft.status !== "open") throw userError("This plan was already started. Open it from the list.");
    if (draft.revision !== expectedRevision) throw userError(STALE);
    // Whatever somebody reviewed isn't this any more.
    await ctx.db.patch(draft._id, { ...chosen, reviewed: undefined, revision: draft.revision + 1, updatedAt: now });
    return { draftId, revision: draft.revision + 1 };
  },
});

export const drop = managerMutation({
  args: { draftId: v.id("recurringDrafts") },
  handler: async (ctx, args) => {
    const draft = await owned(ctx, args.draftId);
    if (draft.status === "open") await ctx.db.patch(draft._id, { status: "dropped", updatedAt: Date.now() });
    return null;
  },
});

export const open = managerQuery({
  args: {},
  handler: async (ctx) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const rows = await ctx.db
      .query("recurringDrafts")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "open"))
      .order("desc")
      .take(20);
    return Promise.all(rows.map(async (row) => ({ id: row._id, step: row.step, client: row.customerId ? ((await ctx.db.get(row.customerId))?.name ?? null) : null, updatedAt: row.updatedAt })));
  },
});

/** Everything the draft comes to, worked out now. `missing`: what is still to choose. `stops`: why it can't start as it is. */
async function worked(ctx: Ctx, draft: Doc<"recurringDrafts">) {
  const missing: string[] = [];
  const stops: string[] = [];
  const warnings: string[] = [];
  const customer = draft.customerId ? await ctx.db.get(draft.customerId) : null;
  const property = draft.propertyId ? await ctx.db.get(draft.propertyId) : null;
  const service = draft.serviceId ? await ctx.db.get(draft.serviceId) : null;
  if (!customer) missing.push("the client");
  if (!property) missing.push("the property");
  if (!service) missing.push("the service");
  if (!draft.cadence) missing.push("how often");
  if (!draft.startsOn) missing.push("the first day");
  if (!draft.startTime) missing.push("the time");
  if (!draft.collect) missing.push("how it is billed");
  const today = todayIn(ctx.company.timezone);
  if (draft.startsOn && draft.startsOn < today) stops.push("The first day has passed. Choose another.");
  const live = service ? await publishedSpec(ctx, service) : null;
  if (service && (!live || service.status !== "active")) stops.push("That service isn't live any more. Choose another.");
  // The same client, address and service again is usually a mistake and sometimes isn't, so it is said and not stopped.
  const overlapping = draft.propertyId
    ? (await ctx.db.query("recurringPlanIndex").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", draft.customerId!)).take(30)).filter((row) => row.propertyId === draft.propertyId && row.state !== "ended")
    : [];
  if (overlapping.length) warnings.push(`This address already has ${overlapping.length === 1 ? "a plan" : `${overlapping.length} plans`}: ${overlapping.map((row) => `${row.service}, ${row.frequencyWords.toLowerCase()}`).join("; ")}. Start this one only if it is for other work.`);
  const base = { missing, stops, warnings, overlapping: overlapping.map((row) => row.ref), client: customer?.name ?? null, service: service?.name ?? null, address: property ? property.label?.trim() || property.address.line1 : null };
  if (!property || !service || !live || !draft.cadence || !draft.startsOn) return { ...base, price: null, days: [], billing: null, yearCents: null, coverage: null };
  let priced: Awaited<ReturnType<typeof pricePlan>> | null = null;
  try {
    priced = await pricePlan(ctx, { propertyId: property._id, serviceId: service._id, cadence: draft.cadence, quoteInput: (draft.quoteInput ?? {}) as QuoteInput, startsOn: draft.startsOn });
  } catch (error) {
    const words = (error as { data?: { message?: string } }).data?.message;
    if (!words) throw error;
    stops.push(words);
  }
  const days = seriesDays({ cadence: draft.cadence, startsOn: draft.startsOn, skipped: [], state: "active" }, draft.startsOn, addDays(draft.startsOn, 200)).slice(0, 3);
  const monthly = priced?.monthlyCents ?? null;
  const anchor = Number(draft.startsOn.slice(8));
  const offer = draft.offerVersionId ? await ctx.db.get(draft.offerVersionId) : null;
  if (offer) {
    const parent = await ctx.db.get(offer.offerId);
    if (!(await controlOn(ctx, ctx.companyId, "memberships"))) stops.push("Memberships are switched off in Recurring's settings.");
    if (parent?.status !== "published" || parent.publishedVersion !== offer.version) stops.push("That membership isn't offered any more. Choose the one offered now.");
    if (offer.terms.serviceId !== service._id || offer.terms.cadence !== draft.cadence || offer.terms.monthlyCents !== monthly) stops.push("The membership is for another service, schedule or price than this plan's.");
    if (offer.terms.propertyKinds.length && !offer.terms.propertyKinds.includes(property.kind ?? "home")) stops.push("That membership isn't for this kind of property.");
  }
  if (draft.collect === "by_hand" && monthly !== null) stops.push("A monthly package is billed each month. Choose a pay link, or a draft you check first.");
  const visitsAYear = scheduleFacts(draft.cadence).visitsPerYear;
  const first = priced?.firstVisit?.priceCents ?? priced?.perVisitCents ?? null;
  const yearDays = priced ? seriesDays({ cadence: draft.cadence, startsOn: draft.startsOn, skipped: [], state: "active" }, draft.startsOn, addDays(draft.startsOn, 364)).length : 0;
  let coverage: { state: string; why: string } | null = null;
  if (priced && draft.startTime) {
    const [hour, minute] = draft.startTime.split(":").map(Number) as [number, number];
    const found = await recurringCoverage(ctx, ctx.company, { postalCode: property.address.postalCode, propertyId: property._id, skills: live.spec.team.skills, startDate: draft.startsOn, weekdays: [weekdayOf(draft.startsOn)], minute: hour * 60 + minute, durationMinutes: priced.durationMinutes, visits: 1, crew: priced.crewSize, timezone: ctx.company.timezone });
    const day = found.options[0]?.dates[0];
    if (day) coverage = { state: day.state, why: day.why };
  }
  return {
    ...base,
    price: priced ? { visitCents: priced.perVisitCents, monthCents: monthly, firstCents: priced.firstVisit?.priceCents ?? null, lines: priced.lines, durationMinutes: priced.durationMinutes, crewSize: priced.crewSize, estimate: priced.estimate, own: priced.propertyPrice !== null } : null,
    days,
    billing: {
      basis: monthly !== null ? ("monthly_fee" as const) : draft.collect === "link" ? ("per_visit" as const) : ("by_hand" as const),
      /** Nothing is ever due while it is being set up: no card is asked for here, and no deposit is taken. */
      todayCents: 0,
      next: monthly !== null ? [draft.startsOn, nextMonth(draft.startsOn, anchor), nextMonth(nextMonth(draft.startsOn, anchor), anchor)] : days,
      trigger: monthly !== null ? ("date" as const) : ("visit_done" as const),
    },
    // Twelve months of a fee, or the visits the calendar really gives in a year at the price agreed today.
    yearCents: priced ? (monthly !== null ? monthly * 12 : priced.perVisitCents !== null && first !== null ? first + priced.perVisitCents * Math.max(0, yearDays - 1) : null) : null,
    yearVisits: monthly !== null ? Math.round(visitsAYear) : yearDays,
    coverage,
  };
}

/** What starting it would mean, as one value: two drafts with the same hash are the same plan at the same price. */
function hashOf(draft: Doc<"recurringDrafts">, work: Awaited<ReturnType<typeof worked>>): string {
  const { customerId, propertyId, serviceId, cadence, startsOn, startTime, arrivalWindowMinutes, quoteInput, scopeNote, preferredCleanerIds, collect, offerVersionId, agreementId, revision } = draft;
  return sha256(JSON.stringify([customerId, propertyId, serviceId, cadence, startsOn, startTime, arrivalWindowMinutes ?? 0, quoteInput ?? {}, scopeNote ?? "", preferredCleanerIds ?? [], collect, offerVersionId ?? null, agreementId ?? null, revision, work.price, work.days, work.billing]));
}

export const get = managerQuery({
  args: { draftId: v.id("recurringDrafts") },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const draft = await owned(ctx, args.draftId);
    const work = await worked(ctx, draft);
    const { reviewed, ...rest } = draft;
    const hash = hashOf(draft, work);
    return { draft: rest, work, hash, reviewed: reviewed?.hash === hash };
  },
});

/** Somebody looked at the last step and agreed to exactly this. */
export const review = managerMutation({
  fullPlan: true,
  args: { draftId: v.id("recurringDrafts"), hash: v.string() },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "create");
    const draft = await owned(ctx, args.draftId);
    if (draft.status !== "open") throw userError("This plan was already started. Open it from the list.");
    const work = await worked(ctx, draft);
    if (work.missing.length) throw userError(`Still to choose: ${work.missing.join(", ")}.`);
    if (work.stops.length) throw userError(work.stops.join(" "));
    if (hashOf(draft, work) !== args.hash) throw userError("The price or the schedule changed while you were looking. Look again before starting the plan.");
    await ctx.db.patch(draft._id, { reviewed: { hash: args.hash, at: Date.now(), by: ctx.member._id }, updatedAt: Date.now() });
    return null;
  },
});

/**
 * Starts the reviewed plan. Two tabs, a second press and a page loaded again all end at the same plan: the draft is read and
 * marked in the step that makes the plan, and a started draft answers with the plan it became.
 */
export const start = managerMutation({
  fullPlan: true,
  args: { draftId: v.id("recurringDrafts"), hash: v.string() },
  handler: async (ctx, args) => {
    const draft = await owned(ctx, args.draftId);
    if (draft.status === "started" && draft.planId) return { planId: draft.planId, booked: 0, problems: [] as string[], already: true };
    await requireControl(ctx, ctx.companyId, "create");
    if (draft.status !== "open") throw userError("This draft was put away. Start a new one.");
    const work = await worked(ctx, draft);
    if (work.missing.length || work.stops.length) throw userError([...(work.missing.length ? [`Still to choose: ${work.missing.join(", ")}.`] : []), ...work.stops].join(" "));
    if (draft.reviewed?.hash !== args.hash || hashOf(draft, work) !== args.hash) throw userError("The plan changed after it was reviewed. Look at the last step again before starting it.");
    const offer = draft.offerVersionId ? await ctx.db.get(draft.offerVersionId) : null;
    const made = await makePlan(ctx, {
      customerId: draft.customerId!,
      propertyId: draft.propertyId!,
      serviceId: draft.serviceId!,
      kind: "recurring",
      cadence: draft.cadence!,
      startsOn: draft.startsOn!,
      startTime: draft.startTime!,
      arrivalWindowMinutes: draft.arrivalWindowMinutes ?? 0,
      quoteInput: draft.quoteInput ?? {},
      scopeNote: draft.scopeNote,
      agreementId: draft.agreementId,
      preferredCleanerIds: draft.preferredCleanerIds,
      ...(draft.collect === "link" || draft.collect === "draft" ? { collect: draft.collect } : {}),
      // A member's visits are booked once the membership is there to keep them.
      start: !offer,
    });
    let booked = made.booked;
    let problems = made.problems;
    if (offer) {
      const membershipId = await enroll(ctx, { companyId: ctx.companyId, plan: (await ctx.db.get(made.planId))!, version: offer, by: ctx.member._id });
      await ctx.db.patch(made.planId, { state: "active" });
      await keepUp(ctx, membershipId);
      ({ booked, problems } = await bookAhead(ctx, (await ctx.db.get(made.planId))!, byMember(ctx)));
    }
    await ctx.db.patch(draft._id, { status: "started", planId: made.planId, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recurring.plan_started", actor: byMember(ctx), subject: { table: "customers", id: draft.customerId! }, data: { planId: made.planId, hash: args.hash.slice(0, 16) } });
    return { planId: made.planId, booked, problems, already: false };
  },
});
