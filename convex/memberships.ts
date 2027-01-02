/**
 * Memberships: what a company offers, who has one and the visits it includes (docs/recurring/04-memberships.md).
 *
 * A membership sits on a Clients plan. The plan books the visits and bills the month, once, as any monthly plan does; the
 * membership says which visits that month pays for. Publishing makes a version that never changes, and a member keeps the one
 * they agreed to until they agree to another.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { sha256 } from "./lib/agreements/hash";
import { nextMonth } from "./lib/booking/repeat";
import { companyQuery, managerMutation, ownerMutation, type MemberAccess } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { holds } from "./lib/finance/authority";
import { upcomingPlanVisits } from "./lib/clients/plans";
import { liveInvoiceForJob } from "./lib/finance/ledger";
import { entryFor, expireLots, followVisit, free, giveMonth, heldFor, lotsOf, releaseVisit, reserveVisit, write } from "./lib/recurring/benefits";
import { controlOn, recurringOn, requireControl } from "./lib/recurring/controls";
import { markService } from "./lib/recurring/project";
import { membershipTermsValidator } from "./lib/recurring/schema";
import { isOwner } from "./lib/roles";
import { todayIn } from "./lib/sales/plans";
import { publishedSpec } from "./lib/services/store";
import { optionalText, text } from "./lib/text";

type Terms = typeof membershipTermsValidator.type;
type Ctx = QueryCtx & MemberAccess;
const SYSTEM = { kind: "system" } as const;

/** What stops these terms from being offered, in words. A promise the app can't keep is never published. */
export async function termsProblems(ctx: QueryCtx & Pick<MemberAccess, "companyId">, terms: Terms): Promise<string[]> {
  const out: string[] = [];
  const service = await ctx.db.get(terms.serviceId);
  const live = service && service.companyId === ctx.companyId && service.status === "active" ? await publishedSpec(ctx, service) : null;
  if (!live) return ["Choose a live service from Services."];
  const pricing = live.spec.pricing;
  // The month is billed by the plan, and a plan is billed by the month only for a monthly package with a schedule.
  if (pricing.method !== "recurring_package") out.push(`"${live.spec.name}" is priced by the visit. Choose a service priced as a monthly package, so the month is billed once.`);
  else {
    if (pricing.basis !== "schedule" || pricing.schedule !== terms.cadence) out.push("How often the visits come must be the schedule the service's package is for.");
    if (pricing.monthlyCents !== terms.monthlyCents) out.push("The monthly price must be the one the service has in Services. Change it there first.");
  }
  if (!Number.isInteger(terms.visits) || terms.visits < 1 || terms.visits > 31) out.push("Include from 1 to 31 visits a month.");
  if (!Number.isInteger(terms.extraVisitDiscountBps) || terms.extraVisitDiscountBps < 0 || terms.extraVisitDiscountBps > 10_000) out.push("The discount on extra visits goes from 0 to 100%.");
  if (!Number.isInteger(terms.rolloverMonths) || terms.rolloverMonths < 0 || terms.rolloverMonths > 12) out.push("Visits can be kept for up to 12 more months.");
  if (!Number.isInteger(terms.mostHeld) || terms.mostHeld < 0 || (terms.mostHeld > 0 && terms.mostHeld < terms.visits)) out.push("The most a client can hold can't be less than one month's visits.");
  if (!Number.isInteger(terms.minimumMonths) || terms.minimumMonths < 0 || terms.minimumMonths > 36) out.push("The shortest time goes from 0 to 36 months.");
  if (terms.firstClean && (!Number.isInteger(terms.firstClean.cents) || terms.firstClean.cents < 0 || !terms.firstClean.words.trim())) out.push("Say what the first clean is and costs.");
  if (terms.cancellation.trim().length < 10) out.push("Say how a client ends the membership. They read these words.");
  return out;
}

function cleaned(terms: Terms): Terms {
  return { ...terms, name: text(terms.name, "The membership's name", 80), summary: optionalText(terms.summary, "What it is", 400) ?? "", cancellation: optionalText(terms.cancellation, "How a client ends it", 400) ?? "", propertyKinds: [...new Set(terms.propertyKinds)].slice(0, 6), alsoServiceIds: [...new Set(terms.alsoServiceIds)].slice(0, 20) };
}

/** The company's memberships, and with each what is at stake in changing it: who has it and what it brings in. */
export const offers = companyQuery({
  args: {},
  handler: async (ctx) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const money = holds(ctx, "read");
    const out = [];
    for (const status of ["published", "draft", "archived"] as const)
      for (const offer of await ctx.db
        .query("membershipOffers")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status))
        .order("desc")
        .take(40)) {
        const members = await ctx.db
          .query("memberships")
          .withIndex("by_offer_state", (q) => q.eq("offerId", offer._id).eq("state", "active"))
          .take(1000);
        const versions = await ctx.db
          .query("membershipVersions")
          .withIndex("by_offer_version", (q) => q.eq("offerId", offer._id))
          .order("desc")
          .take(20);
        const cents = new Map(versions.map((row) => [row._id as string, row.terms.monthlyCents]));
        out.push({
          id: offer._id,
          status: offer.status,
          terms: offer.draft,
          published: versions.find((row) => row.version === offer.publishedVersion)?.terms ?? null,
          version: offer.publishedVersion ?? 0,
          service: (await ctx.db.get(offer.draft.serviceId))?.name ?? "A service",
          members: members.length,
          onOlder: members.filter((row) => versions.find((one) => one._id === row.versionId)?.version !== offer.publishedVersion).length,
          monthlyCents: money ? members.reduce((sum, row) => sum + (cents.get(row.versionId) ?? 0), 0) : null,
          history: versions.map((row) => ({ version: row.version, at: row.publishedAt })),
          revision: offer.revision,
        });
      }
    return { offers: out, canChange: isOwner(ctx.role), enrolling: await controlOn(ctx, ctx.companyId, "memberships") };
  },
});

export const saveOffer = ownerMutation({
  fullPlan: true,
  wholeCompany: true,
  args: { offerId: v.optional(v.id("membershipOffers")), expectedRevision: v.optional(v.number()), terms: membershipTermsValidator },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const draft = cleaned(args.terms);
    const now = Date.now();
    await owned(ctx, draft.serviceId);
    if (!args.offerId) return { offerId: await ctx.db.insert("membershipOffers", { companyId: ctx.companyId, status: "draft", draft, revision: 1, createdBy: ctx.member._id, createdAt: now, updatedAt: now }), revision: 1 };
    const offer = await owned(ctx, args.offerId);
    if (offer.revision !== args.expectedRevision) throw userError("Someone changed this membership after you opened it. Reload to see it.");
    if (offer.status === "archived") throw userError("Bring this membership back before changing it.");
    await ctx.db.patch(offer._id, { draft, revision: offer.revision + 1, updatedAt: now });
    return { offerId: offer._id, revision: offer.revision + 1 };
  },
});

/** Makes what is written a version clients can join. People who already have one keep the version they agreed to. */
export const publishOffer = ownerMutation({
  fullPlan: true,
  wholeCompany: true,
  args: { offerId: v.id("membershipOffers"), expectedRevision: v.number() },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const offer = await owned(ctx, args.offerId);
    if (offer.revision !== args.expectedRevision) throw userError("Someone changed this membership after you opened it. Reload to see it.");
    const problems = await termsProblems(ctx, offer.draft);
    if (problems.length) throw userError(problems.join(" "));
    const hash = sha256(JSON.stringify(offer.draft));
    const last = await ctx.db
      .query("membershipVersions")
      .withIndex("by_offer_version", (q) => q.eq("offerId", offer._id))
      .order("desc")
      .first();
    const version = last?.hash === hash ? last.version : (last?.version ?? 0) + 1;
    const now = Date.now();
    if (last?.hash !== hash) await ctx.db.insert("membershipVersions", { companyId: ctx.companyId, offerId: offer._id, version, terms: offer.draft, hash, publishedBy: ctx.member._id, publishedAt: now });
    await ctx.db.patch(offer._id, { status: "published", publishedVersion: version, revision: offer.revision + 1, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "membership.published", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { name: offer.draft.name, version } });
    return { version };
  },
});

/** Nobody new can join. Whoever has it keeps it. */
export const archiveOffer = ownerMutation({
  fullPlan: true,
  wholeCompany: true,
  args: { offerId: v.id("membershipOffers"), archived: v.boolean() },
  handler: async (ctx, args) => {
    const offer = await owned(ctx, args.offerId);
    await ctx.db.patch(offer._id, { status: args.archived ? "archived" : offer.publishedVersion ? "published" : "draft", revision: offer.revision + 1, updatedAt: Date.now() });
    return null;
  },
});

/** Joins a running monthly plan to a membership. Used by setting up a plan (convex/recurringEnroll.ts); a plan has one at most. */
export async function enroll(ctx: MutationCtx, input: { companyId: Id<"companies">; plan: Doc<"servicePlans">; version: Doc<"membershipVersions">; by: Id<"members"> }): Promise<Id<"memberships">> {
  const has = await ctx.db
    .query("memberships")
    .withIndex("by_plan", (q) => q.eq("planId", input.plan._id))
    .first();
  if (has) return has._id;
  const now = Date.now();
  const id = await ctx.db.insert("memberships", { companyId: input.companyId, customerId: input.plan.customerId, propertyId: input.plan.propertyId, planId: input.plan._id, offerId: input.version.offerId, versionId: input.version._id, state: "active", startsOn: input.plan.startsOn, anchorDay: input.plan.billing?.anchorDay ?? Number(input.plan.startsOn.slice(8)), nextPeriodOn: input.plan.startsOn, revision: 1, createdBy: input.by, createdAt: now, updatedAt: now });
  await recordEvent(ctx, { companyId: input.companyId, type: "membership.joined", actor: { kind: "member", memberId: input.by }, subject: { table: "customers", id: input.plan.customerId }, data: { planId: input.plan._id, name: input.version.terms.name, version: input.version.version } });
  return id;
}

/**
 * Gives the months that have begun, one at a time and each once, and lets go of what ran out. A month is given only while the
 * plan really runs: none for one that began in a pause, and none after its last day.
 */
export async function keepUp(ctx: MutationCtx, membershipId: Id<"memberships">): Promise<{ given: number; expired: number }> {
  let membership = await ctx.db.get(membershipId);
  const plan = membership ? await ctx.db.get(membership.planId) : null;
  const company = membership ? await ctx.db.get(membership.companyId) : null;
  if (!membership || !plan || !company || membership.state !== "active") return { given: 0, expired: 0 };
  const today = todayIn(company.timezone);
  let given = 0;
  if (await controlOn(ctx, company._id, "memberships"))
    for (let turn = 0; turn < 24 && membership.nextPeriodOn && membership.nextPeriodOn <= today; turn += 1) {
      const from: string = membership.nextPeriodOn;
      const over = (plan.endsOn !== undefined && from >= plan.endsOn) || (plan.state === "ended" && plan.endsOn === undefined);
      const paused = plan.state === "paused" || (plan.pausedFrom !== undefined && from >= plan.pausedFrom && (plan.pausedUntil === undefined || from < plan.pausedUntil));
      // The version the client agreed to, from the day they agreed it starts.
      if (membership.change && membership.change.from <= from) await ctx.db.patch(membershipId, { versionId: membership.change.versionId, change: undefined });
      const version: Doc<"membershipVersions"> = (await ctx.db.get((await ctx.db.get(membershipId))!.versionId))!;
      if (!over && !paused && plan.state !== "setup") {
        given += (await giveMonth(ctx, membership, version, from, SYSTEM)) ? 1 : 0;
        // Visits are booked four weeks ahead, so some of this month's were booked before it began.
        for (const job of await upcomingPlanVisits(ctx, plan, from)) if (job.planDate! < nextMonth(from, membership.anchorDay)) await followVisit(ctx, job._id);
      }
      await ctx.db.patch(membershipId, { nextPeriodOn: over ? undefined : nextMonth(from, membership.anchorDay), ...(over ? { state: "ended" as const, endedOn: plan.endsOn ?? today } : {}), updatedAt: Date.now() });
      membership = (await ctx.db.get(membershipId))!;
      if (over) break;
    }
  const expired = await expireLots(ctx, membershipId, today, SYSTEM);
  if (given || expired) await markService(ctx, plan);
  return { given, expired };
}

/** Each day: every membership whose next month has begun, a page at a time and each in a step of its own. */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    if (!recurringOn()) return null;
    const page = await ctx.db
      .query("memberships")
      .withIndex("by_next_period", (q) => q.eq("state", "active"))
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    for (const row of page.page) await ctx.scheduler.runAfter(0, internal.memberships.one, { membershipId: row._id });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.memberships.sweep, { cursor: page.continueCursor });
    return null;
  },
});
export const one = internalMutation({ args: { membershipId: v.id("memberships") }, handler: async (ctx, args) => keepUp(ctx, args.membershipId) });

async function memberView(ctx: Ctx, membership: Doc<"memberships">) {
  const version = (await ctx.db.get(membership.versionId))!;
  const today = todayIn(ctx.company.timezone);
  const lots = (await lotsOf(ctx, membership._id)).sort((a, b) => b.periodFrom.localeCompare(a.periodFrom));
  const usable = lots.filter((lot) => lot.expiresOn >= today);
  const sum = (key: "reserved" | "spent" | "expired" | "adjusted") => lots.slice(0, 13).reduce((total, lot) => total + lot[key], 0);
  return {
    id: membership._id,
    planId: membership.planId,
    state: membership.state,
    name: version.terms.name,
    version: version.version,
    startsOn: membership.startsOn,
    earliestEnd: version.terms.minimumMonths ? Array.from({ length: version.terms.minimumMonths }).reduce<string>((day) => nextMonth(day, membership.anchorDay), membership.startsOn) : null,
    nextPeriodOn: membership.nextPeriodOn ?? null,
    change: membership.change ? { from: membership.change.from, version: (await ctx.db.get(membership.change.versionId))?.version ?? 0 } : null,
    units: { free: usable.reduce((total, lot) => total + free(lot), 0), reserved: sum("reserved"), spent: sum("spent"), expired: sum("expired"), adjusted: sum("adjusted") },
    months: lots.slice(0, 6).map((lot) => ({ id: lot._id, from: lot.periodFrom, through: lot.periodThrough, expiresOn: lot.expiresOn, given: lot.given, adjusted: lot.adjusted, reserved: lot.reserved, spent: lot.spent, expired: lot.expired, free: free(lot) })),
    revision: membership.revision,
  };
}

export const forPlan = companyQuery({
  args: { planId: v.id("servicePlans") },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const plan = await owned(ctx, args.planId);
    const membership = await ctx.db
      .query("memberships")
      .withIndex("by_plan", (q) => q.eq("planId", plan._id))
      .first();
    return membership ? memberView(ctx, membership) : null;
  },
});

/** Who has a membership, newest change first. */
export const members = companyQuery({
  args: { offerId: v.optional(v.id("membershipOffers")) },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    if (args.offerId) await owned(ctx, args.offerId);
    const rows = args.offerId
      ? await ctx.db.query("memberships").withIndex("by_offer_state", (q) => q.eq("offerId", args.offerId!).eq("state", "active")).order("desc").take(60)
      : await ctx.db.query("memberships").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "active")).order("desc").take(60);
    return Promise.all(rows.map(async (row) => ({ ...(await memberView(ctx, row)), customerId: row.customerId, client: (await ctx.db.get(row.customerId))?.name ?? "A client" })));
  },
});

/** A person adds visits or takes them away, and says why. Pressed twice, it counts once. */
export const adjust = ownerMutation({
  fullPlan: true,
  args: { lotId: v.id("membershipLots"), units: v.number(), reason: v.string(), key: v.string() },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "memberships");
    const lot = await owned(ctx, args.lotId);
    if (!/^[\w-]{8,64}$/.test(args.key)) throw userError("Reload the page and try again.");
    if (!Number.isInteger(args.units) || args.units === 0 || Math.abs(args.units) > 31) throw userError("Enter from 1 to 31 visits to add or take away.");
    const reason = text(args.reason, "The reason", 300);
    const { done } = await write(ctx, lot, { key: `adjust:${args.key}`, kind: "adjust", units: args.units, reason, actor: byMember(ctx) });
    const membership = (await ctx.db.get(lot.membershipId))!;
    if (done) await recordEvent(ctx, { companyId: ctx.companyId, type: "membership.adjusted", actor: byMember(ctx), subject: { table: "customers", id: lot.customerId }, data: { planId: membership.planId, units: args.units, reason } });
    await markService(ctx, { _id: membership.planId, companyId: ctx.companyId });
    return { done };
  },
});

/** Uses an included visit for another visit the client booked. Two people pressing it for the last one leave one visit covered. */
export const useFor = managerMutation({
  fullPlan: true,
  args: { membershipId: v.id("memberships"), jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "memberships");
    const membership = await owned(ctx, args.membershipId);
    const job = await owned(ctx, args.jobId);
    if (membership.state !== "active") throw userError("This membership has ended.");
    if (job.customerId !== membership.customerId || job.propertyId !== membership.propertyId) throw userError("That visit is for another client or address.");
    if (job.status !== "scheduled") throw userError("Only a visit that hasn't started can use one.");
    const version = (await ctx.db.get(membership.versionId))!;
    const allowed = await Promise.all([version.terms.serviceId, ...version.terms.alsoServiceIds].map((id) => ctx.db.get(id)));
    if (!allowed.some((service) => service?.key === job.serviceSnapshot?.serviceId)) throw userError("This membership doesn't include that service.");
    if (await liveInvoiceForJob(ctx, job)) throw userError("That visit is already invoiced. Void the invoice in Revenue first.");
    if ((await heldFor(ctx, ctx.companyId, job._id))?.state === "reserved") return { done: false };
    if (!(await reserveVisit(ctx, membership, job, todayIn(ctx.company.timezone, job.startsAt), byMember(ctx)))) throw userError("There is no included visit left for that day.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "membership.visit_used", actor: byMember(ctx), subject: { table: "customers", id: job.customerId }, data: { planId: membership.planId, day: todayIn(ctx.company.timezone, job.startsAt) } });
    return { done: true };
  },
});

/** Takes it back before the visit happens: the visit is billed as any other. One the plan itself booked stays covered. */
export const stopUsing = managerMutation({
  fullPlan: true,
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    if (job.status !== "scheduled" || job.planDate) throw userError("This visit is part of the membership's own schedule.");
    return { done: await releaseVisit(ctx, job, todayIn(ctx.company.timezone), byMember(ctx)) };
  },
});

/**
 * A month that was paid for is being refunded, and some of its visits were already used. The Owner says what becomes of them:
 * nothing here refunds money, which is Revenue's, and nothing is decided by itself.
 */
export const settleRefunded = ownerMutation({
  fullPlan: true,
  args: { lotId: v.id("membershipLots"), invoiceId: v.id("invoices"), keep: v.boolean(), reason: v.string() },
  handler: async (ctx, args) => {
    const lot = await owned(ctx, args.lotId);
    const invoice = await owned(ctx, args.invoiceId);
    const membership = (await ctx.db.get(lot.membershipId))!;
    if (invoice.servicePlan?.planId !== membership.planId || invoice.servicePlan.month?.from !== lot.periodFrom) throw userError("That invoice isn't for this month.");
    const reason = text(args.reason, "The reason", 300);
    if (await entryFor(ctx, membership._id, `refund:${invoice._id}`)) return { taken: 0, used: lot.spent };
    const left = free(lot);
    if (!args.keep && left > 0) await write(ctx, lot, { key: `refund:${invoice._id}`, kind: "adjust", units: -left, invoiceId: invoice._id, reason, actor: byMember(ctx) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "membership.refund_settled", actor: byMember(ctx), subject: { table: "customers", id: lot.customerId }, data: { planId: membership.planId, units: args.keep ? 0 : left, reason } });
    return { taken: args.keep ? 0 : left, used: lot.spent };
  },
});

/** Moves a member to the version offered now, from a month that hasn't begun, with how they agreed to it. */
export const changeVersion = managerMutation({
  fullPlan: true,
  args: { membershipId: v.id("memberships"), expectedRevision: v.number(), versionId: v.union(v.id("membershipVersions"), v.null()), agreed: v.string() },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "memberships");
    const membership = await owned(ctx, args.membershipId);
    if (membership.revision !== args.expectedRevision) throw userError("This membership changed after you opened it. Reload to see it.");
    if (membership.state !== "active" || !membership.nextPeriodOn) throw userError("This membership has ended.");
    if (!args.versionId) {
      await ctx.db.patch(membership._id, { change: undefined, revision: membership.revision + 1, updatedAt: Date.now() });
      return { from: null };
    }
    const version = await owned(ctx, args.versionId);
    const offer = await ctx.db.get(version.offerId);
    if (offer?.status !== "published" || offer.publishedVersion !== version.version) throw userError("Choose a membership that is offered now.");
    const plan = (await ctx.db.get(membership.planId))!;
    const current = (await ctx.db.get(membership.versionId))!;
    // The plan books and bills. A membership with another schedule, service or price is another plan.
    if (version.terms.serviceId !== plan.serviceId || version.terms.cadence !== plan.cadence) throw userError("That membership is for another service or schedule. End this plan and start the new one instead.");
    if (version.terms.monthlyCents !== current.terms.monthlyCents && !plan.prices?.some((row) => row.from <= membership.nextPeriodOn! && row.monthCents === version.terms.monthlyCents)) throw userError("Its monthly price is different. The Owner changes the plan's price first, with how the client agreed.");
    await ctx.db.patch(membership._id, { change: { versionId: version._id, from: membership.nextPeriodOn, agreed: text(args.agreed, "How the client agreed", 300), by: ctx.member._id, at: Date.now() }, revision: membership.revision + 1, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "membership.change_planned", actor: byMember(ctx), subject: { table: "customers", id: membership.customerId }, data: { planId: membership.planId, version: version.version, from: membership.nextPeriodOn } });
    return { from: membership.nextPeriodOn };
  },
});


/** The version of each of these that can be joined now. */
export const current = companyQuery({
  args: { offerIds: v.array(v.id("membershipOffers")) },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const out = [];
    for (const id of args.offerIds.slice(0, 20)) {
      const offer = await owned(ctx, id);
      if (offer.status !== "published" || !offer.publishedVersion) continue;
      const version = await ctx.db
        .query("membershipVersions")
        .withIndex("by_offer_version", (q) => q.eq("offerId", offer._id).eq("version", offer.publishedVersion!))
        .unique();
      if (version) out.push({ versionId: version._id, name: version.terms.name, visits: version.terms.visits, monthlyCents: version.terms.monthlyCents });
    }
    return out;
  },
});
