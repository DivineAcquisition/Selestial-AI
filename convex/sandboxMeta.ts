/**
 * The sandbox's Meta walkthrough (docs/marketing/06-meta-demo.md): a fictional Baltimore company with two campaigns that already
 * run, an Instant Form and a booking page, on a made-up Meta (lib/marketing/metaSimulator.ts).
 *
 * Only what Meta would do is made up. Connections are marked simulated and say so on the screen; leads then arrive through
 * the same step as Meta's signed notice, and the reader, mapping, Sales' intake and numbers are the real ones. Every function here is "Not
 * found." outside the sandbox, and refused while anything there could reach a real service.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { ownerMutation, ownerQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { grantBinding, grantsOnPage, liveGrant } from "./lib/marketing/metaGrants";
import { metaLeadKey } from "./lib/marketing/leadIntake";
import { SIM, SIM_CHECKBOX, SIM_TEST_PERSON, SIMULATED_APP, SIMULATED_SITE, simLeadId } from "./lib/marketing/metaSimulator";
import { internalEnvironment } from "./lib/presenter/identity";
import { seal, secretsConfigured } from "./lib/recruiter/secrets";
import { opportunityByKey } from "./lib/sales/intake";
import { publishedCatalog } from "./lib/services/store";
import { startOfLocalDay } from "./lib/time";
import { endGrant } from "./marketingMetaAccess";
import { sampleRefusals } from "./sandboxSample";

const DAY = 24 * 60 * 60 * 1000;
const HOUR = DAY / 24;
const MARK = "meta-demo";

function requireSandbox(company: Doc<"companies">): void {
  if (internalEnvironment().kind !== "sandbox") throw userError("Not found.", "not_found");
  const refusals = sampleRefusals(company);
  if (refusals.length) throw userError(`The Meta demo wasn't changed: ${refusals.join(" ")}`);
}

export const state = ownerQuery({
  args: {},
  handler: async (ctx) => {
    if (internalEnvironment().kind !== "sandbox") return null;
    const grant = await liveGrant(ctx, ctx.companyId, "leads");
    return { ready: grant?.simulated ?? false, refusals: sampleRefusals(ctx.company) };
  },
});

/** Connects the company to the made-up Meta, as if the Owner had just signed in and chosen. Real connections are never touched. */
export const connect = ownerMutation({
  args: {},
  handler: async (ctx) => {
    requireSandbox(ctx.company);
    if (!(await secretsConfigured())) throw userError("Set MAILBOX_TOKEN_KEY on the sandbox backend first.");
    const now = Date.now();
    for (const status of ["connecting", "connected", "needs_attention"] as const) {
      if ((await ctx.db.query("marketingConnections").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(20)).some((r) => r.site !== SIMULATED_SITE)) throw userError("This company has a real Meta connection. Use another sandbox company.");
    }
    const taken = (await grantsOnPage(ctx, SIM.page)).find((g) => g.companyId !== ctx.companyId);
    if (taken) throw userError("Another sandbox company has the demo Page now. Reset it there first.");
    if ((await liveGrant(ctx, ctx.companyId, "leads"))?.simulated) return { already: true };
    const person = { id: "900000000000999", name: "Avery Stone (simulated)" };
    const connectionId = await ctx.db.insert("marketingConnections", { companyId: ctx.companyId, provider: "meta", status: "connected", site: SIMULATED_SITE, appId: SIMULATED_APP.appId, metaUser: person, scopes: ["ads_read"], adAccounts: [{ id: SIM.account, name: SIM.accountName, currency: "USD", timezone: "America/New_York", business: "Harborview Cleaning Co. (simulated)", status: "active" }], accountId: SIM.account, connectedBy: ctx.member._id, createdAt: now, updatedAt: now });
    await ctx.db.patch(connectionId, { sealedToken: (await seal("simulated-person-access", `marketing-meta:${connectionId}`))! });
    const grants = [
      { capability: "leads" as const, asset: { id: SIM.page, name: SIM.pageName, usable: true }, scopes: ["leads_retrieval"] },
      { capability: "conversions" as const, asset: { id: SIM.dataset, name: "Harborview dataset (simulated)", usable: true }, scopes: ["ads_read"] },
    ];
    for (const g of grants) {
      const grantId = await ctx.db.insert("marketingMetaGrants", { companyId: ctx.companyId, capability: g.capability, status: "connected", appId: SIMULATED_APP.appId, site: SIMULATED_SITE, metaUser: person, scopes: g.scopes, assets: [g.asset], assetId: g.asset.id, assetName: g.asset.name, simulated: true, connectedBy: ctx.member._id, ...(g.capability === "leads" ? { subscription: { state: "pending" as const, kept: [] } } : {}), createdAt: now, updatedAt: now });
      await ctx.db.patch(grantId, { sealedToken: (await seal("simulated-person-access", grantBinding(grantId)))! });
      if (g.capability === "leads") await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.setUpPage, { grantId });
    }
    await ctx.scheduler.runAfter(0, internal.marketingAdCampaigns.sync, { connectionId });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "sandbox_meta.connected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return { already: false };
  },
});

/**
 * Meta sends something. test: the testing tool's lead. new: one person's form, just now. twice: the same notice again, as Meta does when
 * an answer is slow. unpermitted: someone who didn't tick the box.
 */
export const send = ownerMutation({
  args: { what: v.union(v.literal("test"), v.literal("new"), v.literal("twice"), v.literal("unpermitted")) },
  handler: async (ctx, args) => {
    requireSandbox(ctx.company);
    const grant = await liveGrant(ctx, ctx.companyId, "leads");
    if (!grant?.simulated) throw userError("Connect the demo first.");
    const now = Date.now();
    const recent = await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_received", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(50);
    const last = recent.find((r) => r.how === "webhook" && r.pageId === SIM.page);
    if (args.what === "twice" && !last) throw userError("Send one lead first.");
    // A person each: the next in the list who fits, so every new lead is somebody else.
    const person = args.what === "test" ? SIM_TEST_PERSON : args.what === "unpermitted" ? 2 : [0, 1, 3, 4, 5][recent.filter((r) => r.how === "webhook" && r.state !== "test").length % 5];
    const leadId = args.what === "twice" ? last!.leadId : simLeadId(now, person);
    await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.receive, { notices: [{ leadId, pageId: SIM.page, formId: SIM.homeForm, ...(args.what === "test" ? {} : { adId: SIM.homeAd, adSetId: SIM.homeAdSet }), createdAt: now }] });
    return { leadId };
  },
});

/** The box on the demo form that is permission to text, for the walkthrough's form step. */
export const formHint = ownerQuery({ args: {}, handler: async () => (internalEnvironment().kind === "sandbox" ? SIM_CHECKBOX : null) });

/**
 * What happened next for the newest demo leads: a visit that was cleaned and paid, one cleaned and partly refunded, and one booked for
 * next week. The records are the ordinary ones, dated from today, and say they are simulated.
 */
export const progress = ownerMutation({
  args: {},
  handler: async (ctx) => {
    requireSandbox(ctx.company);
    const [offered] = await publishedCatalog(ctx, ctx.companyId);
    if (!offered) throw userError("Publish a service first: a visit needs one.");
    const rows = (await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "done")).order("desc").take(60)).filter((d) => d.pageId === SIM.page && d.opportunityId);
    const open = [];
    for (const row of rows) {
      const opportunity = await opportunityByKey(ctx, ctx.companyId, metaLeadKey(row.leadId));
      if (opportunity && !opportunity.bookingId && opportunity.customerId) open.push(opportunity);
    }
    if (open.length < 3) throw userError("Bring in at least three demo leads first.");
    const plans = [
      { inDays: -3, paidCents: 24_000, refundCents: 0 },
      { inDays: -1, paidCents: 18_500, refundCents: 3_500 },
      { inDays: 5, paidCents: 0, refundCents: 0 },
    ];
    for (const [i, plan] of plans.entries()) await outcome(ctx, open[open.length - 1 - i], offered, plan);
    return { done: plans.length };
  },
});

type Offered = Awaited<ReturnType<typeof publishedCatalog>>[number];
async function outcome(ctx: MutationCtx & { companyId: Id<"companies">; company: Doc<"companies">; member: Doc<"members"> }, opportunity: Doc<"salesOpportunities">, offered: Offered, plan: { inDays: number; paidCents: number; refundCents: number }) {
  const { companyId } = ctx;
  const customerId = opportunity.customerId!;
  const now = Date.now();
  const startsAt = startOfLocalDay(now, ctx.company.timezone) + plan.inDays * DAY + 10 * HOUR;
  const price = plan.paidCents || 21_000;
  const note = "Simulated for the sandbox's Meta demo.";
  const propertyId = await ctx.db.insert("properties", { companyId, customerId, address: { line1: "100 Simulated Street", city: "Baltimore", region: "MD", postalCode: "21230" }, kind: "home", status: "active", createdAt: now });
  const draftId = await ctx.db.insert("salesDrafts", { companyId, mode: "booking", segment: "residential", bookingKind: "one_time", opportunityId: opportunity._id, customerId, propertyId, clientKey: `${MARK}:${opportunity._id}`, body: {}, revision: 0, status: "confirmed", createdBy: ctx.member._id, createdAt: now, updatedAt: now });
  const serviceQuoteId = await ctx.db.insert("serviceQuotes", { companyId, serviceId: offered.service._id, versionId: offered.version._id, version: offered.version.version, engineVersion: 1, input: "{}", inputHash: MARK, outcome: "firm", totalCents: price, per: "visit", lines: [], purpose: "sales", createdBy: byMember(ctx), createdAt: now } as never);
  const jobId = await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: offered.version.spec.name.slice(0, 80), scope: note, requiredSkills: [], priceCents: price, startsAt, endsAt: startsAt + 3 * HOUR, status: plan.inDays < 0 ? "completed" : "scheduled", instructions: note, createdAt: now });
  const confirmedAt = Math.min(now, startsAt - DAY);
  const bookingId = await ctx.db.insert("bookings", { companyId, draftId, opportunityId: opportunity._id, customerId, propertyId, kind: "one_time", status: "confirmed", idempotencyKey: `${MARK}:${opportunity._id}`, serviceKey: offered.service.key, versionId: offered.version._id, quoteInput: {}, serviceQuoteId, priceCents: price, slot: { startsAt, endsAt: startsAt + 3 * HOUR, arrivalWindowMinutes: 0, crew: 1, proposed: false }, requirements: { payment: { policy: "after_service", dueNowCents: 0, state: "not_required" }, agreement: { state: "not_required" }, schedule: { state: "confirmed" } }, jobId, handoff: { state: "done", attempts: 1 }, confirmedBy: ctx.member._id, confirmedAt, createdAt: now, updatedAt: now });
  await ctx.db.patch(opportunity._id, { bookingId, stage: "won", qualifiedAt: opportunity.qualifiedAt ?? confirmedAt, quotedAt: opportunity.quotedAt ?? confirmedAt, wonAt: confirmedAt, firstResponseAt: opportunity.firstResponseAt ?? (opportunity.receivedAt ?? opportunity.createdAt) + 12 * 60_000, updatedAt: now });
  if (!plan.paidCents) return;
  const paidAt = Math.min(now, startsAt + 4 * HOUR);
  const invoiceId = await ctx.db.insert("invoices", { companyId, customerId, propertyId, jobId, status: "paid", lines: [], taxRateBps: 0, totals: { subtotalCents: price, discountCents: 0, taxCents: 0, totalCents: price, paidCents: price, refundedCents: plan.refundCents, creditedCents: plan.refundCents, balanceCents: 0, processingCents: 0 }, memo: note, revision: 0, issuedAt: paidAt, paidAt, createdBy: ctx.member._id, createdAt: now, updatedAt: now });
  await ctx.db.insert("payments", { companyId, invoiceId, customerId, amountCents: price, method: "check", source: "manual", status: "succeeded", clientKey: `${MARK}:${opportunity._id}`, manual: { receivedOn: new Date(paidAt).toISOString().slice(0, 10), note, recordedBy: ctx.member._id }, refundedCents: plan.refundCents, succeededAt: paidAt, createdAt: paidAt, updatedAt: now });
}

/** Puts the company back as it was before the demo: its made-up connections, campaigns, leads, people, visits and payments. Nothing else. */
export const reset = ownerMutation({
  args: {},
  handler: async (ctx) => {
    requireSandbox(ctx.company);
    const { companyId } = ctx;
    let removed = 0;
    const drop = async (rows: { _id: Id<"payments"> | Id<"invoices"> | Id<"jobs"> | Id<"bookings"> | Id<"properties"> | Id<"salesDrafts"> | Id<"serviceQuotes"> | Id<"customers"> | Id<"salesOpportunities"> | Id<"salesMessages"> | Id<"salesRuns"> | Id<"tasks"> | Id<"marketingTouches"> | Id<"marketingLeadDeliveries"> | Id<"marketingLeadForms"> | Id<"marketingExternalCampaigns"> | Id<"marketingAdStats"> | Id<"marketingResults"> | Id<"marketingCampaigns"> | Id<"marketingConversionEvents"> | Id<"permissions"> }[]) => {
      for (const row of rows) await ctx.db.delete(row._id);
      removed += rows.length;
    };
    for (const capability of ["leads", "conversions", "ads"] as const) {
      const grant = await liveGrant(ctx, companyId, capability);
      if (grant?.simulated) await endGrant(ctx, { ...grant, subscription: undefined });
    }
    for (const row of await ctx.db.query("marketingConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).take(100)) if (row.site === SIMULATED_SITE) await ctx.db.delete(row._id);
    const deliveries = (await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_received", (q) => q.eq("companyId", companyId)).take(1000)).filter((d) => d.pageId === SIM.page);
    for (const d of deliveries) {
      const opportunity = await opportunityByKey(ctx, companyId, metaLeadKey(d.leadId));
      if (!opportunity) continue;
      const customer = opportunity.customerId ? await ctx.db.get(opportunity.customerId) : null;
      const booking = opportunity.bookingId ? await ctx.db.get(opportunity.bookingId) : null;
      if (booking?.idempotencyKey.startsWith(MARK)) {
        const invoices = await ctx.db.query("invoices").withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", booking.customerId)).take(20);
        await drop((await ctx.db.query("payments").withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", booking.customerId)).take(20)).filter((p) => p.clientKey.startsWith(MARK)));
        await drop(invoices.filter((i) => i.jobId === booking.jobId));
        if (booking.jobId) await drop([{ _id: booking.jobId }]);
        await drop([{ _id: booking._id }, { _id: booking.draftId }, { _id: booking.serviceQuoteId }, { _id: booking.propertyId }]);
      }
      await drop(await ctx.db.query("salesMessages").withIndex("by_company_opportunity", (q) => q.eq("companyId", companyId).eq("opportunityId", opportunity._id)).take(100));
      await drop(await ctx.db.query("salesRuns").withIndex("by_company_opportunity", (q) => q.eq("companyId", companyId).eq("opportunityId", opportunity._id)).take(100));
      if (opportunity.taskId && (await ctx.db.get(opportunity.taskId))) await drop([{ _id: opportunity.taskId }]);
      await drop(await ctx.db.query("marketingTouches").withIndex("by_record", (q) => q.eq("companyId", companyId).eq("recordId", opportunity._id as string)).take(5));
      await drop([{ _id: opportunity._id }]);
      // The invented person goes only when this demo made them and nothing else uses them.
      const others = customer ? await ctx.db.query("salesOpportunities").withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id)).first() : null;
      const visits = customer ? await ctx.db.query("jobs").withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id)).first() : null;
      if (customer?.email?.endsWith("@example.com") && !others && !visits) await drop([{ _id: customer._id }]);
    }
    await drop(deliveries);
    await drop((await ctx.db.query("marketingLeadForms").withIndex("by_company", (q) => q.eq("companyId", companyId).eq("pageId", SIM.page)).take(50)));
    await drop((await ctx.db.query("marketingConversionEvents").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).take(200)).filter((e) => e.datasetId === SIM.dataset));
    for (const id of [SIM.homeCampaign, SIM.officeCampaign, SIM.otherCampaign]) {
      for (const campaign of await ctx.db.query("marketingCampaigns").withIndex("by_company_external", (q) => q.eq("companyId", companyId).eq("launch.externalCampaignId", id)).take(5)) {
        await drop(await ctx.db.query("marketingResults").withIndex("by_campaign_day", (q) => q.eq("companyId", companyId).eq("campaignId", campaign._id)).take(200));
        await drop(await ctx.db.query("marketingTouches").withIndex("by_campaign", (q) => q.eq("companyId", companyId).eq("campaignId", campaign._id)).take(200));
        await drop([{ _id: campaign._id }]);
      }
    }
    await drop(await ctx.db.query("marketingExternalCampaigns").withIndex("by_company_account", (q) => q.eq("companyId", companyId).eq("accountId", SIM.account)).take(20));
    for (const level of ["account", "campaign", "adset", "ad"] as const) await drop(await ctx.db.query("marketingAdStats").withIndex("by_account_level_day", (q) => q.eq("companyId", companyId).eq("accountId", SIM.account).eq("level", level)).take(500));
    await recordEvent(ctx, { companyId, type: "sandbox_meta.reset", actor: byMember(ctx), subject: { table: "companies", id: companyId }, data: { removed } });
    return { removed };
  },
});
