/**
 * Platform review (P2-122, P2-123, P3-111, P3-112, P4-099): lead attribution from a Meta leads file, the claims
 * check re-run at launch and at post, one external campaign id per campaign, audience cities outside the company's
 * recorded cities, and an entry's source kept to Owners and Managers. Every provider is mocked: nothing reaches
 * Meta, Google or a model.
 *
 * @vitest-environment edge-runtime
 */
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, drainScheduled, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setKnowledgeModelForTests } from "./lib/knowledge/model";

const AREAS = ["78701", "78702", "78703"];
const DAY = 24 * 60 * 60 * 1000;

async function setup(t: T, subject = "owner-za", name = "Aspen Cleaning") {
  const owner = await company(t, subject, name);
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  await t.run(async (ctx) => {
    const row = (await ctx.db.get(owner.companyId))!;
    await ctx.db.patch(owner.companyId, { businessSettings: { ...(row.businessSettings ?? {}), serviceAreas: AREAS } });
  });
  const serviceKey = await publish(owner.as, owner.companyId, homeSpec());
  return { t, ...owner, serviceKey };
}
type S = Awaited<ReturnType<typeof setup>>;

/** A Google Search campaign with every stage filled in, ready for approval. */
async function readyCampaign(s: S, input: { headline?: string; cities?: string[] } = {}) {
  const campaignId = await s.as.mutation(api.marketing.createCampaign, { companyId: s.companyId, goal: "more_bookings", serviceKind: "residential_one_time", channel: "google_search" });
  const save = async (edit: Record<string, unknown>) => {
    const view = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
    return s.as.mutation(api.marketing.saveStage, { companyId: s.companyId, campaignId, versionId: view.current!.id, revision: view.current!.revision, edit: edit as never });
  };
  await save({ stage: "goal", value: { goal: "more_bookings", serviceKind: "residential_one_time", serviceKeys: [s.serviceKey], why: "Fill weekday openings." } });
  await save({ stage: "audience", value: { postalCodes: ["78701", "78702"], cities: input.cities ?? [], who: "Busy households who want a reliable deep clean.", exclusions: [] } });
  await save({ stage: "offer", value: { kind: "fast_quote", headline: "Your price in minutes", terms: "", problem: "No time to clean.", promise: "A clean home, booked online.", proof: [], callToAction: "Get your price" } });
  await save({ stage: "channel", value: { channel: "google_search", destinationUrl: "https://aspen.example.com/book", dailyBudgetCents: 2500, notes: "" } });
  await save({ stage: "creative", value: { primaryTexts: [], headlines: [input.headline ?? "Home cleaning in Austin", "Book a deep clean online", "Local, careful cleaners"], descriptions: ["See your price and book a time that suits you.", "Kitchens, bathrooms and floors, done right."], assetIds: [], keywords: ["house cleaning austin", "deep cleaning service"], negativeKeywords: ["jobs"], keywordMatch: "phrase", callouts: [] } });
  await save({ stage: "tracking", value: { source: "google", medium: "cpc", salesNote: "They saw a fast online price. Answer within 10 minutes.", autoTagging: true, pixel: false } });
  return campaignId;
}

async function approved(s: S, input: { headline?: string; cities?: string[] } = {}) {
  const campaignId = await readyCampaign(s, input);
  const view = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
  await s.as.mutation(api.marketing.approve, { companyId: s.companyId, campaignId, versionId: view.current!.id, revision: view.current!.revision });
  return campaignId;
}

async function launched(s: S, externalCampaignId: string) {
  const campaignId = await approved(s);
  await s.as.mutation(api.marketing.markLaunched, { companyId: s.companyId, campaignId, externalCampaignId });
  return campaignId;
}

const codeOf = async (s: S, campaignId: Id<"marketingCampaigns">) => (await s.t.run((ctx) => ctx.db.get(campaignId)))!.trackingCode;

const ENV = { MARKETING_MODEL: "mock", CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test" };

describe("Lead attribution by the lead's own Meta campaign id", () => {
  let t: T;
  beforeEach(() => {
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
  });

  // P2-122. Before the repair: importing from a campaign's page credited every lead in the file to that campaign,
  // even a lead whose Meta campaign id named another launched campaign; without a chosen campaign, only the 200 most
  // recently updated campaigns were searched.
  it("credits each lead to the launched campaign its own Meta id names, and the chosen campaign only the rest", async () => {
    const s = await setup(t);
    const spring = await launched(s, "120001");
    const summer = await launched(s, "120002");
    const when = new Date(Date.now() - DAY).toISOString();
    const text = [
      "id,created_time,campaign_id,campaign_name,form_name,full_name,email,phone_number,zip_code",
      `l:1111111111111,${when},120002,Summer,Quote form,Pat Lee,pat@example.com,,78701`,
      `l:2222222222222,${when},,,Quote form,Sam Roe,sam@example.com,,78702`,
      `l:3333333333333,${when},999999,Elsewhere,Quote form,Kim Poe,kim@example.com,,78701`,
    ].join("\n");
    // Imported from Spring's page.
    expect(await s.as.mutation(api.marketingLeads.importLeads, { companyId: s.companyId, campaignId: spring, fileName: "leads.csv", text, kind: "residential" })).toMatchObject({ added: 3, matched: 3 });
    const opportunities = await t.run((ctx) => ctx.db.query("salesOpportunities").collect());
    const campaignOf = (key: string) => opportunities.find((o) => o.dedupeKey === `meta-lead:${key}`)!.intake?.campaign;
    const [springCode, summerCode] = [await codeOf(s, spring), await codeOf(s, summer)];
    expect(campaignOf("1111111111111")).toBe(summerCode);
    expect(campaignOf("2222222222222")).toBe(springCode);
    expect(campaignOf("3333333333333")).toBe(springCode);
    // Each counted once, for the campaign it came from.
    const touches = await t.run((ctx) => ctx.db.query("marketingTouches").collect());
    const byRecord = new Map(opportunities.map((o) => [o._id as string, o.dedupeKey]));
    expect(touches.map((touch) => [byRecord.get(touch.recordId), touch.campaignId]).sort()).toEqual(
      [
        ["meta-lead:1111111111111", summer],
        ["meta-lead:2222222222222", spring],
        ["meta-lead:3333333333333", spring],
      ].sort(),
    );
  });
});

describe("Claims re-checked at launch and at post", () => {
  let t: T;
  beforeEach(() => {
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
  });

  // P2-123. Before the repair: recording a launch never re-ran the claims check, so a campaign approved with a claim
  // that was withdrawn since was recorded as launched.
  it("refuses to record a launch when a claim in the approved version is no longer confirmed", async () => {
    const s = await setup(t);
    const claimId = await s.as.mutation(api.marketing.confirmClaim, { companyId: s.companyId, kind: "insured", text: "Fully insured cleaners" });
    const campaignId = await approved(s, { headline: "Fully insured cleaners" });
    await s.as.mutation(api.marketing.removeClaim, { companyId: s.companyId, claimId });
    const words = await refusal(s.as.mutation(api.marketing.markLaunched, { companyId: s.companyId, campaignId, externalCampaignId: "1234567890" }));
    expect(words).toMatch(/insured/i);
    expect(words).toMatch(/edit .*approve it again/i);
    const row = (await t.run((ctx) => ctx.db.get(campaignId)))!;
    expect(row.state).toBe("approved");
    expect(row.launch).toBeUndefined();
    // Confirmed again, the same approved version can be recorded as launched.
    await s.as.mutation(api.marketing.confirmClaim, { companyId: s.companyId, kind: "insured", text: "Fully insured cleaners" });
    expect(await s.as.mutation(api.marketing.markLaunched, { companyId: s.companyId, campaignId, externalCampaignId: "1234567890" })).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(campaignId)))!.state).toBe("launched");
  });

  // P2-123. Before the repair: as above for marking a post posted.
  it("refuses to mark a post posted when a claim in it is no longer confirmed", async () => {
    const s = await setup(t);
    const claimId = await s.as.mutation(api.marketing.confirmClaim, { companyId: s.companyId, kind: "insured", text: "We are fully insured" });
    const day = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10);
    const itemId = await s.as.mutation(api.marketingContent.saveItem, { companyId: s.companyId, day, channel: "facebook", format: "text", pillar: "local", title: "Insured team", caption: "We are fully insured, serving your street.", assetIds: [], needs: [] });
    await s.as.mutation(api.marketingContent.approveItem, { companyId: s.companyId, itemId, revision: 0 });
    await s.as.mutation(api.marketing.removeClaim, { companyId: s.companyId, claimId });
    const words = await refusal(s.as.mutation(api.marketingContent.markPosted, { companyId: s.companyId, itemId, url: "https://facebook.com/aspen/posts/1" }));
    expect(words).toMatch(/insured/i);
    expect(words).toMatch(/edit .*approve it again/i);
    expect((await t.run((ctx) => ctx.db.get(itemId)))!).toMatchObject({ state: "approved" });
    expect((await t.run((ctx) => ctx.db.get(itemId)))!.postedAt).toBeUndefined();
  });
});

describe("One external campaign id per campaign", () => {
  let t: T;
  beforeEach(() => {
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
  });

  // P3-111. Before the repair: two campaigns could record the same ad platform campaign id, so its results and leads
  // could be credited to either.
  it("refuses a campaign id another campaign of the company already has, and lets a campaign record its own again", async () => {
    const s = await setup(t);
    const first = await launched(s, "1234567890");
    const second = await approved(s);
    // The same id, as pasted with dashes.
    expect(await refusal(s.as.mutation(api.marketing.markLaunched, { companyId: s.companyId, campaignId: second, externalCampaignId: "123-456-7890" }))).toMatch(/already recorded for another campaign/);
    expect((await t.run((ctx) => ctx.db.get(second)))!.launch).toBeUndefined();
    // The first campaign records its own id again, with more detail.
    expect(await s.as.mutation(api.marketing.markLaunched, { companyId: s.companyId, campaignId: first, externalCampaignId: "1234567890", externalAdSetIds: ["555"] })).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(first)))!.launch).toMatchObject({ externalCampaignId: "1234567890", externalAdSetIds: ["555"] });
    // Another company may record the same id for its own campaign.
    const other = await setup(t, "owner-zb", "Birch Cleaning");
    expect(await other.as.mutation(api.marketing.markLaunched, { companyId: other.companyId, campaignId: await approved(other), externalCampaignId: "1234567890" })).toBeNull();
    // A different id is fine.
    expect(await s.as.mutation(api.marketing.markLaunched, { companyId: s.companyId, campaignId: second, externalCampaignId: "2222222222" })).toBeNull();
  });
});

describe("Audience cities against the company's recorded cities", () => {
  let t: T;
  beforeEach(() => {
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
  });

  // P4-099. Before the repair: audience cities were never compared with where the company works; only ZIP codes were.
  it("warns, without blocking, about a city the company doesn't record, and says nothing when it records none", async () => {
    const s = await setup(t);
    // No cities recorded yet: no city warning.
    const quiet = await readyCampaign(s, { cities: ["Dallas"] });
    let view = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId: quiet });
    expect(view.problems.filter((p) => p.stage === "audience")).toEqual([]);

    await s.as.mutation(api.marketing.saveSetup, { companyId: s.companyId, goals: ["more_bookings"], serviceKinds: ["residential_one_time"], focusServiceKeys: [], postalCodes: AREAS, cities: ["Austin, TX", "Round Rock"], channels: ["google_search"], voice: "", avoid: [], prefilled: [] });
    const campaignId = await readyCampaign(s, { cities: ["Austin", "round rock", "Dallas"] });
    view = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
    const audience = view.problems.filter((p) => p.stage === "audience");
    expect(audience).toHaveLength(1);
    expect(audience[0].level).toBe("warn");
    expect(audience[0].words).toMatch(/Dallas/);
    expect(audience[0].words).not.toMatch(/Austin|Round Rock/i);
    // A warning, not a block: it can still be approved.
    expect(view.problems.filter((p) => p.level === "block")).toEqual([]);
    await s.as.mutation(api.marketing.approve, { companyId: s.companyId, campaignId, versionId: view.current!.id, revision: view.current!.revision });
    expect((await t.run((ctx) => ctx.db.get(campaignId)))!.state).toBe("approved");
  });
});

describe("An entry's source is the Owner's and Managers'", () => {
  const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    setKnowledgeModelForTests({
      organize: async () => ({ ok: false, state: "failed", note: "Not used here." }),
      read: async () => ({ ok: false, state: "failed", note: "Not used here." }),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    setKnowledgeModelForTests(null);
  });

  const p = (text: string, style?: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
  const docx = (paragraphs: string) => zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}</w:body></w:document>`) });

  // P3-112. Before the repair: an entry showed any reader, Office included, its source's label, kind, status and
  // link, though sources are the Owner's and Managers' only.
  it("shows an entry's source to Owners and Managers, and none to Office", async () => {
    const t = start();
    const owner = await company(t, "owner-zk", "Knowledge Cleaning");
    const manager = await addMember(t, owner.as, owner.companyId, "manager-zk", "manager");
    const office = await addMember(t, owner.as, owner.companyId, "office-zk", "office");
    await owner.as.mutation(api.knowledgeBase.start, { companyId: owner.companyId });
    const bytes = docx(p("Keys", "Heading1") + p("Keys are stored in a locked box at the office.") + p("Supplies", "Heading1") + p("We bring all supplies."));
    const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })));
    const added = await owner.as.mutation(api.knowledgeSources.addUpload, { companyId: owner.companyId, storageId, name: "Ops handbook.docx", keepOriginal: false });
    await settle(t);
    await owner.as.mutation(api.knowledgeSources.draft, { companyId: owner.companyId, sourceId: added.sourceId, how: "plain" });
    const [entry] = await owner.as.query(api.knowledgeBase.library, { companyId: owner.companyId });
    await owner.as.mutation(api.knowledgeBase.settings, { companyId: owner.companyId, entryId: entry.id, access: "everyone" });
    await owner.as.mutation(api.knowledgeBase.submit, { companyId: owner.companyId, entryId: entry.id });
    await owner.as.mutation(api.knowledgeBase.approve, { companyId: owner.companyId, entryId: entry.id, version: 1 });

    expect((await owner.as.query(api.knowledgeBase.entry, { companyId: owner.companyId, entryId: entry.id })).source).toMatchObject({ id: added.sourceId, label: "Ops handbook.docx", kind: "upload" });
    expect((await manager.query(api.knowledgeBase.entry, { companyId: owner.companyId, entryId: entry.id })).source).toMatchObject({ id: added.sourceId, label: "Ops handbook.docx" });
    // Office reads the entry, but not where it came from.
    const seen = await office.query(api.knowledgeBase.entry, { companyId: owner.companyId, entryId: entry.id });
    expect(seen.title).toBe(entry.title);
    expect(seen.source).toBeNull();
    expect(JSON.stringify(seen)).not.toContain("Ops handbook");
  });
});
