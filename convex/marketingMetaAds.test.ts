/**
 * The gated Meta campaign adapter and conversion feedback (docs/marketing/04-meta-ads.md): both off until a deployment and an
 * Owner turn them on, nothing made twice, nothing spent without an authorization, and a pause called a pause only when Meta says
 * so. Meta is a stand-in that remembers what it was told: mocked, not live provider verification. Nothing is spent.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loseJob, NOW, refusal, start, type T } from "../tests/harness";
import { booked, connectMeta, fakeMeta, META_ENV, metaCompany, notice, person, post, settle, SIM, soon, withForm, type FakeMeta, type M } from "../tests/metaHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { ADS_SCOPES } from "./lib/marketing/metaAds";
import { eventBody, eventJson } from "./lib/marketing/metaDataset";
import { type SpendTerms, termsSummary } from "./lib/marketing/spend";
import { AGREEMENT } from "./marketingConversions";

vi.setConfig({ testTimeout: 60_000 });
const DAY = 86_400_000;
let t: T;
let meta: FakeMeta;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries({ ...META_ENV, META_ADS_MANAGEMENT: "on", META_CONVERSION_FEEDBACK: "on", CONVEX_CLOUD_URL: "https://stoic-gazelle-731.convex.cloud" })) vi.stubEnv(name, value);
  meta = fakeMeta();
  t = start();
});
afterEach(async () => {
  await settle(t);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const campaignRow = (id: Id<"marketingCampaigns">) => t.run((ctx) => ctx.db.get(id)).then((r) => r!);
const steps = () => t.run((ctx) => ctx.db.query("marketingActions").collect());
const made = (kind: string) => [...meta.objects.values()].filter((o) => o.kind === kind);

/** An approved lead campaign with a real, approved picture. */
async function approved(s: M) {
  const assetId = await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(["picture"], { type: "image/png" }));
    const owner = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!;
    return ctx.db.insert("mediaAssets", { companyId: s.companyId, kind: "image", origin: "original", label: "Bright kitchen", storageId, contentType: "image/png", size: 7, adApproval: { state: "approved", by: owner._id, at: NOW }, marketingPermission: { by: owner._id, at: NOW, note: "Agreed in writing." }, createdAt: NOW });
  });
  const campaignId = await s.as.mutation(api.marketing.createCampaign, { companyId: s.companyId, name: "Every other week", goal: "more_recurring", serviceKind: "residential_recurring", channel: "meta_lead_form" });
  const save = async (edit: Record<string, unknown>) => {
    const { current } = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
    return s.as.mutation(api.marketing.saveStage, { companyId: s.companyId, campaignId, versionId: current!.id, revision: current!.revision, edit: edit as never });
  };
  await save({ stage: "goal", value: { goal: "more_recurring", serviceKind: "residential_recurring", serviceKeys: [s.serviceKey], why: "Steady weeks." } });
  await save({ stage: "audience", value: { postalCodes: ["21230", "21224"], cities: [], who: "Busy households nearby.", exclusions: [] } });
  await save({ stage: "offer", value: { kind: "fast_quote", headline: "Your price in minutes", terms: "", problem: "No time to clean.", promise: "The same careful cleaner each visit.", proof: [], callToAction: "Get your price" } });
  await save({ stage: "channel", value: { channel: "meta_lead_form", destinationUrl: "", dailyBudgetCents: 2000, notes: "" } });
  await save({ stage: "creative", value: { primaryTexts: ["Come home to a clean house every other week."], headlines: ["The same cleaner each visit"], descriptions: ["See your price in minutes."], cta: "GET_QUOTE", assetIds: [assetId], leadForm: { intro: "Tell us about your home.", questions: ["How often?"], privacyUrl: "https://harborview.example.com/privacy", thankYou: "We'll be in touch." }, keywords: [], negativeKeywords: [], callouts: [] } });
  await save({ stage: "tracking", value: { source: "facebook", medium: "paid_social", salesNote: "Answer within ten minutes.", autoTagging: false, pixel: false } });
  const { current, problems } = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
  expect(problems.filter((p) => p.level === "block")).toEqual([]);
  await s.as.mutation(api.marketing.approve, { companyId: s.companyId, campaignId, versionId: current!.id, revision: current!.revision });
  return campaignId;
}

async function ready() {
  const s = await metaCompany(t);
  const formId = await withForm(s, meta);
  meta.state.scopes = [...ADS_SCOPES];
  await connectMeta(s, "ads", SIM.account);
  const campaignId = await approved(s);
  const preview = () => s.as.query(api.marketingMetaAds.preview, { companyId: s.companyId, campaignId, formId, notSpecial: true });
  const create = async () => s.as.mutation(api.marketingMetaAds.createPaused, { companyId: s.companyId, campaignId, formId, notSpecial: true, key: (await preview()).key! });
  meta.calls.length = 0;
  return { s, formId, campaignId, preview, create };
}
type R = Awaited<ReturnType<typeof ready>>;

async function authorize({ s, campaignId }: R, over: Partial<SpendTerms> = {}) {
  const terms: SpendTerms = { dailyCents: 2500, minDailyCents: 1000, monthlyCents: 60_000, totalCents: 90_000, startsAt: NOW - DAY, endsAt: NOW + 20 * DAY, operations: ["activate", "resume", "adjust_budget"], ...over };
  await s.as.mutation(api.marketingSpend.authorize, { companyId: s.companyId, campaignId, terms, summary: termsSummary(terms, "America/New_York") });
}
const turnOn = ({ s, campaignId }: R) => s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "activate" });

describe("Meta campaigns, while they are off", () => {
  it("offers nothing, asks Meta for nothing, and keeps the launch package", async () => {
    vi.stubEnv("META_ADS_MANAGEMENT", "");
    const s = await metaCompany(t);
    expect(await refusal(s.as.mutation(api.marketingMetaAccess.startConnect, { companyId: s.companyId, capability: "ads" }))).toMatch(/doesn't run Meta campaigns yet/);
    const campaignId = await approved(s);
    expect(await s.as.query(api.marketingMetaAds.preview, { companyId: s.companyId, campaignId, notSpecial: true })).toMatchObject({ offered: false, view: null, key: null });
    expect(await refusal(s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "create_paused" }))).toMatch(/Launch this one yourself/);
    expect((await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId })).package).not.toBeNull();
    expect(meta.calls).toEqual([]);
  });
});

describe("making a campaign", () => {
  it("shows exactly what will be made, makes each part once and paused, and proves the connection", async () => {
    const r = await ready();
    const { view, problem } = await r.preview();
    expect(problem).toBeNull();
    expect(view).toMatchObject({ account: "Harborview Ads", page: "Harborview Cleaning", dailyCents: 2000, headline: "The same cleaner each visit", destination: 'Your form "Recurring home cleaning quote"' });
    expect(view!.audience).toMatch(/2 ZIP codes: 21224, 21230/);
    await r.create();
    await settle(t);
    expect(["campaign", "creative", "adset", "ad"].map((k) => made(k).length)).toEqual([1, 1, 1, 1]);
    for (const o of meta.objects.values()) if (o.kind !== "creative") expect(o.status, o.kind).toBe("PAUSED");
    expect(made("campaign")[0].params).toMatchObject({ objective: "OUTCOME_LEADS", special_ad_categories: "[]", is_adset_budget_sharing_enabled: "false" });
    expect(made("adset")[0].params).toMatchObject({ daily_budget: "2000", optimization_goal: "LEAD_GENERATION", destination_type: "ON_AD" });
    expect(JSON.parse(made("adset")[0].params.targeting).geo_locations.zips).toEqual([{ key: "US:21224" }, { key: "US:21230" }]);
    expect(await campaignRow(r.campaignId)).toMatchObject({ state: "launched", execution: { platform: "meta", state: "paused", everRan: false }, launch: { externalCampaignId: made("campaign")[0].id } });
    // The token never travels in an address.
    for (const call of meta.writes()) expect(call.path).not.toMatch(/access_token/);
    expect((await r.s.as.query(api.marketingMetaAccess.overview, { companyId: r.s.companyId })).capabilities.find((c) => c.key === "ads")!.state).toBe("active");
    // Pressed again: it's there already.
    expect(await refusal(r.create())).toMatch(/already created|Something changed|Only an approved campaign/);
    expect(made("campaign")).toHaveLength(1);
  });

  it("refuses a preview that is out of date, and anything it can't build", async () => {
    const r = await ready();
    const { key } = await r.preview();
    await t.run(async (ctx) => {
      const version = (await ctx.db.query("marketingCampaignVersions").collect()).find((v) => v.state === "approved")!;
      await ctx.db.patch(version._id, { stages: { ...version.stages, channel: { ...version.stages.channel, dailyBudgetCents: 4000 } } });
    });
    expect(await refusal(r.s.as.mutation(api.marketingMetaAds.createPaused, { companyId: r.s.companyId, campaignId: r.campaignId, formId: r.formId, notSpecial: true, key: key! }))).toMatch(/Something changed/);
    expect((await r.s.as.query(api.marketingMetaAds.preview, { companyId: r.s.companyId, campaignId: r.campaignId, notSpecial: true })).problem).toMatch(/published Instant Form/);
    expect((await r.s.as.query(api.marketingMetaAds.preview, { companyId: r.s.companyId, campaignId: r.campaignId, formId: r.formId, notSpecial: false })).problem).toMatch(/jobs, housing, credit/);
    expect(meta.writes()).toEqual([]);
  });

  it("carries on after a lost answer without making a second one, whether or not Meta had made it", async () => {
    for (const lost of ["after", "before"] as const) {
      meta.objects.clear();
      t = start();
      const r = await ready();
      meta.rules.push({ when: (c) => c.method === "POST" && c.path.endsWith("/adsets"), times: 1, lost });
      await r.create();
      await settle(t);
      expect((await steps()).find((x) => x.kind === "create_paused")!.state).toBe("uncertain");
      expect((await campaignRow(r.campaignId)).execution!.state).toBe("creating");
      vi.setSystemTime(Date.now() + 11 * 60_000);
      await t.mutation(internal.marketingExecution.sweep, {});
      await settle(t);
      expect((await steps()).find((x) => x.kind === "create_paused")!.state).toBe("done");
      expect(["campaign", "creative", "adset", "ad"].map((k) => made(k).length), lost).toEqual([1, 1, 1, 1]);
    }
  });

  it("stops where it is, all paused, when Meta refuses a part or the Owner approves something else meanwhile", async () => {
    const r = await ready();
    meta.rules.push({ when: (c) => c.path.endsWith("/ads") && c.method === "POST", times: 1, status: 400, error: { message: "Invalid parameter", code: 100 } });
    await r.create();
    await settle(t);
    expect(await campaignRow(r.campaignId)).toMatchObject({ state: "approved", execution: { state: "failed" } });
    expect(await refusal(turnOn(r))).toBeTruthy();
    // Trying again picks up the three that exist.
    await r.create();
    await settle(t);
    expect(["campaign", "creative", "adset", "ad"].map((k) => made(k).length)).toEqual([1, 1, 1, 1]);
    expect((await campaignRow(r.campaignId)).execution!.state).toBe("paused");
  });
});

describe("spending", () => {
  async function paused(): Promise<R> {
    const r = await ready();
    await r.create();
    await settle(t);
    return r;
  }

  it("needs the Owner's authorization, sets its end in Meta first, and turns the campaign on last", async () => {
    const r = await paused();
    expect(await refusal(turnOn(r))).toMatch(/no ad-spend authorization/);
    await authorize(r);
    meta.calls.length = 0;
    await turnOn(r);
    await settle(t);
    expect((await campaignRow(r.campaignId)).execution).toMatchObject({ state: "active", everRan: true });
    const writes = meta.writes().map((c) => [c.path.slice(1), c.params.get("status") ?? "end"]);
    const [campaign, adset, ad] = ["campaign", "adset", "ad"].map((k) => made(k)[0].id);
    expect(writes).toEqual([[adset, "end"], [ad, "ACTIVE"], [adset, "ACTIVE"], [campaign, "ACTIVE"]]);
    expect(Date.parse(made("adset")[0].endsAt!)).toBe(NOW + 20 * DAY);
  });

  it("doesn't turn it on over a change made in Ads Manager, or once the authorization or the version no longer holds", async () => {
    const r = await paused();
    await authorize(r);
    made("adset")[0].params.daily_budget = "9900";
    await turnOn(r);
    await settle(t);
    expect((await steps()).at(-1)).toMatchObject({ state: "failed", result: expect.stringMatching(/daily budget was changed in Ads Manager/) });
    expect(made("campaign")[0].status).toBe("PAUSED");
    made("adset")[0].params.daily_budget = "2000";
    // Authorized, asked for, and revoked before the worker got to it.
    await turnOn(r);
    const [auth] = (await t.run((ctx) => ctx.db.query("marketingAdAuthorizations").collect())).filter((a) => a.state === "active");
    await r.s.as.mutation(api.marketingSpend.revoke, { companyId: r.s.companyId, authorizationId: auth._id });
    await settle(t);
    expect(made("campaign")[0].status).toBe("PAUSED");
    expect((await steps()).at(-1)!.state).toBe("cancelled");
  });

  it("changes a budget only inside the authorization, and finds one that was already changed", async () => {
    const r = await paused();
    await authorize(r);
    await turnOn(r);
    await settle(t);
    const adjust = (dailyCents: number) => r.s.as.mutation(api.marketingExecution.campaignStep, { companyId: r.s.companyId, campaignId: r.campaignId, kind: "adjust_budget", dailyCents });
    expect(await refusal(adjust(9000))).toMatch(/more than the \$25 authorized/);
    // Raising needs a fresh reading of what was spent, from Meta.
    expect(await refusal(adjust(2500))).toMatch(/hasn't been read/);
    meta.rules.push({ when: (c) => c.params.get("daily_budget") === "1500", times: 1, lost: "after" });
    await adjust(1500);
    await settle(t);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await t.mutation(internal.marketingExecution.sweep, {});
    await settle(t);
    expect((await campaignRow(r.campaignId)).execution!.dailyCents).toBe(1500);
    expect(meta.writes().filter((c) => c.params.get("daily_budget") === "1500")).toHaveLength(1);
  });

  it("says a pause is pending, then unable to confirm, and never that it is paused until Meta shows it", async () => {
    const r = await paused();
    await authorize(r);
    await turnOn(r);
    await settle(t);
    const pause = async () => (await r.s.as.query(api.marketingMetaAds.operations, { companyId: r.s.companyId, campaignId: r.campaignId }))!;
    meta.rules.push({ when: (c) => c.params.get("status") === "PAUSED", times: 2, lost: "before" });
    await r.s.as.mutation(api.marketingSpend.stopAdvertising, { companyId: r.s.companyId });
    expect((await pause()).pause).toBe("pending");
    await soon(t);
    expect(await pause()).toMatchObject({ state: "active", pause: "unconfirmed", adsManager: expect.stringContaining("adsmanager.facebook.com") });
    // Nothing new can spend from the moment it was pressed.
    expect(await refusal(turnOn(r))).toBeTruthy();
    for (let i = 0; i < 2; i += 1) {
      vi.setSystemTime(Date.now() + 5 * 60_000);
      await t.mutation(internal.marketingExecution.sweep, {});
      await soon(t);
    }
    expect(await pause()).toMatchObject({ state: "paused", pause: null });
    expect(made("campaign")[0].status).toBe("PAUSED");
  });

  // convex/stuckWork.ts: the job that asks Meta died. Before, the pause was never sent, while the Owner was told Selestial kept trying.
  async function running() {
    const r = await paused();
    await authorize(r);
    await turnOn(r);
    await settle(t);
    expect(made("campaign")[0].status).toBe("ACTIVE");
    const look = async (ms: number) => {
      vi.setSystemTime(Date.now() + ms);
      await t.mutation(internal.stuckWork.sweep, {});
      await soon(t);
    };
    const last = async () => (await steps()).at(-1)!;
    return { ...r, look, last };
  }

  it("a pause whose job died is sent again, and the campaign stops spending", async () => {
    const r = await running();
    await r.s.as.mutation(api.marketingExecution.pauseCampaign, { companyId: r.s.companyId, campaignId: r.campaignId });
    await t.mutation(internal.marketingExecution.dispatch, { actionId: (await r.last())._id });
    await loseJob(t, "marketingExecution:dispatch");
    await loseJob(t, "marketingMetaAds:change");
    await t.mutation(internal.marketingExecution.sweep, {});
    expect(made("campaign")[0].status).toBe("ACTIVE");
    await r.look(25 * 60_000);
    expect(made("campaign")[0].status).toBe("PAUSED");
    expect(await campaignRow(r.campaignId)).toMatchObject({ execution: { state: "paused" } });
  });

  it("a pause lost for days is not sent by itself: the Owner is asked whether the campaign should be off", async () => {
    const r = await running();
    await r.s.as.mutation(api.marketingExecution.pauseCampaign, { companyId: r.s.companyId, campaignId: r.campaignId });
    await loseJob(t, "marketingExecution:dispatch");
    await r.look(3 * DAY);
    await t.mutation(internal.marketingExecution.sweep, {});
    await soon(t);
    expect(made("campaign")[0].status).toBe("ACTIVE");
    expect((await steps()).filter((row) => row.kind === "pause").map((row) => row.state)).toEqual(["failed"]);
    expect(await t.run(async (ctx) => (await ctx.db.query("memberNotices").collect()).map((row) => row.headline))).toContain('Check whether "Every other week" should be off');
  });

  it("a start that waited over an hour is dropped, never spent on late", async () => {
    const r = await paused();
    await authorize(r);
    await turnOn(r);
    await loseJob(t, "marketingExecution:dispatch");
    vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
    await t.mutation(internal.stuckWork.sweep, {});
    await soon(t);
    expect(made("campaign")[0].status).toBe("PAUSED");
    expect((await steps()).at(-1)).toMatchObject({ kind: "activate", state: "cancelled", result: expect.stringMatching(/nothing was changed/) });
  });

  it("ignores a look that began before the campaign was paused, so an emergency stop stays one", async () => {
    const r = await paused();
    await authorize(r, { endsAt: NOW + 2 * DAY });
    await turnOn(r);
    await settle(t);
    // The look starts while the campaign is on, and Meta's answer comes back only after the emergency pause.
    const began = (await t.query(internal.marketingMetaAds.watching, { campaignId: r.campaignId }))!;
    expect(began.stateThen).toBe("active");
    vi.stubEnv("META_ADS_MANAGEMENT", "");
    await t.mutation(internal.marketingExecution.sweep, {});
    await settle(t);
    const look = { campaignId: r.campaignId, draftId: began.made!.campaignId!, delivery: "eligible" as const, words: "Turned on.", running: true };
    await t.mutation(internal.marketingExecution.observed, { ...look, stateThen: began.stateThen });
    expect((await campaignRow(r.campaignId)).execution).toMatchObject({ state: "paused", pausedBy: "emergency" });
    // One that began after it, and finds the campaign on, still counts.
    await t.mutation(internal.marketingExecution.observed, { ...look, stateThen: "paused" });
    await settle(t);
    expect((await steps()).at(-1)).toMatchObject({ kind: "pause", cause: "emergency" });
  });

  it("pauses when the authorization ends, when the switch goes off, and before the Owner disconnects", async () => {
    const r = await paused();
    await authorize(r, { endsAt: NOW + 2 * DAY });
    await turnOn(r);
    await settle(t);
    // Disconnecting asks for the pause first and stays connected until Meta confirms.
    expect(await r.s.as.mutation(api.marketingMetaAccess.disconnect, { companyId: r.s.companyId, capability: "ads" })).toEqual({ disconnected: false, pausing: ["Every other week"] });
    await settle(t);
    expect(made("campaign")[0].status).toBe("PAUSED");
    expect(await r.s.as.mutation(api.marketingMetaAccess.disconnect, { companyId: r.s.companyId, capability: "ads" })).toMatchObject({ disconnected: true });

    t = start();
    meta.objects.clear();
    const other = await paused();
    await authorize(other, { endsAt: Date.now() + 2 * DAY, startsAt: Date.now() - DAY });
    await turnOn(other);
    await settle(t);
    vi.stubEnv("META_ADS_MANAGEMENT", "");
    await t.mutation(internal.marketingExecution.sweep, {});
    await settle(t);
    expect(made("campaign")[0].status).toBe("PAUSED");
    expect((await campaignRow(other.campaignId)).execution).toMatchObject({ state: "paused", pausedBy: "emergency" });
  });

  it("leaves campaigns a person runs in Meta alone", async () => {
    const r = await paused();
    meta.state.scopes = ["ads_read"];
    await connectMeta(r.s, "reporting", SIM.account);
    await r.s.as.mutation(api.marketingAdCampaigns.follow, { companyId: r.s.companyId, campaigns: [{ externalId: SIM.officeCampaign, channel: "meta_to_booking" }] });
    meta.calls.length = 0;
    await r.s.as.mutation(api.marketingSpend.stopAdvertising, { companyId: r.s.companyId });
    await settle(t);
    expect(meta.writes()).toEqual([]);
  });
});

describe("conversion feedback", () => {
  const conversions = (s: M) => s.as.query(api.marketingConversions.status, { companyId: s.companyId });
  const events = () => meta.writes().filter((c) => c.path === `/${SIM.dataset}/events`);
  const rows = () => t.run((ctx) => ctx.db.query("marketingConversionEvents").collect());

  async function on(stages: ("qualified" | "scheduled" | "paid")[] = ["qualified", "scheduled", "paid"]) {
    const s = await metaCompany(t);
    await withForm(s, meta);
    meta.state.scopes = ["ads_read"];
    await connectMeta(s, "conversions", SIM.dataset);
    await s.as.mutation(api.marketingConversions.startTest, { companyId: s.companyId, testCode: "test12345" });
    await settle(t);
    await s.as.mutation(api.marketingConversions.setSending, { companyId: s.companyId, on: true, stages, agreed: AGREEMENT });
    meta.calls.length = 0;
    return s;
  }
  const lead = async (id: string) => {
    meta.add({ id, answers: person(Number(id.slice(-2))), ticked: ["text_ok"], at: Date.now() - 1000 });
    await post(t, notice({ id }));
    await settle(t);
  };
  const run = async () => {
    vi.setSystemTime(Date.now() + 3 * 60_000);
    await t.mutation(internal.marketingConversions.sweep, {});
    await settle(t);
  };

  it("stays off until the deployment, a test and the Owner's own yes, in the words they read", async () => {
    const s = await metaCompany(t);
    vi.stubEnv("META_CONVERSION_FEEDBACK", "");
    expect(await refusal(s.as.mutation(api.marketingMetaAccess.startConnect, { companyId: s.companyId, capability: "conversions" }))).toMatch(/isn't switched on/);
    vi.stubEnv("META_CONVERSION_FEEDBACK", "on");
    await connectMeta(s, "conversions", SIM.dataset);
    const turn = (agreed?: string) => s.as.mutation(api.marketingConversions.setSending, { companyId: s.companyId, on: true, stages: ["paid"], ...(agreed ? { agreed } : {}) });
    expect(await refusal(turn(AGREEMENT))).toMatch(/Send a test event first/);
    expect(await refusal(s.as.mutation(api.marketingConversions.startTest, { companyId: s.companyId, testCode: "not a code" }))).toMatch(/starts with TEST/);
    await s.as.mutation(api.marketingConversions.startTest, { companyId: s.companyId, testCode: "TEST777" });
    await settle(t);
    expect(events()).toHaveLength(1);
    expect(events()[0].params.get("test_event_code")).toBe("TEST777");
    expect(await refusal(turn("something else"))).toMatch(/wording changed/);
    expect((await conversions(s)).sending).toMatchObject({ on: false });
    // Off production, only tests are ever sent.
    vi.stubEnv("CONVEX_CLOUD_URL", "https://quiet-otter-123.convex.cloud");
    expect(await refusal(turn(AGREEMENT))).toMatch(/test events only/);
  });

  it("sends each outcome once, with Meta's lead id and the money that arrived, and nothing about the person or their home", async () => {
    const s = await on(["qualified", "paid"]);
    await lead("44444444444440101");
    await booked(s, "44444444444440101", { paidCents: 21_000, completed: true });
    for (let i = 0; i < 3; i += 1) await run();
    const sent = events().map((c) => ({ raw: c.params.get("data")!, data: JSON.parse(c.params.get("data")!)[0] }));
    expect(sent.map((x) => x.data.event_name).sort()).toEqual(["Paid", "Qualified lead"]);
    expect(sent.find((x) => x.data.event_name === "Paid")!.data.custom_data).toMatchObject({ value: 210, currency: "USD" });
    expect(new Set(sent.map((x) => x.data.event_id)).size).toBe(sent.length);
    // The id is a whole number as Meta asks, with every digit.
    expect(sent[0].raw).toContain('"lead_id":44444444444440101');
    for (const { raw } of sent) expect(raw).not.toMatch(/Person|@|410|Secret|Key under|walkthrough|Every other/i);
    expect(events().every((c) => c.params.get("test_event_code") === null)).toBe(true);
    expect((await rows()).every((r) => r.state === "sent")).toBe(true);
  });

  it("sends nothing from before it was on, nothing it wasn't told to, and nothing about someone who asked to be left alone", async () => {
    const s = await on(["qualified"]);
    await lead("44444444444440102");
    await t.run(async (ctx) => {
      const [row] = await ctx.db.query("salesOpportunities").collect();
      await ctx.db.patch(row._id, { qualifiedAt: NOW - 5 * DAY });
    });
    await run();
    expect(events()).toEqual([]);
    await lead("44444444444440103");
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("salesOpportunities").collect()).find((r) => r.dedupeKey!.endsWith("0103"))!;
      await ctx.db.patch(row._id, { qualifiedAt: Date.now() });
      const customer = (await ctx.db.get(row.customerId!))!;
      await ctx.db.insert("suppressions", { companyId: s.companyId, channel: "email", address: customer.email!, scope: "all", reason: "unsubscribe", at: NOW });
    });
    await run();
    expect(events()).toEqual([]);
    expect(await rows()).toMatchObject([{ state: "skipped", problem: expect.stringMatching(/asked not to be contacted/) }]);
  });

  it("tries again with the same id after a problem, shows a refusal, and stops when turned off", async () => {
    const s = await on(["qualified"]);
    await lead("44444444444440104");
    await booked(s, "44444444444440104", { paidCents: 21_000, completed: true });
    meta.rules.push({ when: (c) => c.path.endsWith("/events"), times: 1, status: 500 });
    await run();
    await run();
    expect(events().length).toBeGreaterThanOrEqual(2);
    expect(new Set(events().map((c) => JSON.parse(c.params.get("data")!)[0].event_id)).size).toBe(1);
    expect((await rows())[0].state).toBe("sent");
    await lead("44444444444440105");
    await booked(s, "44444444444440105", { paidCents: 21_000, completed: true });
    meta.rules.push({ when: (c) => c.path.endsWith("/events"), times: 1, status: 403, error: { message: "(#200) no", code: 200 } });
    await run();
    expect((await conversions(s)).events[0]).toMatchObject({ state: "rejected", problem: expect.stringMatching(/check that you manage it/) });
    await s.as.mutation(api.marketingConversions.setSending, { companyId: s.companyId, on: false, stages: [] });
    await lead("44444444444440106");
    await booked(s, "44444444444440106", { paidCents: 21_000, completed: true });
    const before = events().length;
    await run();
    expect(events()).toHaveLength(before);
  });

  it("never calls anything but money paid, and says so in Meta's shape", () => {
    const at = 1_700_000_000_000;
    expect(eventBody({ eventId: "e", stage: "scheduled", leadId: "123456", occurredAt: at, valueCents: 100, currency: "USD" })).toEqual({ event_name: "Cleaning scheduled", event_time: 1_700_000_000, event_id: "e", action_source: "system_generated", user_data: { lead_id: "123456" }, custom_data: { event_source: "crm", lead_event_source: "Selestial" } });
    expect(JSON.parse(eventJson({ eventId: "e", stage: "paid", leadId: "123456", occurredAt: at, valueCents: 21050, currency: "USD" }))[0].custom_data).toMatchObject({ value: 210.5, currency: "USD" });
  });
});
