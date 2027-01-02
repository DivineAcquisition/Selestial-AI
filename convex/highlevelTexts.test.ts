/**
 * @vitest-environment edge-runtime
 *
 * Texts through a company's HighLevel phone system (lib/highlevel/send.ts, lib/highlevel/ingest.ts), against the real
 * backend (convex-test) with a fake HighLevel (tests/highlevelHarness.ts). Mocked: nothing reaches HighLevel and no
 * real message is sent. The request and response shapes follow HighLevel's v2 specs as checked on December 3, 2026.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, signed, type FakeHighLevel } from "../tests/highlevelHarness";
import { CUSTOMER_PHONE, flush, qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { checkSend } from "./lib/messaging/policy";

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
const post = async (s: Setup, body: string) => (await s.t.fetch("/webhooks/highlevel", await signed(env.pair, body))).status;
const conversation = (s: Setup) => s.t.run(async (ctx) => ctx.db.query("smsConversations").withIndex("by_company_address", (q) => q.eq("companyId", s.companyId).eq("address", CUSTOMER_PHONE)).first());
const hlMessage = (s: Setup, messageId: string) => s.t.run(async (ctx) => (await ctx.db.query("highlevelMessages").collect()).find((m) => m.messageId === messageId) ?? null);
const message = (s: Setup, id: Id<"messages">) => s.t.run((ctx) => ctx.db.get(id));
const clientText = (id: string, body = "Can we move Thursday's clean to Friday?") => hlEvent({ messageId: id, body, from: CUSTOMER_PHONE, to: LOCATION_NUMBER, webhookId: `wh-${id}` });
const teamText = (id: string, fields: Record<string, unknown> = {}) => hlEvent({ type: "OutboundMessage", direction: "outbound", messageId: id, body: "I'll call you shortly.", from: LOCATION_NUMBER, to: CUSTOMER_PHONE, webhookId: `wh-${id}`, ...fields });
const agentAsks = (s: Setup, agent: "sales" | "customer-care" | "retention", category: "operational" | "marketing" = "marketing") => s.t.run((ctx) => checkSend(ctx, { companyId: s.companyId, channel: "sms", to: CUSTOMER_PHONE, category, origin: "agent", agent, now: Date.now() }));
const code = (result: unknown) => (result as { code?: string }).code;
/** Only Quality allowed: no agent answers on its own, so a test sees just the sends it makes. */
const QUIET = { agents: ["quality" as const] };

async function connected(setup: Parameters<typeof connectAndActivate>[1] = {}, scopes?: string[]): Promise<{ s: Setup; hl: FakeHighLevel }> {
  const s = await qualitySetup();
  const hl = fakeHighLevel(scopes ? { scopes } : {});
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

describe("Texts through HighLevel", () => {
  it("a client's HighLevel text opens a HighLevel conversation, goes through the same router, and Care answers there", async () => {
    const { s, hl } = await connected();
    expect(await post(s, clientText("HL-IN1"))).toBe(200);
    await flush(s.t);
    expect(await conversation(s)).toMatchObject({ provider: "highlevel", sender: LOCATION_NUMBER, highlevelContactId: "CT1", providerConversationId: "CV1", owner: { kind: "agents" } });
    expect(await hlMessage(s, "HL-IN1")).toMatchObject({ processing: "routed", customerId: s.place.customerId });
    const inbound = await s.t.run((ctx) => ctx.db.query("smsInbound").collect());
    expect(inbound).toHaveLength(1);
    expect(inbound[0]).toMatchObject({ provider: "highlevel", providerMessageId: "HL-IN1" });
    // Care, allowed here, answered the client in the same HighLevel conversation, recorded once and charged nothing.
    const sent = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.to === CUSTOMER_PHONE));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ purpose: "client_care_reply", provider: "highlevel", status: "sent" });
    expect(hl.sent).toHaveLength(1);
    expect(hl.sent[0].contactId).toBe("CT1");
    expect(await s.t.run((ctx) => ctx.db.query("messagingCharges").collect())).toHaveLength(0);
    // The same text again (a sync, a retried delivery) is handled once.
    await post(s, clientText("HL-IN1").replace("wh-HL-IN1", "wh-again"));
    await flush(s.t);
    expect(await s.t.run((ctx) => ctx.db.query("smsInbound").collect())).toHaveLength(1);
    expect(hl.sent).toHaveLength(1);
  });

  it("a reply goes once through HighLevel to the contact, is charged nothing, and its own echo pauses no one", async () => {
    const { s, hl } = await connected(QUIET);
    await post(s, clientText("HL-IN1"));
    await flush(s.t);
    const id = await replyFromInbox(s);
    expect(hl.sent).toEqual([{ contactId: "CT1", body: "Friday at 9 works. See you then!", messageId: "sent-1" }]);
    expect(await message(s, id)).toMatchObject({ provider: "highlevel", status: "sent", providerMessageId: "sent-1" });
    expect(await s.t.run((ctx) => ctx.db.query("messagingCharges").collect())).toHaveLength(0);
    expect(await hlMessage(s, "sent-1")).toMatchObject({ origin: "selestial", processing: "skipped", direction: "outgoing" });
    // HighLevel's notice for that same text: already Selestial's, recorded once.
    await s.as.mutation(api.smsConversations.returnToAgents, { companyId: s.companyId, conversationId: (await conversation(s))!._id });
    await post(s, teamText("sent-1", { source: "api" }));
    await flush(s.t);
    expect((await conversation(s))!.owner.kind).toBe("agents");
    expect((await s.t.run((ctx) => ctx.db.query("highlevelMessages").collect())).filter((m) => m.messageId === "sent-1")).toHaveLength(1);
  });

  it("a person replying in HighLevel pauses the agents; a workflow's text doesn't; an unknown sender does", async () => {
    const { s } = await connected();
    await post(s, clientText("HL-IN1"));
    await flush(s.t);
    await post(s, teamText("HL-W1", { source: "workflow" }));
    await flush(s.t);
    expect((await conversation(s))!.owner.kind).toBe("agents");
    expect(code(await agentAsks(s, "retention"))).not.toBe("conversation_owned");

    await post(s, teamText("HL-U1", { userId: "USER1", source: "app" }));
    await flush(s.t);
    expect(await conversation(s)).toMatchObject({ owner: { kind: "external" }, ownerReason: expect.stringContaining("HighLevel") });
    expect(code(await agentAsks(s, "retention"))).toBe("conversation_owned");

    // Handed back, then a sender HighLevel doesn't name: still treated as a person.
    await s.as.mutation(api.smsConversations.returnToAgents, { companyId: s.companyId, conversationId: (await conversation(s))!._id });
    await post(s, teamText("HL-X1"));
    await flush(s.t);
    expect((await conversation(s))!.owner.kind).toBe("external");
  });

  it("only agents the Owner allowed take the text or send through HighLevel; the rest becomes a person's task", async () => {
    const { s, hl } = await connected({ agents: ["quality"] });
    await post(s, clientText("HL-IN1"));
    await flush(s.t);
    const careRequests = await s.t.run((ctx) => ctx.db.query("careRequests").collect());
    expect(careRequests).toHaveLength(0);
    const tasks = await s.t.run((ctx) => ctx.db.query("tasks").collect());
    expect(tasks.some((task) => task.key === `inbound.reply:${CUSTOMER_PHONE}`)).toBe(true);
    const refused = await agentAsks(s, "customer-care");
    expect(refused).toMatchObject({ ok: false, code: "sender_not_ready" });
    expect((refused as { words: string }).words).toContain("isn't allowed to use HighLevel");
    expect(hl.sent).toHaveLength(0);
  });

  it("an install that didn't grant sending sends nothing and says to reinstall", async () => {
    const { s, hl } = await connected(QUIET, ["conversations.readonly", "conversations/message.readonly", "contacts.readonly", "locations.readonly"]);
    const [row] = await s.t.run((ctx) => ctx.db.query("highlevelConnections").collect());
    expect(row.capabilities.send).toBe("unavailable");
    await post(s, clientText("HL-IN1"));
    await flush(s.t);
    const id = await replyFromInbox(s);
    expect(await message(s, id)).toMatchObject({ status: "not_sent", problem: expect.stringContaining("install the app again") });
    expect(hl.sent).toHaveLength(0);
  });

  it("a send with no answer is never resent: it is settled from the HighLevel conversation", async () => {
    const { s, hl } = await connected(QUIET);
    await post(s, clientText("HL-IN1"));
    await flush(s.t);
    hl.sendAnswers.push("uncertain");
    const id = await replyFromInbox(s);
    expect(await message(s, id)).toMatchObject({ status: "unconfirmed" });
    expect(hl.sent).toHaveLength(1);
    // HighLevel shows one outgoing text around then that isn't anyone else's: that was this one.
    hl.conversation = [{ id: "sent-1", kind: "sms", direction: "outgoing", body: "Friday at 9 works. See you then!", occurredAt: Date.now(), conversationId: "CV1", contactId: "CT1", source: "api" }];
    await s.t.action(internal.highlevelSend.reconcile, { messageId: id });
    await flush(s.t);
    expect(await message(s, id)).toMatchObject({ status: "sent", providerMessageId: "sent-1" });
    expect(hl.sent).toHaveLength(1);
  });

  it("an unanswered send HighLevel has no record of is left not sent, for a person", async () => {
    const { s, hl } = await connected(QUIET);
    await post(s, clientText("HL-IN1"));
    await flush(s.t);
    hl.sendAnswers.push("uncertain");
    const id = await replyFromInbox(s);
    hl.conversation = [];
    for (let check = 0; check < 3; check += 1) await s.t.action(internal.highlevelSend.reconcile, { messageId: id, check });
    expect(await message(s, id)).toMatchObject({ status: "not_sent", problem: expect.stringContaining("Checked with HighLevel") });
    expect(hl.sent).toHaveLength(1);
  });

  it("HighLevel refusing Selestial's access while sending asks the Owner to reconnect", async () => {
    const { s, hl } = await connected(QUIET);
    await post(s, clientText("HL-IN1"));
    await flush(s.t);
    hl.sendAnswers.push("unauthorized");
    const id = await replyFromInbox(s);
    expect(await message(s, id)).toMatchObject({ status: "failed" });
    expect(hl.sent).toHaveLength(0);
    const [row] = await s.t.run((ctx) => ctx.db.query("highlevelConnections").collect());
    expect(row.status).toBe("reconnect_required");
  });

  it("a STOP through HighLevel stops texts, and Selestial sends no keyword reply of its own", async () => {
    const { s, hl } = await connected();
    await post(s, clientText("HL-STOP", "STOP"));
    await flush(s.t);
    const suppressions = await s.t.run((ctx) => ctx.db.query("suppressions").collect());
    expect(suppressions.some((row) => row.address === CUSTOMER_PHONE && row.reason === "stop_keyword")).toBe(true);
    const replies = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.to === CUSTOMER_PHONE));
    expect(replies).toHaveLength(0);
    expect(hl.sent).toHaveLength(0);
    expect(code(await agentAsks(s, "retention", "operational"))).toBe("suppressed");
  });

  it("history and contacts waiting for review never reach an agent; a person's decision releases recent texts", async () => {
    // Sales may not use HighLevel here: with it, a text from an unknown number is its new inquiry (highlevelGrant.test.ts).
    const { s } = await connected({ agents: ["customer-care"] });
    const stranger = "+15125550147";
    await post(s, hlEvent({ messageId: "HL-S1", contactId: "CT9", body: "Is someone still coming today?", from: stranger, to: LOCATION_NUMBER, webhookId: "wh-s1" }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-S1")).toMatchObject({ processing: "held_for_review" });
    expect(await s.t.run((ctx) => ctx.db.query("smsInbound").collect())).toHaveLength(0);
    const [contact] = await s.t.run(async (ctx) => (await ctx.db.query("highlevelContacts").collect()).filter((c) => c.contactId === "CT9"));
    await s.as.mutation(api.highlevelContacts.link, { companyId: s.companyId, contact: contact._id, customerId: s.place.customerId });
    await flush(s.t);
    expect(await hlMessage(s, "HL-S1")).toMatchObject({ processing: "routed", customerId: s.place.customerId });
    expect(await s.t.run((ctx) => ctx.db.query("smsInbound").collect())).toHaveLength(1);
  });
});
