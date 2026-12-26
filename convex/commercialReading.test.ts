/**
 * @vitest-environment edge-runtime
 *
 * AI help with a walkthrough: one charge for one reading, nothing for a failure or a repeat, and nothing on the
 * walkthrough until a person uses it. No test reaches a provider.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, refusal, start, type T } from "../tests/harness";
import { publish } from "../tests/salesHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setTranscriberForTests } from "./lib/ai/elevenlabs";
import { CREDIT_SOURCES, netPerCreditCentiCents, rateCostUsd, taskCost } from "./lib/billing/creditEconomics";
import { rateCard } from "./lib/billing/rateCards";
import { setWalkthroughReaderForTests, type ReaderInput } from "./lib/commercial/reader";
import { blankSpec } from "./lib/services/spec";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function setup(plan: "essentials" | "operate" = "operate") {
  const t = start();
  const owner = await company(t, "owner-w", "Walk Cleaning");
  billing.seed(owner.companyId, { plan, grant: 100 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  const { as, companyId } = owner;
  const service = await publish(as, companyId, { ...blankSpec("commercial"), name: "Office cleaning", summary: "Nightly.", included: [{ id: "tidy", label: "Tidy", section: "Every visit", requiresPhoto: false }], pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 10_000, laborMinutesPer1000: 30, walkthroughAbove: 20_000 } });
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Northwind", kind: "commercial", email: "ops@northwind.example" });
  const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "commercial", address: { line1: "1 Main St", city: "Austin", region: "TX", postalCode: "78701" } });
  const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "proposal", segment: "office", customerId });
  const { draft } = await as.query(api.sales.draft, { companyId, draftId });
  await as.mutation(api.sales.saveDraft, { companyId, draftId, revision: draft.revision, body: { proposal: { sites: [{ key: "hq", propertyId, label: "HQ", serviceKey: service, input: {}, assessment: "needed" }], terms: {} } } });
  const assessmentId = await as.mutation(api.assessments.request, { companyId, draftId, siteKey: "hq", scheduledAt: NOW + 3_600_000 });
  const say = (notes: string, finish = false) => as.mutation(api.assessments.record, { companyId, assessmentId, findings: { notes, ...(finish ? { area: 10_000 } : {}) }, finish });
  const view = () => as.query(api.commercialReading.view, { companyId, assessmentId });
  const charged = () => t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).map((row) => [row.task, row.state, row.charged ?? 0]));
  return { t, ...owner, draftId, assessmentId, say, view, charged };
}
type S = Awaited<ReturnType<typeof setup>>;
const read = (s: S) => s.as.mutation(api.commercialReading.read, { companyId: s.companyId, assessmentId: s.assessmentId });
const reader = (seen: ReaderInput[] = []) =>
  setWalkthroughReaderForTests(async (input) => {
    seen.push(input);
    return { ok: true, unclear: ["Is the third floor included?"], suggestions: [{ key: "fixtures", value: "12", source: "notes", quote: "12 toilets and sinks", photo: null }, { key: "cleanableArea", value: "7000", source: "photo", quote: null, photo: 1 }] };
  });

describe("AI help with a walkthrough", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    setWalkthroughReaderForTests(null);
    setTranscriberForTests(null);
  });

  it("suggests with its evidence, charges once, and changes nothing until a person uses it", async () => {
    const s = await setup();
    const seen: ReaderInput[] = [];
    reader(seen);
    await s.say("12 toilets and sinks. Door code 4411.");
    const first = await read(s);
    expect((await read(s)).readingId).toBe(first.readingId);
    await settle(s.t);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.notes).not.toContain("4411");
    let view = await s.view();
    // The size "seen" in a photo never reaches the person.
    expect(view.reading!.suggestions.map((row) => [row.key, row.value, row.quote])).toEqual([["fixtures", 12, "12 toilets and sinks"]]);
    expect(view.reading!.unclear).toEqual(["Is the third floor included?"]);
    expect(view.reading!.suggestions[0]!.recorded).toBeNull();
    // Nothing changed, so asking again is the same reading at no charge.
    expect(await read(s)).toEqual({ readingId: first.readingId, repeated: true });
    expect(await s.charged()).toEqual([["walkthrough_reading", "completed", 1]]);
    await s.as.mutation(api.commercialReading.decide, { companyId: s.companyId, readingId: first.readingId, index: 0, use: true, value: 14 });
    view = await s.view();
    expect(view.reading!.suggestions[0]).toMatchObject({ recorded: 14, decided: { used: true, value: 14 } });
  });

  it("charges nothing for a failure, a stopped worker, or a card without a price", async () => {
    const s = await setup();
    await s.say("12 toilets and sinks");
    setWalkthroughReaderForTests(async () => ({ ok: false, state: "failed", why: "The reading service didn't answer. Try again." }));
    await read(s);
    await settle(s.t);
    expect((await s.view()).reading).toMatchObject({ status: "failed", problem: "The reading service didn't answer. Try again. Nothing was charged." });
    // A worker that died: the sweep closes it, and the person can start again.
    const { readingId } = await read(s);
    vi.setSystemTime(Date.now() + 16 * 60_000);
    await s.t.mutation(internal.commercialReading.sweep, {});
    expect(await s.t.run(async (ctx) => (await ctx.db.get(readingId))!.status)).toBe("failed");
    await settle(s.t);
    expect((await s.charged()).every(([, , credits]) => credits === 0)).toBe(true);
    process.env.BILLING_RATE_CARD = "2026-12p";
    expect((await s.view()).read).toMatchObject({ credits: null });
    expect(await refusal(read(s))).toMatch(/not been approved/);
  });

  it("puts a count used after the walkthrough was applied on its proposal site", async () => {
    const s = await setup();
    reader();
    await s.say("12 toilets and sinks", true);
    const { draft } = await s.as.query(api.sales.draft, { companyId: s.companyId, draftId: s.draftId });
    await s.as.mutation(api.assessments.applyToSite, { companyId: s.companyId, assessmentId: s.assessmentId, revision: draft.revision });
    const { readingId } = await read(s);
    await settle(s.t);
    await s.as.mutation(api.commercialReading.decide, { companyId: s.companyId, readingId, index: 0, use: true });
    expect((await s.as.query(api.commercialBids.list, { companyId: s.companyId, draftId: s.draftId, siteKey: "hq" })).walkthrough).toMatchObject({ fixtures: 12 });
  });

  it("turns a recording into words a person adds, deletes the recording, and charges once for a retry", async () => {
    const s = await setup();
    setTranscriberForTests(async () => ({ ok: true, transcript: { text: "Forty workstations. Alarm code 9021.", seconds: 40, language: "en", speakers: 1 } }));
    const storageId = await s.t.run((ctx) => ctx.storage.store(new Blob(["sound"], { type: "audio/webm" })));
    const send = () => s.as.mutation(api.commercialReading.dictate, { companyId: s.companyId, assessmentId: s.assessmentId, storageId, seconds: 40, clientKey: "phone-1" });
    const { readingId } = await send();
    expect((await send()).repeated).toBe(true);
    await settle(s.t);
    const view = await s.view();
    expect(view.dictation).toMatchObject({ status: "ready", transcript: expect.stringMatching(/^Forty workstations\./) });
    expect(view.dictation!.transcript).not.toContain("9021");
    expect(view.notes).toBe("");
    expect(await s.t.run((ctx) => ctx.db.system.get(storageId as Id<"_storage">))).toBeNull();
    await s.say("Lobby is marble.");
    await s.as.mutation(api.commercialReading.useTranscript, { companyId: s.companyId, readingId, text: "Forty workstations." });
    await s.as.mutation(api.commercialReading.useTranscript, { companyId: s.companyId, readingId, text: "Forty workstations." });
    expect((await s.view()).notes).toBe("Lobby is marble.\n\nForty workstations.");
    expect(await s.charged()).toEqual([["knowledge_transcription", "completed", 1]]);
  });

  it("is refused on Launch and to another company", async () => {
    const s = await setup("essentials");
    reader();
    await s.say("12 toilets and sinks");
    expect(await refusal(read(s))).toMatch(/isn't part of the Launch plan/);
    expect(await s.view()).toMatchObject({ allowed: false });
    const other = await company(s.t, "owner-x", "Xenon Cleaning");
    expect(await refusal(other.as.query(api.commercialReading.view, { companyId: other.companyId, assessmentId: s.assessmentId }))).toBeTruthy();
  });

  it("keeps at least a 65% margin on a reading however the credits were bought, card fees included", () => {
    const credits = rateCard("2026-12y")!.rates.walkthrough_reading!;
    // The larger of the average and the 75th percentile, as the platform sets every rate (creditEconomics.ts). Simulated.
    const cost = rateCostUsd(taskCost("walkthrough_reading", "legacy"))!;
    const margin = (at: number) => Math.min(...CREDIT_SOURCES.map((source) => ((netPerCreditCentiCents(source) / 10_000) * at - cost) / ((source.revenueCents / 100 / source.credits) * at)));
    expect(margin(credits)).toBeGreaterThanOrEqual(0.65);
    // And no more than it takes: one credit less would fall short.
    expect(margin(credits - 1)).toBeLessThan(0.65);
  });

  it("prices the reading only on the card the Owner approved, and changes nothing else on it", () => {
    const { walkthrough_reading: now, ...rest } = rateCard("2026-12y")!.rates;
    const { walkthrough_reading: before, ...was } = rateCard("2026-12p")!.rates;
    expect([now, before]).toEqual([8, null]);
    expect(rest).toEqual(was);
  });
});
