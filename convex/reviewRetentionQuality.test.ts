/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-073, P2-074, P2-075, P2-076, P2-077, P3-059): Retention and Quality communications. A Quality
 * link takes only a fresh upload, each connection rechecks its own calls, the sync sweep reaches every connection, an
 * Office member never sees crew pay on a recovery case, stuck Retention work is retried past a paused company's, and
 * a HighLevel outage is read back from the oldest conversation. Each test failed before its repair. Fake providers
 * and fake credentials only; nothing leaves the process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, PHONES } from "../tests/dispatchHarness";
import { addMember, company, runSteps, start } from "../tests/harness";
import { qualityLink, qualitySetup, CUSTOMER_PHONE as QUALITY_CUSTOMER_PHONE, DAY, flush, JOB_START } from "../tests/qualityHarness";
import { careLink, retentionSetup } from "../tests/retentionHarness";
import { api, internal } from "./_generated/api";
import { HighLevelError, highLevelKeyOverride, mockHighLevel, type HighLevelApi, type HighLevelMessage, type HighLevelSentence, type HighLevelTokens } from "./lib/quality/comms/highlevel";

const MINUTE = 60_000;
const HOUR_MS = 60 * MINUTE;

let undo: () => void;
beforeEach(() => {
  undo = dispatchTestEnv();
});
afterEach(() => undo());

// ── Quality: HighLevel transcripts ──────────────────────────────────────────────────────────────────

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

  function fakeHighLevel() {
    const state = { conversations: [] as { id: string; lastMessageAt: number }[], down: false, messages: new Map<string, HighLevelMessage[]>(), transcriptions: new Map<string, HighLevelSentence[]>(), asked: [] as string[] };
    const api: HighLevelApi = {
      // As HighLevel's search does: activity after `since`, oldest first, at most `limit` (platform review P2-083).
      async conversations(_location, since, limit) {
        if (state.down) throw new HighLevelError("unavailable", "HighLevel could not be reached.");
        return state.conversations
          .filter((c) => c.lastMessageAt >= since)
          .sort((a, b) => a.lastMessageAt - b.lastMessageAt)
          .slice(0, limit);
      },
      async messages(conversationId) {
        return { messages: state.messages.get(conversationId) ?? [], next: null };
      },
      async transcription(_location, messageId) {
        state.asked.push(messageId);
        return state.transcriptions.get(messageId) ?? [];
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

  async function signed(body: string): Promise<RequestInit> {
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(body)));
    return { method: "POST", headers: { "content-type": "application/json", "x-ghl-signature": toBase64(sig) }, body };
  }

  async function install(s: Awaited<ReturnType<typeof qualitySetup>>, code: string) {
    const { url } = await s.as.mutation(api.qualityHighLevel.start, { companyId: s.companyId });
    const state = new URL(url).searchParams.get("state")!;
    await s.t.fetch(`/oauth/highlevel/callback?code=${code}&state=${encodeURIComponent(state)}`, { method: "GET" });
    await flush(s.t);
  }

  const call = (messageId: string) =>
    JSON.stringify({ type: "InboundMessage", locationId: "LOC1", messageType: "CALL", messageTypeString: "TYPE_CALL", direction: "inbound", contactId: "CT1", conversationId: "CV1", dateAdded: new Date().toISOString(), webhookId: `wh-${messageId}`, messageId, from: QUALITY_CUSTOMER_PHONE, callDuration: 120, callStatus: "completed", body: "" });

  // P2-074. Before the repair: syncBegin reads the 40 oldest due rechecks across every connection and then keeps this connection's;
  // the calls left due on the stopped connection fill all 40, so the new connection's call is never re-checked.
  it("still fetches a new call's transcript after the Owner stopped and restarted reading with 40 calls left unchecked", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    await install(s, "code-first");
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    vi.setSystemTime(JOB_START + DAY);
    // A busy day of calls whose transcripts have not been fetched yet (each is re-checked over the next hours).
    for (let i = 0; i < 40; i += 1) expect((await s.t.fetch("/webhooks/highlevel", await signed(call(`HL-OLD-${i}`)))).status).toBe(200);
    await flush(s.t);
    const first = (await s.t.run(async (ctx) => ctx.db.query("qualityConnections").collect()))[0];
    expect((await s.t.run(async (ctx) => ctx.db.query("qualityComms").collect())).filter((c) => c.recheckAt !== undefined)).toHaveLength(40);

    // The Owner stops reading, then connects HighLevel again.
    await s.as.mutation(api.qualityComms.stopReading, { companyId: s.companyId, connectionId: first._id });
    await flush(s.t);
    vi.setSystemTime(Date.now() + MINUTE);
    await install(s, "code-second");
    const second = (await s.t.run(async (ctx) => ctx.db.query("qualityConnections").collect())).find((c) => c._id !== first._id)!;
    expect(second).toMatchObject({ status: "connected" });

    // A customer calls about the visit; HighLevel has its transcription a few minutes later.
    expect((await s.t.fetch("/webhooks/highlevel", await signed(call("HL-NEW")))).status).toBe(200);
    await flush(s.t);
    fake.transcriptions.set("HL-NEW", [{ channel: 1, start: 0, end: 4, text: "The shower was not cleaned and it is still dirty." }]);
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    await s.t.mutation(internal.qualityComms.sweep, {});
    await flush(s.t);

    const comm = (await s.t.run(async (ctx) => ctx.db.query("qualityComms").collect())).find((c) => c.providerId === "HL-NEW")!;
    expect({ asked: fake.asked.includes("HL-NEW"), transcript: comm.transcript?.status ?? null }).toEqual({ asked: true, transcript: "completed" });
  });

  // P2-075. Before the repair: the 10-minute sweep reads the first 200 connections per status across all companies and skips those
  // whose company switched reading off; they stay "connected", so a later company's connection is never synced.
  it("syncs a company's connection even when 200 earlier connections belong to companies that switched reading off", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    // Other companies on the platform connected a phone platform and later switched Quality's reading off.
    await s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!;
      for (let i = 0; i < 200; i += 1) {
        const companyId = await ctx.db.insert("companies", { name: `Company ${i}`, timezone: "America/Chicago", pausedAgents: [], createdBy: `user-${i}`, createdAt: 0 } as never);
        await ctx.db.insert("qualityConnections", { companyId, provider: "highlevel", externalId: `LOC-OTHER-${i}`, label: "HighLevel", status: "connected", numbers: [], capabilities: { readMessages: "available", readThreads: "not_used", readCallMetadata: "available", readTranscripts: "available", readSummaries: "not_used", recordings: "not_used", webhooks: "available", send: "not_used" }, readFrom: 0, failures: 0, connectedBy: member._id, connectedAt: 0 });
      }
    });
    await install(s, "code-first");
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    vi.setSystemTime(JOB_START + DAY);
    expect((await s.t.fetch("/webhooks/highlevel", await signed(call("HL-C1")))).status).toBe(200);
    await flush(s.t);
    fake.transcriptions.set("HL-C1", [{ channel: 1, start: 0, end: 4, text: "The shower was not cleaned and it is still dirty." }]);
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    await s.t.mutation(internal.qualityComms.sweep, {});
    await flush(s.t);

    const comm = (await s.t.run(async (ctx) => ctx.db.query("qualityComms").collect())).find((c) => c.providerId === "HL-C1")!;
    expect({ asked: fake.asked.includes("HL-C1"), transcript: comm.transcript?.status ?? null }).toEqual({ asked: true, transcript: "completed" });
  });

  // P3-059. Before the repair: after an outage the poll reads only the 20 newest conversations and moves its cursor past the newest
  // message, so texts in the older conversations are never read (convex/qualityHighLevel.ts sync).
  it("reads every customer's text from an outage once HighLevel is reachable again, not only the 20 newest conversations", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    await install(s, "code-first");
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    const from = Date.now();
    // HighLevel is unreachable for an afternoon (no notices arrive and every poll fails) while 25 customers text.
    fake.down = true;
    for (let i = 0; i < 25; i += 1) {
      const at = from + (i + 1) * 10 * MINUTE;
      fake.conversations.push({ id: `CV-${i}`, lastMessageAt: at });
      fake.messages.set(`CV-${i}`, [{ id: `HL-SMS-${i}`, kind: "sms", direction: "incoming", body: `Text ${i} about my clean.`, conversationId: `CV-${i}`, occurredAt: at, from: `+1512555${String(1000 + i)}`, to: "+15125550199" }]);
    }
    for (let round = 0; round < 3; round += 1) {
      vi.setSystemTime(Date.now() + 90 * MINUTE);
      await s.t.mutation(internal.qualityComms.sweep, {});
      await flush(s.t);
    }
    expect((await s.t.run(async (ctx) => ctx.db.query("qualityConnections").collect()))[0]).toMatchObject({ status: "error" });
    // HighLevel is back: the next polls catch up.
    fake.down = false;
    for (let round = 0; round < 4; round += 1) {
      vi.setSystemTime(Date.now() + 10 * MINUTE);
      await s.t.mutation(internal.qualityComms.sweep, {});
      await flush(s.t);
    }
    const read = (await s.t.run(async (ctx) => ctx.db.query("qualityComms").collect())).filter((c) => c.providerId.startsWith("HL-SMS-"));
    expect(read).toHaveLength(25);
  });
});

// ── Quality links: files ────────────────────────────────────────────────────────────────────────────

describe("Quality link files", () => {
  const CHECKLIST = [
    { label: "Clean the shower", state: "done" as const },
    { label: "Wipe kitchen counters", state: "done" as const },
  ];

  // P2-073. Before the repair: attachFile only checks evidence and qualityFiles for the storage id, so another company's agreement
  // file is accepted, and removeFile then deletes it from storage (convex/qualityLinks.ts).
  it("does not let a Quality link take another company's kept file by its storage id and then delete it", async () => {
    const s = await qualitySetup();
    await s.publishCompany();
    await s.trustRequests();
    await s.submitted({ checklist: CHECKLIST, after: 1 });
    const token = qualityLink(PHONES.Lena);

    // Another company keeps a signed contract in Agreements.
    const beta = await company(s.t, "owner-b", "Beta Cleaning");
    const contract = "%PDF-1.4 Beta Cleaning master services agreement with Northside Clinic. Monthly fee: $4,200.";
    const storageId = await s.t.run((ctx) => ctx.storage.store(new Blob([contract], { type: "application/pdf" })));
    await s.t.run(async (ctx) => {
      const owner = (await ctx.db.query("members").collect()).find((m) => m.companyId === beta.companyId)!;
      await ctx.db.insert("agreementFiles", { companyId: beta.companyId, storageId, name: "northside-msa.pdf", contentType: "application/pdf", size: contract.length, classification: "agreement", access: "restricted", extraction: { state: "read" }, scan: "not_scanned", uploadedBy: owner._id, createdAt: Date.now() });
    });

    // The link holder names that storage id as their upload, then removes it again.
    const attached = await s.t.mutation(api.qualityLinks.attachFile, { token, storageId, name: "receipt.pdf", contentType: "application/pdf", clientKey: "steal-0001" });
    if (attached.ok) {
      const file = (await s.t.run(async (ctx) => ctx.db.query("qualityFiles").collect())).find((f) => f.storageId === storageId)!;
      await s.t.mutation(api.qualityLinks.removeFile, { token, fileId: file._id });
    }
    const betasFileStillStored = await s.t.run(async (ctx) => (await ctx.storage.get(storageId)) !== null);
    expect({ attached: attached.ok, betasFileStillStored }).toEqual({ attached: false, betasFileStillStored: true });
  });
});

// ── Retention: case detail for Office ───────────────────────────────────────────────────────────────

describe("Retention case detail", () => {
  const SCOPE = "A full clean of the home.\n- Bathroom: Clean the shower\n- Kitchen: Wipe kitchen counters\nNot included: Inside the oven.";
  const CHECKLIST = [
    { label: "Clean the shower", state: "skipped" as const, skipReason: "Ran out of time" },
    { label: "Wipe kitchen counters", state: "done" as const },
  ];

  // P2-076. Before the repair: caseDetail is open to every member and returns estimatedCostCents, costBasis ("at what the original
  // crew was paid ($80.00)") and costHint for any role (convex/retentionAgent.ts caseDetail).
  it("does not show an Office member the crew's pay or the crew-pay cost estimate on a recovery case", async () => {
    const s = await retentionSetup();
    await s.completed({ scope: SCOPE, checklist: CHECKLIST });
    const [ask] = await s.pending();
    expect((await s.approve(ask._id))?.ok).toBe(true);
    const sent = await s.t.mutation(api.retentionCare.submitFeedback, { token: careLink(), rating: 2, issue: { description: "The shower was not cleaned.", areas: [], wantsDifferentCleaner: false }, clientKey: "abcdefgh1" });
    expect(sent.ok).toBe(true);
    await flush(s.t);
    const recovery = (await s.cases()).find((c) => c.kind === "recovery")!;
    // The Owner sees the estimate.
    const ownerView = await s.detail(recovery._id);
    expect(ownerView.actions.find((a) => a.kind === "correction_visit")?.estimatedCostCents).toBeGreaterThan(0);

    const office = await addMember(s.t, s.as, s.companyId, "office-a", "office");
    const detail = await office.query(api.retentionAgent.caseDetail, { companyId: s.companyId, caseId: recovery._id, asOf: Date.now() });
    const visit = detail.actions.find((a) => a.kind === "correction_visit")!;
    expect({
      estimatedCostCents: visit.estimatedCostCents,
      basisNamesCrewPay: /crew was paid/.test(visit.costBasis ?? ""),
      costHintEstimate: detail.costHint?.estimateCents ?? null,
      showsTheCrewsPay: JSON.stringify(detail).includes("$80.00"),
    }).toEqual({ estimatedCostCents: null, basisNamesCrewPay: false, costHintEstimate: null, showsTheCrewsPay: false });
  });
});

// ── Retention: stuck-run retries ────────────────────────────────────────────────────────────────────

describe("Retention sweep", () => {
  // P2-077. Before the repair: the sweep reads the 100 oldest queued runs across all companies and skips a paused company's;
  // those stay queued while it is paused, so no other company's stuck run is ever retried (convex/retentionWork.ts).
  it("retries another company's stuck run while a paused company has 100 runs waiting", async () => {
    const t = start();
    const paused = await company(t, "owner-a", "Alpha Cleaning");
    const other = await company(t, "owner-b", "Beta Cleaning");
    const now = Date.now();
    const stuckId = await t.run(async (ctx) => {
      await ctx.db.patch(paused.companyId, { pausedAgents: ["retention"] });
      // A week of completed visits and texts while Retention is paused: each waits, queued, for the resume.
      for (let i = 0; i < 100; i += 1) await ctx.db.insert("retentionRuns", { companyId: paused.companyId, kind: "service_completed", key: `service:${i}`, status: "queued", attempts: 0, queuedAt: now - 7 * DAY + i * HOUR_MS });
      // Beta's run for a customer's text failed on its first try and waits for the sweep to try it again.
      return ctx.db.insert("retentionRuns", { companyId: other.companyId, kind: "customer_text", key: "text:failed-once", status: "queued", attempts: 1, payload: "Please skip next week.", queuedAt: now - 30 * MINUTE });
    });
    const result = await t.mutation(internal.retentionWork.sweep, {});
    const row = await t.run((ctx) => ctx.db.get(stuckId));
    expect({ retried: result.retried, attempts: row!.attempts }).toEqual({ retried: 1, attempts: 2 });
  });
});

describe("Retention sweep past its read limit (P2-077)", () => {
  // Before the repair (found in review): a step that stopped at its read limit carried on strictly after the next row's
  // time, so that row was skipped, and with the same paused runs ahead of it every sweep it was never retried.
  it("retries the run that comes just after 1,000 paused runs", async () => {
    const t = start();
    const paused = await company(t, "owner-a", "Alpha Cleaning");
    const other = await company(t, "owner-b", "Beta Cleaning");
    const now = Date.now();
    const stuckId = await t.run(async (ctx) => {
      await ctx.db.patch(paused.companyId, { pausedAgents: ["retention"] });
      for (let i = 0; i < 1000; i += 1) await ctx.db.insert("retentionRuns", { companyId: paused.companyId, kind: "service_completed", key: `service:${i}`, status: "queued", attempts: 0, queuedAt: now - 7 * DAY + i * MINUTE });
      return ctx.db.insert("retentionRuns", { companyId: other.companyId, kind: "customer_text", key: "text:failed-once", status: "queued", attempts: 1, payload: "Please skip next week.", queuedAt: now - 30 * MINUTE });
    });
    await t.mutation(internal.retentionWork.sweep, {});
    await runSteps(t, { "retentionWork:retryFrom": internal.retentionWork.retryFrom });
    const row = await t.run((ctx) => ctx.db.get(stuckId));
    expect(row!.attempts).toBe(2);
  });
});

