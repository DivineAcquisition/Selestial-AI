/**
 * @vitest-environment edge-runtime
 *
 * Messages that wait, move or change hands between being written and going: what the team was told would happen is what
 * happens, and nobody is texted something that stopped being true.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { dispatchJob, HOUR, JOB_START, NOW } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { mockOutbox } from "./lib/messaging/provider";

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

