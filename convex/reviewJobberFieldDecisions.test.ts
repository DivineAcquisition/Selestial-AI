/**
 * Platform review (P2-130, P2-131, P3-125, P3-126, P3-127): Jobber invoice amounts, an erased client's quote follow-
 * ups, the customer's visit link, and the office's and cleaners' time corrections. Stand-in Jobber, mock providers
 * and made-up records only: nothing reaches the network.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, setup } from "../tests/dispatchHarness";
import { dispatchJob, HOUR, JOB_END, JOB_START, NOW, person, readyMessaging, refusal, start, type T } from "../tests/harness";
import { at, DAY, deliver, ENV, fakeJobber, settle, synced, type Fake } from "../tests/jobberFake";
import { api } from "./_generated/api";
import { setConnectorFetchForTests } from "./connectors";
import { setSchemaFetchForTests } from "./jobberSchema";
import { setJobberSyncFetchForTests } from "./jobberSync";

const MINUTE = 60_000;
type Owner = Awaited<ReturnType<typeof synced>>;

function jobberEnv() {
  let t: T = undefined as unknown as T;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries({ ...ENV, EMAIL_PROVIDER: "mock" })) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(() => {
    setConnectorFetchForTests(null);
    setJobberSyncFetchForTests(null);
    setSchemaFetchForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });
  return () => t;
}

function dispatchEnv() {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    undo();
    delete process.env.EMAIL_PROVIDER;
  });
}

describe("Jobber invoice amounts", () => {
  const T = jobberEnv();

  /** A Manager of this company, with the areas the Owner gives them. */
  async function manager(t: T, owner: Owner, subject: string, areas: ("operations" | "finance")[]) {
    const memberId = await t.run((ctx) => ctx.db.insert("members", { companyId: owner.companyId, userId: subject, userIssuer: "https://clerk.selestial.test", email: `${subject}@example.com`, name: subject, role: "manager", status: "active", createdAt: Date.now() }));
    await owner.as.mutation(api.members.setAreas, { companyId: owner.companyId, memberId, areas });
    return t.withIdentity(person(subject));
  }

  // P3-125. Before the repair: every Manager saw Jobber invoice amounts whatever their areas (the Owner decided: the
  // Owner and Managers with the Finance area, as other money).
  it("shows invoice amounts to the Owner and a Manager with Finance, and to no Manager without it", async () => {
    const t = T();
    fakeJobber();
    const owner = await synced(t);
    const operations = await manager(t, owner, "manager-ops", ["operations"]);
    const finance = await manager(t, owner, "manager-fin", ["operations", "finance"]);
    const invoice = async (as: Owner["as"]) => (await as.query(api.jobberReview.records, { companyId: owner.companyId, kind: "invoice" })).rows.map((r) => ({ label: r.label, amount: r.amount, balance: r.balance }));

    expect(await invoice(owner.as)).toEqual([{ label: "#3 · March", amount: "120.50", balance: "120.50" }]);
    expect(await invoice(finance)).toEqual([{ label: "#3 · March", amount: "120.50", balance: "120.50" }]);
    // Still sees the invoice itself (Operations), but no money.
    expect(await invoice(operations)).toEqual([{ label: "#3 · March", amount: null, balance: null }]);
  });
});

describe("an erased client's quote follow-ups", () => {
  const T = jobberEnv();

  const actions = (t: T) => t.run((ctx) => ctx.db.query("jobberActions").collect());
  const approvals = (t: T) => t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((a) => a.action === "sales.jobber_quote_follow_up"));
  const toClient = (t: T) => t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.purpose !== "member_notice"));

  /** Selestial can email, the client agreed to emails, and follow-ups wait for approval. */
  async function ready(t: T, owner: Owner) {
    await readyMessaging(t, owner.companyId);
    await t.run(async (ctx) => {
      const profile = (await ctx.db.query("complianceProfiles").collect()).find((p) => p.companyId === owner.companyId)!;
      await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, emailFromAddress: "hello@example.test" } });
    });
    const customer = (await t.run((ctx) => ctx.db.query("customers").collect())).find((c) => c.companyId === owner.companyId && c.name === "Avery Test")!;
    await owner.as.mutation(api.consent.record, { companyId: owner.companyId, recipient: { kind: "customer", id: customer._id }, channel: "email", category: "operational", status: "granted", source: "web_form", evidence: "Asked for updates by email." });
    await owner.as.mutation(api.permissions.set, { companyId: owner.companyId, action: "sales.jobber_quote_follow_up", level: "propose" });
    return customer;
  }

  /** A quote made in Jobber after connecting, waiting 4 days: the Sales agent prepares a follow-up for it. */
  async function quoteWaiting(t: T, fake: Fake) {
    const base = (await t.run(async (ctx) => (await ctx.db.query("connectorConnections").collect())[0].sync!.initialDoneAt!)) - NOW;
    vi.setSystemTime(NOW + base + 5 * DAY);
    fake.one.Q2 = { id: "Q2", quoteNumber: 13, title: "Window clean", quoteStatus: "awaiting_response", createdAt: at(base + DAY), updatedAt: at(base + DAY), client: { id: "C1" }, property: { id: "P1" }, amounts: { total: 90 } };
    await deliver(t, { topic: "QUOTE_CREATE", accountId: fake.accountId, itemId: "Q2", occurredAt: at(base + DAY) });
    await settle(t);
    const [action] = await actions(t);
    expect(action).toMatchObject({ kind: "quote_follow_up", status: "awaiting_approval" });
    expect(action.change.kind === "quote_follow_up" && action.change.body).toContain("Hi Avery");
    return action;
  }

  // P2-130. Before the repair: erasing a client left their quote follow-up waiting for approval with its drafted
  // words ("Hi <name>…").
  it("cancels a follow-up waiting for approval and removes its words", async () => {
    const t = T();
    const fake = fakeJobber();
    const owner = await synced(t);
    const customer = await ready(t, owner);
    const prepared = await quoteWaiting(t, fake);

    await owner.as.mutation(api.dataRights.eraseCustomer, { companyId: owner.companyId, customerId: customer._id, confirm: "ERASE" });
    await settle(t);

    const after = (await t.run((ctx) => ctx.db.get(prepared._id)))!;
    expect(after.status).toBe("cancelled");
    expect(JSON.stringify(after)).not.toContain("Avery");
    const [approval] = await approvals(t);
    expect(approval.status).not.toBe("pending");
    expect(JSON.stringify(approval)).not.toContain("Avery");
    // Nothing can approve it now, and nothing goes to the client.
    expect(await refusal(owner.as.mutation(api.approvals.decide, { companyId: owner.companyId, approvalId: approval._id, decision: "approved" }))).toBeTruthy();
    await settle(t);
    expect((await t.run((ctx) => ctx.db.get(prepared._id)))!.status).toBe("cancelled");
    expect(await toClient(t)).toEqual([]);
    const card = (await owner.as.query(api.jobberActions.list, { companyId: owner.companyId })).actions.find((a) => a.id === prepared._id)!;
    expect(card.status.state).toBe("cancelled");
    expect(card.approvalId).toBeNull();
    expect(JSON.stringify(card)).not.toContain("Avery");
  });

  // P2-130. Before the repair: an approved follow-up for an erased client was still queued to send.
  it("cancels a follow-up approved but not yet sent, and nothing is sent after", async () => {
    const t = T();
    const fake = fakeJobber();
    const owner = await synced(t);
    const customer = await ready(t, owner);
    const prepared = await quoteWaiting(t, fake);
    const decided = await owner.as.mutation(api.approvals.decide, { companyId: owner.companyId, approvalId: prepared.approvalId!, decision: "approved" });
    expect(decided.carriedOut?.ok).toBe(true);
    // Approved: it waits to check the quote with Jobber, then to go.
    expect((await t.run((ctx) => ctx.db.get(prepared._id)))!.status).toBe("sending");

    await owner.as.mutation(api.dataRights.eraseCustomer, { companyId: owner.companyId, customerId: customer._id, confirm: "ERASE" });
    await settle(t);

    const after = (await t.run((ctx) => ctx.db.get(prepared._id)))!;
    expect(after.status).toBe("cancelled");
    expect(after.messageId).toBeUndefined();
    expect(JSON.stringify(after)).not.toContain("Avery");
    expect(await toClient(t)).toEqual([]);
    const erasure = await t.run(async (ctx) => (await ctx.db.query("deletionRecords").collect()).find((r) => r.subject.id === customer._id)!);
    expect(erasure.steps.find((s) => s.step === "Jobber")?.detail).toMatch(/1 quote follow-up/);
  });
});

describe("the customer's visit link for a visit weeks away", () => {
  dispatchEnv();

  // P3-126. Before the repair: the visit link expired a fixed number of days after it was issued, so a link shared
  // for a visit more than 14 days away expired before the visit.
  it("still works on the visit day when it was shared 20 days before", async () => {
    const s = await setup();
    const startsAt = JOB_START + 20 * DAY;
    const endsAt = JOB_END + 20 * DAY;
    const jobId = await dispatchJob(s.as, s.companyId, s.place, { startsAt, endsAt });
    const { url, expiresAt } = await s.as.mutation(api.fieldOps.shareVisitLink, { companyId: s.companyId, jobId });
    expect(expiresAt).toBeGreaterThanOrEqual(endsAt + 14 * DAY);
    const token = url.split("/").pop()!;

    vi.setSystemTime(startsAt + HOUR);
    const page = (await s.t.query(api.retentionCare.view, { token })) as { state: string } | null;
    expect(page?.state).toBe("active");

    // A visit tomorrow keeps at least the days counted from today.
    vi.setSystemTime(NOW);
    const soon = await dispatchJob(s.as, s.companyId, s.place, {});
    const near = await s.as.mutation(api.fieldOps.shareVisitLink, { companyId: s.companyId, jobId: soon });
    expect(near.expiresAt).toBeGreaterThanOrEqual(NOW + 14 * DAY);
  });
});

describe("office time corrections in the future", () => {
  dispatchEnv();

  // P3-127. Before the repair: the office could record a time up to 24 hours in the future, while cleaners had a
  // 5-minute allowance.
  it("refuses an office correction 2 hours ahead and accepts one within 5 minutes", async () => {
    const s = await setup();
    const { assignmentId } = await accepted(s);
    vi.setSystemTime(JOB_START + 30 * MINUTE);
    const now = Date.now();

    const ahead = await refusal(s.as.mutation(api.fieldTime.correct, { companyId: s.companyId, assignmentId, kind: "work", startedAt: JOB_START, endedAt: now + 2 * HOUR, reason: "The crew lead called in the times." }));
    expect(ahead).toBe("A time can't be in the future.");
    expect(await s.t.run((ctx) => ctx.db.query("timeEntries").collect())).toEqual([]);

    const { correctionId } = await s.as.mutation(api.fieldTime.correct, { companyId: s.companyId, assignmentId, kind: "work", startedAt: JOB_START, endedAt: now + 4 * MINUTE, reason: "The crew lead called in the times." });
    expect((await s.t.run((ctx) => ctx.db.get(correctionId)))!.status).toBe("approved");
    const entries = await s.t.run((ctx) => ctx.db.query("timeEntries").collect());
    expect(entries.map((e) => ({ startedAt: e.startedAt, endedAt: e.endedAt }))).toEqual([{ startedAt: JOB_START, endedAt: now + 4 * MINUTE }]);
  });
});

describe("a missing session that overlaps recorded time", () => {
  dispatchEnv();

  const entries = (s: Awaited<ReturnType<typeof setup>>) => s.t.run(async (ctx) => (await ctx.db.query("timeEntries").collect()).filter((e) => e.kind === "work").map((e) => ({ startedAt: e.startedAt, endedAt: e.endedAt })));

  // P2-131. Before the repair: a missing session was never checked against the visit's recorded sessions, so the same
  // hours could be counted twice in Team Pay.
  it("refuses a request for a missing session that overlaps a recorded one", async () => {
    const s = await setup();
    const { jobToken } = await accepted(s);
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: jobToken });
    vi.setSystemTime(JOB_START + 60 * MINUTE);
    await s.t.mutation(api.links.checkOutJob, { token: jobToken });
    vi.setSystemTime(JOB_START + 90 * MINUTE);

    const words = await refusal(s.t.mutation(api.links.requestTimeCorrection, { token: jobToken, kind: "work", startedAt: JOB_START + 30 * MINUTE, endedAt: JOB_START + 80 * MINUTE, reason: "I went back to finish the oven" }));
    expect(words).toMatch(/overlaps a work session already recorded on this visit \(10:05 AM to 11:00 AM\)/);
    expect(await s.t.run((ctx) => ctx.db.query("timeCorrections").collect())).toEqual([]);

    // Time after the recorded session is a missing session like any other.
    expect(await s.t.mutation(api.links.requestTimeCorrection, { token: jobToken, kind: "work", startedAt: JOB_START + 62 * MINUTE, endedAt: JOB_START + 80 * MINUTE, reason: "I went back to finish the oven" })).toMatchObject({ status: "pending" });
  });

  // P2-131. Before the repair: as above at approval, for time recorded after the request.
  it("refuses to approve a missing session that overlaps time recorded since it was asked for", async () => {
    const s = await setup();
    const { jobToken, assignmentId } = await accepted(s);
    vi.setSystemTime(JOB_START + 100 * MINUTE);
    // Lena never checked in. She asks for 10:00 to 11:00; the office, meanwhile, records 10:30 to 11:30 itself.
    const { correctionId } = await s.t.mutation(api.links.requestTimeCorrection, { token: jobToken, kind: "work", startedAt: JOB_START, endedAt: JOB_START + 60 * MINUTE, reason: "I forgot to check in" });
    await s.as.mutation(api.fieldTime.correct, { companyId: s.companyId, assignmentId, kind: "work", startedAt: JOB_START + 30 * MINUTE, endedAt: JOB_START + 90 * MINUTE, reason: "The client confirmed the times." });

    const words = await refusal(s.as.mutation(api.fieldTime.decide, { companyId: s.companyId, correctionId: correctionId, approve: true }));
    expect(words).toMatch(/overlaps a work session already recorded on this visit \(10:30 AM to 11:30 AM\)/);
    expect((await s.t.run((ctx) => ctx.db.get(correctionId)))!.status).toBe("pending");
    expect(await entries(s)).toEqual([{ startedAt: JOB_START + 30 * MINUTE, endedAt: JOB_START + 90 * MINUTE }]);
    // The same session, asked for directly by the office, is refused the same way.
    expect(await refusal(s.as.mutation(api.fieldTime.correct, { companyId: s.companyId, assignmentId, kind: "work", startedAt: JOB_START, endedAt: JOB_START + 60 * MINUTE, reason: "The client confirmed the times." }))).toMatch(/overlaps a work session/);
    // Declining it still works, and says why.
    await s.as.mutation(api.fieldTime.decide, { companyId: s.companyId, correctionId: correctionId, approve: false, note: "The office already recorded this time." });
  });
});
