/**
 * Creative sets from a brief to a receipt (docs/marketing/09-creative-sets.md). Every provider is a stand-in at the
 * network's edge (tests/creativeHarness.ts), so the real adapters, holds, jobs and records run. No provider is contacted,
 * nothing is billed and every company is fictional.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { allowCapabilities, approve, brightOak, confirmPairs, CREATIVE_ENV, creativeNetwork, planned, PNG, quoted, setOf, settleAll, type Network, type Oak } from "../tests/creativeHarness";
import { addMember, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MARKETING_TOOLS } from "./lib/chat/marketingTools";
import { NOT_ALLOWED, NOT_FOUND } from "./lib/errors";

let t: T;
let net: Network;
let oak: Oak;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries(CREATIVE_ENV)) vi.stubEnv(name, value);
  net = creativeNetwork();
  vi.stubGlobal("fetch", net.fetch);
  t = start();
  oak = await brightOak(t);
  await allowCapabilities(t, ["speech", "ad_render"]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const rows = <K extends "mediaJobs" | "aiExecutions" | "creativeItems" | "creativeQuotes" | "aiUsage" | "mediaAssets">(table: K) => t.run((ctx) => ctx.db.query(table).collect());
const allowance = () => oak.as.query(api.creative.allowance, { companyId: oak.companyId });
const spent = () => {
  const customer = billing.state.customers.get(`company_${oak.companyId}`)!;
  return customer.usage + customer.purchasedUsed;
};
const openLocks = () => [...billing.state.locks.values()].filter((lock) => lock.finalized === null);
/** A planned set with its pairs confirmed, and its price. */
async function ready(over: Parameters<typeof planned>[1] = {}) {
  const setId = await planned(oak, over);
  await confirmPairs(oak, setId);
  return { setId, quote: await quoted(oak, setId) };
}
/** A set of one ad, for tests about one thing. */
async function only(format: "static" | "narrated" | "before_after" | "animated" | "carousel" | "presenter" | "cinematic") {
  const setId = await planned(oak);
  for (const item of (await setOf(oak, setId)).items) await oak.as.mutation(api.creativeSets.setItemRemoved, { companyId: oak.companyId, itemId: item.itemId, removed: true });
  await oak.as.mutation(api.creativeSets.addItem, { companyId: oak.companyId, setId, format });
  const item = (await setOf(oak, setId)).items.find((row) => !row.removed)!;
  return { setId, item };
}

describe("the twelve-ad set", () => {
  it("plans 4 pictures, 3 reels, 2 animations, 2 before-and-afters and 1 carousel, free, with a reason for each", async () => {
    const setId = await planned(oak);
    const set = await setOf(oak, setId);
    const count = (format: string) => set.items.filter((item) => item.format === format).length;
    expect([count("static"), count("narrated"), count("animated"), count("before_after"), count("carousel"), set.items.length]).toEqual([4, 3, 2, 2, 1, 12]);
    expect(set.items.every((item) => item.why.length > 10)).toBe(true);
    expect(net.state.calls).toEqual([]);
    expect(await rows("aiExecutions")).toEqual([]);
    // Nothing the company didn't say: its offer and places as given, and no rating, guarantee or number of years.
    const words = JSON.stringify(set.items.map((item) => item.content));
    expect(words).toContain("$40 off your first visit");
    expect(words).toContain("Serving Austin, Round Rock");
    expect(words).not.toMatch(/insured|guarantee|star|years|rated|best/i);
  });

  it("counts provider calls apart from ads, charges each ad once, and keeps the receipt", async () => {
    const { setId, quote } = await ready();
    expect(quote).toMatchObject({ ads: 12, unavailable: 0, newClips: 3, voices: 3, planningCredits: 0, canApprove: true });
    // 4 pictures at 14, 3 reels at 90, an animation at 24, one that shares its pictures at 2, a carousel of the picture ads' own pictures at 2, 2 pairs at 4.
    expect(quote.credits).toBe(4 * 14 + 3 * 90 + 24 + 2 + 2 + 2 * 4);
    // Four square pictures and the same four rooms standing up, for video.
    expect(quote.newPictures).toBe(8);
    await approve(oak, quote);
    await settleAll(t);
    const set = await setOf(oak, setId);
    expect(set.state).toBe("ready");
    expect(set.items.map((item) => item.state)).toEqual(Array(12).fill("delivered"));
    // Twelve ads from 8 pictures, 3 clips, 3 voices and 12 renders. Counted apart.
    expect([net.paid("openai").length, net.paid("googleapis").length, net.paid("elevenlabs").length, net.state.worker.renders.size]).toEqual([8, 3, 3, 0]);
    expect((await rows("mediaJobs")).filter((job) => job.kind === "ad_render")).toHaveLength(12);
    expect(spent()).toBe(quote.credits);
    expect(openLocks()).toEqual([]);
    expect(set.receipts).toEqual([expect.objectContaining({ approved: quote.credits, charged: quote.credits, returned: 0, held: 0 })]);
    expect(await allowance()).toMatchObject({ images: { used: 8, reserved: 0 }, videos: { used: 3, reserved: 0 } });
    // Every finished file has its shape, its sources and what it is made of.
    const reel = set.assets.find((asset) => asset.assetId === set.items.find((item) => item.format === "narrated")!.outputs[0])!;
    expect(reel).toMatchObject({ kind: "video", provenance: "generated", ratio: "9:16", width: 1080, height: 1920, captions: expect.stringContaining("WEBVTT") });
    const pair = set.assets.find((asset) => asset.assetId === set.items.find((item) => item.format === "before_after")!.outputs[0])!;
    expect(pair.provenance).toBe("real");
    // The pieces inside an ad aren't loose pictures in the library.
    const library = (await oak.as.query(api.creative.library, { companyId: oak.companyId, paginationOpts: { numItems: 100, cursor: null } })).page;
    expect(library.filter((asset) => asset.origin === "generated")).toEqual([]);
    expect(library.filter((asset) => asset.ad).length).toBeGreaterThanOrEqual(12);
  });

  it("offers a lower-cost version that reuses approved work", async () => {
    const full = (await ready()).quote;
    const { setId, quote } = await ready({ mode: "economical" });
    expect(quote.credits).toBeLessThan(full.credits / 10);
    expect(quote).toMatchObject({ newClips: 0, newPictures: 0, voices: 0 });
    await approve(oak, quote);
    await settleAll(t);
    expect(net.paid("openai").length + net.paid("googleapis").length + net.paid("elevenlabs").length).toBe(0);
    expect((await setOf(oak, setId)).items.every((item) => item.state === "delivered")).toBe(true);
    expect(spent()).toBe(quote.credits);
  });

  it("loses one reel after its clip was paid for: eleven stay, it costs the customer nothing, Selestial's cost is kept, and a retry makes one", async () => {
    const { setId, quote } = await ready();
    const reel = (await setOf(oak, setId)).items.find((item) => item.format === "narrated")!;
    let failing = true;
    net.state.worker.fail.push((plans) => failing && JSON.stringify(plans).includes(reel.content.shots[0].text) && plans[0].kind === "video" && JSON.stringify(plans).includes('"kind":"clip"'));
    await approve(oak, quote);
    await settleAll(t);
    let set = await setOf(oak, setId);
    const failed = set.items.filter((item) => item.state === "failed");
    expect(failed.map((item) => item.itemId)).toEqual([reel.itemId]);
    expect(set.items.filter((item) => item.state === "delivered")).toHaveLength(11);
    expect(failed[0].problem).toMatch(/Nothing was charged/);
    expect(spent()).toBe(quote.credits - 90);
    expect(set.receipts[0]).toMatchObject({ charged: quote.credits - 90, returned: 90 });
    // The clip and the voice were billed, and stay on record against the ad that never came of them.
    const jobs = (await rows("mediaJobs")).filter((job) => job.set!.itemIds.includes(reel.itemId));
    expect(jobs.find((job) => job.kind === "video_generate")).toMatchObject({ state: "completed", usageId: expect.anything() });
    expect(jobs.find((job) => job.kind === "speech_generate")!.cost).toMatchObject({ state: "estimated", micros: expect.any(Number) });
    const delivered = new Map(set.items.map((item) => [item.itemId, item.outputs]));
    const before = { openai: net.paid("openai").length, google: net.paid("googleapis").length, voice: net.paid("elevenlabs").length, renders: (await rows("mediaJobs")).filter((job) => job.kind === "ad_render").length };

    failing = false;
    const again = await quoted(oak, setId);
    // Its clip and voice are already made, so only putting it together is left, at that price.
    expect(again).toMatchObject({ ads: 1, credits: 2, newClips: 0, voices: 0 });
    await approve(oak, again);
    await settleAll(t);
    set = await setOf(oak, setId);
    expect(set.items.every((item) => item.state === "delivered")).toBe(true);
    for (const item of set.items) if (item.itemId !== reel.itemId) expect(item.outputs).toEqual(delivered.get(item.itemId));
    expect({ openai: net.paid("openai").length, google: net.paid("googleapis").length, voice: net.paid("elevenlabs").length, renders: (await rows("mediaJobs")).filter((job) => job.kind === "ad_render").length }).toEqual({ ...before, renders: before.renders + 1 });
    expect(spent()).toBe(quote.credits - 90 + 2);
  });
});

describe("the price", () => {
  it("refuses a forged total, an old price, a changed ad and a second approval of the same one", async () => {
    const { setId, quote } = await ready();
    expect(await refusal(oak.as.mutation(api.creativeSets.approve, { companyId: oak.companyId, quoteId: quote.quoteId, fingerprint: "0000000000000000" }))).toMatch(/changed since it was priced/);
    const item = (await setOf(oak, setId)).items[0];
    await oak.as.mutation(api.creativeSets.saveItem, { companyId: oak.companyId, itemId: item.itemId, revision: item.revision, content: { ...item.content, cta: "Call today" } });
    expect(await refusal(approve(oak, quote))).toMatch(/changed since it was priced/);
    const fresh = await quoted(oak, setId);
    vi.setSystemTime(NOW + 31 * 60_000);
    expect(await refusal(approve(oak, fresh))).toMatch(/expired/);
    const last = await quoted(oak, setId);
    expect(await Promise.all([approve(oak, last), approve(oak, last)])).toEqual([{ started: true }, { started: true }]);
    await settleAll(t);
    expect(spent()).toBe(last.credits);
    expect((await rows("creativeQuotes")).filter((row) => row.state === "authorized")).toHaveLength(1);
  });

  it("asks again when the rate card changes between the price and the approval", async () => {
    const { quote } = await ready();
    vi.stubEnv("BILLING_RATE_CARD", "fixture-2026-11");
    expect(await refusal(approve(oak, quote))).toMatch(/changed since it was priced/);
    expect(openLocks()).toEqual([]);
  });

  it("on the card in force today, makes free arrangements and priced pictures, and says why the rest can't be", async () => {
    vi.stubEnv("BILLING_RATE_CARD", "2026-12y");
    // The live card is refused only with fixture values, so the sandbox can price with it.
    const { setId, quote } = await ready();
    const line = (format: string) => quote.lines.filter((row) => row.itemId === items.find((item) => item.format === format)?.itemId)[0];
    const { items } = await setOf(oak, setId);
    expect(line("before_after")).toMatchObject({ status: "ready", credits: 0 });
    expect(line("static")).toMatchObject({ status: "ready", credits: 20 });
    expect(line("narrated")).toMatchObject({ status: "unavailable", credits: 0, problems: [expect.objectContaining({ words: expect.stringMatching(/don't have a credit price yet/) })] });
    await approve(oak, quote);
    await settleAll(t);
    expect(spent()).toBe(quote.credits);
    expect((await setOf(oak, setId)).items.filter((item) => item.state === "planned").every((item) => item.format === "narrated" || item.format === "animated")).toBe(true);
  });

  it("has no price for a reel longer than the rate covers", async () => {
    const { setId, item } = await only("narrated");
    const long = Array.from({ length: 5 }, (_, n) => ({ key: `c${n}`, source: { kind: "card" as const }, text: "Still going", seconds: 8 }));
    await oak.as.mutation(api.creativeSets.saveItem, { companyId: oak.companyId, itemId: item.itemId, revision: item.revision, content: { ...item.content, shots: [item.content.shots[0], ...long.slice(0, 4)] } });
    const quote = await quoted(oak, setId);
    expect(quote.lines[0]).toMatchObject({ status: "unavailable", credits: 0 });
    expect(quote.lines[0].problems[0].words).toMatch(/30 seconds/);
    expect(quote.canApprove).toBe(false);
  });

  it("shows no provider, model or cost to the company, before or after", async () => {
    const { setId, quote } = await ready();
    await approve(oak, quote);
    await settleAll(t);
    const seen = JSON.stringify([await setOf(oak, setId), await oak.as.query(api.creativeSets.list, { companyId: oak.companyId }), await oak.as.query(api.creativeSets.results, { companyId: oak.companyId })]);
    expect(seen).not.toMatch(/openai|google|gemini|gpt|elevenlabs|higgsfield|kling|micros|estimate|margin/i);
    const settings = JSON.stringify(await oak.as.query(api.ai.overview, { companyId: oak.companyId }));
    expect(settings).not.toMatch(/Higgsfield|Premium|renderer/i);
  });
});

describe("credits and limits", () => {
  it("says how short the balance is, and tells the Owner and a Manager different next steps", async () => {
    billing.seed(oak.companyId, { grant: 100 });
    await t.action(internal.billing.syncCompany, { companyId: oak.companyId });
    const { setId, quote } = await ready();
    expect(quote).toMatchObject({ canApprove: false, canBuy: true, short: quote.credits - 100, balance: { available: 100 } });
    const manager = await addMember(t, oak.as, oak.companyId, "manager-a", "manager");
    const theirs = (await manager.query(api.creativeSets.get, { companyId: oak.companyId, setId })).quote!;
    expect(theirs.canBuy).toBe(false);
    await manager.mutation(api.creativeSets.askOwner, { companyId: oak.companyId, quoteId: theirs.quoteId });
    expect((await setOf(oak, setId)).askedOwner).toMatchObject({ credits: quote.credits });
    expect(await t.run(async (ctx) => (await ctx.db.query("tasks").collect()).some((task) => /asking for .* credits/.test(task.title)))).toBe(true);
  });

  it("lets two tabs race for the last credits and starts only one", async () => {
    const first = await ready();
    const second = await ready();
    billing.seed(oak.companyId, { grant: Math.floor(first.quote.credits * 1.5), usage: 0 });
    await t.action(internal.billing.syncCompany, { companyId: oak.companyId });
    const both = await Promise.allSettled([approve(oak, first.quote), approve(oak, second.quote)]);
    expect(both.map((row) => row.status).sort()).toEqual(["fulfilled", "rejected"]);
    await settleAll(t);
    const states = [(await setOf(oak, first.setId)).items.filter((item) => item.state === "delivered").length, (await setOf(oak, second.setId)).items.filter((item) => item.state === "delivered").length].sort((a, b) => a - b);
    expect(states).toEqual([0, 12]);
    expect(spent()).toBe(first.quote.credits);
    expect(openLocks()).toEqual([]);
    expect((await allowance()).videos).toMatchObject({ used: 3, reserved: 0 });
  });

  it("gives everything back when one hold in the middle fails, and sends nothing", async () => {
    const { setId, quote } = await ready();
    billing.seed(oak.companyId, { grant: quote.credits - 5 });
    // The copy on file still says there is enough: only the real holds find out.
    await approve(oak, quote);
    await settleAll(t);
    const set = await setOf(oak, setId);
    expect(set.state).toBe("planning");
    expect(set.notice).toMatch(/credits/);
    expect(set.items.every((item) => item.state === "planned")).toBe(true);
    expect(net.state.calls).toEqual([]);
    expect(openLocks()).toEqual([]);
    expect(spent()).toBe(0);
    expect(await allowance()).toMatchObject({ images: { used: 0, reserved: 0 }, videos: { used: 0, reserved: 0 } });
  });

  it.each(["network", "server", "degraded"] as const)("starts nothing when billing can't verify a hold (%s)", async (outage) => {
    const { setId, quote } = await ready();
    await t.action(internal.billing.syncCompany, { companyId: oak.companyId });
    billing.state.outage = outage;
    await approve(oak, quote);
    await settleAll(t);
    billing.state.outage = "none";
    await t.mutation(internal.billing.sweep, {});
    await settleAll(t);
    expect(net.state.calls).toEqual([]);
    expect((await setOf(oak, setId)).state).toBe("planning");
    expect(spent()).toBe(0);
  });

  it("stops at the month's clips, says when they come back, and lets only one of two sets take the last ones", async () => {
    vi.stubEnv("MEDIA_VIDEOS_PER_MONTH", "4");
    const first = await ready();
    const second = await ready();
    await approve(oak, first.quote);
    expect(await refusal(approve(oak, second.quote))).toMatch(/used this month's 4 video generations/);
    await settleAll(t);
    const quote = (await setOf(oak, second.setId)).quote!;
    expect(quote).toMatchObject({ canApprove: false, allowance: { capped: true, needClips: 3, clips: { left: 1, limit: 4 } } });
    expect(new Date(quote.allowance.resetsAt).getUTCDate()).toBe(1);
  });

  it("keeps the month a set was approved in when it finishes in the next one", async () => {
    const at = new Date(NOW);
    const next = Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1);
    vi.setSystemTime(next - 10 * 60_000);
    const { quote } = await ready();
    await approve(oak, quote);
    vi.setSystemTime(next + 5 * 60_000);
    await settleAll(t);
    const months = await t.run((ctx) => ctx.db.query("mediaAllowances").collect());
    expect(months).toHaveLength(1);
    expect(months[0]).toMatchObject({ month: at.toISOString().slice(0, 7), imagesUsed: 8, imagesReserved: 0, videosUsed: 3, videosReserved: 0 });
  });

  it("counts a whole approval against the Owner's go-ahead amount, not each small ad", async () => {
    const { setId, quote } = await ready();
    await oak.as.mutation(api.billing.refresh, { companyId: oak.companyId }).catch(() => undefined);
    await t.action(internal.billing.syncCompany, { companyId: oak.companyId });
    await t.run(async (ctx) => {
      const account = (await ctx.db.query("billingAccounts").first())!;
      await ctx.db.patch(account._id, { controls: { ...account.controls, approvalThreshold: 100 } });
    });
    const manager = await addMember(t, oak.as, oak.companyId, "manager-a", "manager");
    expect(await refusal(manager.mutation(api.creativeSets.approve, { companyId: oak.companyId, quoteId: quote.quoteId, fingerprint: quote.fingerprint }))).toMatch(/only the Owner can approve/);
    await approve(oak, quote);
    await settleAll(t);
    expect((await setOf(oak, setId)).state).toBe("ready");
  });

  it("sends nothing on a hold that ran out, and never charges it again", async () => {
    const { setId, item } = await only("narrated");
    const quote = await quoted(oak, setId);
    await approve(oak, quote);
    await t.action(internal.creativeProduction.authorize, { quoteId: quote.quoteId });
    const [execution] = (await rows("aiExecutions")).filter((row) => row.quoteId === quote.quoteId);
    expect(execution.state).toBe("reserved");
    await t.run((ctx) => ctx.db.patch(execution._id, { state: "expired", settlement: "released" }));
    await settleAll(t);
    expect((await setOf(oak, setId)).items.find((row) => row.itemId === item.itemId)).toMatchObject({ state: "failed", problem: expect.stringMatching(/ran out of time/) });
    expect(net.paid("googleapis")).toHaveLength(0);
    expect(spent()).toBe(0);
  });
});

describe("recovery", () => {
  it("starts again from a claimed quote whose holds never ran, and gives it back if they never do", async () => {
    const { setId, quote } = await ready();
    await approve(oak, quote);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.system.query("_scheduled_functions").collect()) if (row.name.includes("authorize") && row.state.kind === "pending") await ctx.scheduler.cancel(row._id);
    });
    expect(net.state.calls).toEqual([]);
    vi.setSystemTime(NOW + 5 * 60_000);
    await t.mutation(internal.creativeProduction.sweep, {});
    await settleAll(t);
    expect((await setOf(oak, setId)).state).toBe("ready");
    expect(spent()).toBe(quote.credits);
  });

  it("fails one ad when a picture's answer is lost, keeps its cost open, and never sends it twice", async () => {
    const { setId } = await only("static");
    net.state.openai.fail.push("lost");
    const quote = await quoted(oak, setId);
    await approve(oak, quote);
    await settleAll(t);
    expect((await setOf(oak, setId)).items.find((item) => !item.removed)).toMatchObject({ state: "failed" });
    expect(net.paid("openai")).toHaveLength(1);
    const [job] = (await rows("mediaJobs")).filter((row) => row.kind === "image_generate");
    expect(job).toMatchObject({ state: "uncertain", cost: { state: "unresolved" } });
    expect(spent()).toBe(0);
  });

  it("hands a render over again when the renderer restarts, and gives up after a few tries", async () => {
    const { setId } = await only("static");
    net.state.worker.lose = 1;
    await approve(oak, await quoted(oak, setId));
    await settleAll(t);
    expect((await setOf(oak, setId)).items.find((item) => !item.removed)!.state).toBe("delivered");
    const second = await only("static");
    net.state.worker.lose = 99;
    await approve(oak, await quoted(oak, second.setId));
    await settleAll(t);
    expect((await setOf(oak, second.setId)).items.find((item) => !item.removed)).toMatchObject({ state: "failed", problem: expect.stringMatching(/Nothing was charged/) });
  });

  it("doesn't keep a finished file of the wrong size", async () => {
    const { setId } = await only("static");
    net.state.worker.wrongSize = true;
    await approve(oak, await quoted(oak, setId));
    await settleAll(t);
    expect((await setOf(oak, setId)).items.find((item) => !item.removed)).toMatchObject({ state: "failed", outputs: [] });
    expect(spent()).toBe(0);
  });

  it("stops what is on the way, keeps what is finished and returns the rest", async () => {
    const { setId, quote } = await ready();
    await approve(oak, quote);
    await t.action(internal.creativeProduction.authorize, { quoteId: quote.quoteId });
    const { items } = await setOf(oak, setId);
    const reel = items.find((item) => item.format === "narrated")!;
    await oak.as.mutation(api.creativeSets.stop, { companyId: oak.companyId, setId, itemId: reel.itemId });
    await settleAll(t);
    const set = await setOf(oak, setId);
    expect(set.items.find((item) => item.itemId === reel.itemId)!.state).toBe("canceled");
    expect(set.items.filter((item) => item.state === "delivered")).toHaveLength(11);
    expect(net.paid("googleapis")).toHaveLength(2);
    expect(spent()).toBe(quote.credits - 90);
  });
});

describe("changing a finished ad", () => {
  async function finished(format: "static" | "narrated" = "narrated") {
    const { setId, item } = await only(format);
    await approve(oak, await quoted(oak, setId));
    await settleAll(t);
    return { setId, item: (await setOf(oak, setId)).items.find((row) => row.itemId === item.itemId)! };
  }
  const save = (item: Awaited<ReturnType<typeof finished>>["item"], over: Partial<typeof item.content>) => oak.as.mutation(api.creativeSets.saveItem, { companyId: oak.companyId, itemId: item.itemId, revision: item.revision, content: { ...item.content, ...over } });

  it("changes a button or a shape without making the clip or the voice again, and needs approval for ads again", async () => {
    const { setId, item } = await finished();
    const paid = net.state.billed.length;
    await oak.as.mutation(api.marketingContent.setAssetAdUse, { companyId: oak.companyId, assetId: item.outputs[0], state: "approved" });
    await save(item, { cta: "Call us", ratios: ["9:16", "4:5"] });
    const quote = await quoted(oak, setId);
    expect(quote).toMatchObject({ credits: 2, newClips: 0, voices: 0 });
    await approve(oak, quote);
    await settleAll(t);
    const now = (await setOf(oak, setId));
    const after = now.items.find((row) => row.itemId === item.itemId)!;
    expect(after).toMatchObject({ version: 2, state: "delivered" });
    expect(after.outputs).toHaveLength(2);
    expect(net.state.billed).toHaveLength(paid);
    expect(now.assets.find((asset) => asset.assetId === after.outputs[0])!.adApproval).toBeNull();
    // The approved earlier version is still there, and can't be sent on as if it were this one.
    expect(await refusal(oak.as.mutation(api.creativeSets.sendToCampaign, { companyId: oak.companyId, setId, assetIds: [item.outputs[0]] }))).toMatch(/newer version/);
  });

  it("makes only the shot that changed", async () => {
    const { setId, item } = await finished();
    const voices = net.paid("elevenlabs").length;
    await save(item, { shots: item.content.shots.map((shot) => (shot.source.kind === "clip" ? { ...shot, source: { kind: "clip" as const, prompt: "A calm bedroom with fresh sheets, no people." } } : shot)) });
    const quote = await quoted(oak, setId);
    expect(quote).toMatchObject({ newClips: 1, voices: 0, credits: 60 });
    await approve(oak, quote);
    await settleAll(t);
    expect(net.paid("googleapis")).toHaveLength(2);
    expect(net.paid("elevenlabs")).toHaveLength(voices);
  });

  it("doesn't let a browser say an asset was made for a shot", async () => {
    const { item } = await only("static");
    const forged = { ...item.content, shots: item.content.shots.map((shot) => ({ ...shot, made: { assetId: oak.pairs[0].after, prompt: (shot.source as { prompt: string }).prompt } })) };
    await oak.as.mutation(api.creativeSets.saveItem, { companyId: oak.companyId, itemId: item.itemId, revision: item.revision, content: forged });
    expect((await t.run((ctx) => ctx.db.get(item.itemId)))!.content.shots[0].made).toBeUndefined();
  });
});

describe("rights", () => {
  it("never pairs a made picture, one photo with itself, the wrong order or an unconfirmed order", async () => {
    const { setId, item } = await only("before_after");
    const [pair, other] = oak.pairs;
    const made = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob([PNG.slice().buffer], { type: "image/png" }));
      return ctx.db.insert("mediaAssets", { companyId: oak.companyId, kind: "image", origin: "generated", storageId, contentType: "image/png", size: PNG.length, label: "Generated image", createdAt: NOW });
    });
    let revision = item.revision;
    const words = async (before: Id<"mediaAssets">, after: Id<"mediaAssets">) => {
      revision = (await oak.as.mutation(api.creativeSets.saveItem, { companyId: oak.companyId, itemId: item.itemId, revision, content: { ...item.content, shots: [{ ...item.content.shots[0], source: { kind: "asset", assetId: before } }, { ...item.content.shots[1], source: { kind: "asset", assetId: after } }] } })).revision;
      return (await quoted(oak, setId)).lines[0].problems.map((problem) => problem.words).join(" ");
    };
    expect(await words(made, pair.after)).toMatch(/exactly as they were taken/);
    expect(await words(pair.after, pair.after)).toMatch(/same photo/);
    expect(await words(pair.before, other.after)).toMatch(/two different jobs/);
    expect(await words(pair.after, pair.before)).toMatch(/other way around/);
    expect(await words(pair.before, pair.after)).toMatch(/Confirm these are the same job/);
    await oak.as.mutation(api.creativeSets.confirmOrder, { companyId: oak.companyId, itemId: item.itemId, revision, before: pair.before, after: pair.after });
    expect((await quoted(oak, setId)).lines[0]).toMatchObject({ status: "ready", credits: 4 });
  });

  it("stops at every later step when permission is taken back", async () => {
    const { setId, quote } = await ready();
    await oak.as.mutation(api.creative.withdrawMarketingPermission, { companyId: oak.companyId, assetId: oak.pairs[0].before });
    expect(await refusal(approve(oak, quote))).toMatch(/changed since it was priced/);
    const next = await quoted(oak, setId);
    expect(next.lines.filter((line) => line.status === "unavailable")).toEqual([expect.objectContaining({ problems: [expect.objectContaining({ fix: "permission" })] })]);
    await approve(oak, next);
    await t.action(internal.creativeProduction.authorize, { quoteId: next.quoteId });
    // Taken back while the ads are being made: the one made from it isn't finished or charged.
    await oak.as.mutation(api.creative.withdrawMarketingPermission, { companyId: oak.companyId, assetId: oak.pairs[1].after });
    await settleAll(t);
    const set = await setOf(oak, setId);
    expect(set.items.filter((item) => item.format === "before_after").map((item) => item.state).sort()).toEqual(["failed", "planned"]);
    expect(spent()).toBe(next.credits - 4);
  });

  it("refuses to approve or use an ad for the public once a photo deep inside it loses permission", async () => {
    const { setId, quote } = await ready({ mode: "economical" });
    await approve(oak, quote);
    await settleAll(t);
    const item = (await setOf(oak, setId)).items.find((row) => row.format === "before_after")!;
    const [assetId] = item.outputs;
    await oak.as.mutation(api.marketingContent.setAssetAdUse, { companyId: oak.companyId, assetId, state: "approved" });
    await oak.as.mutation(api.creative.withdrawMarketingPermission, { companyId: oak.companyId, assetId: oak.pairs[0].before });
    await oak.as.mutation(api.creative.withdrawMarketingPermission, { companyId: oak.companyId, assetId: oak.pairs[1].before });
    expect(await refusal(oak.as.mutation(api.creativeSets.sendToCampaign, { companyId: oak.companyId, setId, assetIds: [assetId] }))).toMatch(/without permission/);
    await oak.as.mutation(api.marketingContent.setAssetAdUse, { companyId: oak.companyId, assetId, state: "undecided" });
    expect(await refusal(oak.as.mutation(api.marketingContent.setAssetAdUse, { companyId: oak.companyId, assetId, state: "approved" }))).toMatch(/no permission/);
  });

  it("finds real work hidden many layers down, and never sends it to a picture maker", async () => {
    let inner: Id<"mediaAssets"> = oak.pairs[0].before;
    await t.run(async (ctx) => {
      for (let depth = 0; depth < 12; depth += 1) {
        const storageId = await ctx.storage.store(new Blob([PNG.slice().buffer], { type: "image/png" }));
        inner = await ctx.db.insert("mediaAssets", { companyId: oak.companyId, kind: "image", origin: "composed", sources: [inner], storageId, contentType: "image/png", size: PNG.length, label: `Layer ${depth}`, createdAt: NOW });
      }
    });
    expect(await refusal(oak.as.mutation(api.creative.generate, { companyId: oak.companyId, kind: "image_edit", prompt: "Brighten it", sources: [inner], params: {} }))).toMatch(/real job photo/);
    const { setId } = await only("static");
    await approve(oak, await quoted(oak, setId));
    const [job] = (await rows("mediaJobs")).filter((row) => row.kind === "image_generate");
    await t.run((ctx) => ctx.db.patch(job._id, { sources: [inner] }));
    await settleAll(t);
    expect(net.paid("openai")).toHaveLength(0);
  });

  it("keeps private details and pretend proof out of what a picture maker is asked for", async () => {
    const { setId, item } = await only("static");
    let revision = item.revision;
    for (const [prompt, words] of [["The kitchen at 1204 Maple Street", /street address/], ["Call Dana at 512-555-0142", /phone number/], ["dana@example.com's living room", /email address/], ["A real customer review with five hearts", /can't stand in for a real result/]] as const) {
      revision = (await oak.as.mutation(api.creativeSets.saveItem, { companyId: oak.companyId, itemId: item.itemId, revision, content: { ...item.content, shots: [{ ...item.content.shots[0], source: { kind: "image", prompt } }] } })).revision;
      expect((await quoted(oak, setId)).lines[0].problems[0].words).toMatch(words);
    }
  });

  it("holds the words to what the company confirmed and the offer to its own limit", async () => {
    const { setId, item } = await only("static");
    await oak.as.mutation(api.creativeSets.saveItem, { companyId: oak.companyId, itemId: item.itemId, revision: item.revision, content: { ...item.content, support: "Five-star rated and fully insured", offer: "50% off today" } });
    const words = (await quoted(oak, setId)).lines[0].problems.map((problem) => problem.words).join(" ");
    expect(words).toMatch(/insured/);
    expect(words).toMatch(/20% limit/);
  });

  it("needs a real person's own video and their agreement for a presenter ad, and offers a labeled reel instead", async () => {
    const { setId, item } = await only("presenter");
    expect((await quoted(oak, setId)).lines[0].problems[0].fix).toBe("upload");
    const video = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob([new Uint8Array(64).buffer], { type: "video/mp4" }));
      return ctx.db.insert("mediaAssets", { companyId: oak.companyId, kind: "video", origin: "original", storageId, contentType: "video/mp4", size: 64, label: "Dana talking", marketingPermission: { by: (await ctx.db.query("members").first())!._id, at: NOW, note: "ok" }, createdAt: NOW });
    });
    const { revision } = await oak.as.mutation(api.creativeSets.saveItem, { companyId: oak.companyId, itemId: item.itemId, revision: item.revision, content: { ...item.content, shots: [{ ...item.content.shots[0], source: { kind: "asset", assetId: video } }, item.content.shots[1]] } });
    expect((await quoted(oak, setId)).lines[0].problems[0].words).toMatch(/agreed to be in your ads/);
    await oak.as.mutation(api.creative.recordAppearance, { companyId: oak.companyId, assetId: video, note: "Signed release on file." });
    expect((await quoted(oak, setId)).lines[0]).toMatchObject({ status: "ready", credits: 20 });
    await oak.as.mutation(api.creativeSets.switchToNarrated, { companyId: oak.companyId, itemId: item.itemId, revision });
    const after = (await setOf(oak, setId)).items.find((row) => row.itemId === item.itemId)!;
    expect(after).toMatchObject({ format: "narrated", why: expect.stringMatching(/isn't a person/) });
  });
});

describe("who may do what", () => {
  it("keeps each company's sets, ads, prices and files to itself", async () => {
    const { setId, quote } = await ready();
    await t.action(internal.billing.syncCompany, { companyId: oak.companyId });
    const item = (await setOf(oak, setId)).items[0];
    const beta = await brightOak(t, { subject: "owner-b", name: "Beta Cleaning", pairs: 1 });
    expect(await refusal(beta.as.query(api.creativeSets.get, { companyId: beta.companyId, setId }))).toBe(NOT_FOUND);
    expect(await refusal(beta.as.mutation(api.creativeSets.approve, { companyId: beta.companyId, quoteId: quote.quoteId, fingerprint: quote.fingerprint }))).toBe(NOT_FOUND);
    expect(await refusal(beta.as.mutation(api.creativeSets.saveItem, { companyId: beta.companyId, itemId: item.itemId, revision: item.revision, content: item.content }))).toBe(NOT_FOUND);
    const theirs = await only("static");
    expect(await refusal(oak.as.mutation(api.creativeSets.saveItem, { companyId: oak.companyId, itemId: theirs.item.itemId, revision: theirs.item.revision, content: { ...theirs.item.content, shots: [{ ...theirs.item.content.shots[0], source: { kind: "asset", assetId: beta.pairs[0].after } }] } }))).toBe(NOT_FOUND);
    expect(await refusal(oak.as.mutation(api.creativeSets.sendToCampaign, { companyId: oak.companyId, setId, assetIds: [beta.pairs[0].after] }))).toBe(NOT_FOUND);
  });

  it("lets Office look and not approve, and stops someone whose role changed after the price was shown", async () => {
    const { setId, quote } = await ready();
    const office = await addMember(t, oak.as, oak.companyId, "office-a", "office");
    expect((await office.query(api.creativeSets.get, { companyId: oak.companyId, setId })).canEdit).toBe(false);
    expect(await refusal(office.mutation(api.creativeSets.approve, { companyId: oak.companyId, quoteId: quote.quoteId, fingerprint: quote.fingerprint }))).toBe(NOT_ALLOWED);
    const manager = await addMember(t, oak.as, oak.companyId, "manager-a", "manager");
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("members").collect()).find((member) => member.userId === "manager-a")!;
      await ctx.db.patch(row._id, { role: "office" });
    });
    expect(await refusal(manager.mutation(api.creativeSets.approve, { companyId: oak.companyId, quoteId: quote.quoteId, fingerprint: quote.fingerprint }))).toBe(NOT_ALLOWED);
  });

  it("can't be opened by a plan without Creative Studio, however many credits it has", async () => {
    billing.seed(oak.companyId, { plan: "essentials", purchased: 100_000 });
    await t.action(internal.billing.syncCompany, { companyId: oak.companyId });
    expect(await refusal(planned(oak))).toMatch(/plan/);
  });

  it("starts nothing new while its switch is off, and keeps what is there readable", async () => {
    const { setId, quote } = await ready();
    vi.stubEnv("CREATIVE_SETS", "");
    expect(await refusal(approve(oak, quote))).toMatch(/isn't open yet/);
    vi.stubEnv("CREATIVE_SETS", "only:someone-else");
    expect(await refusal(approve(oak, quote))).toMatch(/isn't open yet/);
    expect((await setOf(oak, setId)).items).toHaveLength(12);
    expect(await oak.as.query(api.creativeSets.list, { companyId: oak.companyId })).toMatchObject({ on: false });
    // A limited group is named, and only those companies have it.
    vi.stubEnv("CREATIVE_SETS", `only: someone-else, ${oak.companyId}`);
    expect(await approve(oak, quote)).toMatchObject({ started: true });
  });
});

describe("into a campaign", () => {
  it("adds approved ads to a paused draft with their own code on the link, and turns nothing on", async () => {
    const { setId, quote } = await ready({ mode: "economical" });
    await approve(oak, quote);
    await settleAll(t);
    const item = (await setOf(oak, setId)).items.find((row) => row.format === "static")!;
    expect(await refusal(oak.as.mutation(api.creativeSets.sendToCampaign, { companyId: oak.companyId, setId, assetIds: [item.outputs[0]] }))).toMatch(/for ads first/);
    await oak.as.mutation(api.marketingContent.setAssetAdUse, { companyId: oak.companyId, assetId: item.outputs[0], state: "approved" });
    const { campaignId } = await oak.as.mutation(api.creativeSets.sendToCampaign, { companyId: oak.companyId, setId, assetIds: [item.outputs[0]] });
    const campaign = (await t.run((ctx) => ctx.db.get(campaignId)))!;
    expect(campaign).toMatchObject({ state: "draft", platform: { status: "not_launched" } });
    expect(campaign.approvedVersionId).toBeUndefined();
    const version = (await t.run((ctx) => ctx.db.get(campaign.currentVersionId!)))!;
    expect(version.stages.creative.assetIds).toEqual([item.outputs[0]]);
    expect(version.stages.tracking.content).toBe(item.code);
    expect(version.stages.channel.dailyBudgetCents).toBeUndefined();
    expect(await t.run((ctx) => ctx.db.query("marketingActions").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("marketingAdAuthorizations").collect())).toEqual([]);
  });

  it("tells an ad nobody tracked from one that brought nothing, then suggests one change without spending", async () => {
    const { setId, quote } = await ready({ mode: "economical" });
    await approve(oak, quote);
    await settleAll(t);
    const items = (await setOf(oak, setId)).items.filter((row) => row.format === "static");
    const untracked = await oak.as.query(api.creativeSets.results, { companyId: oak.companyId });
    expect(untracked.next).toBeNull();
    expect(untracked.why).toMatch(/isn't the same as no bookings/);
    expect(untracked.rows.every((row) => row.attribution === "not_tracked" && row.booked === null)).toBe(true);

    await oak.as.mutation(api.marketingContent.setAssetAdUse, { companyId: oak.companyId, assetId: items[0].outputs[0], state: "approved" });
    const { campaignId } = await oak.as.mutation(api.creativeSets.sendToCampaign, { companyId: oak.companyId, setId, assetIds: [items[0].outputs[0]] });
    await t.run(async (ctx) => {
      await ctx.db.patch(campaignId, { launch: { at: NOW - 20 * 86_400_000, by: (await ctx.db.query("members").first())!._id, version: 1, externalCampaignId: "120000000000001", externalAdSetIds: [], externalAdIds: [] } });
      for (let day = 1; day <= 10; day += 1)
        for (const [index, item] of items.slice(0, 2).entries())
          await ctx.db.insert("marketingAdStats", { companyId: oak.companyId, accountId: "1", level: "ad", externalId: `ad${index}`, campaignId: "120000000000001", name: `Spring ${item.code}`, day: new Date(NOW - day * 86_400_000).toISOString().slice(0, 10), currency: "USD", attribution: "7d", spendCents: 2_000, impressions: 100, linkClicks: 5, clicks: 5, platformLeads: 0, syncedAt: NOW });
    });
    const seen = await oak.as.query(api.creativeSets.results, { companyId: oak.companyId });
    expect(seen.rows[0]).toMatchObject({ attribution: "tracked", spendCents: 20_000, leads: 0, booked: 0, costPerBookingCents: null, judged: true });
    expect(seen.rows.find((row) => row.itemId === items[2].itemId)).toMatchObject({ attribution: "not_tracked", leads: null });
    expect(seen.next).toMatchObject({ change: "headline", credits: 2, note: expect.stringMatching(/Nothing is made or charged/) });
    // The Marketing Agent reads the same numbers in Chat. It can say what to try next and has no way to start it.
    const said = (await t.run(async (ctx) => MARKETING_TOOLS.find((tool) => tool.name === "marketing_results")!.run({ ...ctx, company: (await ctx.db.get(oak.companyId))! } as never, {}))) as unknown as { status: string; data: { ads: { tracked: boolean; booked: number | null }[]; nextAd: { change: string; how: string } } };
    expect(said).toMatchObject({ status: "done", data: { nextAd: { change: "headline", how: expect.stringMatching(/until they approve its price/) } } });
    expect(said.data.ads.filter((ad) => ad.tracked)).toHaveLength(2);
    expect(said.data.ads.find((ad) => !ad.tracked)!.booked).toBeNull();
    const before = { spent: spent(), calls: net.state.calls.length };
    const trial = await oak.as.mutation(api.creativeSets.trySuggestion, { companyId: oak.companyId, itemId: seen.next!.itemId });
    const next = await setOf(oak, trial);
    expect(next).toMatchObject({ origin: "suggestion", state: "planning" });
    expect(next.items).toHaveLength(1);
    const from = items.find((item) => item.itemId === seen.next!.itemId)!;
    expect({ ...next.items[0].content, title: "", headline: "" }).toEqual({ ...from.content, title: "", headline: "", shots: next.items[0].content.shots });
    expect({ spent: spent(), calls: net.state.calls.length }).toEqual(before);
  });
});
