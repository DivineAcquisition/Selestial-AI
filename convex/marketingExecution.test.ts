/**
 * Marketing's execution (docs/marketing/02-execution.md), end to end through the real functions: permissions that
 * start on Ask me first or Off, approval that never authorizes spend, the Owner's ad-spend authorization checked at
 * every stage, posts published only once the platform confirms them and never twice, campaigns created paused, Stop
 * Advertising, and every step checked again when it runs.
 *
 * Every provider is a fake: nothing reaches Meta, Google or the network, nothing is posted and nothing is spent.
 * These are mocked API tests, not live provider verification.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, loseJob, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { authorityFor } from "./lib/authority";
import { prepareStep } from "./lib/marketing/execution";
import { MARKETING_TOOLS } from "./lib/chat/marketingTools";
import type { ToolCtx } from "./lib/chat/tools";
import { termsSummary, type SpendTerms } from "./lib/marketing/spend";
import { seal } from "./lib/recruiter/secrets";
import { SCOPE } from "./lib/google/features";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 5)));
const ENV = { MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test", MARKETING_MODEL: "mock", META_MARKETING_APP_ID: "1234567890", META_MARKETING_APP_SECRET: "meta-secret-not-real" };
const AGENT = { kind: "agent" as const, agent: "marketing" as const };
const DAY = 86_400_000;

type Call = { method: string; path: string; body: string };
/** A fake Graph API: records every call, never touches the network. `lose` makes the next post's answer vanish after it was made. */
function fakeMeta(opts: { lose?: boolean } = {}) {
  const calls: Call[] = [];
  const posts: { id: string; message: string }[] = [];
  let lose = opts.lose ?? false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : "";
      const path = url.pathname.replace(/^\/v\d+\.\d+/, "");
      calls.push({ method, path, body });
      const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
      if (method === "GET" && path === "/555") return reply({ access_token: "page-token" });
      if (method === "POST" && path === "/555/feed") {
        const message = new URLSearchParams(body).get("message") ?? "";
        posts.push({ id: `555_${posts.length + 1}`, message });
        if (lose) {
          lose = false;
          throw new TypeError("connection reset");
        }
        return reply({ id: `555_${posts.length}` });
      }
      if (method === "GET" && path === "/555/posts") return reply({ data: posts.map((p) => ({ id: p.id, message: p.message, permalink_url: `https://facebook.test/${p.id}` })) });
      if (method === "POST" && path === "/777/media") return reply({ id: "container-1" });
      if (method === "POST" && path === "/777/media_publish") return reply({ id: "ig-1" });
      if (method === "GET" && path === "/ig-1") return reply({ permalink: "https://instagram.test/p/1" });
      if (method === "GET" && path.startsWith("/555_")) return reply({ permalink_url: `https://facebook.test/${path.slice(1)}` });
      return reply({ error: { message: "not faked", code: 100 } }, 400);
    }),
  );
  return { calls, posts, feedPosts: () => calls.filter((c) => c.method === "POST" && c.path === "/555/feed") };
}

async function setup(t: T, subject = "owner-x", name = "Maple Cleaning") {
  const owner = await company(t, subject, name);
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  const serviceKey = await publish(owner.as, owner.companyId, homeSpec());
  const memberId = await t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company_user", (q) => q.eq("companyId", owner.companyId)).first())!._id);
  return { t, ...owner, serviceKey, memberId };
}
type S = Awaited<ReturnType<typeof setup>>;

async function connectPublishing(s: S, instagram = true) {
  const id = await s.t.run((ctx) => ctx.db.insert("marketingPublishConnections", { companyId: s.companyId, provider: "meta_pages", status: "connected", scopes: ["pages_show_list", "pages_read_engagement", "pages_manage_posts", ...(instagram ? ["instagram_basic", "instagram_content_publish"] : [])], pages: [{ id: "555", name: "Maple Cleaning", ...(instagram ? { instagramId: "777", instagramName: "maple" } : {}) }], pageId: "555", connectedBy: s.memberId, createdAt: Date.now(), updatedAt: Date.now() }));
  const sealedToken = (await seal("user-token-not-real", `marketing-meta-pages:${id}`))!;
  await s.t.run((ctx) => ctx.db.patch(id, { sealedToken }));
  return id;
}

async function connectAds(s: S) {
  await s.t.run(async (ctx) => {
    const connectionId = await ctx.db.insert("googleConnections", { companyId: s.companyId, googleSub: "sub", email: "o@maple.test", status: "connected", grantedScopes: [SCOPE.ads], connectedBy: s.memberId, connectedAt: Date.now(), feature: "ads" } as never);
    await ctx.db.insert("googleResources", { companyId: s.companyId, connectionId, kind: "ads_account", externalId: "1234567890", label: "Maple Ads", access: "verified", addedBy: s.memberId, createdAt: Date.now() });
  });
}

async function approvedPost(s: S, over: Record<string, unknown> = {}) {
  const now = Date.now();
  return s.t.run((ctx) => ctx.db.insert("marketingContentItems", { companyId: s.companyId, month: "2027-03", day: "2027-03-05", channel: "facebook", format: "text", pillar: "tips", title: "Fridge tips", caption: "Three quick steps to a clean fridge.", assetIds: [], needs: [], state: "approved", origin: "agent", revision: 1, approvedBy: s.memberId, approvedAt: now, createdAt: now, updatedAt: now, ...over } as never));
}

async function setLevel(s: S, action: string, level: "off" | "propose" | "execute_and_report" | "execute", limits: { perActionCents?: number; perDayCents?: number } = {}) {
  await s.t.run(async (ctx) => {
    const row = await ctx.db.query("permissions").withIndex("by_company_action", (q) => q.eq("companyId", s.companyId).eq("action", action)).unique();
    if (row) await ctx.db.patch(row._id, { level, ...limits });
    else await ctx.db.insert("permissions", { companyId: s.companyId, action, level, ...limits, updatedBy: s.memberId, updatedAt: Date.now() } as never);
  });
}

/** A Google Search campaign, approved. */
async function approvedCampaign(s: S, headline = "Home cleaning in Austin") {
  const campaignId = await s.as.mutation(api.marketing.createCampaign, { companyId: s.companyId, goal: "more_bookings", serviceKind: "residential_one_time", channel: "google_search" });
  const save = async (edit: Record<string, unknown>) => {
    const view = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
    return s.as.mutation(api.marketing.saveStage, { companyId: s.companyId, campaignId, versionId: view.current!.id, revision: view.current!.revision, edit: edit as never });
  };
  await save({ stage: "goal", value: { goal: "more_bookings", serviceKind: "residential_one_time", serviceKeys: [s.serviceKey], why: "Fill weekday openings." } });
  await save({ stage: "audience", value: { postalCodes: ["78701", "78702"], cities: [], who: "Busy households who want a reliable deep clean.", exclusions: [] } });
  await save({ stage: "offer", value: { kind: "fast_quote", headline: "Your price in minutes", terms: "", problem: "No time to clean.", promise: "A spotless home, booked online.", proof: [], callToAction: "Get your price" } });
  await save({ stage: "channel", value: { channel: "google_search", destinationUrl: "https://maple.example.com/book", dailyBudgetCents: 2500, notes: "" } });
  await save({ stage: "creative", value: { primaryTexts: [], headlines: [headline, "Book a deep clean online", "Local, careful cleaners"], descriptions: ["See your price and book a time that suits you.", "Kitchens, bathrooms and floors, done right."], assetIds: [], keywords: ["house cleaning austin", "deep cleaning service"], negativeKeywords: ["jobs"], keywordMatch: "phrase", callouts: [] } });
  await save({ stage: "tracking", value: { source: "google", medium: "cpc", salesNote: "They saw a fast online price. Answer within 10 minutes.", autoTagging: true, pixel: false } });
  const view = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
  await s.as.mutation(api.marketing.approve, { companyId: s.companyId, campaignId, versionId: view.current!.id, revision: view.current!.revision });
  return campaignId;
}

/** Creates it paused through the real path, and plays Google's confirmation. */
async function createdPaused(s: S, campaignId: Id<"marketingCampaigns">) {
  await s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "create_paused" });
  await s.t.finishAllScheduledFunctions(vi.runAllTimers);
  const draft = await s.t.run(async (ctx) => (await ctx.db.query("googleAdDrafts").collect()).find((d) => d.marketing?.campaignId === campaignId)!);
  await s.t.mutation(internal.googleAds.campaignCreated, { draftId: draft._id, resourceName: "customers/1234567890/campaigns/9001" });
  return draft;
}

const terms = (over: Partial<SpendTerms> = {}): SpendTerms => ({ dailyCents: 2500, minDailyCents: 1000, monthlyCents: 60_000, totalCents: 100_000, startsAt: Date.now() - 60_000, endsAt: Date.now() + 30 * DAY, operations: ["activate", "resume", "adjust_budget"], ...over });
async function authorize(s: S, campaignId: Id<"marketingCampaigns">, over: Partial<SpendTerms> = {}) {
  const t = terms(over);
  return s.as.mutation(api.marketingSpend.authorize, { companyId: s.companyId, campaignId, terms: t, summary: termsSummary(t, "America/Chicago") });
}

/** Plays the marketing_ads job: the claim, then Google's confirmation. */
async function runAdsJob(s: S, status: "ENABLED" | "PAUSED", dailyCents?: number) {
  const job = await s.t.run(async (ctx) => (await ctx.db.query("googleJobs").collect()).filter((j) => j.kind === "marketing_ads" && j.status === "queued").pop());
  if (!job) return { ok: false as const, why: "no job" };
  const { actionId } = JSON.parse(job.payload) as { actionId: Id<"marketingActions"> };
  await s.t.run((ctx) => ctx.db.patch(job._id, { status: "done" }));
  const claim = await s.t.mutation(internal.marketingExecution.claim, { actionId, part: "ads" });
  if (claim.ok) await s.t.mutation(internal.marketingExecution.adsResult, { actionId, ok: true, detail: "Google confirmed.", status, ...(dailyCents ? { dailyCents } : {}) });
  return claim;
}

const steps = (s: S) => s.t.run((ctx) => ctx.db.query("marketingActions").collect());
const campaignOf = (s: S, id: Id<"marketingCampaigns">) => s.t.run((ctx) => ctx.db.get(id));

describe("Marketing execution", () => {
  let t: T;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(Date.UTC(2027, 2, 1, 15));
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("starts every external action on Ask me first, and anything that spends on Off, in every company", async () => {
    const s = await setup(t);
    const level = async (action: string) => {
      const a = await t.run((ctx) => authorityFor(ctx, s.companyId, action));
      return a.kind === "level" ? a.level : a.kind;
    };
    for (const action of ["marketing.schedule_post", "marketing.publish_post", "marketing.create_paused_campaign", "marketing.pause_paid_campaign"]) expect(await level(action)).toBe("propose");
    for (const action of ["marketing.activate_paid_campaign", "marketing.resume_paid_campaign", "marketing.adjust_budget"]) expect(await level(action)).toBe("off");
  });

  it("publishes an approved post only after approval, only once the platform confirms it, and never twice", async () => {
    const s = await setup(t);
    await connectPublishing(s);
    const meta = fakeMeta();
    const itemId = await approvedPost(s);
    const prepared = await t.run((ctx) => prepareStep(ctx, { companyId: s.companyId, kind: "publish_post", contentItemId: itemId, targets: ["facebook"], reason: "Tuesday's tip.", by: AGENT }));
    expect(prepared).toMatchObject({ ok: true, state: "awaiting_approval" });
    // Asking again finds the same step: no second approval, no second post.
    const again = await t.run((ctx) => prepareStep(ctx, { companyId: s.companyId, kind: "publish_post", contentItemId: itemId, targets: ["facebook"], reason: "Tuesday's tip.", by: AGENT }));
    expect(again).toMatchObject({ ok: true, existing: true });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(meta.feedPosts()).toHaveLength(0);
    const approval = await t.run(async (ctx) => (await ctx.db.query("approvals").collect()).find((a) => a.proposal?.kind === "marketing_action")!);
    expect(approval.authorizes).toMatch(/no spending/);
    const manager = await addMember(t, s.as, s.companyId, "manager-x", "manager");
    await manager.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(meta.feedPosts()).toHaveLength(1);
    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({ state: "posted", postedUrl: "https://facebook.test/555_1" });
    expect(item!.publishing!.results).toEqual([expect.objectContaining({ target: "facebook", state: "published", externalId: "555_1" })]);
    expect((await steps(s))[0]).toMatchObject({ state: "done", authority: expect.objectContaining({ approvalId: approval._id }) });
    // Published already: it can't be published to the same place again.
    expect(await refusal(s.as.mutation(api.marketingExecution.publishPost, { companyId: s.companyId, itemId, targets: ["facebook"] }))).toMatch(/approved post|Already published/);
  });

  it("follows Agent Controls at all four levels, and scheduling is its own permission", async () => {
    const s = await setup(t);
    await connectPublishing(s);
    const meta = fakeMeta();
    const ask = (itemId: Id<"marketingContentItems">, scheduledFor?: number) => t.run((ctx) => prepareStep(ctx, { companyId: s.companyId, kind: "publish_post", contentItemId: itemId, targets: ["facebook"], ...(scheduledFor ? { scheduledFor } : {}), reason: "Weekly tip.", by: AGENT }));
    const reports = async () => (await t.run((ctx) => ctx.db.query("events").collect())).filter((e) => e.type === "marketing.reported");
    // Off: refused, nothing written.
    await setLevel(s, "marketing.publish_post", "off");
    expect(await ask(await approvedPost(s, { title: "A", caption: "Post A." }))).toMatchObject({ ok: false, why: expect.stringMatching(/Off/) });
    // Ask me first: an approval, no post.
    await setLevel(s, "marketing.publish_post", "propose");
    expect(await ask(await approvedPost(s, { title: "B", caption: "Post B." }))).toMatchObject({ ok: true, state: "awaiting_approval" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(meta.feedPosts()).toHaveLength(0);
    // Act and notify me: posts, and tells the Owner and Managers once Meta confirmed it.
    await setLevel(s, "marketing.publish_post", "execute_and_report");
    expect(await ask(await approvedPost(s, { title: "C", caption: "Post C." }))).toMatchObject({ ok: true, state: "queued" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(meta.feedPosts()).toHaveLength(1);
    expect(await reports()).toEqual([expect.objectContaining({ data: expect.objectContaining({ action: "marketing.publish_post", stage: "delivered", ok: true }) })]);
    // Act automatically: posts quietly.
    await setLevel(s, "marketing.publish_post", "execute");
    expect(await ask(await approvedPost(s, { title: "D", caption: "Post D." }))).toMatchObject({ ok: true, state: "queued" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(meta.feedPosts()).toHaveLength(2);
    expect(await reports()).toHaveLength(1);
    // Publishing now is allowed; scheduling for later is still Ask me first, so it waits.
    const later = await ask(await approvedPost(s, { title: "E", caption: "Post E." }), Date.now() + 2 * DAY);
    expect(later).toMatchObject({ ok: true, state: "awaiting_approval" });
    const step = await t.run((ctx) => ctx.db.get((later as { actionId: Id<"marketingActions"> }).actionId));
    expect(step!.permission).toBe("marketing.schedule_post");
  });

  it("an edited post isn't published, and Off means Marketing doesn't even ask", async () => {
    const s = await setup(t);
    await connectPublishing(s);
    const meta = fakeMeta();
    await setLevel(s, "marketing.publish_post", "execute");
    const itemId = await approvedPost(s);
    // Queued at Act automatically, then edited before the worker runs: the edit stops it.
    await t.run((ctx) => prepareStep(ctx, { companyId: s.companyId, kind: "publish_post", contentItemId: itemId, targets: ["facebook"], reason: "Tip.", by: AGENT }));
    await t.run((ctx) => ctx.db.patch(itemId, { caption: "Changed after approval.", revision: 2 }));
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(meta.feedPosts()).toHaveLength(0);
    expect((await steps(s))[0].state).toBe("failed");
    await setLevel(s, "marketing.publish_post", "off");
    const other = await approvedPost(s, { title: "Second" });
    expect(await t.run((ctx) => prepareStep(ctx, { companyId: s.companyId, kind: "publish_post", contentItemId: other, targets: ["facebook"], reason: "x", by: AGENT }))).toMatchObject({ ok: false, why: expect.stringMatching(/Off/) });
  });

  it("a lost answer is looked for before posting again, so the post appears once", async () => {
    const s = await setup(t);
    await connectPublishing(s);
    const meta = fakeMeta({ lose: true });
    const itemId = await approvedPost(s);
    await s.as.mutation(api.marketingExecution.publishPost, { companyId: s.companyId, itemId, targets: ["facebook"] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await steps(s))[0].state).toBe("uncertain");
    expect((await t.run((ctx) => ctx.db.get(itemId)))!.state).toBe("approved");
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await t.mutation(internal.marketingExecution.sweep, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    // Found on the Page: recorded as published, and Meta was asked to post only the once.
    expect(meta.feedPosts()).toHaveLength(1);
    expect((await steps(s))[0].state).toBe("done");
    expect((await t.run((ctx) => ctx.db.get(itemId)))!.publishing!.results[0]).toMatchObject({ state: "published", externalId: "555_1" });
  });

  // convex/stuckWork.ts: the worker that posts stopped part way. Before, the post said "publishing" for good.
  it.each([["before it asked Meta", false], ["after Meta had it", true]] as const)("a post whose worker died %s is on the page once in the end", async (_name, posted) => {
    const s = await setup(t);
    await connectPublishing(s);
    const meta = fakeMeta();
    const itemId = await approvedPost(s);
    await s.as.mutation(api.marketingExecution.publishPost, { companyId: s.companyId, itemId, targets: ["facebook"] });
    await loseJob(t, "marketingExecution:dispatch");
    const [step] = await steps(s);
    await t.mutation(internal.marketingExecution.dispatch, { actionId: step._id });
    await loseJob(t, "marketingExecution:publishMeta");
    if (posted) meta.posts.push({ id: "555_1", message: "Three quick steps to a clean fridge." });
    const look = async (minutes: number) => {
      vi.setSystemTime(Date.now() + minutes * 60_000);
      await t.mutation(internal.stuckWork.sweep, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      vi.setSystemTime(Date.now() + 11 * 60_000);
      await t.mutation(internal.marketingExecution.sweep, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    };
    await look(25);
    expect(meta.posts).toHaveLength(1);
    expect(meta.feedPosts()).toHaveLength(posted ? 0 : 1);
    expect((await steps(s))[0].state).toBe("done");
    await look(60);
    expect(meta.posts).toHaveLength(1);
  });

  it.each([["queued", "marketingExecution:dispatch"], ["running", "marketingExecution:publishMeta"]] as const)("a post left %s for days is never posted by itself", async (state, job) => {
    const s = await setup(t);
    await connectPublishing(s);
    const meta = fakeMeta();
    await s.as.mutation(api.marketingExecution.publishPost, { companyId: s.companyId, itemId: await approvedPost(s), targets: ["facebook"] });
    if (state === "running") await t.mutation(internal.marketingExecution.dispatch, { actionId: (await steps(s))[0]._id });
    await loseJob(t, job);
    vi.setSystemTime(Date.now() + 2 * DAY);
    for (const sweep of [internal.stuckWork.sweep, internal.marketingExecution.sweep, internal.stuckWork.sweep]) {
      await t.mutation(sweep, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    }
    expect(meta.posts).toHaveLength(0);
    expect((await steps(s))[0]).toMatchObject({ state: "failed" });
  });

  it("schedules a post, can take it off the schedule, and publishes it at its time", async () => {
    const s = await setup(t);
    await connectPublishing(s);
    const meta = fakeMeta();
    const itemId = await approvedPost(s);
    const at = Date.now() + 2 * DAY;
    const first = await s.as.mutation(api.marketingExecution.publishPost, { companyId: s.companyId, itemId, targets: ["facebook"], scheduledFor: at });
    expect(first.state).toBe("scheduled");
    await s.as.mutation(api.marketingExecution.unschedule, { companyId: s.companyId, actionId: first.actionId as Id<"marketingActions"> });
    vi.setSystemTime(at + 60_000);
    await t.mutation(internal.marketingExecution.sweep, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(meta.feedPosts()).toHaveLength(0);
    // Instagram needs a photo: refused before anything is scheduled.
    expect(await refusal(s.as.mutation(api.marketingExecution.publishPost, { companyId: s.companyId, itemId, targets: ["instagram"], scheduledFor: Date.now() + DAY }))).toMatch(/Instagram needs a photo/);
    const second = await s.as.mutation(api.marketingExecution.publishPost, { companyId: s.companyId, itemId, targets: ["facebook"], scheduledFor: Date.now() + DAY });
    vi.setSystemTime(Date.now() + DAY + 60_000);
    await t.mutation(internal.marketingExecution.sweep, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(meta.feedPosts()).toHaveLength(1);
    expect((await t.run((ctx) => ctx.db.get(second.actionId as Id<"marketingActions">)))!.state).toBe("done");
  });

  it("refuses a photo nobody approved for public posts", async () => {
    const s = await setup(t);
    await connectPublishing(s);
    const assetId = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["x"], { type: "image/png" }));
      return ctx.db.insert("mediaAssets", { companyId: s.companyId, kind: "image", origin: "original", storageId, contentType: "image/png", size: 1, label: "Kitchen after", createdAt: Date.now() } as never);
    });
    const itemId = await approvedPost(s, { assetIds: [assetId], format: "photo" });
    expect(await refusal(s.as.mutation(api.marketingExecution.publishPost, { companyId: s.companyId, itemId, targets: ["facebook"] }))).toMatch(/hasn't been approved for public posts/);
  });

  it("approving a campaign authorizes no spending; creating it makes it paused; turning it on needs the Owner's authorization", async () => {
    const s = await setup(t);
    await connectAds(s);
    const campaignId = await approvedCampaign(s);
    // Approved, and Marketing may not turn it on: Off, and nothing exists to turn on.
    expect(await t.run((ctx) => prepareStep(ctx, { companyId: s.companyId, kind: "activate", campaignId, reason: "x", by: AGENT }))).toMatchObject({ ok: false, why: expect.stringMatching(/Off/) });
    const manager = await addMember(t, s.as, s.companyId, "manager-y", "manager");
    expect(await refusal(manager.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "create_paused" }))).toBe("Not allowed.");
    const draft = await createdPaused(s, campaignId);
    expect(draft).toMatchObject({ state: "approved", dailyBudgetCents: 2500 });
    expect((await t.run((ctx) => ctx.db.query("googleJobs").collect())).map((j) => j.kind)).toContain("ads_campaign");
    let campaign = await campaignOf(s, campaignId);
    expect(campaign).toMatchObject({ state: "launched", execution: { state: "paused", everRan: false, dailyCents: 2500 }, launch: { externalCampaignId: "9001" } });
    // The Owner pressing "Turn on" isn't enough without an authorization.
    expect(await refusal(s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "activate" }))).toMatch(/no ad-spend authorization/);
    // Only the Owner authorizes, and only the terms they read.
    expect(await refusal(manager.mutation(api.marketingSpend.authorize, { companyId: s.companyId, campaignId, terms: terms(), summary: termsSummary(terms(), "America/Chicago") }))).toBe("Not allowed.");
    expect(await refusal(s.as.mutation(api.marketingSpend.authorize, { companyId: s.companyId, campaignId, terms: terms(), summary: "something else" }))).toMatch(/changed since you read them/);
    await authorize(s, campaignId);
    await s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "activate" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await runAdsJob(s, "ENABLED", 2500)).ok).toBe(true);
    campaign = await campaignOf(s, campaignId);
    expect(campaign!.execution).toMatchObject({ state: "active", everRan: true });
    // The older Google Ads screen can't turn Marketing's campaign on around its authorization.
    expect(await refusal(s.as.mutation(api.googleAds.activateCampaign, { companyId: s.companyId, draftId: draft._id, confirmDailyBudgetCents: 2500 }))).toMatch(/paused|belongs to Marketing/);
  });

  it("Act automatically still can't spend past the authorization or the money limits, and a raise above the ceiling is the Owner's", async () => {
    const s = await setup(t);
    await connectAds(s);
    const campaignId = await approvedCampaign(s);
    await createdPaused(s, campaignId);
    await setLevel(s, "marketing.activate_paid_campaign", "execute", { perActionCents: 5000, perDayCents: 5000 });
    // No authorization: refused however high the level.
    expect(await t.run((ctx) => prepareStep(ctx, { companyId: s.companyId, kind: "activate", campaignId, reason: "x", by: AGENT }))).toMatchObject({ ok: false, why: expect.stringMatching(/no ad-spend authorization/) });
    await authorize(s, campaignId);
    expect(await t.run((ctx) => prepareStep(ctx, { companyId: s.companyId, kind: "activate", campaignId, reason: "Capacity is open.", by: AGENT }))).toMatchObject({ ok: true, state: "queued" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await runAdsJob(s, "ENABLED", 2500);
    await setLevel(s, "marketing.adjust_budget", "execute", { perActionCents: 10_000, perDayCents: 10_000 });
    expect(await t.run((ctx) => prepareStep(ctx, { companyId: s.companyId, kind: "adjust_budget", campaignId, dailyCents: 4000, reason: "More.", by: AGENT }))).toMatchObject({ ok: false, why: expect.stringMatching(/more than the \$25 authorized/) });
    // Coming down needs no spend reading and is inside the range.
    expect(await t.run((ctx) => prepareStep(ctx, { companyId: s.companyId, kind: "adjust_budget", campaignId, dailyCents: 1500, reason: "Leads aren't booking.", by: AGENT }))).toMatchObject({ ok: true });
  });

  it("checks the authorization again when it runs: a new version or a revoked authorization stops a queued activation", async () => {
    const s = await setup(t);
    await connectAds(s);
    const campaignId = await approvedCampaign(s);
    await createdPaused(s, campaignId);
    await authorize(s, campaignId);
    await s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "activate" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const auth = await t.run(async (ctx) => (await ctx.db.query("marketingAdAuthorizations").collect())[0]);
    await s.as.mutation(api.marketingSpend.revoke, { companyId: s.companyId, authorizationId: auth._id });
    const claim = await runAdsJob(s, "ENABLED");
    expect(claim).toMatchObject({ ok: false, why: expect.stringMatching(/no ad-spend authorization/) });
    expect((await campaignOf(s, campaignId))!.execution!.state).toBe("paused");
    // A material change: approving a new version supersedes a fresh authorization.
    await authorize(s, campaignId);
    await t.run(async (ctx) => {
      const c = (await ctx.db.get(campaignId))!;
      const v = (await ctx.db.get(c.approvedVersionId!))!;
      const copy = await ctx.db.insert("marketingCampaignVersions", { ...v, _id: undefined, _creationTime: undefined, number: v.number + 1, state: "approved" } as never);
      await ctx.db.patch(campaignId, { approvedVersionId: copy });
    });
    const states = (await t.run((ctx) => ctx.db.query("marketingAdAuthorizations").collect())).map((a) => a.state);
    expect(states).toContain("revoked");
    expect(await refusal(s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "activate" }))).toMatch(/changed since its spending was authorized|approved version|launched/);
  });

  it("Stop Advertising pauses every campaign Selestial runs, ends every authorization, and Marketing can't turn them back on", async () => {
    const s = await setup(t);
    await connectAds(s);
    const campaignId = await approvedCampaign(s);
    await createdPaused(s, campaignId);
    await authorize(s, campaignId);
    await s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "activate" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await runAdsJob(s, "ENABLED", 2500);
    const manager = await addMember(t, s.as, s.companyId, "manager-z", "manager");
    const stopped = await manager.mutation(api.marketingSpend.stopAdvertising, { companyId: s.companyId });
    expect(stopped).toMatchObject({ paused: 1, authorizations: 1 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await runAdsJob(s, "PAUSED");
    expect((await campaignOf(s, campaignId))!.execution).toMatchObject({ state: "paused", pausedBy: "stop_advertising" });
    expect((await t.run((ctx) => ctx.db.query("marketingAdAuthorizations").collect()))[0].state).toBe("stopped");
    await setLevel(s, "marketing.resume_paid_campaign", "execute", { perActionCents: 5000, perDayCents: 5000 });
    expect(await t.run((ctx) => prepareStep(ctx, { companyId: s.companyId, kind: "resume", campaignId, reason: "x", by: AGENT }))).toMatchObject({ ok: false, why: expect.stringMatching(/Stop Advertising/) });
  });

  it("a running campaign can't be marked ended until it is paused, and ending it ends its authorization", async () => {
    const s = await setup(t);
    await connectAds(s);
    const campaignId = await approvedCampaign(s);
    await createdPaused(s, campaignId);
    await authorize(s, campaignId);
    await s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "activate" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await runAdsJob(s, "ENABLED", 2500);
    expect(await refusal(s.as.mutation(api.marketing.markEnded, { companyId: s.companyId, campaignId }))).toMatch(/Pause it on its Launch page first/);
    await s.as.mutation(api.marketingExecution.pauseCampaign, { companyId: s.companyId, campaignId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await runAdsJob(s, "PAUSED");
    await s.as.mutation(api.marketing.markEnded, { companyId: s.companyId, campaignId });
    expect((await t.run((ctx) => ctx.db.query("marketingAdAuthorizations").collect()))[0]).toMatchObject({ state: "revoked", endedWhy: "The campaign was ended." });
    expect(await refusal(s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "activate" }))).toBeTruthy();
  });

  it("pauses a running campaign when its authorization ends", async () => {
    const s = await setup(t);
    await connectAds(s);
    const campaignId = await approvedCampaign(s);
    await createdPaused(s, campaignId);
    await authorize(s, campaignId, { endsAt: Date.now() + DAY });
    await s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "activate" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await runAdsJob(s, "ENABLED", 2500);
    vi.setSystemTime(Date.now() + DAY + 60_000);
    await t.mutation(internal.marketingExecution.sweep, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.run((ctx) => ctx.db.query("marketingAdAuthorizations").collect()))[0].state).toBe("expired");
    await runAdsJob(s, "PAUSED");
    expect((await campaignOf(s, campaignId))!.execution).toMatchObject({ state: "paused", pausedBy: "emergency" });
  });

  it("pauses a campaign that reached the total its Owner authorized, however many others are running", async () => {
    const s = await setup(t);
    await connectAds(s);
    const campaignId = await approvedCampaign(s);
    await createdPaused(s, campaignId);
    await authorize(s, campaignId);
    await s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "activate" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await runAdsJob(s, "ENABLED", 2500);
    // 200 other companies' authorizations, all ending sooner than this one's.
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...campaign } = (await ctx.db.get(campaignId))!;
      void [_id, _creationTime];
      const { _id: _auth, _creationTime: _at, ...auth } = (await ctx.db.query("marketingAdAuthorizations").first())!;
      void [_auth, _at];
      for (let i = 0; i < 200; i += 1) {
        const other = await ctx.db.insert("marketingCampaigns", { ...campaign, alias: `other-${i}`, trackingCode: `other-${i}`, execution: { ...campaign.execution!, state: "paused" } });
        await ctx.db.insert("marketingAdAuthorizations", { ...auth, campaignId: other, key: `other-${i}`, terms: { ...auth.terms, endsAt: auth.terms.endsAt - DAY } });
      }
      await ctx.db.insert("marketingResults", { companyId: s.companyId, campaignId, source: "google", day: "2027-03-01", spendCents: 100_000, impressions: 1, clicks: 1, platformLeads: 0, updatedAt: Date.now() });
    });
    await t.mutation(internal.marketingExecution.sweep, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const pause = (await steps(s)).find((step) => step.campaignId === campaignId && step.kind === "pause");
    expect(pause).toMatchObject({ reason: expect.stringContaining("It reached the total spend you authorized.") });
  });

  it("an Owner turning a step down after it was queued stops it before it runs", async () => {
    const s = await setup(t);
    await connectAds(s);
    const campaignId = await approvedCampaign(s);
    await setLevel(s, "marketing.create_paused_campaign", "execute");
    const before = (await t.run((ctx) => ctx.db.query("googleAdDrafts").collect())).length;
    await t.run((ctx) => prepareStep(ctx, { companyId: s.companyId, kind: "create_paused", campaignId, reason: "Approved and ready.", by: AGENT }));
    await setLevel(s, "marketing.pause_paid_campaign", "off");
    // create_paused itself ran at once (its own level): it made exactly one paused draft.
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.run((ctx) => ctx.db.query("googleAdDrafts").collect())).length).toBe(before + 1);
  });

  it("Chat asks through the same path: Ask me first goes to Approvals, Off refuses, and spending stays the Owner's", async () => {
    const s = await setup(t);
    await connectPublishing(s);
    await connectAds(s);
    const meta = fakeMeta();
    const itemId = await approvedPost(s);
    const campaignId = await approvedCampaign(s);
    await createdPaused(s, campaignId);
    const tool = (name: string) => MARKETING_TOOLS.find((x) => x.name === name)!;
    const asChat = <R,>(role: "owner" | "manager", fn: (ctx: ToolCtx) => Promise<R>) =>
      t.run(async (ctx) => {
        const company = (await ctx.db.get(s.companyId))!;
        const member = (await ctx.db.get(s.memberId))!;
        return fn({ ...ctx, company, member, role, conversationId: "c" as never, runId: "r" as never, idempotencyKey: `k-${role}` });
      });
    // Publishing: the preview says it waits; running it only asks.
    const preview = await asChat("manager", (ctx) => tool("publish_marketing_post").preview!(ctx, { itemId, targets: ["facebook"] }));
    expect(preview).toMatchObject({ status: "needs_approval" });
    expect(JSON.stringify(preview)).toMatch(/goes to Approvals/);
    const ran = await asChat("manager", (ctx) => tool("publish_marketing_post").run(ctx, { itemId, targets: ["facebook"] }));
    expect(ran).toMatchObject({ status: "proposed", data: { state: "awaiting_approval" } });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(meta.feedPosts()).toHaveLength(0);
    // Off: Chat can't get around it.
    await setLevel(s, "marketing.publish_post", "off");
    const other = await approvedPost(s, { title: "Oven tips", caption: "Oven tips." });
    expect(await asChat("owner", (ctx) => tool("publish_marketing_post").run(ctx, { itemId: other, targets: ["facebook"] }))).toMatchObject({ status: "refused", why: expect.stringMatching(/Off/) });
    // Spending: a Manager can't ask; the Owner can't either while it is Off; and with it on there is still no authorization.
    expect(await asChat("manager", (ctx) => tool("marketing_campaign_step").run(ctx, { campaignId, step: "activate" }))).toMatchObject({ status: "refused", why: expect.stringMatching(/Only the Owner/) });
    expect(await asChat("owner", (ctx) => tool("marketing_campaign_step").run(ctx, { campaignId, step: "activate" }))).toMatchObject({ status: "refused", why: expect.stringMatching(/Off/) });
    await setLevel(s, "marketing.activate_paid_campaign", "execute", { perActionCents: 5000, perDayCents: 5000 });
    expect(await asChat("owner", (ctx) => tool("marketing_campaign_step").run(ctx, { campaignId, step: "activate" }))).toMatchObject({ status: "refused", why: expect.stringMatching(/no ad-spend authorization/) });
    // A Manager may ask Marketing to pause, and that waits for Approvals too.
    expect(await asChat("manager", (ctx) => tool("marketing_campaign_step").run(ctx, { campaignId, step: "pause" }))).toMatchObject({ status: expect.stringMatching(/refused|proposed/) });
    // Reading the numbers never shows an unknown as zero.
    const status = await asChat("manager", (ctx) => tool("marketing_spend_status").run(ctx, { campaignId }));
    expect(status).toMatchObject({ status: "done", data: { authorization: null, costPerBooking: "Not available" } });
  });

  it("keeps one company's posts and campaigns to itself", async () => {
    const s = await setup(t);
    const other = await setup(t, "owner-other", "Other Co");
    const itemId = await approvedPost(s);
    const campaignId = await approvedCampaign(s);
    expect(await refusal(other.as.mutation(api.marketingExecution.publishPost, { companyId: other.companyId, itemId, targets: ["facebook"] }))).toMatch(/no longer exists|Not found/);
    expect(await refusal(other.as.mutation(api.marketingExecution.campaignStep, { companyId: other.companyId, campaignId, kind: "create_paused" }))).toMatch(/no longer exists|Not found/);
    expect(await refusal(other.as.mutation(api.marketingSpend.authorize, { companyId: other.companyId, campaignId, terms: terms(), summary: "x" }))).toBe("Not found.");
    expect(await other.as.query(api.marketingExecution.campaign, { companyId: other.companyId, campaignId })).toBeNull();
  });

  it("never lets another company pause a running campaign", async () => {
    const s = await setup(t);
    const other = await setup(t, "owner-other", "Other Co");
    await connectAds(s);
    const campaignId = await approvedCampaign(s);
    await createdPaused(s, campaignId);
    await authorize(s, campaignId);
    await s.as.mutation(api.marketingExecution.campaignStep, { companyId: s.companyId, campaignId, kind: "activate" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await runAdsJob(s, "ENABLED", 2500);
    const before = (await t.run((ctx) => ctx.db.query("marketingActions").collect())).length;
    expect(await refusal(other.as.mutation(api.marketingExecution.pauseCampaign, { companyId: other.companyId, campaignId }))).toBe("Not found.");
    expect((await t.run((ctx) => ctx.db.query("marketingActions").collect())).length).toBe(before);
    expect((await campaignOf(s, campaignId))!.execution).toMatchObject({ state: "active" });
  });
});
