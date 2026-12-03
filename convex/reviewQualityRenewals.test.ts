/**
 * Platform review (P2-083, P2-084, P3-063, P3-064, P3-065, P4-089): reading HighLevel after an outage, and renewal
 * due times on the company's clock. HighLevel's search lists the conversations after the cursor, every page of a
 * busy conversation is read, a conversation listed late keeps its earlier texts, a sync keeps nothing once reading
 * is off, and a renewal is due at the company's 5 pm (its reminder task at the company's noon). Each test failed
 * before its repair. Fake providers and fake credentials only; nothing leaves the process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { qualitySetup, DAY, flush } from "../tests/qualityHarness";
import { retentionSetup } from "../tests/retentionHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { localParts } from "./lib/availability";
import { HighLevelError, highLevelClient, highLevelKeyOverride, mockHighLevel, type HighLevelApi, type HighLevelMessage, type HighLevelSentence, type HighLevelTokens } from "./lib/quality/comms/highlevel";

const MINUTE = 60_000;

let undo: () => void;
beforeEach(() => {
  undo = dispatchTestEnv();
});
afterEach(() => undo());

// ── Quality: reading HighLevel ──────────────────────────────────────────────────────────────────────

describe("Quality reading HighLevel", () => {
  let pair: CryptoKeyPair;
  const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

  beforeEach(async () => {
    process.env.MAILBOX_TOKEN_KEY = btoa("k".repeat(32));
    process.env.CONVEX_SITE_URL = "https://example.convex.site";
    process.env.HIGHLEVEL_CLIENT_ID = "client-fake";
    process.env.HIGHLEVEL_CLIENT_SECRET = "secret-fake";
    process.env.HIGHLEVEL_INSTALL_URL = "https://marketplace.gohighlevel.com/oauth/chooselocation?response_type=code&client_id=client-fake&scope=conversations.readonly";
    pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    highLevelKeyOverride.spkiBase64 = toBase64(new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)));
  });
  afterEach(() => {
    mockHighLevel.api = null;
    mockHighLevel.tokens = null;
    highLevelKeyOverride.spkiBase64 = null;
    for (const key of ["HIGHLEVEL_CLIENT_ID", "HIGHLEVEL_CLIENT_SECRET", "HIGHLEVEL_INSTALL_URL", "MAILBOX_TOKEN_KEY", "CONVEX_SITE_URL"]) delete process.env[key];
  });

  /** A HighLevel location: conversations after the cursor oldest first, and each conversation's messages newest first, 50 a page. */
  function fakeHighLevel() {
    const state = { conversations: [] as { id: string; lastMessageAt: number }[], down: false, messages: new Map<string, HighLevelMessage[]>() };
    const api: HighLevelApi = {
      async conversations(_location, since, limit) {
        if (state.down) throw new HighLevelError("unavailable", "HighLevel could not be reached.");
        return state.conversations
          .filter((c) => c.lastMessageAt > since)
          .sort((a, b) => a.lastMessageAt - b.lastMessageAt)
          .slice(0, limit);
      },
      async messages(conversationId, after) {
        const all = [...(state.messages.get(conversationId) ?? [])].sort((a, b) => b.occurredAt - a.occurredAt);
        const from = after ? all.findIndex((m) => m.id === after) + 1 : 0;
        const page = all.slice(from, from + 50);
        return { messages: page, next: from + 50 < all.length ? page.at(-1)!.id : null };
      },
      async transcription(): Promise<HighLevelSentence[]> {
        return [];
      },
      async contact() {
        return null;
      },
    };
    const tokens = (): HighLevelTokens => ({ accessToken: "access-fake", refreshToken: "refresh-fake", expiresAt: Date.now() + DAY, locationId: "LOC1", companyId: "AGENCY1", userType: "Location", scope: ["conversations.readonly"] });
    mockHighLevel.api = api;
    mockHighLevel.tokens = tokens;
    return state;
  }

  async function install(s: Awaited<ReturnType<typeof qualitySetup>>, code: string) {
    const { url } = await s.as.mutation(api.qualityHighLevel.start, { companyId: s.companyId });
    const state = new URL(url).searchParams.get("state")!;
    await s.t.fetch(`/oauth/highlevel/callback?code=${code}&state=${encodeURIComponent(state)}`, { method: "GET" });
    await flush(s.t);
  }

  const text = (id: string, conversationId: string, at: number, i: number): HighLevelMessage => ({ id, kind: "sms", direction: "incoming", body: `Text ${id} about my clean.`, conversationId, occurredAt: at, from: `+1512555${String(1000 + i)}`, to: "+15125550199" });

  /** HighLevel is down for an afternoon (every poll fails), then reachable again for a few polls. */
  async function outageThenPolls(s: Awaited<ReturnType<typeof qualitySetup>>, fake: ReturnType<typeof fakeHighLevel>) {
    for (let round = 0; round < 3; round += 1) {
      vi.setSystemTime(Date.now() + 90 * MINUTE);
      await s.t.mutation(internal.qualityComms.sweep, {});
      await flush(s.t);
    }
    expect((await s.t.run(async (ctx) => ctx.db.query("qualityConnections").collect()))[0]).toMatchObject({ status: "error" });
    fake.down = false;
    for (let round = 0; round < 4; round += 1) {
      vi.setSystemTime(Date.now() + 10 * MINUTE);
      await s.t.mutation(internal.qualityComms.sweep, {});
      await flush(s.t);
    }
  }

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

  // P2-084. Before the repair: the poll read only the first page (50) of each conversation's messages, so a customer
  // who sent more than 50 texts during an outage lost every earlier one.
  it("reads every page of a busy conversation after an outage, not only the newest 50 messages", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    await install(s, "code-first");
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    const from = Date.now();
    fake.down = true;
    const texts = Array.from({ length: 120 }, (_, i) => text(`HL-BUSY-${i}`, "CV-BUSY", from + (i + 1) * MINUTE, 1));
    fake.conversations.push({ id: "CV-BUSY", lastMessageAt: texts.at(-1)!.occurredAt });
    fake.messages.set("CV-BUSY", texts);
    await outageThenPolls(s, fake);
    const read = (await s.t.run(async (ctx) => ctx.db.query("qualityComms").collect())).filter((c) => c.providerId.startsWith("HL-BUSY-"));
    expect(read).toHaveLength(120);
  });

  // P3-065. Before the repair: once more than 20 conversations were waiting, the cursor moved to the last one read and the
  // next poll kept only messages after it, so a conversation listed late (its newest text came last) lost its earlier texts.
  it("keeps a late-listed conversation's earlier texts while an outage's backlog is read 20 conversations at a time", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    await install(s, "code-first");
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    const from = Date.now();
    fake.down = true;
    for (let i = 0; i < 25; i += 1) {
      const at = from + (i + 1) * 10 * MINUTE;
      fake.conversations.push({ id: `CV-${i}`, lastMessageAt: at });
      fake.messages.set(`CV-${i}`, [text(`HL-SMS-${i}`, `CV-${i}`, at, i)]);
    }
    // One customer texted early in the afternoon and again at the end of it: their conversation is listed last.
    const early = text("HL-EARLY", "CV-LATE", from + 5 * MINUTE, 40);
    const late = text("HL-LATE", "CV-LATE", from + 260 * MINUTE, 40);
    fake.conversations.push({ id: "CV-LATE", lastMessageAt: late.occurredAt });
    fake.messages.set("CV-LATE", [early, late]);
    await outageThenPolls(s, fake);
    const read = (await s.t.run(async (ctx) => ctx.db.query("qualityComms").collect())).map((c) => c.providerId);
    expect(read.filter((id) => id.startsWith("HL-SMS-"))).toHaveLength(25);
    expect({ early: read.includes("HL-EARLY"), late: read.includes("HL-LATE") }).toEqual({ early: true, late: true });
    // The backlog is read through: the floor is cleared again.
    expect((await s.t.run(async (ctx) => ctx.db.query("qualityConnections").collect()))[0].syncFloor).toBeUndefined();
  });

  // P3-064. Before the repair: the step that stores a sync's messages checked only for a stopped connection, so a sync
  // already reading when the Owner switched reading off (or removed the app in HighLevel) stored what it read.
  it("stores nothing a sync read after the Owner switched reading off or removed the app", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await install(s, "code-first");
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    const connection = (await s.t.run(async (ctx) => ctx.db.query("qualityConnections").collect()))[0];
    const apply = (id: string) => s.t.mutation(internal.qualityHighLevel.syncApply, { connectionId: connection._id, messages: [text(id, "CV-1", Date.now(), 1)], transcripts: [] });
    expect(await apply("HL-ON")).toBe(1);
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: false } });
    expect(await apply("HL-OFF")).toBe(0);
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    await s.t.run(async (ctx) => ctx.db.patch(connection._id, { status: "expired" }));
    expect(await apply("HL-REMOVED")).toBe(0);
    // Quo's sync is held to the same rule.
    const quo = await s.t.run(async (ctx) => ctx.db.insert("qualityConnections", { companyId: s.companyId, provider: "quo", label: "Quo", status: "connected", numbers: [], capabilities: connection.capabilities, readFrom: 0, failures: 0, connectedBy: connection.connectedBy, connectedAt: 0 }));
    const call = (id: string) => s.t.mutation(internal.qualityComms.syncApply, { connectionId: quo, calls: [{ id, direction: "incoming", status: "completed", participants: ["+15125551000"], createdAt: Date.now(), duration: 60 }], transcripts: [] });
    expect(await call("AC-ON")).toBe(1);
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: false } });
    expect(await call("AC-OFF")).toBe(0);
    const kept = (await s.t.run(async (ctx) => ctx.db.query("qualityComms").collect())).map((c) => c.providerId).sort();
    expect(kept).toEqual(["AC-ON", "HL-ON"]);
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
