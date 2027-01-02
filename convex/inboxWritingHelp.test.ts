/**
 * @vitest-environment edge-runtime
 *
 * What the Inbox's writing help is told was said. It answers about a real customer, so it reads only what went out and what
 * came in: a reply that waits, failed or may not have gone is no promise, and a text in the company's HighLevel counts like
 * one in Selestial, from a sub-account that is still connected and for this customer alone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, signed } from "../tests/highlevelHarness";
import { company } from "../tests/harness";
import { CUSTOMER_PHONE, DAY, flush, HOUR, qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { mockWriter } from "./lib/inbox/assist";

const NUMBER = "+15125550199";
const GATE = "Please use the side gate.";
const LATEST = "When are you coming?";
const PROMISE = "We may arrive at 4.";

let undo: () => void;
let env: Awaited<ReturnType<typeof highLevelEnv>>;
beforeEach(async () => {
  undo = dispatchTestEnv();
  env = await highLevelEnv();
  vi.stubEnv("INBOX_AI_MODEL", "mock");
  mockWriter.seen.length = 0;
  mockWriter.answer = () => ({ ok: true, text: "A customer asked about arrival." });
});
afterEach(() => {
  mockWriter.seen.length = 0;
  mockWriter.answer = null;
  vi.unstubAllEnvs();
  env.undo();
  undo();
});

/** A customer whose earlier text came over with HighLevel's 30 days, and who has just texted again. */
async function conversation() {
  const s = await qualitySetup();
  const hl = fakeHighLevel();
  hl.messages.push({ id: "prior", kind: "sms", direction: "incoming", body: GATE, contactId: "CT1", occurredAt: Date.now() - DAY, from: CUSTOMER_PHONE, to: NUMBER });
  await connectAndActivate(s, { history: "30_days", agents: ["quality"] });
  const body = hlEvent({ messageId: "latest", body: LATEST, from: CUSTOMER_PHONE, to: NUMBER, webhookId: "wh-live" });
  expect((await s.t.fetch("/webhooks/highlevel", await signed(env.pair, body))).status).toBe(200);
  await flush(s.t);
  const row = await s.t.run((ctx) => ctx.db.query("smsConversations").withIndex("by_company_address", (q) => q.eq("companyId", s.companyId).eq("address", CUSTOMER_PHONE)).first());
  const args = { companyId: s.companyId, conversationId: row!._id };
  return {
    ...s,
    hl,
    args,
    thread: async () => (await s.as.query(api.inbox.thread, args))!,
    /** Asks for a summary and returns what the writer was given. */
    told: async () => {
      await s.as.mutation(api.inbox.assist, { ...args, kind: "summary" });
      await flush(s.t);
      return mockWriter.seen.at(-1)!.lines;
    },
    connection: (fields: Partial<Doc<"highlevelConnections">>) => s.t.run(async (ctx) => ctx.db.patch((await ctx.db.query("highlevelConnections").first())!._id, fields)),
    relayed: (fields: Partial<Doc<"highlevelMessages">>) =>
      s.t.run(async (ctx) => {
        const { _id, _creationTime, ...base } = (await ctx.db.query("highlevelMessages").collect()).find((m) => m.messageId === "prior")!;
        void _id;
        void _creationTime;
        await ctx.db.insert("highlevelMessages", { ...base, ...fields });
      }),
  };
}

describe("a reply that didn't go is not something the customer was told", () => {
  it("counts once the carrier has it, and in no other state", async () => {
    const c = await conversation();
    const { messageId } = await c.as.mutation(api.smsConversations.reply, { ...c.args, body: PROMISE, clientKey: "a-test-reply-001" });
    await flush(c.t);
    const heard: Record<string, boolean> = {};
    for (const status of ["held", "queued", "sending", "unconfirmed", "failed", "not_sent", "sent", "delivered"] as const) {
      await c.t.run((ctx) => ctx.db.patch(messageId, { status }));
      heard[status] = (await c.told()).some((line) => line.text === PROMISE);
    }
    expect(heard).toEqual({ held: false, queued: false, sending: false, unconfirmed: false, failed: false, not_sent: false, sent: true, delivered: true });
  });
});

describe("what the writer is told besides what was said", () => {
  it("has a reply that is still waiting, apart and with the reason, until it goes", async () => {
    const c = await conversation();
    const { messageId } = await c.as.mutation(api.smsConversations.reply, { ...c.args, body: PROMISE, clientKey: "a-test-reply-002" });
    await flush(c.t);
    await c.t.run((ctx) => ctx.db.patch(messageId, { status: "held", problem: "Quiet hours" }));
    await c.told();
    expect(mockWriter.seen.at(-1)!.unsaid).toEqual([{ text: PROMISE, why: expect.any(String) }]);
    await c.t.run((ctx) => ctx.db.patch(messageId, { status: "sent", sentAt: Date.now() }));
    expect((await c.told()).filter((line) => line.text === PROMISE)).toHaveLength(1);
    expect(mockWriter.seen.at(-1)!.unsaid).toEqual([]);
  });

  it("never has a door, gate or alarm code in it", async () => {
    const c = await conversation();
    const body = hlEvent({ messageId: "code", body: "The gate code is 4471#.", from: CUSTOMER_PHONE, to: NUMBER, webhookId: "wh-code" });
    expect((await c.t.fetch("/webhooks/highlevel", await signed(env.pair, body))).status).toBe(200);
    await flush(c.t);
    expect((await c.told()).map((line) => line.text)).toContain("The gate code is [withheld].");
  });

  it("is nothing at all once the company's account is suspended, and the request ends uncharged", async () => {
    const c = await conversation();
    const assistId = await c.as.mutation(api.inbox.assist, { ...c.args, kind: "summary" });
    await c.t.run((ctx) => ctx.db.patch(c.companyId, { suspendedAt: Date.now() }));
    await flush(c.t);
    expect(mockWriter.seen).toEqual([]);
    const row = (await c.t.run((ctx) => ctx.db.get(assistId)))!;
    expect(row.state).toBe("failed");
    expect(await c.t.run((ctx) => ctx.db.get(row.executionId!))).toMatchObject({ state: "failed" });
  });
});

describe("what was said through HighLevel", () => {
  it("is read once, in the order it was said, and asking sends nothing to anyone", async () => {
    const c = await conversation();
    expect(await c.told()).toEqual([{ from: "customer", text: GATE }, { from: "customer", text: LATEST }]);
    expect((await c.thread()).assistSkips).toBe(false);
    expect(c.hl.sent).toEqual([]);
  });

  it("has the team's own texts and calls in it, on the right side", async () => {
    const c = await conversation();
    await c.relayed({ messageId: "team", direction: "outgoing", origin: "highlevel_user", body: "Noted, side gate it is.", occurredAt: Date.now() - 20 * HOUR });
    expect(await c.told()).toEqual([{ from: "customer", text: GATE }, { from: "us", text: "Noted, side gate it is." }, { from: "customer", text: LATEST }]);
  });

  it("is read once when the sub-account was connected a second time and its history came over again", async () => {
    const c = await conversation();
    await c.relayed({});
    expect((await c.told()).filter((line) => line.text === GATE)).toHaveLength(1);
    expect((await c.thread()).items.filter((item) => item.kind === "text" && item.body === GATE)).toHaveLength(1);
  });

  it.each(["disconnected", "reconnect_required"] as const)("is left out once the sub-account is %s, and the menu says so before anyone asks", async (status) => {
    const c = await conversation();
    await c.connection({ status });
    expect(await c.told()).toEqual([{ from: "customer", text: LATEST }]);
    const thread = await c.thread();
    expect(thread.assistSkips).toBe(true);
    expect(thread.items.some((item) => item.kind === "text" && item.body === GATE)).toBe(true);
  });

  it("is left out when it is another HighLevel contact's who has the same number", async () => {
    const c = await conversation();
    await c.t.run((ctx) => ctx.db.patch(c.args.conversationId, { highlevelContactId: "CT1" }));
    await c.relayed({ messageId: "someone-else", contactId: "CT2", body: "The key is under the mat.", occurredAt: Date.now() - 2 * HOUR });
    expect((await c.told()).some((line) => line.text.includes("mat"))).toBe(false);
    expect((await c.thread()).assistSkips).toBe(true);
  });

  it("is never another company's, nor another phone's", async () => {
    const c = await conversation();
    const other = await company(c.t, "other-owner", "Other Cleaning");
    await c.relayed({ messageId: "theirs", companyId: other.companyId, body: "Another company's customer.", occurredAt: Date.now() - 2 * HOUR });
    await c.relayed({ messageId: "elsewhere", counterpart: "+15125550777", body: "Another phone.", occurredAt: Date.now() - 2 * HOUR });
    expect(await c.told()).toEqual([{ from: "customer", text: GATE }, { from: "customer", text: LATEST }]);
  });
});

it("writing help that was closed is not overwritten or charged by an answer that comes late", async () => {
  const c = await conversation();
  const assistId = await c.as.mutation(api.inbox.assist, { ...c.args, kind: "suggest" });
  await c.t.mutation(internal.inbox.finishAssist, { assistId, charged: false, outcome: { ok: false, why: "This stopped part way, and nothing was charged. Ask again." } });
  await c.t.mutation(internal.inbox.finishAssist, { assistId, charged: true, outcome: { ok: true, text: "Too late." } });
  const row = (await c.t.run((ctx) => ctx.db.get(assistId)))!;
  expect(row).toMatchObject({ state: "failed" });
  expect(row.text).toBeUndefined();
  expect(await c.t.run((ctx) => ctx.db.get(row.executionId!))).not.toMatchObject({ charged: 1 });
  await flush(c.t);
});
