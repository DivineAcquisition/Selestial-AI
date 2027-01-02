/**
 * @vitest-environment edge-runtime
 *
 * Messages that wait, move or change hands between being written and going: what the team was told would happen is what
 * happens, and nobody is texted something that stopped being true.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { careSetup, TUESDAY_10, WEDNESDAY_10 } from "../tests/careHarness";
import { dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { dispatchJob, HOUR, JOB_START, NOW, type T } from "../tests/harness";
import { retentionSetup } from "../tests/retentionHarness";
import { agentSetup, flush as salesFlush } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { mockOutbox, resetMockProvider } from "./lib/messaging/provider";

vi.setConfig({ testTimeout: 30_000 });

const DAY = 24 * HOUR;
/** 10:00 in Chicago on the test day, inside sending hours. */
const MORNING = NOW + 4 * HOUR;
const DANA = "+15125550188";
const NEW_NUMBER = "+15125550199";

type S = Awaited<ReturnType<typeof setup>>;

let undo = () => {};
beforeEach(() => {
  undo = dispatchTestEnv();
  resetMockProvider();
  vi.setSystemTime(MORNING);
});
afterEach(() => undo());

/** Dana, with a number she agreed to texts about her visits on. */
async function client(s: S) {
  const customerId = s.place.customerId;
  await s.as.mutation(api.clients.saveContact, { companyId: s.companyId, customerId, name: "Dana Whitfield", phone: DANA, email: "dana@example.com", roles: ["primary"], propertyIds: [] });
  await agrees(s, customerId);
  return customerId;
}
const agrees = (s: S, customerId: Id<"customers">) => s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: customerId }, channel: "sms", category: "operational", status: "granted", source: "verbal", evidence: "Said yes on the phone." });
const text = (s: S, customerId: Id<"customers">, body: string, extra: Record<string, unknown> = {}) => s.as.mutation(api.clientConversations.send, { companyId: s.companyId, customerId, contactId: null, channel: "sms", to: DANA, body, ...extra });
const message = (s: S, id: Id<"messages">) => s.t.run((ctx) => ctx.db.get(id)) as Promise<Doc<"messages">>;
const sentTo = (phone: string) => mockOutbox.filter((row) => row.to === phone && row.result === "accepted").map((row) => row.body);
/** Runs whatever is due by then. */
async function until(s: S, at: number) {
  vi.advanceTimersByTime(Math.max(0, at - Date.now()));
  await flush(s.t);
}

describe("a message scheduled for later", () => {
  it.each([2, 5, 20])("goes on the day the person chose, %i days ahead", async (days) => {
    const s = await setup(["Lena"]);
    const customerId = await client(s);
    const sendAt = MORNING + days * DAY + HOUR;
    const planned = await text(s, customerId, "Checking in before your next clean.", { sendAt });
    await until(s, sendAt - 60_000);
    expect(sentTo(DANA)).toEqual([]);
    await until(s, sendAt + 1000);
    expect(await message(s, planned.messageId)).toMatchObject({ status: "delivered" });
    expect(sentTo(DANA)).toEqual(["Checking in before your next clean."]);
  });

  it("still closes unsent once it has waited too long past its own time", async () => {
    const s = await setup(["Lena"]);
    const customerId = await client(s);
    const sendAt = MORNING + 5 * DAY;
    const planned = await text(s, customerId, "See you this week.", { sendAt });
    await s.t.run((ctx) => ctx.db.patch(planned.messageId, { refusal: "sender_not_ready" }));
    vi.setSystemTime(sendAt + 4 * DAY);
    await s.t.action(internal.messaging.deliver, { messageId: planned.messageId });
    expect(await message(s, planned.messageId)).toMatchObject({ status: "not_sent", refusal: "too_late" });
  });
});

describe("texting paused by the owner", () => {
  it("sends what a person wrote during the pause as soon as it is resumed, as the pause says", async () => {
    const s = await setup(["Lena"]);
    const customerId = await client(s);
    await s.as.mutation(api.companies.pauseMessaging, { companyId: s.companyId });
    const written = await text(s, customerId, "We'll be there at 2.");
    expect(written).toMatchObject({ status: "held", words: expect.stringContaining("goes when texting is resumed") });
    vi.setSystemTime(MORNING + HOUR);
    expect(await s.as.mutation(api.companies.resumeMessaging, { companyId: s.companyId })).toMatchObject({ released: 1 });
    await flush(s.t);
    expect(sentTo(DANA)).toEqual(["We'll be there at 2."]);
  });
});

describe("telling a client their visit moved", () => {
  async function booked(s: S) {
    const customerId = await client(s);
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    mockOutbox.length = 0;
    const move = async (startsAt: number, notifyCustomer = true) => {
      const to = { startsAt, endsAt: startsAt + 2 * HOUR };
      const preview = await s.as.query(api.calendarMoves.previewVisit, { companyId: s.companyId, jobId, ...to });
      const moved = await s.as.mutation(api.calendarMoves.moveVisit, { companyId: s.companyId, jobId, ...to, version: preview.plan.version, notifyCustomer, quiet: [] });
      return moved.customerNotice;
    };
    return { customerId, jobId, move };
  }

  it("tells them the time it is at, however often it goes back and forth", async () => {
    const s = await setup(["Lena"]);
    const { move } = await booked(s);
    for (const at of [JOB_START + 2 * HOUR, JOB_START, JOB_START + 2 * HOUR]) {
      expect((await move(at)).status).toBe("queued");
      await flush(s.t);
    }
    const told = sentTo(DANA);
    expect(told).toHaveLength(3);
    // The last thing they were told is where the visit is.
    expect(told[2]).toContain("has moved from Tuesday, March 2, at 10 AM to Tuesday, March 2, at 12 PM.");
  });

  it("does not tell them an old time once the visit has moved again or was cancelled", async () => {
    const s = await setup(["Lena"]);
    const { move } = await booked(s);
    // The notice waits (here, for messaging funds) while the office moves the visit again.
    await move(JOB_START + 2 * HOUR);
    const waiting = (await s.t.run((ctx) => ctx.db.query("messages").collect())).find((row) => row.obligationId !== undefined)!;
    await s.t.run((ctx) => ctx.db.patch(waiting._id, { status: "failed" }));
    await flush(s.t);
    await s.t.run((ctx) => ctx.db.patch(waiting._id, { status: "held", holdReason: "messaging_balance", heldAt: Date.now() }));
    await move(JOB_START + 4 * HOUR);
    await flush(s.t);
    await s.t.mutation(internal.messagingBilling.releaseHeld, { companyId: s.companyId });
    await flush(s.t);
    expect(sentTo(DANA)).toHaveLength(1);
    // They never heard of 12 PM, so the one they do get speaks of the time they know.
    expect(sentTo(DANA)[0]).toContain("has moved from Tuesday, March 2, at 10 AM to Tuesday, March 2, at 2 PM.");
    expect(await message(s, waiting._id)).toMatchObject({ status: "not_sent", refusal: "overtaken" });
  });
});

describe("a customer's number changing while a text waits", () => {
  it("never texts the number that is no longer theirs, even once they agree to texts on the new one", async () => {
    vi.setSystemTime(NOW - 30 * 60_000); // 05:30 in Chicago: it waits for sending hours.
    const s = await setup(["Lena"]);
    const customerId = await client(s);
    const written = await text(s, customerId, "Lena will be there at 10. The key is under the mat, right?");
    expect(written.status).toBe("held");
    await s.as.mutation(api.customers.update, { companyId: s.companyId, customerId, phone: NEW_NUMBER });
    await agrees(s, customerId);
    await until(s, MORNING);
    expect(sentTo(DANA)).toEqual([]);
    expect(await message(s, written.messageId)).toMatchObject({ status: "not_sent", problem: expect.stringContaining("phone number changed") });
  });
});

describe("a text nobody knew the fate of, once the provider says", () => {
  /** The provider takes a text to this number and its answer is lost; asked again under the same key, it says so. */
  const LOST = "+15550100006";
  const reachable = async (s: { as: S["as"]; companyId: Id<"companies">; place: S["place"] }) => {
    await s.as.mutation(api.customers.update, { companyId: s.companyId, customerId: s.place.customerId, phone: LOST });
    await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel: "sms", category: "operational", status: "granted", source: "web_form", evidence: "Booking form." });
  };
  const unknown = async (t: T) => {
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await t.mutation(internal.messaging.sweepStuck, {});
    await flush(t);
  };
  const asked = async (t: T) => {
    await t.mutation(internal.operations.runCheck, { check: "uncertain_messages" });
    await flush(t);
    // Asked once more under its own key, and never a second text.
    expect(mockOutbox.filter((row) => row.to === LOST).map((row) => row.result)).toEqual(["accepted", "replayed"]);
  };

  it("Care's question waits on the client again, not on the Owner", async () => {
    const s = await careSetup();
    await reachable(s);
    await s.visit(TUESDAY_10);
    await s.visit(WEDNESDAY_10);
    await s.text("I need to cancel", LOST);
    await unknown(s.t);
    expect((await s.requests())[0]).toMatchObject({ status: "waiting_owner", blocker: expect.stringContaining("not known whether") });
    await asked(s.t);
    const [request] = await s.requests();
    expect(request).toMatchObject({ status: "waiting_customer", pending: { kind: "which_visit" } });
    expect(request.blocker).toBeUndefined();
  });

  it("Care's question the same way, when it is Quo that says it went, and a retry is offered when Quo says it never did", async () => {
    for (const went of [true, false]) {
      resetMockProvider();
      const s = await careSetup();
      await reachable(s);
      await s.visit(TUESDAY_10);
      await s.visit(WEDNESDAY_10);
      await s.text("I need to cancel", LOST);
      await unknown(s.t);
      const [sent] = await s.outbound();
      if (went) await s.t.mutation(internal.quoSend.settleReconciled, { messageId: sent._id, providerMessageId: "quo-1", delivered: true });
      else await s.t.mutation(internal.quoSend.notSent, { messageId: sent._id });
      const [request] = await s.requests();
      expect(request.status).toBe(went ? "waiting_customer" : "waiting_owner");
      if (!went) expect(request.blocker).toContain("it wasn't sent");
      expect((await s.steps()).at(-1)!.status).toBe(went ? "done" : "failed");
    }
  });

  it("Retention's question is checked with the provider at all, and its case waits on the customer again", async () => {
    const s = await retentionSetup();
    await s.trust();
    await reachable(s);
    await s.completed();
    await unknown(s.t);
    expect((await s.cases())[0]).toMatchObject({ status: "needs_attention", needs: expect.stringContaining("may not have reached") });
    await asked(s.t);
    expect((await s.cases())[0]).toMatchObject({ status: "waiting_on_customer" });
    expect((await s.cases())[0].needs).toBeUndefined();
    expect((await s.actions())[0]).toMatchObject({ status: "done" });
  });

  it("Sales waits on the customer again, with its reminder planned", async () => {
    const s = await agentSetup();
    await s.autonomous();
    await s.text(LOST, "Hi, do you clean homes? I need a quote");
    await salesFlush(s.t);
    const read = () => s.t.run(async (ctx) => ({ opportunity: (await ctx.db.query("salesOpportunities").collect())[0], action: (await ctx.db.query("salesActions").collect())[0], reminders: await ctx.db.query("salesFollowUps").collect() }));
    await unknown(s.t);
    let now = await read();
    expect(now.opportunity).toMatchObject({ nextBy: "owner", nextAction: expect.stringContaining("not known whether") });
    expect(now.reminders.map((row) => row.status)).toEqual(["stopped"]);
    await asked(s.t);
    now = await read();
    expect(now.action.status).toBe("sent");
    expect(now.opportunity).toMatchObject({ nextBy: "customer", nextAction: expect.stringContaining("a reminder is planned") });
    expect(now.reminders.map((row) => row.status)).toEqual(["scheduled"]);
  });
});
