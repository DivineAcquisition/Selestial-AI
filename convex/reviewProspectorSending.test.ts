/**
 * Platform review (P1-010, P1-011, P2-098, P2-099, P2-102, P2-105, P3-093, P3-094): Prospector's sending, opt-outs and limits. Setup follows
 * convex/prospector.test.ts; every provider and business is a fixture on `.example` domains and Gmail is the fake from
 * tests/fakeGoogle.ts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { billing } from "../tests/setupBilling";
import { addMember, company, drainScheduled, refusal, start, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { fixtures, page, prospectorTransport, type Fixtures } from "../tests/prospectorFixtures";
import { fakeGoogle } from "../tests/fakeGoogle";
import { authorityFor } from "./lib/authority";
import { setProspectorTransportForTests } from "./lib/prospector/providers/transport";
import { seal } from "./lib/recruiter/secrets";
import { blankSpec } from "./lib/services/spec";
import { releaseAgentForTests } from "./lib/billing/catalog";

// Prospector is coming soon (the Owner's decision of December 7, 2026): these tests run its workflows as they will
// run once released (convex/prospector.test.ts checks that, unreleased, it starts and sends nothing).
beforeAll(() => releaseAgentForTests("prospector"));
afterAll(() => releaseAgentForTests("prospector", false));

const AREAS = ["78701", "78702", "78703"];

async function setup(t: T, subject = "owner-p", name = "Juniper Commercial Cleaning") {
  const owner = await company(t, subject, name);
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  await t.run(async (ctx) => {
    const row = (await ctx.db.get(owner.companyId))!;
    await ctx.db.patch(owner.companyId, { businessSettings: { ...(row.businessSettings ?? {}), serviceAreas: AREAS } });
  });
  await owner.as.mutation(api.compliance.updateIdentity, { companyId: owner.companyId, tradingName: name, address: { line1: "100 Congress Ave", city: "Austin", region: "TX", postalCode: "78701", country: "US" } });
  await publish(owner.as, owner.companyId, homeSpec({ ...blankSpec("commercial"), name: "Office cleaning", summary: "Offices and clinics.", category: "commercial", pricing: { method: "custom_quote", fromCents: 25000, laborMinutes: null } }));
  return { t, ...owner };
}
type S = Awaited<ReturnType<typeof setup>>;

async function answers(s: S, change: Record<string, unknown> = {}) {
  await s.as.mutation(api.prospector.start, { companyId: s.companyId });
  const view = await s.as.query(api.prospector.onboarding, { companyId: s.companyId });
  const saved = view.settings!;
  return {
    companyId: s.companyId,
    mode: saved.mode,
    targets: ["office", "medical"],
    customSegments: saved.customSegments,
    roles: saved.roles,
    serviceIds: saved.serviceIds,
    claims: saved.claims,
    excludedPostalCodes: saved.excludedPostalCodes,
    limits: saved.limits,
    senderName: saved.senderName,
    postalAddress: saved.postalAddress,
    sources: saved.sources,
    ...change,
  } as Record<string, unknown>;
}

/**
 * Confirms the strategy. These tests are about sending once the Owner has reviewed Prospector's first email (decision 7;
 * the review itself is tested in convex/prospector.test.ts), so the review is recorded as passed here.
 */
async function confirm(s: S, change: Record<string, unknown> = {}) {
  const args = await answers(s, change);
  const result = (await s.as.mutation(api.prospector.confirm, { ...args, acknowledged: true } as never)) as { runId: Id<"prospectorRuns">; already: boolean };
  await s.t.run(async (ctx) => {
    const row = (await ctx.db.query("prospectorSettings").collect()).find((r) => r.companyId === s.companyId)!;
    await ctx.db.patch(row._id, { firstEmailApprovedAt: Date.now() });
  });
  return result;
}

async function settle(t: T, runId: Id<"prospectorRuns">) {
  for (let i = 0; i < 80; i += 1) {
    await drainScheduled(t);
    const run = await t.run((ctx) => ctx.db.get(runId));
    if (run && run.status !== "queued" && run.status !== "running") return run;
  }
  throw new Error("The batch never settled.");
}

// ── Agent Controls: a manager's mode switch ─────────────────────────────────────────────────────────────

describe("A manager's strategy change and the Owner's Agent Controls", { timeout: 30_000 }, () => {
  let t: T;
  let fx: Fixtures;
  beforeEach(() => {
    t = start();
    fx = fixtures();
    setProspectorTransportForTests(prospectorTransport(fx));
  });
  afterEach(async () => {
    await drainScheduled(t);
    setProspectorTransportForTests(null);
  });

  // P1-010. Before the repair: a manager's switch to Focused set all three outreach actions to "Ask me first", so first
  // emails the Owner turned Off in Agent Controls (an Owner-only setting) came back on.
  it("a manager narrowing Broader to Focused leaves first emails the Owner turned Off at Off", async () => {
    const s = await setup(t);
    const { runId } = await confirm(s, { mode: "broader" });
    await settle(t, runId);
    // The Owner turns first emails off in Agent Controls (an Owner-only setting).
    await s.as.mutation(api.permissions.set, { companyId: s.companyId, action: "prospector.send_outreach", level: "off" });
    expect(await t.run((ctx) => authorityFor(ctx, s.companyId, "prospector.send_outreach"))).toMatchObject({ kind: "level", level: "off" });
    const manager = await addMember(t, s.as, s.companyId, "manager-p", "manager");
    // A manager can't change that level directly...
    expect(await refusal(manager.mutation(api.permissions.set, { companyId: s.companyId, action: "prospector.send_outreach", level: "propose" }))).toBe("Not allowed.");
    // ...and switching to Focused is a narrowing change a manager may make.
    const args = await answers(s, { mode: "focused" });
    const result = (await manager.mutation(api.prospector.adjustStrategy, args as never)) as { applied: boolean };
    expect(result.applied).toBe(true);
    // Narrowing never raises a level: first emails stay Off.
    expect(await t.run((ctx) => authorityFor(ctx, s.companyId, "prospector.send_outreach"))).toMatchObject({ kind: "level", level: "off" });
  });
});

// ── Sending from the company's own mailbox ──────────────────────────────────────────────────────────────

describe("Prospector sending, opt-outs and limits", { timeout: 30_000 }, () => {
  const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 11)));
  const ENV = { GOOGLE_CLIENT_ID: "client-id.apps.test", GOOGLE_CLIENT_SECRET: "client-secret-not-real", MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test", HUNTER_API_KEY: "hunter-fixture-key", HUNTER_PLATFORM_USE: "approved", SALES_REPLY_DOMAIN: "reply.selestial.test" };
  const OUTREACH = "outreach@juniper-cleaning.example";
  const OLD_OUTREACH = "old-outreach@juniper-cleaning.example";
  // Monday 1 March 2027, 10:00 in Austin: inside sending hours where every fixture business is.
  const MONDAY_10AM = Date.UTC(2027, 2, 1, 16, 0);
  const DAY = 24 * 60 * 60 * 1000;
  let t: T;
  let fx: Fixtures;
  let google: ReturnType<typeof fakeGoogle>;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MONDAY_10AM);
    t = start();
    fx = fixtures();
    setProspectorTransportForTests(prospectorTransport(fx));
    Object.assign(process.env, ENV);
    google = fakeGoogle({ email: OUTREACH });
    vi.stubGlobal("fetch", google.fetch);
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    setProspectorTransportForTests(null);
    for (const key of [...Object.keys(ENV), "CONVEX_CLOUD_URL", "TEST_RECIPIENTS"]) delete process.env[key];
  });

  function twoOffices() {
    fx.discover = [
      { domain: "maple-offices.example", organization: "Maple Offices" },
      { domain: "cedar-suites.example", organization: "Cedar Suites" },
    ];
    fx.companies = {
      "maple-offices.example": { name: "Maple Offices", street: "200 Lamar Blvd", city: "Austin", state: "TX", postalCode: "78701", employees: 40 },
      "cedar-suites.example": { name: "Cedar Suites", city: "Austin", state: "TX", postalCode: "78702", employees: 25 },
    };
    fx.people = {
      "maple-offices.example": [{ first: "Jordan", last: "Reyes", email: "jordan.reyes@maple-offices.example", position: "Facilities Manager" }],
      "cedar-suites.example": [{ first: "Avery", last: "Kim", email: "avery.kim@cedar-suites.example", position: "Office Manager" }],
    };
    fx.verify = { "jordan.reyes@maple-offices.example": "valid", "avery.kim@cedar-suites.example": "valid" };
    fx.sites["maple-offices.example"] = { home: page("Maple Offices", "Office space downtown.") };
    fx.sites["cedar-suites.example"] = { home: page("Cedar Suites", "Executive suites.") };
  }

  async function connectOutreach(s: S, address = OUTREACH) {
    return t.run(async (ctx) => {
      const owner = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!;
      const connectionId = await ctx.db.insert("mailboxConnections", { companyId: s.companyId, provider: "gmail", address, sources: [], processFrom: Date.now(), status: "connected", failures: 0, canSend: true, purposes: ["outreach"], createdBy: owner._id, createdAt: Date.now() });
      await ctx.db.insert("mailboxCredentials", { companyId: s.companyId, connectionId, sealedRefreshToken: (await seal("refresh-secret-token", connectionId))!, scopes: ["https://www.googleapis.com/auth/gmail.send"], createdAt: Date.now() });
      return connectionId;
    });
  }

  const threadOf = async (name: string) => {
    const org = await t.run(async (ctx) => (await ctx.db.query("prospectorOrganizations").collect()).find((row) => row.name === name)!);
    const sequence = await t.run(async (ctx) => (await ctx.db.query("prospectorSequences").collect()).find((row) => row.organizationId === org._id)!);
    const messages = await t.run(async (ctx) => (await ctx.db.query("prospectorMessages").collect()).filter((row) => row.sequenceId === sequence._id).sort((a, b) => a.step - b.step));
    const contact = await t.run((ctx) => ctx.db.get(sequence.contactId));
    return { org, sequence, messages, contact };
  };
  const pendingApprovals = () => t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((row) => row.proposal?.kind === "prospector_outreach" && row.status === "pending"));
  async function approveAll(s: S) {
    for (const approval of await pendingApprovals()) await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" });
    vi.setSystemTime(Date.now() + 60_000);
  }
  async function sendDue() {
    const result = await t.mutation(internal.prospectorSend.tick, {});
    for (let i = 0; i < 4; i += 1) await drainScheduled(t);
    return result;
  }

  const JORDAN = "Jordan Reyes <jordan.reyes@maple-offices.example>";
  let delivered = 0;
  async function replyTo(key: string, text: string, extra: { from?: string; subject?: string; automatic?: boolean } = {}) {
    delivered += 1;
    const result = await t.mutation(internal.salesInbound.receive, { providerId: `review-inbound-${delivered}`, from: extra.from ?? JORDAN, recipients: [`p-${key}@reply.selestial.test`], subject: extra.subject ?? "Re: Cleaning for Maple Offices", text, automatic: extra.automatic ?? false, failedAuthentication: false, receivedAt: Date.now() });
    for (let i = 0; i < 3; i += 1) await drainScheduled(t);
    return result as { taken: boolean; why: string; category?: string };
  }
  /** Maple Offices alone, its first email sent and kept in the mailbox's Gmail thread. */
  async function mapleWrittenTo(mode: "focused" | "broader" = "focused") {
    twoOffices();
    fx.discover = fx.discover.slice(0, 1);
    const s = await setup(t);
    const { runId } = await confirm(s, { mode });
    await settle(t, runId);
    await connectOutreach(s);
    if (mode === "focused") await approveAll(s);
    else vi.setSystemTime(Date.now() + 60_000);
    await sendDue();
    google.state.messages.push({ id: "m-1", threadId: "t", from: `Juniper Commercial Cleaning <${OUTREACH}>`, subject: "Cleaning for Maple Offices", messageIdHeader: "<first@selestial.prospector>", receivedAt: Date.now(), text: "", attachments: [] });
    const maple = await threadOf("Maple Offices");
    expect(maple.sequence.sent).toBe(1);
    expect(google.state.sent).toHaveLength(1);
    return { s, maple, key: maple.sequence.replyKey };
  }

  // ── Opt-outs ─────────────────────────────────────────────────────────────────────────────────────────

  // P1-011. Before the repair: the opt-out a mail program's Unsubscribe button sends to the List-Unsubscribe mailto (subject
  // "unsubscribe", body "This message was automatically generated by Gmail.") was read as an automatic reply: nothing was
  // suppressed and the follow-up went.
  it("honours the opt-out a mail program sends to the List-Unsubscribe mailto, and sends nothing more", async () => {
    const { key, maple } = await mapleWrittenTo("broader");
    const result = await replyTo(key, "This message was automatically generated by Gmail.", { subject: "unsubscribe" });
    expect(result.category).toBe("unsubscribe");
    // When the first follow-up would have been due, nothing more goes to them.
    vi.setSystemTime(maple.sequence.nextSendAt!);
    await sendDue();
    expect(google.state.sent).toHaveLength(1);
    const after = await threadOf("Maple Offices");
    expect(after.contact!.state).toBe("opted_out");
    expect(await t.run((ctx) => ctx.db.query("suppressions").collect())).toEqual([expect.objectContaining({ address: "jordan.reyes@maple-offices.example", reason: "unsubscribe" })]);
  });

  // P3-093. Before the repair: a reply of just "Stop." went to a person to read, and the address never reached the
  // suppression or do-not-contact lists.
  it("reads a reply of just \"Stop.\" as an opt-out and suppresses the address", async () => {
    const { key } = await mapleWrittenTo();
    const result = await replyTo(key, "Stop.");
    expect(result.category).toBe("unsubscribe");
    expect(await t.run((ctx) => ctx.db.query("suppressions").collect())).toEqual([expect.objectContaining({ address: "jordan.reyes@maple-offices.example", reason: "unsubscribe" })]);
  });

  // ── Limits ───────────────────────────────────────────────────────────────────────────────────────────

  // P2-098. Before the repair: the warm-up started at the company's first email from any mailbox, so a newly connected
  // mailbox got the after-warm-up limit on its first day.
  it("starts a newly connected outreach mailbox at the warm-up limit, whatever an earlier mailbox sent", async () => {
    twoOffices();
    const s = await setup(t);
    const limits = (await answers(s)).limits as Record<string, number>;
    const { runId } = await confirm(s, { mode: "broader", limits: { ...limits, dailyNew: 1, dailyNewAfterRamp: 2 } });
    await settle(t, runId);
    // Three weeks ago the company sent one first email from a mailbox it has since disconnected.
    await t.run(async (ctx) => {
      const owner = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!;
      const old = Date.now() - 21 * DAY;
      await ctx.db.insert("mailboxConnections", { companyId: s.companyId, provider: "gmail", address: OLD_OUTREACH, sources: [], processFrom: old, status: "disconnected", failures: 0, canSend: true, purposes: ["outreach"], createdBy: owner._id, createdAt: old });
      const sequence = (await ctx.db.query("prospectorSequences").collect()).find((row) => row.companyId === s.companyId)!;
      const message = (await ctx.db.query("prospectorMessages").collect()).find((row) => row.sequenceId === sequence._id)!;
      const { _id: sid, _creationTime: sct, ...seqFields } = sequence;
      void sid;
      void sct;
      const oldSequence = await ctx.db.insert("prospectorSequences", { ...seqFields, state: "completed", sent: 1, nextSendAt: undefined, replyKey: "f".repeat(32), startedAt: old, endedAt: old, updatedAt: old });
      const { _id: mid, _creationTime: mct, ...msgFields } = message;
      void mid;
      void mct;
      await ctx.db.insert("prospectorMessages", { ...msgFields, sequenceId: oldSequence, state: "sent", from: OLD_OUTREACH, sentAt: old, sendAfter: undefined, providerMessageId: "old-sent-1", createdAt: old });
    });
    // The new outreach mailbox, connected today.
    await connectOutreach(s);
    vi.setSystemTime(Date.now() + 60_000);
    const overview = await s.as.query(api.prospector.overview, { companyId: s.companyId });
    expect(overview.started && overview.sending.today).toMatchObject({ limit: 1, ramped: false });
    await sendDue();
    // A mailbox that has never sent is still warming up: one new business today.
    expect(google.state.sent).toHaveLength(1);
  });

  // P2-099. Before the repair: the number of follow-ups was read only when the previous email went, so after the
  // strategy was narrowed to none, the follow-up already scheduled was still written and sent.
  it("sends no follow-up after the strategy is narrowed to no follow-ups", async () => {
    const { s, maple } = await mapleWrittenTo("broader");
    const limits = (await answers(s)).limits as Record<string, unknown>;
    const change = await answers(s, { mode: "broader", limits: { ...limits, followUps: 0, followUpDays: [] } });
    const applied = (await s.as.mutation(api.prospector.adjustStrategy, change as never)) as { applied: boolean };
    expect(applied.applied).toBe(true);
    vi.setSystemTime(maple.sequence.nextSendAt!);
    await sendDue();
    expect((await threadOf("Maple Offices")).messages.filter((row) => row.kind === "follow_up").map((row) => row.state)).toEqual([]);
    expect(google.state.sent).toHaveLength(1);
  });

  // P2-102. Before the repair: the Owner's pause of all messaging ("every outgoing text and email … whoever prepared it")
  // held texts but not Prospector's emails, which went out during the pause.
  it("holds Prospector's emails while the Owner has paused messaging, and sends them on resume", async () => {
    twoOffices();
    fx.discover = fx.discover.slice(0, 1);
    const s = await setup(t);
    const { runId } = await confirm(s, { mode: "broader" });
    await settle(t, runId);
    await connectOutreach(s);
    await s.as.mutation(api.companies.pauseMessaging, { companyId: s.companyId });
    vi.setSystemTime(Date.now() + 60_000);
    await sendDue();
    expect(google.state.sent).toHaveLength(0);
    const held = await threadOf("Maple Offices");
    expect(held.messages.map((row) => row.state)).toEqual(["queued"]);
    await s.as.mutation(api.companies.resumeMessaging, { companyId: s.companyId });
    vi.setSystemTime(held.sequence.nextSendAt! + 60_000);
    await sendDue();
    expect(google.state.sent).toHaveLength(1);
  });

  // P3-094. Before the repair: a follow-up was written and filed for approval for someone added to the do-not-contact
  // list after the first email; the send gate stopped it only after a person had approved it.
  it("asks no approval for a follow-up to someone added to the do-not-contact list", async () => {
    const { s, maple } = await mapleWrittenTo();
    await t.run(async (ctx) => {
      await ctx.db.insert("prospectorExclusions", { companyId: s.companyId, kind: "email", value: "jordan.reyes@maple-offices.example", reason: "Asked by phone", addedBy: { kind: "reply" }, createdAt: Date.now() });
    });
    vi.setSystemTime(maple.sequence.nextSendAt!);
    await sendDue();
    expect(await pendingApprovals()).toEqual([]);
    const after = await threadOf("Maple Offices");
    expect(after.messages.filter((row) => row.kind === "follow_up")).toEqual([]);
    expect(after.sequence.state).toBe("stopped");
    expect(google.state.sent).toHaveLength(1);
  });

  // ── The strategy as it is when an email goes ────────────────────────────────────────────────────────

  /** Both offices found and their first emails queued (Broader), waiting for the outreach mailbox. */
  async function queuedForBoth() {
    twoOffices();
    const s = await setup(t);
    const { runId } = await confirm(s, { mode: "broader" });
    await settle(t, runId);
    const queued = await t.run(async (ctx) => (await ctx.db.query("prospectorMessages").collect()).filter((row) => row.kind === "first" && row.state === "queued"));
    expect(queued).toHaveLength(2);
    return s;
  }
  async function narrow(s: S, change: Record<string, unknown>) {
    const applied = (await s.as.mutation(api.prospector.adjustStrategy, (await answers(s, { mode: "broader", ...change })) as never)) as { applied: boolean };
    expect(applied.applied).toBe(true);
  }

  // P2-105. Before the repair: the send gate never looked at the strategy again, so a first email queued before the
  // Owner dropped an industry or took a ZIP code out of the area still went.
  it("sends no queued first email to an industry the strategy no longer names", async () => {
    const s = await queuedForBoth();
    await narrow(s, { targets: ["medical"] });
    await connectOutreach(s);
    vi.setSystemTime(Date.now() + 60_000);
    await sendDue();
    expect(google.state.sent).toHaveLength(0);
    for (const name of ["Maple Offices", "Cedar Suites"]) {
      const thread = await threadOf(name);
      expect(thread.sequence).toMatchObject({ state: "stopped", stopReason: "not_eligible" });
      expect(thread.messages.map((row) => row.state)).toEqual(["cancelled"]);
      expect(thread.org.nextAction).toMatch(/industry is no longer in your strategy/);
    }
  });

  // P2-105. Before the repair: as above, for a business the area no longer covers.
  it("sends no queued first email to a business outside the prospecting area as it is now", async () => {
    const s = await queuedForBoth();
    await narrow(s, { excludedPostalCodes: ["78701"] });
    await connectOutreach(s);
    vi.setSystemTime(Date.now() + 60_000);
    await sendDue();
    // Cedar Suites (78702) is still inside; Maple Offices (78701) is not.
    expect(google.state.sent.map((row) => row.decoded)).toEqual([expect.stringContaining("avery.kim@cedar-suites.example")]);
    const maple = await threadOf("Maple Offices");
    expect(maple.sequence).toMatchObject({ state: "stopped", stopReason: "not_eligible" });
    expect(maple.org.nextAction).toMatch(/outside your prospecting area/);
  });

  // P2-105. Before the repair: an email stating a claim went after the claim was withdrawn in Marketing.
  it("sends no queued email that states a claim no longer confirmed", async () => {
    twoOffices();
    fx.discover = fx.discover.slice(0, 1);
    const s = await setup(t);
    const owner = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!);
    const claim = { id: "claim-years", kind: "years" as const, text: "10 years in business", confirmedBy: owner._id, confirmedAt: Date.now() };
    const setupId = await t.run((ctx) => ctx.db.insert("marketingSetups", { companyId: s.companyId, goals: [], serviceKinds: [], focusServiceKeys: [], postalCodes: [], cities: [], channels: [], voice: "", avoid: [], claims: [claim], prefilled: [], revision: 1, createdAt: Date.now(), updatedAt: Date.now() }));
    const { runId } = await confirm(s, { mode: "broader", claims: ["claim-years"] });
    await settle(t, runId);
    // The queued email says so.
    const maple = await threadOf("Maple Offices");
    await t.run((ctx) => ctx.db.patch(maple.messages[0]._id, { body: `We have been in business for 10 years.\n\n${maple.messages[0].body}`, claims: ["claim-years"] }));
    // Marketing withdraws the claim before it goes.
    await t.run((ctx) => ctx.db.patch(setupId, { claims: [], updatedAt: Date.now() }));
    await connectOutreach(s);
    vi.setSystemTime(Date.now() + 60_000);
    await sendDue();
    expect(google.state.sent).toHaveLength(0);
    const after = await threadOf("Maple Offices");
    expect(after.sequence).toMatchObject({ state: "stopped", stopReason: "not_eligible" });
    expect(after.org.nextAction).toMatch(/claim that is no longer confirmed/);
  });
});
