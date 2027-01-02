/**
 * Staff › Creative economics and the single-generation quote: admins only, real money read from billing's own record, what
 * isn't known kept apart from what is, and simulated figures returned apart (docs/marketing/09-creative-sets.md).
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { allowCapabilities, approve, brightOak, confirmPairs, CREATIVE_ENV, creativeNetwork, planned, quoted, settleAll, type Network, type Oak } from "../tests/creativeHarness";
import { NOW, person, refusal, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { flagsFor } from "./creativeEconomics";
import { proposedCard } from "./lib/billing/creditEconomics";
import { AD_SPECS, rateCard } from "./lib/billing/rateCards";

let t: T;
let net: Network;
let oak: Oak;
let admin: ReturnType<T["withIdentity"]>;
const month = new Date(NOW).toISOString().slice(0, 7);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries(CREATIVE_ENV)) vi.stubEnv(name, value);
  vi.stubEnv("RENDER_MICROS_PER_SECOND", "500");
  net = creativeNetwork();
  vi.stubGlobal("fetch", net.fetch);
  t = start();
  oak = await brightOak(t);
  await allowCapabilities(t, ["speech", "ad_render"]);
  await staffWith(t, { subject: "admin-creative", email: "admin-creative@example.com", name: "Admin" }, []);
  admin = t.withIdentity(person("admin-creative"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const rows = <K extends "mediaJobs" | "aiExecutions" | "creativeQuotes">(table: K) => t.run((ctx) => ctx.db.query(table).collect());
async function made() {
  const setId = await planned(oak);
  await confirmPairs(oak, setId);
  const quote = await quoted(oak, setId);
  await approve(oak, quote);
  await settleAll(t);
  return quote;
}

describe("what a set cost and earned", () => {
  it("is for staff admins only", async () => {
    await t.run((ctx) => ctx.db.insert("staff", { userId: "support-3", email: "support-3@example.com", name: "Support", role: "support", status: "active", addedAt: NOW, addedBy: "console" }));
    for (const who of [oak.as, t.withIdentity(person("support-3"))]) {
      expect(await refusal(who.query(api.creativeEconomics.overview, { month }))).toMatch(/Not (found|allowed)/);
      expect(await refusal(who.query(api.creativeEconomics.trace, { quoteId: "x" }))).toMatch(/Not (found|allowed)/);
    }
  });

  it("adds up observed cost by format, keeps unknown costs apart, and never calls list price money received", async () => {
    await made();
    const data = await admin.query(api.creativeEconomics.overview, { month });
    expect(data.observed.formats.reduce((sum, row) => sum + row.delivered, 0)).toBe(12);
    expect(data.observed.chargedCredits).toBe(362);
    expect(data.observed.heldCredits).toBe(0);
    // A narrated clip has parts with no known cost, so it is counted, not guessed at. Pictures say what they used.
    expect(data.observed.total.unknown).toBe(3);
    expect(data.missing.join(" ")).toMatch(/3 pieces this month have no known cost/);
    const reel = data.observed.formats.find((row) => row.format === "narrated")!;
    expect(reel).toMatchObject({ delivered: 3, failed: 0, successBps: 10_000, costKnown: false });
    const oakRow = data.observed.companies.find((row) => row.companyId === oak.companyId)!;
    expect(oakRow.revenueLabel).not.toBe("MEASURED");
    // Made up of drafts: no rate is ever ready to publish on assumed costs.
    expect(data.rates.every((row) => !row.releasable && row.blockers.length > 0)).toBe(true);
    expect(data.rates.find((row) => row.format === "narrated")!.limitedBy).toBe("Operate, early-user price before December 30, 2026");
  });

  it("follows one approval to its holds, pieces, files, charge and cost", async () => {
    const quote = await made();
    const trace = (await admin.query(api.creativeEconomics.trace, { quoteId: quote.quoteId }))!;
    expect(trace).toMatchObject({ approvedCredits: 362, chargedCredits: 362, returnedCredits: 0, rateCard: "fixture-2026-12s" });
    expect(trace.lines).toHaveLength(12);
    for (const line of trace.lines) {
      expect(line.hold!.charged).toBe(line.approvedCredits);
      expect(line.pieces.at(-1)!.assets.length + line.pieces[0].assets.length).toBeGreaterThan(0);
    }
    expect(await admin.query(api.creativeEconomics.trace, { quoteId: "nothing" })).toBeNull();
  });

  it("points at what needs a person", () => {
    const row = { format: "narrated" as const, label: "Narrated reel", delivered: 4, failed: 3, renderFailures: 3, successBps: 5_714, estimateErrorBps: 2_000, jobs: 20 };
    const flags = flagsFor([row], [{ createdAt: NOW - 2 * 86_400_000, cost: undefined }], NOW);
    expect(flags.map((flag) => flag.words).join("\n")).toMatch(/4 finished. Too few[\s\S]*only 57% finish[\s\S]*3 failed while being put together[\s\S]*20% off their estimates[\s\S]*1 charge is still open/);
    expect(flags.every((flag) => flag.action.length > 10)).toBe(true);
  });
});

describe("what-if figures", () => {
  it("simulate 10 to 150 companies apart from observed ones, with running the business outside gross margin", async () => {
    const input = { operate: 5_000, operateEarly: 4_000, expand: 1_000, usageBps: 6_000, creativeShareBps: 3_000, creativeMicrosPerCredit: 12_000, otherMicrosPerCredit: 8_000, retryBps: 3_000, overheadCents: 1_500_000 };
    const data = await admin.query(api.creativeEconomics.simulate, input);
    expect(data.label).toBe("SIMULATED");
    expect(data.rows.map((row) => row.companies)).toEqual([10, 25, 50, 100, 150]);
    for (const row of data.rows) {
      expect(row.grossProfitCents).toBe(row.revenueCents - row.feesCents - row.nonCreditCents - row.creativeCents - row.otherCents);
      expect(row.operatingResultCents).toBe(row.grossProfitCents - row.overheadCents);
    }
    const free = await admin.query(api.creativeEconomics.simulate, { ...input, overheadCents: 0 });
    expect(free.rows.map((row) => row.grossMarginBps)).toEqual(data.rows.map((row) => row.grossMarginBps));
    expect(await refusal(admin.query(api.creativeEconomics.simulate, { ...input, operate: 0, operateEarly: 0, expand: 0 }))).toMatch(/at least one plan/);
  });

  it("draft a card with every ad's rate that no setting can select and that changes no rate in force", () => {
    const draft = proposedCard("proposal-2026-12-ads")!;
    expect(rateCard(draft.version)).toBeNull();
    const live = rateCard("2026-12y")!;
    for (const [task, rate] of Object.entries(live.rates)) if (rate !== null) expect(draft.rates[task as keyof typeof live.rates]).toBe(rate);
    for (const task of Object.keys(AD_SPECS)) expect(live.rates[task as keyof typeof live.rates]).toBeNull();
    expect(draft.rates).toMatchObject({ static_ad: 48, narrated_ad: 638, cinematic_ad: 1_690 });
  });
});

describe("one picture or clip on its own", () => {
  const request = { kind: "image_generate" as const, prompt: "A bright kitchen in morning light", params: { size: "1024x1024" as const, n: 2 } };
  const price = () => oak.as.mutation(api.creative.quoteGeneration, { companyId: oak.companyId, request });
  const go = (quote: { quoteId: Id<"creativeQuotes">; fingerprint: string }, over: Partial<typeof request> = {}) => oak.as.mutation(api.creative.generate, { companyId: oak.companyId, ...request, ...over, quote: { quoteId: quote.quoteId, fingerprint: quote.fingerprint } });

  it("is priced by the server, starts nothing, and is approved once however often it is pressed", async () => {
    const quote = await price();
    expect(quote).toMatchObject({ credits: 20, images: 2, videos: 0 });
    expect(await rows("mediaJobs")).toEqual([]);
    expect(await rows("aiExecutions")).toEqual([]);
    const first = await go(quote);
    expect(await go(quote)).toBe(first);
    expect(await rows("mediaJobs")).toHaveLength(1);
    const [execution] = await rows("aiExecutions");
    expect(execution).toMatchObject({ credits: 20, quoteId: quote.quoteId });
    await settleAll(t);
    const trace = (await admin.query(api.creativeEconomics.trace, { quoteId: quote.quoteId }))!;
    expect(trace).toMatchObject({ approvedCredits: 20, chargedCredits: 10, returnedCredits: 10 });
    // The provider sent one picture of the two, so one is charged.
    expect(trace.lines[0].pieces[0].assets).toHaveLength(1);
  });

  it("refuses a changed request, a forged price, another company's quote and an old one", async () => {
    const quote = await price();
    expect(await refusal(go(quote, { prompt: "Something else entirely" }))).toMatch(/changed since this was priced/);
    expect(await refusal(go({ ...quote, fingerprint: "forged" }))).toMatch(/changed since this was priced/);
    const other = await brightOak(t, { subject: "user_other_creative", name: "Other Cleaning" });
    expect(await refusal(other.as.mutation(api.creative.generate, { companyId: other.companyId, ...request, quote: { quoteId: quote.quoteId, fingerprint: quote.fingerprint } }))).toMatch(/Not found|isn't here|not found/i);
    vi.setSystemTime(NOW + 31 * 60_000);
    expect(await refusal(go(quote))).toMatch(/expired/);
    expect(await rows("mediaJobs")).toEqual([]);
    expect(net.state.billed).toEqual([]);
    await t.mutation(internal.creativeProduction.sweep, {});
    expect((await rows("creativeQuotes"))[0].state).toBe("expired");
  });

  it("prices another try the same way", async () => {
    const jobId = await go(await price());
    await settleAll(t);
    const again = await oak.as.mutation(api.creative.quoteGeneration, { companyId: oak.companyId, again: jobId });
    expect(again.credits).toBe(20);
    const next = await oak.as.mutation(api.creative.regenerate, { companyId: oak.companyId, jobId, quote: { quoteId: again.quoteId, fingerprint: again.fingerprint } });
    expect(next).not.toBe(jobId);
    expect(await rows("mediaJobs")).toHaveLength(2);
  });
});
