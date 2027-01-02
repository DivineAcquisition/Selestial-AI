/**
 * @vitest-environment edge-runtime
 *
 * Actions from Jobber's records (docs/integrations/jobber/phase-4.md), against a stand-in Jobber and a mock email
 * provider. **Mocked**: nothing reaches Jobber or any client. Jobber's real mutations are unverified, so the write
 * tests mark them verified for the test only (setVerifiedWritesForTests) to exercise the outbox; checking them on a
 * Jobber testing account is separate.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loseJob, NOW, readyMessaging, refusal, start, sweepAfter, type T } from "../tests/harness";
import { at, DAY, deliver, ENV, fakeJobber, json, records, settle, synced, visit, type Fake } from "../tests/jobberFake";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setConnectorFetchForTests } from "./connectors";
import { setSchemaFetchForTests } from "./jobberSchema";
import { setJobberSyncFetchForTests } from "./jobberSync";
import { NOT_VERIFIED, setVerifiedWritesForTests, WRITES } from "./lib/jobber/writes";

const ASSIGN = WRITES.assign_visit.mutation;
const quote = (id: string, number: number, createdAt: string, status = "awaiting_response") => ({ id, quoteNumber: number, title: "Window clean", quoteStatus: status, createdAt, updatedAt: createdAt, client: { id: "C1" }, property: { id: "P1" }, amounts: { total: 90 } });
const event = (fake: Fake, topic: string, itemId: string, offset: number) => ({ topic, accountId: fake.accountId, itemId, occurredAt: at(offset) });

type Owner = Awaited<ReturnType<typeof synced>>;
const actions = (t: T) => t.run((ctx) => ctx.db.query("jobberActions").collect());
const approvals = (t: T) => t.run((ctx) => ctx.db.query("approvals").collect());
const outbound = (t: T) => t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.purpose !== "member_notice"));
const level = (owner: Owner, action: string, value: "off" | "propose" | "execute_and_report" | "execute") => owner.as.mutation(api.permissions.set, { companyId: owner.companyId, action, level: value });
const visitRecord = async (t: T, jobberId: string) => (await records(t, "visit")).find((r) => r.jobberId === jobberId)!;

/** The account's API offers the assignment change (as jobberSchema.inspect would store it). */
async function offersAssign(t: T, owner: Owner) {
  const connection = await t.run(async (ctx) => (await ctx.db.query("connectorConnections").collect()).find((c) => c.companyId === owner.companyId)!);
  await t.mutation(internal.jobberSchema.storeWrites, { connectionId: connection._id, version: "test", mutations: [ASSIGN] });
}

/** Selestial can email: a sender name and the address messages go from (Settings › Email & texting). */
async function canEmail(t: T, companyId: Id<"companies">) {
  await readyMessaging(t, companyId);
  await t.run(async (ctx) => {
    const profile = (await ctx.db.query("complianceProfiles").collect()).find((p) => p.companyId === companyId)!;
    await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, emailFromAddress: "hello@example.test" } });
  });
}

/** The client said yes to emails about their request (as a booking form or the client's page would record it). */
async function emailsAllowed(t: T, owner: Owner) {
  const customer = (await t.run((ctx) => ctx.db.query("customers").collect())).find((c) => c.companyId === owner.companyId && c.name === "Avery Test")!;
  await owner.as.mutation(api.consent.record, { companyId: owner.companyId, recipient: { kind: "customer", id: customer._id }, channel: "email", category: "operational", status: "granted", source: "web_form", evidence: "Asked for updates by email." });
}

/** A quote made in Jobber some days after connecting, and Jobber tells Selestial. Days count from the import's end. */
async function newQuote(t: T, fake: Fake, id: string, number: number, madeOn: number, today: number) {
  const base = (await t.run(async (ctx) => (await ctx.db.query("connectorConnections").collect())[0].sync!.initialDoneAt!)) - NOW;
  vi.setSystemTime(NOW + base + today * DAY);
  fake.one[id] = quote(id, number, at(base + madeOn * DAY));
  await deliver(t, event(fake, "QUOTE_CREATE", id, base + madeOn * DAY));
  await settle(t);
}

describe("actions from Jobber's records", () => {
  let t: T;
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
    setVerifiedWritesForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("offers no change to Jobber until it is verified, starts every action off, and never starts outreach from records brought over at connection", async () => {
    const fake = fakeJobber();
    const owner = await synced(t);
    await canEmail(t, owner.companyId);

    const offered = await owner.as.query(api.jobberActions.list, { companyId: owner.companyId });
    expect(offered.offers.assign_visit).toEqual({ available: false, why: NOT_VERIFIED });
    expect(offered.offers.reschedule_visit.available).toBe(false);
    expect(offered.offers.quote_follow_up.why).toContain("Off in Agent permissions");
    // Nothing can raise an unverified change, whatever the Owner tries.
    expect(await refusal(level(owner, WRITES.assign_visit.permission, "propose"))).toBeTruthy();
    const v2 = await visitRecord(t, "V2");
    expect(await refusal(owner.as.mutation(api.jobberActions.prepare, { companyId: owner.companyId, recordId: v2._id, kind: "assign_visit", userIds: ["U1"] }))).toContain("Not available yet");

    // Follow-ups turned all the way up: the 20-day-old quote from the import is context only.
    await level(owner, "sales.jobber_quote_follow_up", "execute");
    await t.mutation(internal.jobberFindings.refresh, { companyId: owner.companyId });
    await settle(t);
    expect(await actions(t)).toEqual([]);
    expect(await outbound(t)).toEqual([]);
    expect(fake.mutations).toEqual([]);
  });

  it("follows up on a new quote through Selestial's email after approval, and never through Jobber", async () => {
    const fake = fakeJobber();
    const owner = await synced(t);
    await canEmail(t, owner.companyId);
    await level(owner, "sales.jobber_quote_follow_up", "propose");
    await newQuote(t, fake, "Q2", 13, 1, 5);
    // An email address from Jobber is not permission to email: nothing is prepared until the client agreed.
    expect(await actions(t)).toEqual([]);
    const q2 = (await records(t, "quote")).find((r) => r.jobberId === "Q2")!;
    expect(await refusal(owner.as.mutation(api.jobberActions.prepare, { companyId: owner.companyId, recordId: q2._id, kind: "quote_follow_up" }))).toContain("permission");
    await emailsAllowed(t, owner);
    await t.mutation(internal.jobberFindings.refresh, { companyId: owner.companyId });

    const [action] = await actions(t);
    expect(action).toMatchObject({ kind: "quote_follow_up", agent: "sales", status: "awaiting_approval", preparedBy: { kind: "agent" } });
    const [approval] = (await approvals(t)).filter((a) => a.action === "sales.jobber_quote_follow_up");
    expect(approval.summary).toBe("Follow up with Avery Test about Quote #13 by email");
    expect(approval.authorizes).toContain("Nothing changes in Jobber.");
    expect(await outbound(t)).toEqual([]);

    const card = (await owner.as.query(api.jobberActions.list, { companyId: owner.companyId })).actions[0];
    expect(card).toMatchObject({ platform: "Selestial email", contactsCustomer: true, status: { state: "waiting", words: "Waiting for approval" } });

    // Preparing again makes nothing new: one follow-up per quote.
    await t.mutation(internal.jobberFindings.refresh, { companyId: owner.companyId });
    expect(await actions(t)).toHaveLength(1);

    const reads = fake.calls.length;
    const decided = await owner.as.mutation(api.approvals.decide, { companyId: owner.companyId, approvalId: approval._id, decision: "approved" });
    expect(decided.carriedOut?.ok).toBe(true);
    await settle(t);
    // The quote was read from Jobber again just before the message was handed over.
    expect(fake.calls.slice(reads).some((c) => c.body.includes("SelestialOneQuote"))).toBe(true);
    const [message] = await outbound(t);
    expect(message).toMatchObject({ purpose: "sales_follow_up", channel: "email", to: "avery@example.test", jobberActionId: action._id });
    expect(["sent", "delivered"]).toContain(message.status);
    expect((await owner.as.query(api.jobberActions.list, { companyId: owner.companyId })).actions[0].status.state).toBe("done");
    expect(fake.mutations).toEqual([]);
  });

  it.each([["soon", 25, 1], ["a day later", 25 * 60, 0]] as const)("a follow-up whose job was lost, found %s (%i minutes), is emailed at most once or says it never went", async (_name, minutes, sent) => {
    const fake = fakeJobber();
    const owner = await synced(t);
    await canEmail(t, owner.companyId);
    await level(owner, "sales.jobber_quote_follow_up", "execute");
    await newQuote(t, fake, "Q2", 13, 1, 5);
    await emailsAllowed(t, owner);
    await t.mutation(internal.jobberFindings.refresh, { companyId: owner.companyId });
    await loseJob(t, "jobberActions:sendFollowUp");
    expect(await actions(t)).toEqual([expect.objectContaining({ status: "sending" })]);
    await sweepAfter(t, minutes * 60_000);
    await sweepAfter(t, 25 * 60_000);
    expect(await outbound(t)).toHaveLength(sent);
    if (!sent) expect(await actions(t)).toEqual([expect.objectContaining({ status: "failed", result: expect.stringContaining("before anything was sent") })]);
  });

  it("stops a follow-up when the quote is accepted first, or the client writes first", async () => {
    const fake = fakeJobber();
    const owner = await synced(t);
    await canEmail(t, owner.companyId);
    await level(owner, "sales.jobber_quote_follow_up", "propose");
    await emailsAllowed(t, owner);
    await newQuote(t, fake, "Q2", 13, 1, 5);

    // Accepted in Jobber while waiting for approval: set aside, and the approval leaves the queue.
    fake.one.Q2 = { ...(fake.one.Q2 as object), quoteStatus: "approved", updatedAt: new Date(Date.now()).toISOString() };
    await deliver(t, event(fake, "QUOTE_UPDATE", "Q2", Date.now() - NOW));
    await settle(t);
    expect((await actions(t))[0]).toMatchObject({ status: "cancelled" });
    expect((await actions(t))[0].result).toContain("approved");
    expect((await approvals(t)).find((a) => a.action === "sales.jobber_quote_follow_up")!.status).toBe("expired");

    // Approved, then accepted in Jobber before it went: the fresh read from Jobber stops it.
    await newQuote(t, fake, "Q3", 14, 6, 10);
    const q3 = (await actions(t)).find((a) => a.record.jobberId === "Q3")!;
    await owner.as.mutation(api.approvals.decide, { companyId: owner.companyId, approvalId: q3.approvalId!, decision: "approved" });
    fake.one.Q3 = { ...(fake.one.Q3 as object), quoteStatus: "converted", updatedAt: new Date(Date.now()).toISOString() };
    await settle(t);
    expect((await t.run((ctx) => ctx.db.get(q3._id)))!.status).toBe("cancelled");

    // The client wrote after it was approved: their message is read first.
    await newQuote(t, fake, "Q4", 15, 11, 15);
    const q4 = (await actions(t)).find((a) => a.record.jobberId === "Q4")!;
    await owner.as.mutation(api.approvals.decide, { companyId: owner.companyId, approvalId: q4.approvalId!, decision: "approved" });
    await t.run(async (ctx) => {
      await ctx.db.insert("inboundMessages", { companyId: owner.companyId, customerId: q4.customerId, channel: "email", from: "avery@example.test", body: "Can we do Friday instead?", kind: "message", receivedAt: Date.now() + 1 });
    });
    vi.setSystemTime(Date.now() + 5);
    await settle(t);
    const stopped = (await t.run((ctx) => ctx.db.get(q4._id)))!;
    expect(stopped.status).toBe("cancelled");
    expect(stopped.result).toContain("written to you");
    expect(await outbound(t)).toEqual([]);
  });

  it("counts a text in HighLevel as contact, from the client or from the team", async () => {
    const fake = fakeJobber();
    const owner = await synced(t);
    await canEmail(t, owner.companyId);
    await level(owner, "sales.jobber_quote_follow_up", "propose");
    await emailsAllowed(t, owner);
    const relayed = (direction: "incoming" | "outgoing", origin: "contact" | "highlevel_user", occurredAt: number) =>
      t.run(async (ctx) => {
        const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === owner.companyId)!;
        const connectionId =
          (await ctx.db.query("highlevelConnections").first())?._id ??
          (await ctx.db.insert("highlevelConnections", { companyId: owner.companyId, locationId: "LOC", status: "connected", capabilities: { messages: "available", calls: "unknown", transcripts: "unknown", contacts: "available", opportunities: "not_used", appointments: "not_used", webhooks: "unknown", send: "not_used" }, scopes: [], setup: { opportunities: false, appointments: false, history: "none", agents: ["sales"] }, connectedAt: 0, connectedBy: member._id, readFrom: 0, failures: 0 }));
        await ctx.db.insert("highlevelMessages", { companyId: owner.companyId, connectionId, locationId: "LOC", messageId: `${direction}-${occurredAt}`, channel: "sms", direction, origin, occurredAt, ingestedAt: occurredAt, counterpart: "+15125550101", body: "About the quote", transcript: "not_applicable", historical: false, processing: "received", routedTo: [] });
      });
    const approveThen = async (jobberId: string, text: () => Promise<void>) => {
      const action = (await actions(t)).find((a) => a.record.jobberId === jobberId)!;
      await owner.as.mutation(api.approvals.decide, { companyId: owner.companyId, approvalId: action.approvalId!, decision: "approved" });
      await text();
      vi.setSystemTime(Date.now() + 5);
      await settle(t);
      const after = (await t.run((ctx) => ctx.db.get(action._id)))!;
      return `${after.status}: ${after.result}`;
    };

    await newQuote(t, fake, "Q2", 13, 1, 5);
    expect(await approveThen("Q2", () => relayed("outgoing", "highlevel_user", Date.now() + 1))).toBe("cancelled: Not sent: Someone already contacted this client in the last 3 days.");
    await newQuote(t, fake, "Q3", 14, 11, 15);
    expect(await approveThen("Q3", () => relayed("incoming", "contact", Date.now() + 1))).toBe("cancelled: Not sent: The client has written to you since. Read their message first.");
    expect(await outbound(t)).toEqual([]);
  });

  describe("changes written to Jobber (verified for the test only)", () => {
    beforeEach(() => setVerifiedWritesForTests(["assign_visit"]));

    it("settles a write Jobber didn't answer by reading the visit back, so it is never made twice", async () => {
      const fake = fakeJobber();
      const owner = await synced(t);
      await offersAssign(t, owner);
      await level(owner, WRITES.assign_visit.permission, "execute_and_report");
      // Jobber makes the change, but the answer is lost on the way back.
      fake.onMutation = (_op, variables) => {
        fake.one.V2 = { ...visit("V2", 16 * DAY, at(1000)), assignedUsers: { nodes: (variables.userIds as string[]).map((id) => ({ id })) } };
        return "no_answer";
      };
      const v2 = await visitRecord(t, "V2");
      const actionId = await owner.as.mutation(api.jobberActions.prepare, { companyId: owner.companyId, recordId: v2._id, kind: "assign_visit", userIds: ["U1"] });
      await settle(t);

      expect(fake.mutations).toHaveLength(1);
      const done = (await t.run((ctx) => ctx.db.get(actionId)))!;
      expect(done.status).toBe("done");
      expect(done.result).toContain("reading the visit back");
      const after = await visitRecord(t, "V2");
      expect(after.assignedUserIds).toEqual(["U1"]);
      expect(after.selestialWrite?.actionId).toBe(actionId);

      // Jobber's webhook for Selestial's own change changes nothing and starts nothing.
      await deliver(t, event(fake, "VISIT_UPDATE", "V2", 1000));
      await settle(t);
      expect(fake.mutations).toHaveLength(1);
      expect(await actions(t)).toHaveLength(1);
      const card = (await owner.as.query(api.jobberActions.list, { companyId: owner.companyId })).actions[0];
      expect(card).toMatchObject({ platform: "Jobber", contactsCustomer: false, status: { state: "done" } });
    });

    it.each([["soon", 25, "done", 1], ["a day later", 25 * 60, "failed", 0]] as const)("a change whose job was lost, found %s (%i minutes), ends %s to the person", async (_name, minutes, status, asked) => {
      const fake = fakeJobber();
      const owner = await synced(t);
      await offersAssign(t, owner);
      await level(owner, WRITES.assign_visit.permission, "execute_and_report");
      fake.onMutation = () => {
        fake.one.V2 = { ...visit("V2", 16 * DAY, at(1000)), assignedUsers: { nodes: [{ id: "U1" }] } };
        return "no_answer";
      };
      const v2 = await visitRecord(t, "V2");
      const actionId = await owner.as.mutation(api.jobberActions.prepare, { companyId: owner.companyId, recordId: v2._id, kind: "assign_visit", userIds: ["U1"] });
      await loseJob(t, "jobberActions:write");
      await sweepAfter(t, minutes * 60_000);
      expect(fake.mutations).toHaveLength(asked);
      const action = (await t.run((ctx) => ctx.db.get(actionId)))!;
      expect(action.status).toBe(status);
      if (!asked) expect(action.result).toContain("before anything was sent");
    });

    it("a change stopped after Jobber was asked is read back, never asked for again", async () => {
      const fake = fakeJobber();
      const owner = await synced(t);
      await offersAssign(t, owner);
      await level(owner, WRITES.assign_visit.permission, "execute_and_report");
      const v2 = await visitRecord(t, "V2");
      const actionId = await owner.as.mutation(api.jobberActions.prepare, { companyId: owner.companyId, recordId: v2._id, kind: "assign_visit", userIds: ["U1"] });
      await loseJob(t, "jobberActions:write");
      expect(await t.mutation(internal.jobberActions.claimWrite, { actionId })).toMatchObject({ mode: "write" });
      // Jobber has the change; whoever asked for it stopped before writing that down.
      fake.one.V2 = { ...visit("V2", 16 * DAY, at(1000)), assignedUsers: { nodes: [{ id: "U1" }] } };
      await sweepAfter(t, 25 * 60_000);
      expect(fake.mutations).toHaveLength(0);
      expect(await t.run((ctx) => ctx.db.get(actionId))).toMatchObject({ status: "done", result: expect.stringContaining("reading the visit back") });
    });

    it("shows success only after Jobber confirms, and reports a refusal honestly", async () => {
      const fake = fakeJobber();
      const owner = await synced(t);
      await offersAssign(t, owner);
      await level(owner, WRITES.assign_visit.permission, "execute_and_report");
      fake.onMutation = () => json({ data: null, errors: [{ message: "Access denied", extensions: { code: "ACCESS_DENIED" } }] });
      const v2 = await visitRecord(t, "V2");
      const actionId = await owner.as.mutation(api.jobberActions.prepare, { companyId: owner.companyId, recordId: v2._id, kind: "assign_visit", userIds: ["U1"] });
      expect((await owner.as.query(api.jobberActions.list, { companyId: owner.companyId })).actions[0].status.state).not.toBe("done");
      await settle(t);
      const failed = (await t.run((ctx) => ctx.db.get(actionId)))!;
      expect(failed.status).toBe("failed");
      expect(failed.result).toContain("didn't allow");
      expect((await visitRecord(t, "V2")).assignedUserIds).toEqual([]);
      // Not offered again for this connection until it's sorted out.
      expect((await owner.as.query(api.jobberActions.list, { companyId: owner.companyId })).offers.assign_visit.available).toBe(false);
    });

    it("sets aside a change when the visit is edited in Jobber while it waits for approval", async () => {
      const fake = fakeJobber();
      const owner = await synced(t);
      await offersAssign(t, owner);
      await level(owner, WRITES.assign_visit.permission, "propose");
      const v2 = await visitRecord(t, "V2");
      const actionId = await owner.as.mutation(api.jobberActions.prepare, { companyId: owner.companyId, recordId: v2._id, kind: "assign_visit", userIds: ["U1"] });
      const action = (await t.run((ctx) => ctx.db.get(actionId)))!;
      expect(action.status).toBe("awaiting_approval");

      // Someone moves the visit in Jobber.
      fake.one.V2 = { ...visit("V2", 17 * DAY, at(2000)) };
      await deliver(t, event(fake, "VISIT_UPDATE", "V2", 2000));
      await settle(t);
      expect((await t.run((ctx) => ctx.db.get(actionId)))!.status).toBe("cancelled");
      expect(await refusal(owner.as.mutation(api.approvals.decide, { companyId: owner.companyId, approvalId: action.approvalId!, decision: "approved" }))).toContain("already expired");
      expect(fake.mutations).toEqual([]);
    });

    it("stops pending work when Jobber is disconnected, and refuses a change that is no longer verified", async () => {
      const fake = fakeJobber();
      const owner = await synced(t);
      await offersAssign(t, owner);
      await level(owner, WRITES.assign_visit.permission, "propose");
      const v2 = await visitRecord(t, "V2");
      const waiting = await owner.as.mutation(api.jobberActions.prepare, { companyId: owner.companyId, recordId: v2._id, kind: "assign_visit", userIds: ["U1"] });

      // Approved, but the change stops being verified before it goes: it isn't written.
      const v3 = await visitRecord(t, "V3");
      const second = await owner.as.mutation(api.jobberActions.prepare, { companyId: owner.companyId, recordId: v3._id, kind: "assign_visit", userIds: ["U1"] });
      await owner.as.mutation(api.approvals.decide, { companyId: owner.companyId, approvalId: (await t.run((ctx) => ctx.db.get(second)))!.approvalId!, decision: "approved" });
      setVerifiedWritesForTests(null);
      await settle(t);
      const refused = (await t.run((ctx) => ctx.db.get(second)))!;
      expect(refused.status).toBe("cancelled");
      expect(refused.result).toContain("Not available yet");
      expect(fake.mutations).toEqual([]);

      await owner.as.mutation(api.jobberSync.disconnect, { companyId: owner.companyId, records: "keep" });
      await settle(t);
      const stopped = (await t.run((ctx) => ctx.db.get(waiting)))!;
      expect(stopped.status).toBe("cancelled");
      expect(stopped.result).toContain("disconnected");
      expect((await approvals(t)).filter((a) => a.status === "pending")).toEqual([]);
      expect(fake.mutations).toEqual([]);
    });
  });

  it("keeps each company's actions to itself", async () => {
    const fake = fakeJobber();
    const owner = await synced(t);
    fake.accountId = "account-2";
    const other = await synced(t, "other-owner", "Beta");
    const v2 = (await records(t, "visit")).find((r) => r.companyId === owner.companyId && r.jobberId === "V2")!;
    expect(await refusal(other.as.mutation(api.jobberActions.prepare, { companyId: other.companyId, recordId: v2._id as Id<"jobberRecords">, kind: "quote_follow_up" }))).toContain("no longer exists");
  });
});
