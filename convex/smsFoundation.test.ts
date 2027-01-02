/**
 * @vitest-environment edge-runtime
 *
 * SMS foundation (docs/sms/00-architecture.md, phase 2): provider opt-out blocks, Telnyx's own keyword
 * answers, "YES" never undoing a STOP, delivery that the carrier never confirmed, the company's own
 * messaging profile, the emergency stop reaching every agent, and a check with the provider that would
 * no longer send the same text. All against the mock provider or a stubbed Telnyx; nothing is sent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { HOUR, loseJob, refusal } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { Actor } from "./lib/events";
import { fingerprint } from "./lib/messaging/fingerprint";
import { mockOutbox } from "./lib/messaging/provider";
import { messageState, refusalClassOf } from "./lib/messaging/lifecycle";
import { queueMessage } from "./lib/messaging/outbox";

const DISPATCH: Actor = { kind: "agent", agent: "dispatch" };
/** The mock refuses numbers ending 0007 as a provider opt-out block (Telnyx 40300). */
const BLOCKED = "+15550100007";
/** The mock accepts numbers ending 0004 and never reports delivery. */
const QUIET = "+15550100004";

type S = Awaited<ReturnType<typeof setup>>;

async function remind(s: S, key: string) {
  return s.t.run(async (ctx) => queueMessage(ctx, { companyId: s.companyId, purpose: "reminder", cleaner: (await ctx.db.get(s.cleaners.Lena))!, body: `Reminder ${key}.`, dedupeKey: key, actor: DISPATCH }));
}
const message = (s: S, id: Id<"messages">) => s.t.run(async (ctx) => (await ctx.db.get(id))!);
const suppressionsAt = (s: S, address: string) => s.t.run(async (ctx) => (await ctx.db.query("suppressions").collect()).filter((row) => row.companyId === s.companyId && row.address === address && row.liftedAt === undefined));
const replies = (s: S) => s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.purpose === "compliance_reply"));

describe("SMS foundation", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    undo();
    delete process.env.TELNYX_API_KEY;
  });

  it("records a provider opt-out block as a suppression that only the person can lift", async () => {
    const s = await setup(["Lena"], { Lena: BLOCKED });
    const first = await remind(s, "block-1");
    await flush(s.t);
    const row = await message(s, first._id);
    expect(row).toMatchObject({ status: "not_sent", refusal: "provider_block" });
    expect(messageState(row)).toMatchObject({ key: "suppressed", label: "Recipient opted out", refusalClass: "suppressed" });
    const stops = await suppressionsAt(s, BLOCKED);
    expect(stops).toEqual([expect.objectContaining({ reason: "provider_block", scope: "all" })]);
    // Nothing more is tried to that number: the policy refuses before the provider is asked.
    const second = await remind(s, "block-2");
    await flush(s.t);
    expect(await message(s, second._id)).toMatchObject({ status: "not_sent", refusal: "suppressed" });
    // The Owner can't lift it; only the person, by replying START.
    expect(await refusal(s.as.mutation(api.consent.lift, { companyId: s.companyId, suppressionId: stops[0]._id, note: "Asked us to" }))).toMatch(/Only the person can undo STOP/);
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: BLOCKED, body: "START", receivedAt: Date.now() });
    expect(await suppressionsAt(s, BLOCKED)).toHaveLength(0);
  });

  it("records a STOP that Telnyx already answered, without sending a second confirmation", async () => {
    const s = await setup(["Lena", "Rosa"]);
    // Telnyx answered this STOP itself (the profile's auto-response): Selestial records it and stays quiet.
    await s.t.mutation(internal.inbound.telnyx, { eventId: "in-1", to: s.smsNumber, from: s.phone.Lena, body: "STOP", receivedAt: Date.now(), autoresponseType: "stop" });
    await flush(s.t);
    expect(await suppressionsAt(s, s.phone.Lena)).toEqual([expect.objectContaining({ reason: "stop_keyword" })]);
    expect(await replies(s)).toHaveLength(0);
    // Without Telnyx's answer, Selestial confirms the STOP itself, once.
    await s.t.mutation(internal.inbound.telnyx, { eventId: "in-2", to: s.smsNumber, from: s.phone.Rosa, body: "STOP", receivedAt: Date.now() });
    await flush(s.t);
    expect(await replies(s)).toHaveLength(1);
  });

  // On a real backend 18 of 50 texts to one company at once were answered with an error, STOPs among them. Taking one in now
  // writes nothing that two texts share, and a STOP holds from that moment (convex/inbound.ts telnyxArrived).
  const arrive = (s: Awaited<ReturnType<typeof setup>>, eventId: string, from: string, body: string) => s.t.mutation(internal.inbound.telnyxArrived, { eventId, to: s.smsNumber, from, body, receivedAt: Date.now() });
  const waiting = (s: Awaited<ReturnType<typeof setup>>) => s.t.run(async (ctx) => (await ctx.db.query("providerReceipts").collect()).filter((row) => row.waiting).length);

  it("holds a STOP from the moment it is taken in, before the rest of the text is handled, and answers it once", async () => {
    const s = await setup(["Rosa"]);
    expect(await arrive(s, "a-1", s.phone.Rosa, "STOP")).toBe("taken");
    expect(await suppressionsAt(s, s.phone.Rosa)).toEqual([expect.objectContaining({ reason: "stop_keyword" })]);
    // Delivered again before the job ran, and after.
    expect(await arrive(s, "a-1", s.phone.Rosa, "STOP")).toBe("duplicate");
    await flush(s.t);
    expect(await arrive(s, "a-1", s.phone.Rosa, "STOP")).toBe("duplicate");
    await flush(s.t);
    expect(await waiting(s)).toBe(0);
    expect(await suppressionsAt(s, s.phone.Rosa)).toHaveLength(1);
    expect(await replies(s)).toHaveLength(1);
    // Someone the company doesn't know, asking in their own words.
    await arrive(s, "a-2", BLOCKED, "please stop texting me");
    expect(await suppressionsAt(s, BLOCKED)).toEqual([expect.objectContaining({ reason: "natural_language" })]);
  });

  it("a START handled before the STOP it answers still ends with texts on", async () => {
    const s = await setup(["Rosa"]);
    await arrive(s, "b-1", s.phone.Rosa, "STOP");
    await loseJob(s.t, "inbound:telnyxWaiting");
    vi.setSystemTime(Date.now() + 60_000);
    await arrive(s, "b-2", s.phone.Rosa, "START");
    await flush(s.t);
    expect(await suppressionsAt(s, s.phone.Rosa)).toHaveLength(0);
    vi.setSystemTime(Date.now() + 25 * 60_000);
    await s.t.mutation(internal.stuckWork.look, { pass: "texts" });
    await flush(s.t);
    expect(await waiting(s)).toBe(0);
    expect(await suppressionsAt(s, s.phone.Rosa)).toHaveLength(0);
  });

  it.each([[25, "soon"], [3 * 24 * 60, "days later"]] as const)("a text whose job was lost is found %i minutes on, kept, and put in front of a person", async (minutes, when) => {
    const s = await setup(["Rosa"]);
    await arrive(s, "c-1", s.phone.Rosa, "I can't find the key");
    await loseJob(s.t, "inbound:telnyxWaiting");
    vi.setSystemTime(Date.now() + minutes * 60_000);
    await s.t.mutation(internal.stuckWork.look, { pass: "texts" });
    await flush(s.t);
    expect(await waiting(s)).toBe(0);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("smsInbound").collect()).length)).toBe(1);
    expect((await s.tasks("needs_decision")).filter((task) => task.title === "Text from Rosa")).toHaveLength(1);
    // Days later no agent reads it as if it had just come.
    if (when === "days later") expect(await s.t.run(async (ctx) => (await ctx.db.query("rateLimits").collect()).filter((row) => row.key.startsWith("reply-read:")).length)).toBe(0);
  });

  // Found in review: the later STOP was matched to the first one, which the START then lifted, so texts ended on.
  it.each(["the START's job runs in turn", "the START's job is lost and found after it"])("a STOP sent after a START is their last word: %s", async (how) => {
    const s = await setup(["Rosa"]);
    const permission = () => s.t.run(async (ctx) => (await ctx.db.query("contactPermissions").collect()).filter((row) => row.recipient.id === s.cleaners.Rosa && row.channel === "sms").map((row) => row.status));
    const before = await permission();
    expect(before).toContain("granted");
    await arrive(s, "l-1", s.phone.Rosa, "STOP");
    await flush(s.t);
    vi.setSystemTime(Date.now() + 5_000);
    await arrive(s, "l-2", s.phone.Rosa, "START");
    if (how.includes("lost")) await loseJob(s.t, "inbound:telnyxWaiting");
    vi.setSystemTime(Date.now() + 5_000);
    await arrive(s, "l-3", s.phone.Rosa, "STOP");
    await flush(s.t);
    vi.setSystemTime(Date.now() + 25 * 60_000);
    await s.t.mutation(internal.stuckWork.look, { pass: "texts" });
    await flush(s.t);
    expect(await waiting(s)).toBe(0);
    expect(await suppressionsAt(s, s.phone.Rosa)).toHaveLength(1);
    expect(await permission()).not.toContain("granted");
    // The STOP was confirmed once, and nothing told them texts were back on.
    expect((await replies(s)).map((row) => row.body)).toEqual([expect.stringMatching(/no longer receive texts/)]);
    // A START after all of it is theirs again.
    await arrive(s, "l-4", s.phone.Rosa, "START");
    await flush(s.t);
    expect(await suppressionsAt(s, s.phone.Rosa)).toHaveLength(0);
    expect(await permission()).toEqual(before);
    // Sent in the same moment, the STOP wins.
    vi.setSystemTime(Date.now() + 60_000);
    await arrive(s, "l-5", s.phone.Rosa, "START");
    await arrive(s, "l-6", s.phone.Rosa, "STOP");
    await flush(s.t);
    expect(await suppressionsAt(s, s.phone.Rosa)).toHaveLength(1);
  });

  it("doesn't confirm a STOP long after it came: the stop held all along", async () => {
    const s = await setup(["Rosa"]);
    await arrive(s, "m-1", s.phone.Rosa, "STOP");
    await loseJob(s.t, "inbound:telnyxWaiting");
    vi.setSystemTime(Date.now() + 25 * 60_000);
    await s.t.mutation(internal.stuckWork.look, { pass: "texts" });
    await flush(s.t);
    expect(await waiting(s)).toBe(0);
    expect(await suppressionsAt(s, s.phone.Rosa)).toHaveLength(1);
    expect(await replies(s)).toHaveLength(0);
  });

  it("a text that can't be handled is tried a few times, then a person gets it, and it never hides newer ones", async () => {
    const s = await setup(["Rosa", "Lena"]);
    // Two counters where there is only ever one: handling this text fails every time.
    const key = `inbound-task:${s.companyId}:${s.phone.Rosa}`;
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 2; i += 1) await ctx.db.insert("rateLimits", { key, windowStart: Date.now(), count: 0 });
    });
    await arrive(s, "n-1", s.phone.Rosa, "The gate code changed to 4411");
    await flush(s.t).catch(() => undefined);
    expect(await waiting(s)).toBe(1);
    const sweeps = async (n: number) => {
      for (let i = 0; i < n; i += 1) {
        vi.setSystemTime(Date.now() + 10 * 60_000);
        await s.t.mutation(internal.stuckWork.look, { pass: "texts" });
        await flush(s.t).catch(() => undefined);
      }
    };
    await sweeps(3);
    expect(await waiting(s)).toBe(1);
    await sweeps(5);
    expect(await waiting(s)).toBe(0);
    const left = await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((task) => task.title === `Read a text from ${s.phone.Rosa}`));
    expect(left).toEqual([expect.objectContaining({ status: "needs_decision", companyId: s.companyId })]);
    expect(left[0].openQuestion).toContain("The gate code changed to 4411");
    // Several failures within the hour, which is what tells operations (lib/operations/detectors.ts, scheduled_functions).
    const failed = await s.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name === "inbound:telnyxWaiting" && job.state.kind === "failed").length);
    expect(failed).toBeGreaterThanOrEqual(3);
    expect(failed).toBeLessThanOrEqual(4);
  });

  it("never lifts a STOP on YES; only START or UNSTOP does", async () => {
    const s = await setup(["Lena"]);
    const text = (body: string) => s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: s.phone.Lena, body, receivedAt: Date.now() });
    await text("STOP");
    expect(await suppressionsAt(s, s.phone.Lena)).toHaveLength(1);
    expect(await text("YES")).toMatchObject({ kind: "ignored" });
    expect(await suppressionsAt(s, s.phone.Lena)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 1_000);
    expect(await text("UNSTOP")).toMatchObject({ kind: "start" });
    expect(await suppressionsAt(s, s.phone.Lena)).toHaveLength(0);
  });

  it("shows a text the carrier never confirmed as 'Delivery not confirmed', never delivered or failed", async () => {
    const s = await setup(["Lena"], { Lena: QUIET });
    const sent = await remind(s, "quiet-1");
    await flush(s.t);
    const before = await message(s, sent._id);
    expect(messageState(before)).toMatchObject({ key: "accepted", label: "Provider accepted" });
    const receipt = { provider: "mock", eventId: "fin-quiet", providerMessageId: before.providerMessageId!, outcome: "unconfirmed" as const };
    await s.t.mutation(internal.messaging.receipt, receipt);
    const after = await message(s, sent._id);
    expect(after.status).toBe("sent");
    expect(after.deliveryUnconfirmedAt).toBeDefined();
    expect(messageState(after)).toMatchObject({ key: "delivery_unknown", label: "Delivery not confirmed", tone: "warning", terminal: true });
    // The same report again changes nothing.
    expect(await s.t.mutation(internal.messaging.receipt, receipt)).toBe("duplicate");
  });

  it("sends each company's texts on its own Telnyx messaging profile", async () => {
    const s = await setup(["Lena"]);
    await s.t.run(async (ctx) => {
      const profile = (await ctx.db.query("complianceProfiles").collect()).find((row) => row.companyId === s.companyId)!;
      await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, messagingProfileId: "profile-alpha" } });
    });
    process.env.MESSAGING_PROVIDER = "telnyx";
    process.env.TELNYX_API_KEY = "KEY_test";
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ data: { id: `tx-${bodies.length}` } }), { status: 200 });
    });
    await remind(s, "profile-1");
    await flush(s.t);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ from: s.smsNumber, messaging_profile_id: "profile-alpha" });
  });

  it("pauses every agent, Quality included, with the emergency stop", async () => {
    const s = await setup(["Lena"]);
    await s.as.mutation(api.companies.pauseAll, { companyId: s.companyId });
    const paused = await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!.pausedAgents);
    expect([...paused].sort()).toEqual(["customer-care", "dispatch", "marketing", "prospector", "quality", "recruiter", "retention", "sales"]);
  });

  it("won't repeat a request to the provider when the text would now read differently", async () => {
    const s = await setup(["Lena"], { Lena: QUIET });
    const sent = await remind(s, "fp-1");
    await flush(s.t);
    const first = await message(s, sent._id);
    expect(first.sentFingerprint).toBe(fingerprint("Reminder fp-1."));
    // Unconfirmed and being checked with the provider, but its words changed since the first attempt.
    await s.t.run(async (ctx) => ctx.db.patch(sent._id, { status: "queued", body: "Reminder, reworded.", reconcile: { requestedAt: Date.now(), deadline: Date.now() + HOUR, by: "test" } }));
    await s.t.action(internal.messaging.deliver, { messageId: sent._id });
    const after = await message(s, sent._id);
    expect(after.status).toBe("unconfirmed");
    expect(after.problem).toMatch(/read differently/);
    expect(after.attempts).toBe(first.attempts);
  });
});

describe("SMS foundation: pause and throughput", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => {
    undo();
    delete process.env.SMS_COMPANY_PER_MINUTE;
    delete process.env.SMS_NUMBER_PER_MINUTE;
  });

  it("holds every message while the owner pauses texting, still answers STOP, and sends what waited on resume", async () => {
    const s = await setup(["Lena", "Rosa"]);
    await s.as.mutation(api.companies.pauseMessaging, { companyId: s.companyId, reason: "Checking our reminders" });
    const waiting = await remind(s, "paused-1");
    await flush(s.t);
    const held = await message(s, waiting._id);
    expect(held).toMatchObject({ status: "held", holdReason: "messaging_paused" });
    expect(messageState(held)).toMatchObject({ label: "Paused by the owner", refusalClass: "hold" });
    // A person's own STOP is still answered while paused.
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: s.phone.Rosa, body: "STOP", receivedAt: Date.now() });
    await flush(s.t);
    expect((await replies(s)).map((row) => row.status)).toEqual(["delivered"]);
    // Resuming sends exactly what waited, through the whole policy again.
    expect(await s.as.mutation(api.companies.resumeMessaging, { companyId: s.companyId })).toEqual({ changed: true, released: 1 });
    await flush(s.t);
    expect((await message(s, waiting._id)).status).toBe("delivered");
  });

  it("keeps one company within its share per minute, without refusing or charging anything twice", async () => {
    process.env.SMS_COMPANY_PER_MINUTE = "2";
    const s = await setup(["Lena"]);
    const ids: Id<"messages">[] = [];
    for (const key of ["rate-1", "rate-2", "rate-3"]) ids.push((await remind(s, key))._id);
    await flush(s.t);
    const statuses = async () => Promise.all(ids.map(async (id) => (await message(s, id)).status));
    expect((await statuses()).sort()).toEqual(["delivered", "delivered", "queued"]);
    vi.advanceTimersByTime(90_000);
    await flush(s.t);
    expect(await statuses()).toEqual(["delivered", "delivered", "delivered"]);
    // Each was sent once.
    expect(await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => ids.includes(row._id)).map((row) => row.attempts))).toEqual([1, 1, 1]);
  });

  it("never makes an answer to STOP wait behind the company's other texts", async () => {
    process.env.SMS_COMPANY_PER_MINUTE = "1";
    const s = await setup(["Lena", "Rosa"]);
    await remind(s, "fill-1");
    await remind(s, "fill-2");
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: s.phone.Rosa, body: "STOP", receivedAt: Date.now() });
    await flush(s.t);
    expect((await replies(s)).map((row) => row.status)).toEqual(["delivered"]);
  });
});

describe("Message lifecycle words", () => {
  const row = (fields: Partial<Doc<"messages">> & { status: Doc<"messages">["status"] }) => fields as Pick<Doc<"messages">, "status" | "refusal" | "holdReason" | "scheduledFor"> & { deliveryUnconfirmedAt?: number };
  const now = 1_000_000;

  it("never shows provider acceptance as delivery", () => {
    expect(messageState(row({ status: "sent" }), now).label).toBe("Provider accepted");
    expect(messageState(row({ status: "delivered" }), now).label).toBe("Delivered");
    expect(messageState(row({ status: "sent", deliveryUnconfirmedAt: now }), now).label).toBe("Delivery not confirmed");
    expect(messageState(row({ status: "unconfirmed" }), now).label).toBe("Not known whether it went");
  });

  it("names what a held message is waiting for", () => {
    expect(messageState(row({ status: "held", holdReason: "quiet_hours" }), now)).toMatchObject({ label: "Waiting until sending hours", refusalClass: "hold" });
    expect(messageState(row({ status: "held", refusal: "quiet_hours" }), now).label).toBe("Waiting until sending hours");
    expect(messageState(row({ status: "held", holdReason: "messaging_balance" }), now).label).toBe("Add funds to continue");
    expect(messageState(row({ status: "held", scheduledFor: now + 1 }), now).label).toBe("Scheduled");
    expect(messageState(row({ status: "queued", scheduledFor: now + 1 }), now).key).toBe("scheduled");
  });

  it("tells permanent suppression, cancellation, missing setup and provider failure apart", () => {
    expect(messageState(row({ status: "not_sent", refusal: "suppressed" }), now)).toMatchObject({ key: "suppressed", label: "Recipient opted out", refusalClass: "suppressed" });
    expect(messageState(row({ status: "not_sent", refusal: "follow_up_cancelled" }), now)).toMatchObject({ key: "canceled", refusalClass: "canceled" });
    expect(messageState(row({ status: "not_sent", refusal: "sender_not_ready" }), now)).toMatchObject({ label: "Not sent: setup needed", refusalClass: "setup" });
    expect(messageState(row({ status: "failed" }), now).refusalClass).toBe("provider");
    expect(messageState(row({ status: "not_sent" }), now).refusalClass).toBe("policy");
    expect(refusalClassOf("quiet_hours")).toBe("hold");
    expect(refusalClassOf("no_such_code")).toBeNull();
  });
});

describe("SMS foundation: sending hours on the recipient's clock", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("holds a customer text until 8 AM the customer's time, sends work texts to the company's cleaners, and answers someone who just wrote", async () => {
    const s = await setup(["Lena"]);
    const customer = "+15125550171";
    await s.t.run(async (ctx) => {
      await ctx.db.patch(s.place.customerId, { phone: customer });
      // The customer's home is in California: two hours behind the company's Chicago clock.
      const property = (await ctx.db.get(s.place.propertyId))!;
      await ctx.db.patch(s.place.propertyId, { address: { ...property.address, region: "CA" } });
    });
    await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel: "sms", category: "operational", status: "granted", source: "web_form", evidence: "Booking form." });
    // 9 AM in Chicago is 7 AM in California.
    vi.setSystemTime(Date.UTC(2027, 2, 1, 15, 0));
    const check = (to: string, recipient: { kind: "customer" | "cleaner"; id: string }) => s.as.query(api.consent.check, { companyId: s.companyId, channel: "sms", to, recipient: recipient as never, category: "operational", origin: "manual" });
    const held = await check(customer, { kind: "customer", id: s.place.customerId });
    expect(held).toMatchObject({ ok: false, code: "quiet_hours" });
    expect((held as { words: string }).words).toMatch(/It can go at 8:00 AM their time/);
    // A work text to the company's own cleaner isn't held by the floor.
    expect(await check(s.phone.Lena, { kind: "cleaner", id: s.cleaners.Lena })).toMatchObject({ ok: true });
    // Once the customer texts in, answering them isn't held.
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: customer, body: "Can you come earlier?", receivedAt: Date.now() });
    expect(await check(customer, { kind: "customer", id: s.place.customerId })).toMatchObject({ ok: true });
    // Two hours after the customer's 8 AM, everything goes.
    vi.setSystemTime(Date.UTC(2027, 2, 1, 18, 0));
    expect(await check(customer, { kind: "customer", id: s.place.customerId })).toMatchObject({ ok: true });
  });
});

describe("Inbox: replying in a conversation", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    // 10 AM in Chicago: inside sending hours.
    vi.setSystemTime(Date.UTC(2027, 2, 1, 16, 0));
  });
  afterEach(() => undo());

  it("sends through the policy, takes the conversation for the person, holds the client's too, and sends once per key", async () => {
    const s = await setup(["Lena"]);
    const customer = "+15125550172";
    await s.t.run(async (ctx) => ctx.db.patch(s.place.customerId, { phone: customer }));
    await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel: "sms", category: "operational", status: "granted", source: "web_form", evidence: "Booking form." });
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: customer, body: "Do you have Friday open?", receivedAt: Date.now() });
    const conversation = (await s.as.query(api.smsConversations.list, { companyId: s.companyId })).find((row) => row.address === customer)!;
    const reply = (body: string, clientKey: string) => s.as.mutation(api.smsConversations.reply, { companyId: s.companyId, conversationId: conversation.conversationId, body, clientKey });
    expect(await reply("Yes, Friday at 10 works.", "key-0000001")).toMatchObject({ status: "queued" });
    // The same click again sends nothing more.
    await reply("Yes, Friday at 10 works.", "key-0000001");
    await flush(s.t);
    expect(mockOutbox.filter((row) => row.to === customer && row.body === "Yes, Friday at 10 works.")).toHaveLength(1);
    const thread = await s.as.query(api.smsConversations.thread, { companyId: s.companyId, conversationId: conversation.conversationId });
    expect(thread!.owner.kind).toBe("member");
    expect((await s.t.run(async (ctx) => ctx.db.get(s.place.customerId)))!.conversationHeld).toBeDefined();
    // Handing it back releases the client's conversation too.
    await s.as.mutation(api.smsConversations.returnToAgents, { companyId: s.companyId, conversationId: conversation.conversationId });
    expect((await s.t.run(async (ctx) => ctx.db.get(s.place.customerId)))!.conversationHeld).toBeUndefined();
  });

  it("says why a reply can't go to a client with no recorded permission, and sends nothing", async () => {
    const s = await setup(["Lena"]);
    const client = "+15125550173";
    // A client on record who never agreed to texts.
    await s.t.run(async (ctx) => ctx.db.patch(s.place.customerId, { phone: client }));
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: client, body: "who is this", receivedAt: Date.now() });
    // They last wrote three weeks ago: a text now is no longer an answer to them.
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("smsConversations").collect()).find((c) => c.address === client)!;
      await ctx.db.patch(row._id, { lastInboundAt: Date.now() - 21 * 24 * 60 * 60_000 });
    });
    const conversation = (await s.as.query(api.smsConversations.list, { companyId: s.companyId })).find((row) => row.address === client)!;
    const sent = await s.as.mutation(api.smsConversations.reply, { companyId: s.companyId, conversationId: conversation.conversationId, body: "Hi!", clientKey: "key-0000002" });
    expect(sent).toMatchObject({ status: "not_sent", problem: expect.stringMatching(/no recorded permission/) });
    await flush(s.t);
    expect(mockOutbox.filter((row) => row.to === client && row.body === "Hi!")).toHaveLength(0);
    // They write again: answering them needs no permission on record.
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: client, body: "Hello?", receivedAt: Date.now() });
    const answer = await s.as.mutation(api.smsConversations.reply, { companyId: s.companyId, conversationId: conversation.conversationId, body: "Hi, it's us!", clientKey: "key-0000003" });
    expect(answer.problem ?? "").not.toMatch(/no recorded permission/);
  });
});

describe("Job offer links: a second tap", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("answers a second Accept with the same accepted job, and does nothing twice", async () => {
    const s = await setup(["Lena"]);
    const { offerToken, jobToken, jobId } = await accepted(s);
    const confirmations = async () => (await s.t.run(async (ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose === "assignment_confirmed").length;
    const before = await confirmations();
    const again = await s.t.mutation(api.links.acceptOffer, { token: offerToken });
    expect(again).toEqual({ status: "accepted", message: "You already accepted this job.", jobToken });
    await flush(s.t);
    expect(await confirmations()).toBe(before);
    expect((await s.job(jobId)).assignments.filter((row) => row.status === "accepted")).toHaveLength(1);
  });
});
