/**
 * @vitest-environment edge-runtime
 *
 * Platform review (P2-090, P2-091, P2-092, P2-093, P2-094, P3-074, P3-075, P3-076, P4-094): the shared HighLevel
 * connection. A call answered after "pending" gets its transcription, a STOP held for review or found in history is
 * honoured, a reconnected sub-account keeps its conversations, a text waits through a brief outage, a burst of messages
 * can't stall the sync, a returning client's new deal gets its own opportunity, erasure reaches what was read from
 * HighLevel, and an uninstall drops an install waiting for confirmation. Each test failed before its repair. Real
 * backend (convex-test) with the fake HighLevel from tests/highlevelHarness.ts: nothing reaches HighLevel, all
 * credentials are fakes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, signed, type FakeHighLevel } from "../tests/highlevelHarness";
import { CUSTOMER_PHONE, DAY, flush, HOUR, qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { HL_SCOPES } from "./lib/highlevel/client";

const MINUTE = 60_000;
const LOCATION_NUMBER = "+15125550199";
let undoDispatch: () => void;
let env: Awaited<ReturnType<typeof highLevelEnv>>;

beforeEach(async () => {
  undoDispatch = dispatchTestEnv();
  env = await highLevelEnv();
});
afterEach(() => {
  env.undo();
  undoDispatch();
});

type Setup = Awaited<ReturnType<typeof qualitySetup>>;
type Agent = "sales" | "dispatch" | "customer-care" | "quality" | "retention" | "recruiter";
const post = async (s: Setup, body: string) => (await s.t.fetch("/webhooks/highlevel", await signed(env.pair, body))).status;
const hlMessage = (s: Setup, messageId: string) => s.t.run(async (ctx) => (await ctx.db.query("highlevelMessages").collect()).find((m) => m.messageId === messageId) ?? null);
const clientText = (id: string, body = "Can we move Thursday's clean to Friday?") => hlEvent({ messageId: id, body, from: CUSTOMER_PHONE, to: LOCATION_NUMBER, webhookId: `wh-${id}` });
let n = 0;
const call = (id: string, fields: Record<string, unknown> = {}) => hlEvent({ messageType: "CALL", messageTypeString: "TYPE_CALL", messageId: id, body: "", from: CUSTOMER_PHONE, to: LOCATION_NUMBER, webhookId: `wh-${id}-${(n += 1)}`, ...fields });
const conversation = (s: Setup) => s.t.run(async (ctx) => ctx.db.query("smsConversations").withIndex("by_company_address", (q) => q.eq("companyId", s.companyId).eq("address", CUSTOMER_PHONE)).first());
const suppressionsFor = (s: Setup, address: string) => s.t.run(async (ctx) => (await ctx.db.query("suppressions").collect()).filter((r) => r.companyId === s.companyId && r.channel === "sms" && r.address === address && r.liftedAt === undefined));
const connectionRows = (s: Setup) => s.t.run(async (ctx) => ctx.db.query("highlevelConnections").collect());
/** Only Quality allowed: no agent answers on its own, so a test sees just the sends it makes. */
const QUIET = { agents: ["quality" as const] };

async function connected(setup: Parameters<typeof connectAndActivate>[1] = {}): Promise<{ s: Setup; hl: FakeHighLevel }> {
  const s = await qualitySetup();
  const hl = fakeHighLevel();
  await connectAndActivate(s, setup);
  return { s, hl };
}

/** A person writes from Selestial's inbox in the conversation the client started in HighLevel. */
async function replyFromInbox(s: Setup, body = "Friday at 9 works. See you then!") {
  const row = (await conversation(s))!;
  const { messageId } = await s.as.mutation(api.smsConversations.reply, { companyId: s.companyId, conversationId: row._id, body, clientKey: `key-${Math.random().toString(36).slice(2, 12)}` });
  await flush(s.t);
  return messageId;
}

const sweepAfter = async (s: Setup, ms: number) => {
  vi.setSystemTime(Date.now() + ms);
  await s.t.mutation(internal.highlevelSync.sweep, {});
  await flush(s.t);
};

describe("calls through HighLevel", () => {
  // P2-090. Before the repair: a call HighLevel first reported as "pending" and then answered kept its transcription
  // "not needed": it was decided only when the call was first seen, so Quality never read what was said.
  it("an answered call first reported as pending still gets its transcription read", async () => {
    const { s, hl } = await connected();
    await post(s, call("HL-C1", { callStatus: "pending" }));
    await flush(s.t);
    await post(s, call("HL-C1", { callStatus: "completed", callDuration: 240 }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-C1")).toMatchObject({ callStatus: "completed", callDurationSec: 240 });
    hl.transcriptions.set("HL-C1", [{ channel: 1, start: 0, end: 4, text: "The shower was not cleaned and it is still dirty." }]);
    for (let i = 0; i < 3; i += 1) await sweepAfter(s, 30 * MINUTE);
    expect((await hlMessage(s, "HL-C1"))?.transcript).toBe("available");
    expect(hl.asked).toContain("HL-C1");
  });
});

describe("opt-outs through HighLevel", () => {
  // P2-091. Before the repair: a STOP from a number on two client records was held for a person to match, and only
  // matched texts reached the keyword handling, so no opt-out was recorded and other routes kept texting the number.
  it("a STOP from a number on two client records is recorded as an opt-out", async () => {
    const { s } = await connected(QUIET);
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...mine } = (await ctx.db.get(s.place.customerId))!;
      void _id;
      void _creationTime;
      await ctx.db.insert("customers", { ...mine, name: "Sam Rivera", createdAt: Date.now() });
    });
    expect(await post(s, clientText("HL-STOP", "STOP"))).toBe(200);
    await flush(s.t);
    expect(await hlMessage(s, "HL-STOP")).toMatchObject({ processing: "held_for_review" });
    expect(await suppressionsFor(s, CUSTOMER_PHONE)).toHaveLength(1);
  });

  // P3-074. Before the repair: the 30-day history was kept as context only, so a STOP sent days before activation
  // was never recorded and Selestial started texting someone who had opted out.
  it("a STOP found in the 30-day history import is honoured", async () => {
    const s = await qualitySetup();
    const hl = fakeHighLevel();
    hl.messages.push({ id: "HL-OLD-STOP", kind: "sms", direction: "incoming", body: "STOP", conversationId: "CV1", contactId: "CT1", occurredAt: Date.now() - 5 * DAY, from: CUSTOMER_PHONE, to: LOCATION_NUMBER });
    await connectAndActivate(s, { history: "30_days", agents: ["quality"] });
    await flush(s.t);
    expect(await hlMessage(s, "HL-OLD-STOP")).toMatchObject({ historical: true, processing: "context_only" });
    expect(await suppressionsFor(s, CUSTOMER_PHONE)).toHaveLength(1);
  });
});

describe("sending through HighLevel", () => {
  // P2-092. Before the repair: reconnecting the same sub-account made a new connection, and existing conversations
  // stayed tied to the old, disconnected one: every reply in them was refused "no longer connected".
  it("after reconnecting the same sub-account, replies in an existing HighLevel conversation go out", async () => {
    const { s, hl } = await connected(QUIET);
    await post(s, clientText("HL-IN1"));
    await flush(s.t);
    expect((await conversation(s))?.provider).toBe("highlevel");
    await s.as.mutation(api.highlevel.disconnect, { companyId: s.companyId });
    await flush(s.t);
    await connectAndActivate(s, QUIET);
    expect((await connectionRows(s)).filter((c) => c.status === "connected")).toHaveLength(1);
    await post(s, clientText("HL-IN2", "Also, can you bring the ladder?"));
    await flush(s.t);
    const messageId = await replyFromInbox(s);
    const message = await s.t.run((ctx) => ctx.db.get(messageId));
    expect(message).toMatchObject({ status: "sent" });
    expect(hl.sent).toHaveLength(1);
  });

  // P3-075. Before the repair: while HighLevel was briefly unreachable, a text through it was refused for good
  // ("Selestial keeps trying"), and nothing tried it again once HighLevel answered.
  it("a reply made while HighLevel is briefly unreachable is sent once it is back", async () => {
    const { s, hl } = await connected(QUIET);
    await post(s, clientText("HL-IN1"));
    await flush(s.t);
    hl.down = true;
    for (let i = 0; i < 3; i += 1) await sweepAfter(s, 10 * MINUTE);
    expect((await connectionRows(s))[0].status).toBe("needs_attention");
    const messageId = await replyFromInbox(s);
    hl.down = false;
    for (let i = 0; i < 2; i += 1) await sweepAfter(s, 10 * MINUTE);
    expect((await connectionRows(s))[0].status).toBe("connected");
    // Anything held for a later try is given an hour to go.
    vi.advanceTimersByTime(HOUR);
    await s.t.finishInProgressScheduledFunctions();
    await flush(s.t);
    const message = await s.t.run((ctx) => ctx.db.get(messageId));
    expect(message).toMatchObject({ status: "sent" });
    expect(hl.sent).toHaveLength(1);
  });
});

describe("the ten-minute sync", () => {
  // P2-093. Before the repair: a sync that stopped part way (its five pages read) started the next one ten minutes
  // before where it stopped, so with more than five pages inside that overlap every sync re-read the same pages and
  // later messages a webhook missed were never read.
  it("a dense burst of messages doesn't stop the sync reaching later messages", async () => {
    const { s, hl } = await connected(QUIET);
    hl.pageSize = 10;
    const from = Date.now();
    for (let i = 0; i < 60; i += 1) hl.messages.push({ id: `HL-BULK-${i}`, kind: "sms", direction: "outgoing", body: `Spring special ${i}`, conversationId: "CV1", contactId: "CT1", occurredAt: from + MINUTE + i * 1000, from: LOCATION_NUMBER, to: CUSTOMER_PHONE, source: "bulk_actions" });
    // A client's text whose webhook never arrived.
    hl.messages.push({ id: "HL-LATE", kind: "sms", direction: "incoming", body: "Please call me about Friday.", conversationId: "CV1", contactId: "CT1", occurredAt: from + 30 * MINUTE, from: CUSTOMER_PHONE, to: LOCATION_NUMBER });
    await sweepAfter(s, 40 * MINUTE);
    for (let i = 0; i < 5; i += 1) await sweepAfter(s, 10 * MINUTE);
    expect((await connectionRows(s))[0].status).toBe("connected");
    expect(await hlMessage(s, "HL-LATE")).not.toBeNull();
  });
});

describe("writing into HighLevel", () => {
  const STAGES = { new: "S-new", qualifying: "S-qual", quoting: "S-quote" };
  async function ready(agents: Agent[] = ["sales", "dispatch", "quality"]) {
    const s = await qualitySetup();
    const hl = fakeHighLevel({ scopes: [...HL_SCOPES] });
    await connectAndActivate(s, { agents });
    const connectionId = (await s.t.run(async (ctx) => ctx.db.query("highlevelConnections").first()))!._id;
    await s.t.run(async (ctx) => {
      await ctx.db.insert("highlevelContacts", { companyId: s.companyId, connectionId, contactId: "CT1", phones: [], emails: [], state: "matched", customerId: s.place.customerId, method: "matched_address", updatedAt: Date.now() });
    });
    await s.as.mutation(api.highlevelMirror.refreshChoices, { companyId: s.companyId });
    await flush(s.t);
    return { s, hl, connectionId };
  }
  const run = async (s: Setup, connectionId: Id<"highlevelConnections">) => {
    await s.t.action(internal.highlevelMirror.run, { connectionId });
    await flush(s.t);
  };
  // Sales titles a deal with the client's name (lib/sales/intake.ts:121), so a returning client's deals share a title.
  const deal = (s: Setup, stage: "new" | "won") => s.t.run(async (ctx) => ctx.db.insert("salesOpportunities", { companyId: s.companyId, title: "Dana Whitfield", segment: "residential", customerId: s.place.customerId, stage, followUps: "on", estimateCents: 18000, createdAt: Date.now(), updatedAt: Date.now() }));

  // P3-076. Before the repair: a deal with no HighLevel copy yet adopted any opportunity of the contact with the same
  // name; a returning client's deals share the client's name, so the new deal reopened the won one.
  it("a client's second deal gets its own opportunity and leaves the won one closed", async () => {
    const { s, hl, connectionId } = await ready();
    await s.as.mutation(api.highlevel.saveSetup, { companyId: s.companyId, opportunities: true, appointments: false, history: "none", agents: ["sales", "dispatch", "quality"] });
    await s.as.mutation(api.highlevelMirror.saveWrites, { companyId: s.companyId, notes: false, tags: false, pipeline: { id: "PL1", stages: STAGES } });
    await flush(s.t);
    vi.setSystemTime(Date.now() + MINUTE);
    const first = await deal(s, "new");
    await run(s, connectionId);
    expect(hl.opportunities.get("opp-1")).toMatchObject({ status: "open" });
    vi.setSystemTime(Date.now() + DAY);
    await s.t.run(async (ctx) => ctx.db.patch(first, { stage: "won", updatedAt: Date.now() }));
    await run(s, connectionId);
    expect(hl.opportunities.get("opp-1")).toMatchObject({ status: "won" });
    vi.setSystemTime(Date.now() + 30 * DAY);
    await deal(s, "new");
    await run(s, connectionId);
    expect(hl.opportunities.get("opp-1")).toMatchObject({ status: "won" });
    expect(hl.opportunities.size).toBe(2);
  });
});

describe("erasure and uninstall", () => {
  // P2-094. Before the repair: erasing a customer left the messages read from HighLevel (her words, her number) and the
  // HighLevel contact linked to her record.
  it("erasing a customer blanks what was kept from HighLevel about her", async () => {
    const { s } = await connected(QUIET);
    await post(s, clientText("HL-IN1", "My gate code is 4417, please use the side door."));
    await flush(s.t);
    expect(await hlMessage(s, "HL-IN1")).toMatchObject({ customerId: s.place.customerId });
    await s.t.run(async (ctx) => {
      for (const job of await ctx.db.query("jobs").collect()) if (job.status === "scheduled" || job.status === "in_progress") await ctx.db.patch(job._id, { status: "completed" });
    });
    await s.as.mutation(api.dataRights.eraseCustomer, { companyId: s.companyId, customerId: s.place.customerId, confirm: "ERASE" });
    const kept = (await hlMessage(s, "HL-IN1"))!;
    expect(kept.body ?? "").not.toContain("4417");
    expect(kept.counterpart).not.toBe(CUSTOMER_PHONE);
    const contacts = await s.t.run(async (ctx) => ctx.db.query("highlevelContacts").collect());
    expect(contacts.filter((c) => c.phones.includes(CUSTOMER_PHONE) || c.customerId === s.place.customerId)).toEqual([]);
  });

  // P4-094. Before the repair: an uninstall in HighLevel stopped at "not a connected location" when the install was
  // still waiting for the Owner's confirmation, so its tokens stayed and it could still be confirmed.
  it("an uninstall in HighLevel drops a Marketplace install still waiting for confirmation", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    const back = await s.t.fetch("/oauth/highlevel/callback?code=the-code", { method: "GET" });
    await flush(s.t);
    expect(back.headers.get("location") ?? "").toContain("highlevel=confirm&claim=");
    const pending = () => s.t.run(async (ctx) => ctx.db.query("highlevelPendingInstalls").collect());
    expect(await pending()).toHaveLength(1);
    expect(await post(s, JSON.stringify({ type: "UNINSTALL", appId: "APP1", locationId: "LOC1", webhookId: "wh-u1" }))).toBe(200);
    await flush(s.t);
    expect(await pending()).toEqual([]);
  });
});
