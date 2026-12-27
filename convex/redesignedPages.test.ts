/**
 * @vitest-environment edge-runtime
 *
 * What the buttons on the redesigned pages do, for the ones no other test ran: each is pressed through the same function
 * the page calls, and what is checked is the record afterwards, not that the call returned.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, begin, BID, draftFor, property, revision, SCOPE, setup as commercial } from "../tests/commercialHarness";
import { dispatchTestEnv, setup as crewSetup } from "../tests/dispatchHarness";
import { addMember, company, drainScheduled, NOW, refusal, start, withLinkSecret } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, homeSpec, PROSPECT, publish } from "../tests/salesHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import { NOT_ALLOWED } from "./lib/errors";
import { mockMarketingDrafter } from "./lib/marketing/drafter";
import { hashToken } from "./lib/recruiter/secrets";

describe("Marketing's buttons", () => {
  let t: ReturnType<typeof start>;
  beforeEach(() => {
    t = start();
    process.env.MARKETING_MODEL = "mock";
    mockMarketingDrafter.draft = null;
  });
  afterEach(async () => {
    await drainScheduled(t);
    delete process.env.MARKETING_MODEL;
  });

  async function campaign() {
    const { as, companyId } = await company(t, "owner-m", "Maple Cleaning");
    billing.seed(companyId, { plan: "operate", grant: 1000 });
    await t.action(internal.billing.syncCompany, { companyId });
    await t.run(async (ctx) => {
      const row = (await ctx.db.get(companyId))!;
      await ctx.db.patch(companyId, { businessSettings: { ...(row.businessSettings ?? {}), serviceAreas: ["78701", "78702"] } });
    });
    const serviceKey = await publish(as, companyId, homeSpec());
    const campaignId = await as.mutation(api.marketing.createCampaign, { companyId, goal: "more_bookings", serviceKind: "residential_one_time", channel: "google_search" });
    const view = () => as.query(api.marketing.campaign, { companyId, campaignId });
    const save = async (edit: unknown) => {
      const { current } = await view();
      return as.mutation(api.marketing.saveStage, { companyId, campaignId, versionId: current!.id, revision: current!.revision, edit: edit as never });
    };
    await save({ stage: "goal", value: { goal: "more_bookings", serviceKind: "residential_one_time", serviceKeys: [serviceKey], why: "Fill weekday openings." } });
    await save({ stage: "audience", value: { postalCodes: ["78701", "78702"], cities: [], who: "Busy households who want a deep clean.", exclusions: [] } });
    await save({ stage: "offer", value: { kind: "fast_quote", headline: "Your price in minutes", terms: "", problem: "No time to clean.", promise: "A clean home, booked online.", proof: [], callToAction: "Get your price" } });
    await save({ stage: "channel", value: { channel: "google_search", destinationUrl: "https://maple.example.com/book", dailyBudgetCents: 2500, notes: "" } });
    await save({ stage: "creative", value: { primaryTexts: [], headlines: ["Home cleaning in Austin", "Book a deep clean online", "Local, careful cleaners"], descriptions: ["See your price and book a time.", "Kitchens and bathrooms done right."], keywords: ["house cleaning austin"], negativeKeywords: [], assetIds: [], keywordMatch: "phrase", callouts: [] } });
    await save({ stage: "tracking", value: { source: "google", medium: "cpc", salesNote: "Answer within 10 minutes.", autoTagging: true, pixel: false } });
    return { as, companyId, campaignId, view, save };
  }

  it("sends a version for approval, sends it back with the reason, and goes back to an earlier one", async () => {
    const s = await campaign();
    const first = (await s.view()).current!;
    await s.as.mutation(api.marketing.submitForReview, { companyId: s.companyId, campaignId: s.campaignId, versionId: first.id });
    expect((await s.view()).current).toMatchObject({ id: first.id, state: "in_review" });
    expect(await refusal(s.as.mutation(api.marketing.requestChanges, { companyId: s.companyId, campaignId: s.campaignId, versionId: first.id, note: " " }))).toMatch(/what should change/);
    await s.as.mutation(api.marketing.requestChanges, { companyId: s.companyId, campaignId: s.campaignId, versionId: first.id, note: "Lead with the price." });
    expect((await s.view()).current).toMatchObject({ state: "draft", note: "Lead with the price." });

    const { current } = await s.view();
    await s.as.mutation(api.marketing.approve, { companyId: s.companyId, campaignId: s.campaignId, versionId: current!.id, revision: current!.revision });
    await s.save({ stage: "offer", value: { ...current!.stages.offer, headline: "A different headline" } });
    const changed = (await s.view()).current!;
    expect(changed.id).not.toBe(first.id);
    const restored = await s.as.mutation(api.marketing.restoreVersion, { companyId: s.companyId, campaignId: s.campaignId, versionId: first.id });
    const now = (await s.view()).current!;
    // A copy as a new draft: the approved version itself is never reopened.
    expect(now).toMatchObject({ id: restored, state: "draft" });
    expect(now.stages.offer.headline).toBe("Your price in minutes");
  });

  it("copies a campaign to another channel without its ads, and stops a draft that hasn't started", async () => {
    const s = await campaign();
    const copyId = await s.as.mutation(api.marketing.duplicate, { companyId: s.companyId, campaignId: s.campaignId, channel: "meta_to_booking" });
    const copy = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId: copyId });
    expect(copy.current!.stages.offer.headline).toBe("Your price in minutes");
    expect(copy.current!.stages.creative.headlines).toEqual([]);
    expect(copy.campaign.trackingCode).not.toBe((await s.view()).campaign.trackingCode);

    // A campaign with something left for Marketing to write.
    const blank = await s.as.mutation(api.marketing.createCampaign, { companyId: s.companyId, goal: "more_bookings", serviceKind: "residential_one_time", channel: "google_search" });
    const { runId } = await s.as.mutation(api.marketingWork.startDraft, { companyId: s.companyId, campaignId: blank });
    await s.as.mutation(api.marketingWork.cancelRun, { companyId: s.companyId, runId });
    expect(await s.as.query(api.marketingWork.run, { companyId: s.companyId, runId })).toMatchObject({ state: "canceled" });
    await drainScheduled(t);
    // The writer never ran and nothing was charged.
    expect(await s.as.query(api.marketingWork.run, { companyId: s.companyId, runId })).toMatchObject({ state: "canceled" });
    expect(await t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).filter((row) => row.state === "completed").length)).toBe(0);
  });
});

describe("Marketing's connections", () => {
  it("finishes, changes and ends a connection only for the Owner who started it, from what Meta listed", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-m", "Maple Cleaning");
    billing.seed(companyId, { plan: "operate", grant: 1000 });
    await t.action(internal.billing.syncCompany, { companyId });
    const now = Date.now();
    const token = "confirm-token-not-real";
    const confirmHash = await hashToken(token);
    const { memberId, adsId } = await t.run(async (ctx) => {
      const memberId = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!._id;
      await ctx.db.insert("marketingPublishConnections", { companyId, provider: "meta_pages", status: "connecting", scopes: ["pages_manage_posts"], pages: [{ id: "555", name: "Maple Cleaning" }], confirmHash, pendingUntil: now + 600_000, connectedBy: memberId, createdAt: now, updatedAt: now });
      const adsId = await ctx.db.insert("marketingConnections", { companyId, provider: "meta", status: "connected", scopes: [], adAccounts: [{ id: "act_1", name: "One" }, { id: "act_2", name: "Two" }], accountId: "act_1", connectedBy: memberId, createdAt: now, updatedAt: now } as never);
      return { memberId, adsId };
    });
    expect(memberId).toBeTruthy();
    const pages = () => t.run((ctx) => ctx.db.query("marketingPublishConnections").first());
    expect(await refusal(as.mutation(api.marketingPublishing.confirmConnect, { companyId, token, pageId: "999" }))).toMatch(/Pages Meta listed/);
    expect(await as.mutation(api.marketingPublishing.confirmConnect, { companyId, token, pageId: "555" })).toMatchObject({ connected: true, page: "Maple Cleaning" });
    expect(await pages()).toMatchObject({ status: "connected", pageId: "555" });
    await as.mutation(api.marketingPublishing.disconnect, { companyId });
    expect(await pages()).toMatchObject({ status: "disconnected" });

    expect(await refusal(as.mutation(api.marketingMeta.chooseAccount, { companyId, accountId: "act_9" }))).toMatch(/ad accounts Meta listed/);
    await as.mutation(api.marketingMeta.chooseAccount, { companyId, accountId: "act_2" });
    expect(await t.run((ctx) => ctx.db.get(adsId))).toMatchObject({ accountId: "act_2" });
    await drainScheduled(t);
  });
});

describe("Cleaners' buttons", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("adds and closes coaching, takes back a request, stops a reminder and changes a subcontractor", async () => {
    const s = await crewSetup(["Lena"]);
    const cleanerId = s.cleaners.Lena;
    const noteId = await s.as.mutation(api.coaching.create, { companyId: s.companyId, cleanerId, kind: "coaching", visibility: "internal", title: "Bathrooms", body: "Do the grout last." });
    const notes = () => s.as.query(api.coaching.list, { companyId: s.companyId, cleanerId });
    expect(JSON.stringify(await notes())).toContain("Do the grout last.");
    await s.as.mutation(api.coaching.resolve, { companyId: s.companyId, noteId, outcome: "Done well on Tuesday." });
    expect(await s.t.run((ctx) => ctx.db.get(noteId))).toMatchObject({ status: "resolved", outcome: "Done well on Tuesday." });

    const requestId = await s.as.mutation(api.personnel.request, { companyId: s.companyId, kind: "end_engagement", cleanerId, reason: "Moved away." });
    await s.as.mutation(api.personnel.withdraw, { companyId: s.companyId, requestId });
    expect(await s.t.run((ctx) => ctx.db.get(requestId))).toMatchObject({ status: "withdrawn" });
    expect((await s.t.run((ctx) => ctx.db.get(cleanerId)))!.status).not.toBe("ended");

    const followUpId = await s.t.run((ctx) => ctx.db.insert("followUps", { companyId: s.companyId, cleanerId, topic: "onboarding", key: "t:1", agent: "recruiter", status: "scheduled", summary: "Insurance is missing.", evidence: [], attempt: 0, dueAt: NOW, createdAt: NOW, updatedAt: NOW }));
    await s.as.mutation(api.cleanerFollowUps.stop, { companyId: s.companyId, followUpId, reason: "They brought it in." });
    expect(await s.t.run((ctx) => ctx.db.get(followUpId))).toMatchObject({ status: "stopped", stopReason: "Stopped by a person: They brought it in." });

    const subcontractorId = await s.as.mutation(api.subcontractors.create, { companyId: s.companyId, name: "Bright Crew LLC", contact: { name: "Ana Ortiz", email: "ana@brightcrew.example" } });
    await s.as.mutation(api.subcontractors.update, { companyId: s.companyId, subcontractorId, name: "Bright Crew", serviceAreas: ["78701"] });
    expect(await s.t.run((ctx) => ctx.db.get(subcontractorId))).toMatchObject({ name: "Bright Crew", serviceAreas: ["78701"] });
  });

  it("puts the starting steps back only for the Owner", async () => {
    const s = await crewSetup(["Lena"]);
    const template = async () => (await s.as.query(api.requirements.template, { companyId: s.companyId })).definitions;
    const [before] = await template();
    await s.as.mutation(api.requirements.restoreDefaults, { companyId: s.companyId });
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("requirementDefinitions").collect()).find((item) => item.key === before!.key)!;
      await ctx.db.patch(row._id, { label: "Something else" });
    });
    const manager = await addMember(s.t, s.as, s.companyId, "manager-r", "manager");
    expect(await refusal(manager.mutation(api.requirements.restoreDefaults, { companyId: s.companyId }))).toBe(NOT_ALLOWED);
    await s.as.mutation(api.requirements.restoreDefaults, { companyId: s.companyId });
    expect((await template()).find((row) => row.key === before!.key)!.label).not.toBe("Something else");
  });

  it("keeps a building's file and takes it away again", async () => {
    const s = await crewSetup(["Lena"]);
    await s.t.run((ctx) => ctx.db.patch(s.place.propertyId, { kind: "office" }));
    const seen = async () => {
      const answer = await s.as.query(api.commercialFacilities.view, { companyId: s.companyId, propertyId: s.place.propertyId, asOf: NOW });
      if (!answer?.allowed) throw new Error("expected the building");
      return answer;
    };
    const storageId = await s.t.run((ctx) => ctx.storage.store(new Blob(["%PDF-1.4 floor plan"], { type: "application/pdf" })));
    await s.as.mutation(api.commercialFacilities.addFile, { companyId: s.companyId, propertyId: s.place.propertyId, revision: (await seen()).revision, storageId, name: "Floor plan" });
    expect(JSON.stringify(await seen())).toContain("Floor plan");
    await s.as.mutation(api.commercialFacilities.removeFile, { companyId: s.companyId, propertyId: s.place.propertyId, revision: (await seen()).revision, storageId });
    expect(JSON.stringify(await seen())).not.toContain("Floor plan");
    expect(await s.t.run((ctx) => ctx.db.system.get(storageId))).toBeNull();
  });
});

describe("Sales' and clients' buttons", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = agentTestEnv();
  });
  afterEach(() => undo());

  it("keeps a note, hands a conversation back, sets the time and settles who the client is", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, "House cleaning please, 3 bed 2 bath, 78701", "evt-buttons");
    await flush(s.t);
    const opportunityId = (await s.opportunities()).at(-1)!._id;
    await s.as.mutation(api.salesConversations.note, { companyId: s.companyId, opportunityId, body: "Has two dogs." });
    expect(JSON.stringify((await s.opportunity(opportunityId)).thread)).toContain("Has two dogs.");

    const row = () => s.t.run(async (ctx) => (await ctx.db.get(opportunityId))!);
    await s.as.mutation(api.salesInquiries.takeOver, { companyId: s.companyId, opportunityId });
    expect((await row()).followUps).toBe("paused");
    await s.as.mutation(api.salesInquiries.handBack, { companyId: s.companyId, opportunityId });
    expect((await row()).followUps).not.toBe("paused");
    await flush(s.t);

    const slot = (startsAt: number) => s.as.mutation(api.salesInquiries.setSlot, { companyId: s.companyId, opportunityId, startsAt });
    expect(await refusal(slot(Date.now() - 1000))).toMatch(/already passed/);
    const startsAt = Date.now() + 3 * 86_400_000;
    await slot(startsAt);
    expect((await row()).timing?.slot?.startsAt).toBe(startsAt);

    // Two records could be this person: a person says which one it is, and the spare record is set aside.
    const sameAs = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Maria L", kind: "home" });
    const spare = (await row()).customerId!;
    await s.t.run((ctx) => ctx.db.patch(opportunityId, { match: { state: "needs_review", candidates: [sameAs] } }));
    await s.as.mutation(api.salesInquiries.resolveMatch, { companyId: s.companyId, opportunityId, sameAs });
    expect(await row()).toMatchObject({ customerId: sameAs, match: { state: "matched" } });
    expect((await s.t.run((ctx) => ctx.db.get(spare)))!.status).toBe("archived");
    await flush(s.t);
  });

  it("cancels a follow-up before it is due, and nothing that has gone", async () => {
    const s = await agentSetup();
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Dana Whitfield", kind: "home" });
    const put = (status: "held" | "sent") => s.t.run((ctx) => ctx.db.insert("messages", { companyId: s.companyId, customerId, purpose: "customer_message", body: "Checking in", to: "+15125550123", attempts: 0, dedupeKey: `m-${status}`, status, queuedAt: Date.now(), scheduledFor: Date.now() + 3_600_000 } as never));
    const [waiting, gone] = [await put("held"), await put("sent")];
    await s.as.mutation(api.clientConversations.cancelScheduled, { companyId: s.companyId, messageId: waiting });
    expect(await s.t.run((ctx) => ctx.db.get(waiting))).toMatchObject({ status: "not_sent", refusal: "follow_up_cancelled" });
    expect(await refusal(s.as.mutation(api.clientConversations.cancelScheduled, { companyId: s.companyId, messageId: gone }))).toMatch(/already gone/);
  });

  it("gives clients an owner", async () => {
    const s = await agentSetup();
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Dana Whitfield", kind: "home" });
    const memberId = await s.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId)!._id);
    await s.as.mutation(api.clients.assignOwner, { companyId: s.companyId, customerIds: [customerId], accountOwnerId: memberId });
    expect((await s.t.run((ctx) => ctx.db.get(customerId)))!.accountOwnerId).toBe(memberId);
    await s.as.mutation(api.clients.assignOwner, { companyId: s.companyId, customerIds: [customerId], accountOwnerId: null });
    expect((await s.t.run((ctx) => ctx.db.get(customerId)))!.accountOwnerId).toBeUndefined();
  });
});

describe("Commercial buttons", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("says a site's costs for a month are all in, takes that back, and starts a paused site again", async () => {
    await withLinkSecret(async () => {
      const s = await commercial();
      const draftId = await draftFor(s, [{ key: "hq", propertyId: await property(s, "1 Main St"), matrix: SCOPE }], s.as, { invoiceFrequency: "fixed_monthly", fixedMonthly: { timing: "start", partMonth: "days" } });
      const saved = await s.as.mutation(api.commercialBids.save, { companyId: s.companyId, draftId, siteKey: "hq", name: "Three evenings", input: BID });
      await s.as.mutation(api.commercialBids.apply, { companyId: s.companyId, bidId: saved.bidId, revision: await revision(s, draftId), basis: "direct" });
      const { setupId } = await accept(s, draftId);
      await begin(s, setupId, "hq");
      const contractId = (await s.as.query(api.commercialContracts.forSetup, { companyId: s.companyId, setupId }))!._id;
      const months = () => s.t.run((ctx) => ctx.db.query("siteMonths").collect());
      const confirm = (complete: boolean, as = s.as) => as.mutation(api.commercialBilling.confirmCosts, { companyId: s.companyId, contractId, siteKey: "hq", month: "2027-03", complete });
      expect(await refusal(confirm(true, await addMember(s.t, s.as, s.companyId, "manager-c", "manager")))).toBe(NOT_ALLOWED);
      await confirm(true);
      expect(await months()).toMatchObject([{ siteKey: "hq", month: "2027-03" }]);
      await confirm(false);
      expect(await months()).toEqual([]);

      const plan = await s.t.run(async (ctx) => (await ctx.db.query("recurringPlans").first())!);
      await s.as.mutation(api.plans.pause, { companyId: s.companyId, planId: plan._id, from: "2027-04-05", reason: "Renovation" });
      const { made } = await s.as.mutation(api.plans.resume, { companyId: s.companyId, planId: plan._id, from: "2027-04-12" });
      expect(made).toBeGreaterThan(0);
      const after = (await s.t.run((ctx) => ctx.db.get(plan._id)))!;
      expect(after.status).toBe("active");
      expect(after.pause).toBeUndefined();
      await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    });
  });
});
