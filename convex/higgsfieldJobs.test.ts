/**
 * The premium route from an approved price to a stored file, against a stand-in that speaks Higgsfield's documented
 * protocol (tests/creativeHarness.ts). Every way an answer can go missing is tried, and after each one the provider's own
 * list of what it billed is compared with what Selestial recorded. Nothing is contacted and nothing is billed.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { allowCapabilities, approve, brightOak, CREATIVE_ENV, creativeNetwork, HIGGSFIELD_ENV, planned, quoted, setOf, settleAll, type Network, type Oak } from "../tests/creativeHarness";
import { NOW, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { klingBody, klingMicros, soulBody, usdToMicrosUp, webhookRequest } from "./lib/ai/higgsfield";
import { bytesToBase64 } from "./lib/ai/http";
import { EXPORT_TABLES } from "./lib/trust/exportTables";

let t: T;
let net: Network;
let oak: Oak;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries({ ...CREATIVE_ENV, ...HIGGSFIELD_ENV })) vi.stubEnv(name, value);
  vi.spyOn(console, "error").mockImplementation(() => {});
  net = creativeNetwork();
  vi.stubGlobal("fetch", net.fetch);
  t = start();
  oak = await brightOak(t);
  await allowCapabilities(t, ["speech", "ad_render", "image_premium", "video_premium"]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const jobs = () => t.run((ctx) => ctx.db.query("mediaJobs").collect());
const premium = async (kind: "image_generate" | "video_generate" = "image_generate") => (await jobs()).filter((job) => job.provider === "higgsfield" && job.kind === kind);
const spent = () => {
  const customer = billing.state.customers.get(`company_${oak.companyId}`)!;
  return customer.usage + customer.purchasedUsed;
};
const billed = () => net.state.billed.filter((row) => row.provider === "higgsfield").length;

/** One premium ad of a kind, on its own, priced and ready to approve. */
async function one(format: "static" | "narrated" = "static") {
  const setId = await planned(oak);
  for (const item of (await setOf(oak, setId)).items) await oak.as.mutation(api.creativeSets.setItemRemoved, { companyId: oak.companyId, itemId: item.itemId, removed: true });
  await oak.as.mutation(api.creativeSets.addItem, { companyId: oak.companyId, setId, format });
  const item = (await setOf(oak, setId)).items.find((row) => !row.removed)!;
  await oak.as.mutation(api.creativeSets.saveItem, { companyId: oak.companyId, itemId: item.itemId, revision: item.revision, content: { ...item.content, tier: "premium" } });
  return { setId, itemId: item.itemId };
}
async function price(setId: Id<"creativeSets">) {
  const waiting = await quoted(oak, setId);
  expect(waiting).toMatchObject({ state: "checking", canApprove: false });
  await settleAll(t);
  return (await setOf(oak, setId)).quote!;
}
async function make(format: "static" | "narrated" = "static") {
  const { setId, itemId } = await one(format);
  const quote = await price(setId);
  await approve(oak, quote);
  await settleAll(t);
  return { setId, itemId, item: async () => (await setOf(oak, setId)).items.find((row) => row.itemId === itemId)! };
}

describe("numbers and requests", () => {
  it("reads a dollar amount without ever losing part of it", () => {
    expect([["0.094", 94_000], ["1.182", 1_182_000], ["0.1", 100_000], ["0.0000001", 1], ["12", 12_000_000], ["0.29", 290_000], ["0.2900001", 290_001], ["0", 0]].map(([text, micros]) => [usdToMicrosUp(text), micros]).every(([a, b]) => a === b)).toBe(true);
    for (const bad of [0.094, "-1", "1e3", "", "free", null, undefined, "1.2.3", "NaN", "0x10", "12345678901"]) expect(usdToMicrosUp(bad)).toBeNull();
  });

  it("prices a Kling draft and its finishing as two charges", () => {
    expect(klingMicros(5, "direct")).toBe(985_000);
    expect(klingMicros(5, "draft_then_finalize")).toBe(1_230_000);
    expect(klingMicros(5, "draft")).toBe(245_000);
  });

  it("builds only requests it was written for", () => {
    expect(soulBody({ prompt: " A kitchen ", aspectRatio: "1:1", resolution: "1080p" })).toEqual({ prompt: "A kitchen", aspect_ratio: "1:1", resolution: "1080p", enhance_prompt: false, batch_size: 1 });
    expect(() => soulBody({ prompt: "x", aspectRatio: "5:1" as never, resolution: "1080p" })).toThrow();
    for (const seconds of [2, 11, 6.5]) expect(() => klingBody({ prompt: "x", imageUrl: "https://a.test/x.png", seconds })).toThrow();
    expect(() => klingBody({ prompt: "x", imageUrl: "http://a.test/x.png", seconds: 6 })).toThrow();
  });
});

describe("a premium price", () => {
  it("waits for the account's own estimate, sends no work for it and stands fourteen minutes", async () => {
    const { setId } = await one("narrated");
    const quote = await price(setId);
    expect(quote).toMatchObject({ state: "open", credits: 90, canApprove: true });
    expect(net.paid("higgsfield")).toHaveLength(0);
    const row = (await t.run((ctx) => ctx.db.get(quote.quoteId)))!;
    expect(quote.expiresAt - row.createdAt).toBe(14 * 60_000);
    const steps = row.lines[0].steps.filter((step) => step.provider === "higgsfield");
    expect(steps.map((step) => [step.estimateMicros, step.regularMicros])).toEqual([[94_000, null], [1_182_000, 1_182_000]]);
  });

  it.each([["missing", null], ["a number instead of text", 0.094], ["zero", "0"], ["nonsense", "about a dime"]])("can't be approved when the estimate is %s", async (_, answer) => {
    net.state.higgsfield.estimate["higgsfield-ai/soul/v2/standard"] = answer;
    const { setId } = await one();
    const quote = await price(setId);
    expect(quote).toMatchObject({ ads: 0, credits: 0, canApprove: false });
    expect(quote.lines[0].problems[0].words).toMatch(/couldn't be priced/);
  });

  it("checks the regular price too, so a promotion can't carry a rate it doesn't cover", async () => {
    // Promoted to ten cents, but its published price for six seconds is $1.18. Three clips' worth is over this rate's ceiling.
    const { overCeiling } = await import("./lib/creative/quoting");
    const step = { key: "k", shot: "a", kind: "video_generate" as const, capability: "video_premium" as const, provider: "higgsfield", model: "m", prompt: "p", params: "{}", after: [], images: 0, videos: 1, estimateLabel: "ESTIMATED" as const };
    const line = (regularMicros: number, count: number) => ({ revision: 1, title: "x", status: "ready" as const, problems: [], task: "narrated_ad" as const, rate: 90, credits: 90, rights: "", reuses: 0, steps: Array.from({ length: count }, () => ({ ...step, estimateMicros: 100_000, regularMicros })) });
    expect(overCeiling("fixture-2026-12s", line(1_182_000, 1))).toBe(false);
    expect(overCeiling("fixture-2026-12s", line(1_182_000, 3))).toBe(true);
    expect(overCeiling("2026-12y", line(1, 1))).toBe(true);
  });

  it("isn't offered until it is switched on, has a key and staff have approved it", async () => {
    const { setId } = await one();
    const words = async () => (await quoted(oak, setId)).lines[0].problems[0]?.words;
    vi.stubEnv("HIGGSFIELD_IMAGE", "");
    expect(await words()).toMatch(/Standard is/);
    vi.stubEnv("HIGGSFIELD_IMAGE", "on");
    vi.stubEnv("HF_API_KEY_SECRET", "");
    expect(await words()).toMatch(/Standard is/);
    vi.stubEnv("HF_API_KEY_SECRET", "test-key-secret");
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("aiSettings").withIndex("by_capability", (q) => q.eq("capability", "image_premium")).first())!;
      await ctx.db.patch(row._id, { evaluation: "evaluating" });
    });
    expect(await words()).toMatch(/Standard is/);
  });
});

describe("sending", () => {
  it("makes a picture, then a clip from it, under saved keys, with nothing but descriptions and a made frame sent", async () => {
    const { item } = await make("narrated");
    expect((await item()).state).toBe("delivered");
    const sent = [...net.state.higgsfield.requests.values()];
    expect(sent.map((row) => row.endpoint)).toEqual(["higgsfield-ai/soul/v2/standard", "kling-video/v4.5-preview/image-to-video"]);
    expect(sent[1].body).toMatchObject({ duration: 6, resolution: "1080p", draft: false, image_url: expect.stringMatching(/^https:\/\/cdn\.higgsfield\.test\/in\//) });
    const [picture] = await premium();
    expect(picture).toMatchObject({ providerRef: sent[0].id, request: { key: sent[0].key, sent: "accepted", correlationId: expect.stringMatching(/^corr-/) }, cost: { state: "estimated", micros: 94_000 } });
    expect((await premium("video_generate"))[0].cost).toMatchObject({ state: "estimated", micros: 1_182_000 });
    expect(spent()).toBe(90);
    const text = JSON.stringify(sent.map((row) => row.body));
    expect(text).not.toMatch(/Bright Oak|Rosa|owner-a|Austin/);
    // Copied at once into Selestial's own storage, and checked like any file from outside.
    const checks = await t.run((ctx) => ctx.db.query("fileChecks").collect());
    expect(checks.filter((row) => row.source === "creative.premium")).toHaveLength(2);
  });

  it.each(["lost_accepted", "error_accepted"] as const)("finds the original after its answer is lost (%s), and pays once", async (how) => {
    net.state.higgsfield.submit.push(how, how);
    const { item } = await make();
    expect((await item()).state).toBe("delivered");
    expect(net.state.higgsfield.requests.size).toBe(1);
    expect(net.paid("higgsfield")).toHaveLength(3);
    expect(new Set(net.paid("higgsfield").map((call) => `${call.headers.get("idempotency-key")}|${call.body}`)).size).toBe(1);
    expect(billed()).toBe(1);
  });

  it("stops asking after a few lost answers, leaves the cost open and charges nobody", async () => {
    net.state.higgsfield.submit.push(...Array(20).fill("lost_before"));
    const { item } = await make();
    expect(await item()).toMatchObject({ state: "failed", problem: expect.stringMatching(/Nothing was charged/) });
    expect(net.paid("higgsfield")).toHaveLength(6);
    expect((await premium())[0].cost).toMatchObject({ state: "unresolved", estimateMicros: 94_000 });
    const usage = (await t.run((ctx) => ctx.db.query("aiUsage").collect())).find((row) => row.provider === "higgsfield")!;
    expect(usage).toMatchObject({ outcome: "uncertain", estimatedMicros: 94_000 });
    expect(spent()).toBe(0);
  });

  it("waits as long as a full queue asks, and counts nothing for being turned away", async () => {
    net.state.higgsfield.submit.push("busy", "busy");
    const { item } = await make();
    expect((await item()).state).toBe("delivered");
    expect(net.state.higgsfield.requests.size).toBe(1);
    expect(billed()).toBe(1);
  });

  it("ends the ad when the request is refused, with no cost", async () => {
    net.state.higgsfield.submit.push("refused");
    const { item } = await make();
    expect((await item()).state).toBe("failed");
    expect((await premium())[0].cost).toMatchObject({ state: "none", micros: 0 });
  });

  it("asks for a new approval when the real price is over what was approved", async () => {
    const { setId, itemId } = await one();
    const quote = await price(setId);
    net.state.higgsfield.estimate["higgsfield-ai/soul/v2/standard"] = "0.095";
    await approve(oak, quote);
    await settleAll(t);
    expect((await setOf(oak, setId)).items.find((row) => row.itemId === itemId)).toMatchObject({ state: "failed", problem: expect.stringMatching(/changed since you approved it/) });
    expect(net.paid("higgsfield")).toHaveLength(0);
    expect(spent()).toBe(0);
  });

  it("sends nothing new once its switch is off, and still finishes what was sent", async () => {
    net.state.higgsfield.pollsToFinish = 6;
    const { setId, itemId } = await one("narrated");
    await approve(oak, await price(setId));
    for (let round = 0; round < 40 && !net.state.higgsfield.requests.size; round += 1) {
      await vi.advanceTimersByTimeAsync(500);
      await t.finishInProgressScheduledFunctions();
    }
    expect(net.state.higgsfield.requests.size).toBe(1);
    vi.stubEnv("HIGGSFIELD_VIDEO", "");
    await settleAll(t);
    expect((await premium())[0]).toMatchObject({ state: "completed", cost: { state: "estimated" } });
    expect(net.state.higgsfield.requests.size).toBe(1);
    expect((await setOf(oak, setId)).items.find((row) => row.itemId === itemId)!.state).toBe("failed");
    expect(spent()).toBe(0);
  });
});

describe("how it ends", () => {
  it.each([["failed", /couldn't be made/], ["nsfw", /safety check/]] as const)("records %s as not billed", async (end, words) => {
    net.state.higgsfield.ends.push(end);
    const { item } = await make();
    expect(await item()).toMatchObject({ state: "failed", problem: expect.stringMatching(words) });
    expect((await premium())[0].cost).toMatchObject({ state: "refunded", micros: 0 });
    expect(billed()).toBe(0);
    expect((await oak.as.query(api.creative.allowance, { companyId: oak.companyId })).images).toMatchObject({ used: 0, reserved: 0 });
  });

  it("drops a request that is still waiting its turn, and gets it back", async () => {
    net.state.higgsfield.waiting = true;
    const { setId } = await one();
    await approve(oak, await price(setId));
    for (let round = 0; round < 40 && !(await premium())[0]?.providerRef; round += 1) {
      await vi.advanceTimersByTimeAsync(200);
      await t.finishInProgressScheduledFunctions();
    }
    await oak.as.mutation(api.creativeSets.stop, { companyId: oak.companyId, setId });
    await settleAll(t);
    expect((await premium())[0]).toMatchObject({ state: "cancelled", cost: { state: "refunded", micros: 0 } });
    expect(billed()).toBe(0);
  });

  it("keeps following one that was already running when it was stopped, and records what it billed", async () => {
    net.state.higgsfield.started = true;
    net.state.higgsfield.pollsToFinish = 5;
    const { setId, itemId } = await one();
    await approve(oak, await price(setId));
    for (let round = 0; round < 40 && !(await premium())[0]?.providerRef; round += 1) {
      await vi.advanceTimersByTimeAsync(200);
      await t.finishInProgressScheduledFunctions();
    }
    await oak.as.mutation(api.creativeSets.stop, { companyId: oak.companyId, setId });
    await settleAll(t);
    expect((await setOf(oak, setId)).items.find((row) => row.itemId === itemId)!.state).toBe("canceled");
    expect((await premium())[0].cost).toMatchObject({ state: "estimated", micros: 94_000 });
    expect(billed()).toBe(1);
    expect(spent()).toBe(0);
  });

  it("gives up on a slow one for the customer, then learns what it cost when it finishes late", async () => {
    net.state.higgsfield.ends.push("hang");
    const { setId, itemId } = await one();
    await approve(oak, await price(setId));
    for (let round = 0; round < 400 && (await setOf(oak, setId)).items.find((row) => row.itemId === itemId)!.state !== "failed"; round += 1) {
      await vi.advanceTimersByTimeAsync(30_000);
      await t.finishInProgressScheduledFunctions();
    }
    expect((await setOf(oak, setId)).items.find((row) => row.itemId === itemId)).toMatchObject({ state: "failed", problem: expect.stringMatching(/took too long/) });
    expect((await premium())[0]).toMatchObject({ state: "uncertain", cost: { state: "unresolved" } });
    net.state.higgsfield.ends.length = 0;
    await settleAll(t);
    expect((await premium())[0]).toMatchObject({ state: "uncertain", cost: { state: "estimated", micros: 94_000, note: expect.stringMatching(/after its ad had ended/) } });
    // Learned, not added: one usage row, at one price, and nothing for the customer.
    const usage = (await t.run((ctx) => ctx.db.query("aiUsage").collect())).filter((row) => row.provider === "higgsfield");
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ estimatedMicros: 94_000, reconciledMicros: 94_000 });
    const month = (await t.run((ctx) => ctx.db.query("costGovernorMonths").first()))!;
    expect(month.knownMicros).toBe(94_000);
    expect(spent()).toBe(0);
  });

  it("fetches a broken download again instead of making it again, and never keeps a page posing as a picture", async () => {
    net.state.higgsfield.downloads.push("broken", "broken");
    const { item } = await make();
    expect((await item()).state).toBe("delivered");
    expect(billed()).toBe(1);
    net.state.higgsfield.downloads.push("html");
    const second = await make();
    expect((await second.item()).state).toBe("failed");
    expect((await premium())[1].cost).toMatchObject({ state: "estimated", micros: 94_000 });
    expect(billed()).toBe(2);
  });

  it("won't fetch from an address outside the list", async () => {
    vi.stubEnv("HF_OUTPUT_HOSTS", "somewhere.else.test");
    const { item } = await make();
    expect((await item()).state).toBe("failed");
    expect(net.state.calls.some((call) => call.url.startsWith("https://cdn.higgsfield.test/out/"))).toBe(false);
  });

  it("settles a cost by hand once, replacing the estimate", async () => {
    net.state.higgsfield.submit.push(...Array(20).fill("lost_before"));
    await make();
    const [job] = await premium();
    await t.run((ctx) => ctx.db.insert("staff", { userId: "admin-1", email: "admin-1@example.com", name: "Admin", role: "admin", status: "active", addedAt: NOW, addedBy: "console" }));
    const { person } = await import("../tests/harness");
    const admin = t.withIdentity(person("admin-1"));
    await admin.mutation(api.creativeEconomics.settleCost, { jobId: job._id, micros: 0, note: "Not in Higgsfield's request list." });
    await admin.mutation(api.creativeEconomics.settleCost, { jobId: job._id, micros: 0, note: "Not in Higgsfield's request list." });
    expect((await premium())[0].cost).toMatchObject({ state: "refunded", micros: 0 });
    expect((await t.run((ctx) => ctx.db.query("costGovernorMonths").first()))!.knownMicros).toBe(0);
  });
});

describe("the webhook", () => {
  const SECRET = `whsec_${btoa("a-test-signing-secret-of-32-bytes")}`;
  async function signed(body: string, over: { secret?: string; at?: number; id?: string } = {}) {
    const id = over.id ?? "msg_1";
    const timestamp = String(Math.floor((over.at ?? Date.now()) / 1000));
    const key = await crypto.subtle.importKey("raw", Uint8Array.from(atob((over.secret ?? SECRET).slice(6)), (c) => c.charCodeAt(0)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const signature = bytesToBase64(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`))));
    return t.fetch("/webhooks/higgsfield", { method: "POST", body, headers: { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": `v1,AAAA v1,${signature}` } });
  }

  it("is offered to Higgsfield only when its signature can be checked", async () => {
    vi.stubEnv("PUBLIC_API_ORIGIN", "https://api.selestial.test");
    await make();
    vi.stubEnv("HF_WEBHOOK_SECRET", SECRET);
    await make();
    expect([...net.state.higgsfield.requests.values()].map((row) => row.webhook)).toEqual([null, "https://api.selestial.test/webhooks/higgsfield"]);
  });

  it("refuses a bad signature, an old one and an unsigned one", async () => {
    const body = JSON.stringify({ request_id: "00000000-0000-4000-8000-000000000001", status: "completed", error: null, payload: { images: [{ url: "https://evil.test/x.png" }] } });
    expect((await signed(body)).status).toBe(401);
    vi.stubEnv("HF_WEBHOOK_SECRET", SECRET);
    expect((await signed(body, { secret: `whsec_${btoa("someone-elses-secret-of-32-bytes!")}` })).status).toBe(401);
    expect((await signed(body, { at: Date.now() - 6 * 60_000 })).status).toBe(401);
    expect((await t.fetch("/webhooks/higgsfield", { method: "POST", body })).status).toBe(401);
    expect(await t.run((ctx) => ctx.db.query("mediaWebhooks").collect())).toEqual([]);
  });

  it("only makes Selestial look: a poll racing it, a repeat and a false claim change nothing twice", async () => {
    vi.stubEnv("HF_WEBHOOK_SECRET", SECRET);
    net.state.higgsfield.pollsToFinish = 3;
    const { setId, itemId } = await one();
    await approve(oak, await price(setId));
    for (let round = 0; round < 40 && !(await premium())[0]?.providerRef; round += 1) {
      await vi.advanceTimersByTimeAsync(200);
      await t.finishInProgressScheduledFunctions();
    }
    const [job] = await premium();
    const body = JSON.stringify({ request_id: job.providerRef, status: "completed", error: null, payload: { images: [{ url: "https://evil.test/x.png" }] } });
    const answers = await Promise.all([signed(body), signed(body), signed(body, { id: "msg_2" })]);
    expect(answers.map((row) => row.status)).toEqual([200, 200, 200]);
    // Out of order: an early "failed" for the same request is only another reason to look.
    await signed(JSON.stringify({ request_id: job.providerRef, status: "failed", error: "x", payload: null }), { id: "msg_0" });
    await Promise.all([t.action(internal.higgsfieldJobs.step, { jobId: job._id }), t.action(internal.higgsfieldJobs.step, { jobId: job._id })]);
    await settleAll(t);
    expect((await setOf(oak, setId)).items.find((row) => row.itemId === itemId)!.state).toBe("delivered");
    expect((await t.run((ctx) => ctx.db.query("mediaAssets").collect())).filter((asset) => asset.generation?.jobId === job._id)).toHaveLength(1);
    expect(net.state.calls.some((call) => call.url.includes("evil.test"))).toBe(false);
    expect((await t.run((ctx) => ctx.db.query("aiUsage").collect())).filter((row) => row.jobId === job._id)).toHaveLength(1);
    expect(spent()).toBe(14);
  });

  it("reads only the documented shape", () => {
    expect(webhookRequest("{}")).toBeNull();
    expect(webhookRequest(JSON.stringify({ request_id: "../x", status: "completed" }))).toBeNull();
    expect(webhookRequest("not json")).toBeNull();
  });
});

describe("what is written down", () => {
  it("puts no key, address, description or answer in the logs", async () => {
    const lines = vi.mocked(console.error).mock.calls;
    net.state.higgsfield.submit.push("refused");
    await make();
    const text = lines.flat().join("\n");
    expect(text).toMatch(/Higgsfield answered 422/);
    expect(text).not.toMatch(/test-key|https?:|living room|Idempotency|detail/);
  });

  it("leaves Selestial's costs and requests out of the company's own export", async () => {
    await make();
    expect(EXPORT_TABLES.find((row) => row.table === "mediaJobs")!.omit).toEqual(expect.arrayContaining(["cost", "request", "ceilingMicros"]));
    expect(EXPORT_TABLES.find((row) => row.table === "aiUsage")!.keep!({ agent: "studio" })).toBe(false);
  });
});
