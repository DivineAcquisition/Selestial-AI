/**
 * Platform review (P2-083, P2-084, P3-063, P3-064, P3-065, P4-089): reading HighLevel after an outage, and renewal
 * due times on the company's clock. HighLevel's search lists the conversations after the cursor, every page of a
 * busy conversation is read, a conversation listed late keeps its earlier texts, a sync keeps nothing once reading
 * is off, and a renewal is due at the company's 5 pm (its reminder task at the company's noon). Each test failed
 * before its repair. Fake providers and fake credentials only; nothing leaves the process.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { qualitySetup } from "../tests/qualityHarness";
import { retentionSetup } from "../tests/retentionHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { localParts } from "./lib/availability";
import { connectAndActivate, fakeHighLevel, highLevelEnv } from "../tests/highlevelHarness";
import { highLevelClient, type HighLevelMessage } from "./lib/highlevel/client";

const MINUTE = 60_000;

let undo: () => void;
beforeEach(() => {
  undo = dispatchTestEnv();
});
afterEach(() => undo());

// ── Reading HighLevel ───────────────────────────────────────────────────────────────────────────────
// HighLevel is now one connection shared by every agent (convex/highlevel.ts). Its sync reads the location's messages
// by time with HighLevel's export cursor (convex/highlevelSync.ts), not by listing conversations, so every page of a
// busy conversation and a conversation listed late are both read in time order: P2-084 and P3-065 are covered by
// "catches up on every message from an outage" in convex/highlevel.test.ts. The search below is kept correct (P2-083).

describe("Reading HighLevel", () => {
  let env: Awaited<ReturnType<typeof highLevelEnv>>;
  beforeEach(async () => {
    env = await highLevelEnv();
  });
  afterEach(() => env.undo());

  const text = (id: string, at: number): HighLevelMessage => ({ id, kind: "sms", direction: "incoming", body: `Text ${id} about my clean.`, conversationId: "CV-1", contactId: "CT1", occurredAt: at, from: "+15125551001", to: "+15125550199" });

  // P2-083. Before the repair: the search asked for `sort=desc&startAfterDate=<cursor>`. HighLevel's docs describe
  // `startAfterDate` as "the sort value of the last document", a cursor in the sort's direction, so newest first it
  // listed the conversations whose last message came before the cursor: the ones already read.
  it("lists the conversations with activity after the cursor, under either reading of HighLevel's startAfterDate", async () => {
    const since = Date.UTC(2027, 2, 1, 12);
    const all = Array.from({ length: 30 }, (_, i) => ({ id: `CV-${i}`, contactId: `CT-${i}`, lastMessageDate: String(since + (i - 10) * MINUTE + 30_000) }));
    const after = all.filter((c) => Number(c.lastMessageDate) > since).map((c) => c.id);
    expect(after).toHaveLength(20);
    const answer = (rows: typeof all, limit: number) => new Response(JSON.stringify({ conversations: rows.slice(0, limit), total: rows.length }), { status: 200, headers: { "content-type": "application/json" } });

    // As the docs describe it: the sort value of the last document read, in the sort's direction.
    const asCursor = async (input: string) => {
      const url = new URL(input);
      const direction = url.searchParams.get("sort") === "asc" ? 1 : -1;
      const cursor = url.searchParams.get("startAfterDate");
      const rows = [...all].sort((a, b) => direction * (Number(a.lastMessageDate) - Number(b.lastMessageDate))).filter((c) => cursor === null || direction * (Number(c.lastMessageDate) - Number(cursor)) > 0);
      return answer(rows, Number(url.searchParams.get("limit") ?? 20));
    };
    const listed = await highLevelClient("access-fake", "2021-07-28", asCursor).conversations("LOC1", since, 100);
    expect(listed.map((c) => c.id).sort()).toEqual([...after].sort());
    // The docs' example gives the time as a string of milliseconds.
    expect(listed.every((c) => c.lastMessageAt !== undefined && c.lastMessageAt > since)).toBe(true);

    // Read as a plain lower bound instead, the same conversations are listed.
    const asLowerBound = async (input: string) => {
      const url = new URL(input);
      const direction = url.searchParams.get("sort") === "asc" ? 1 : -1;
      const floor = Number(url.searchParams.get("startAfterDate") ?? 0);
      return answer([...all].sort((a, b) => direction * (Number(a.lastMessageDate) - Number(b.lastMessageDate))).filter((c) => Number(c.lastMessageDate) > floor), Number(url.searchParams.get("limit") ?? 20));
    };
    const again = await highLevelClient("access-fake", "2021-07-28", asLowerBound).conversations("LOC1", since, 100);
    expect(again.map((c) => c.id).sort()).toEqual([...after].sort());
  });

  // P3-064. Before the repair: the step that stores a sync's messages checked only for a stopped connection, so a sync
  // already reading when the app was removed in HighLevel stored what it read.
  it("stores nothing a sync read after the app was removed or HighLevel was disconnected; Quo's sync likewise once reading is off", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s, { agents: ["quality"] });
    const connection = (await s.t.run(async (ctx) => ctx.db.query("highlevelConnections").collect()))[0];
    const apply = (id: string) => s.t.mutation(internal.highlevelSync.syncApply, { connectionId: connection._id, messages: [text(id, Date.now())], transcripts: [] });
    expect(await apply("HL-ON")).toBe(1);
    await s.t.run(async (ctx) => ctx.db.patch(connection._id, { status: "reconnect_required" }));
    expect(await apply("HL-REMOVED")).toBe(0);
    await s.t.run(async (ctx) => ctx.db.patch(connection._id, { status: "disconnected" }));
    expect(await apply("HL-GONE")).toBe(0);
    const kept = (await s.t.run(async (ctx) => ctx.db.query("highlevelMessages").collect())).map((m) => m.messageId);
    expect(kept).toEqual(["HL-ON"]);

    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    const member = (await s.t.run(async (ctx) => ctx.db.query("members").collect()))[0];
    const quo = await s.t.run(async (ctx) => ctx.db.insert("qualityConnections", { companyId: s.companyId, provider: "quo", label: "Quo", status: "connected", numbers: [], capabilities: { readMessages: "available", readThreads: "not_used", readCallMetadata: "available", readTranscripts: "available", readSummaries: "not_used", recordings: "not_used", webhooks: "available", send: "not_used" }, readFrom: 0, failures: 0, connectedBy: member._id, connectedAt: 0 }));
    const call = (id: string) => s.t.mutation(internal.qualityComms.syncApply, { connectionId: quo, calls: [{ id, direction: "incoming", status: "completed", participants: ["+15125551000"], createdAt: Date.now(), duration: 60 }], transcripts: [] });
    expect(await call("AC-ON")).toBe(1);
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: false } });
    expect(await call("AC-OFF")).toBe(0);
    const comms = (await s.t.run(async (ctx) => ctx.db.query("qualityComms").collect())).map((c) => c.providerId);
    expect(comms).toContain("AC-ON");
    expect(comms).not.toContain("AC-OFF");
  });
});

// ── Renewals on the company's clock ─────────────────────────────────────────────────────────────────

describe("renewal due times", () => {
  async function agreement(s: Awaited<ReturnType<typeof retentionSetup>>, lifecycle: { effectiveOn: string; termMonths: number; renewalOn: string }): Promise<Id<"agreements">> {
    return s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId)!;
      await ctx.db.patch(s.place.customerId, { type: "business", kind: "commercial" });
      return ctx.db.insert("agreements", { companyId: s.companyId, title: "Office cleaning agreement", docType: "commercial_service", category: "customer", access: "company", workflow: "signed", lifecycle, currentVersion: 1, terms: { autoRenew: true, renewalNoticeDays: 30 }, skipped: [], assumptions: [], sources: {}, parties: [{ role: "customer", name: "Dana Whitfield", signer: true, record: { table: "customers", id: s.place.customerId } }], kit: { clauses: [] }, origin: "manual", provenance: "externally_signed", searchText: "office", createdBy: member._id, createdAt: Date.now(), updatedAt: Date.now() });
    });
  }

  // P3-063. Before the repair: the renewal case was due at 17:00 UTC (11 am in Chicago, the next day east of UTC+7), its
  // service review (in the case and in the case's detail) counted the term from UTC midnight (7 pm the evening before in
  // Chicago), and the renewal signal's deadline added 17 hours to local midnight, an hour off on the day the clocks change.
  it("makes a renewal due at 5 pm on the company's clock, even on the day the clocks change, and counts the term from its midnight", async () => {
    const s = await retentionSetup();
    // Notice is due on March 14, 2027, the day Chicago moves to daylight time.
    await agreement(s, { effectiveOn: "2026-04-13", termMonths: 12, renewalOn: "2027-04-13" });
    // One visit in the term, and one at 7:30 pm on the evening before it began (00:30 UTC on the first day).
    const inTerm = await s.completed();
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...visit } = (await ctx.db.get(inTerm))!;
      void _id;
      void _creationTime;
      await ctx.db.insert("jobs", { ...visit, startsAt: Date.UTC(2026, 3, 13, 0, 30), endsAt: Date.UTC(2026, 3, 13, 2, 30) });
    });
    await s.reconcile();
    const fivePm = Date.UTC(2027, 2, 14, 22, 0);
    const [signal] = (await s.signals()).filter((row) => row.kind === "renewal_approaching");
    expect(signal.what).toContain("Notice is due by 2027-03-14");
    const renewal = (await s.cases()).find((c) => c.kind === "renewal")!;
    expect({ caseDue: renewal.dueAt, signalDeadline: signal.deadlineAt }).toEqual({ caseDue: fivePm, signalDeadline: fivePm });
    const entries = await s.t.run(async (ctx) => (await ctx.db.query("retentionEntries").collect()).filter((e) => e.caseId === renewal._id).map((e) => e.text));
    expect(entries.find((e) => e.startsWith("Since "))).toMatch(/^Since 2026-04-13: 1 visit completed/);
    // The case's own service review counts the same term.
    expect((await s.detail(renewal._id)).review?.totals.completed).toBe(1);
  });

  // P4-089. Before the repair: the agreement's end-of-term task was due at noon UTC on the renewal day, which is 1 am the next
  // day in Auckland.
  it("makes the end-of-term reminder due at noon on the renewal day on the company's clock", async () => {
    const s = await retentionSetup();
    await s.t.run(async (ctx) => ctx.db.patch(s.companyId, { timezone: "Pacific/Auckland" }));
    const agreementId = await agreement(s, { effectiveOn: "2026-03-12", termMonths: 12, renewalOn: "2027-03-12" });
    await s.t.mutation(internal.agreementRenewals.sweep, {});
    const task = await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).find((row) => row.key === `agreement-renewal:${agreementId}:2027-03-12`));
    const local = localParts(task!.dueAt!, "Pacific/Auckland");
    expect({ day: local.day, minute: local.minute }).toEqual({ day: "2027-03-12", minute: 12 * 60 });
  });
});
