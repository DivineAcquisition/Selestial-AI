/**
 * @vitest-environment edge-runtime
 *
 * Appointment texts about a booked Selestial sales call (convex/demoTexts.ts, lib/demo/sequence/inbound.ts), against a
 * stand-in for Telnyx: its account, its send API and its signed webhook. Nothing here reaches Telnyx, and every number
 * is one reserved for fiction.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bookings, cal, calBooking, chains, DAY, DEMO_NUMBER, DEMO_PROFILE, flush, FORM_SECRET, HOUR, JORDAN, JORDAN_MOBILE, mailTo, MINUTE, on, openTasks, sequenceEnv, stepOf, subjects, until, wait, type Staff } from "../tests/demoSequenceHarness";
import { company, readyMessaging, refusal, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { SMS_WORDING } from "./lib/demo/sequence/copy";
import { checkNumber } from "./lib/demo/sequence/telnyxNumber";

const CALL = Date.UTC(2027, 2, 4, 19, 0); // Thursday 2:00 PM in New York.
const LONG = 60_000;
// The first test in a file also loads the whole backend, which takes longer than the usual five seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });
const HOOK = "https://deployment.convex.site.test/webhooks/telnyx";

const b64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
type Sent = { to: string; from: string; text: string; messaging_profile_id?: string; key: string };

/** Telnyx, as these texts see it. Each field is something that can be wrong with the number. */
function fakeTelnyx() {
  const state = {
    number: { status: "active", messaging_profile_id: DEMO_PROFILE, messaging_campaign_id: "camp-1", phone_number_type: "local" } as Record<string, unknown> | null,
    profile: { enabled: true, webhook_url: HOOK as string | null },
    assignment: "ASSIGNED",
    campaign: "MNO_PROVISIONED",
    tollFree: "Verified",
    /** What the next sends answer: accepted, a refusal, an outage, or no answer at all. */
    send: "ok" as "ok" | "refused" | "down" | "silent" | "no_id",
    sent: [] as Sent[],
    writes: 0,
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const seen = new Map<string, string>();
  const fetcher = async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/v2", "");
    if (init?.method === "POST" && path === "/messages") {
      const body = JSON.parse(String(init.body)) as Omit<Sent, "key">;
      const key = (init.headers as Record<string, string>)["idempotency-key"];
      if (state.send === "refused") return json({ errors: [{ code: "40310", title: "Invalid 'to' address" }] }, 400);
      if (state.send === "down") return json({}, 503);
      if (seen.has(key)) return new Response(JSON.stringify({ data: { id: seen.get(key), to: [{ status: "queued" }], parts: 1 } }), { status: 200, headers: { "idempotent-replayed": "true" } });
      state.sent.push({ ...body, key });
      seen.set(key, `tx-${state.sent.length}`);
      if (state.send === "silent") throw new Error("connection lost");
      if (state.send === "no_id") return json({ data: {} });
      return json({ data: { id: `tx-${state.sent.length}`, to: [{ status: "queued" }], parts: 1 } });
    }
    if (init?.method && init.method !== "GET") state.writes += 1;
    if (path === "/phone_numbers") return json({ data: state.number ? [{ phone_number: url.searchParams.get("filter[phone_number]"), ...state.number }] : [] });
    if (path === `/messaging_profiles/${DEMO_PROFILE}`) return json({ data: { id: DEMO_PROFILE, name: "Sales calls", v1_secret: "never-read", ...state.profile } });
    if (path.startsWith("/10dlc/phone_number_campaigns/")) return json({ phoneNumber: DEMO_NUMBER, assignmentStatus: state.assignment });
    if (path.startsWith("/10dlc/campaign/")) return json({ campaignId: "camp-1", campaignStatus: state.campaign });
    if (path.startsWith("/messaging_tollfree/")) return json({ records: [{ phoneNumbers: [{ phoneNumber: url.searchParams.get("phone_number") }], verificationStatus: state.tollFree }], total_records: 1 });
    throw new Error(`fake Telnyx has no ${init?.method ?? "GET"} ${path}`);
  };
  return Object.assign(state, { fetch: fetcher as unknown as typeof fetch });
}

describe("appointment texts", () => {
  let undo = () => {};
  let telnyx = fakeTelnyx();
  let sign: (timestamp: string, body: string) => Promise<string> = async () => "";
  beforeEach(async () => {
    undo = sequenceEnv();
    telnyx = fakeTelnyx();
    vi.stubGlobal("fetch", telnyx.fetch);
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    sign = async (timestamp, body) => b64(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(`${timestamp}|${body}`)));
    Object.assign(process.env, { MESSAGING_PROVIDER: "telnyx", TELNYX_API_KEY: "KEY_test", TELNYX_PUBLIC_KEY: b64(await crypto.subtle.exportKey("raw", pair.publicKey)), TELNYX_WEBHOOK_URL: HOOK, DEMO_SMS_FROM: DEMO_NUMBER, DEMO_SMS_PROFILE_ID: DEMO_PROFILE });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.TELNYX_API_KEY;
    delete process.env.TELNYX_WEBHOOK_URL;
    undo();
  });

  let events = 0;
  async function webhook(t: T, type: string, payload: Record<string, unknown>, options: { id?: string; signed?: boolean } = {}) {
    events += 1;
    const body = JSON.stringify({ data: { id: options.id ?? `ev-${events}`, event_type: type, record_type: "event", occurred_at: new Date().toISOString(), payload } });
    const ts = String(Math.floor(Date.now() / 1000));
    const response = await t.fetch("/webhooks/telnyx", { method: "POST", headers: options.signed === false ? {} : { "telnyx-signature-ed25519": await sign(ts, body), "telnyx-timestamp": ts }, body });
    await flush(t);
    return response.status;
  }
  const texted = (t: T, text: string, extra: Record<string, unknown> = {}, options: { id?: string; signed?: boolean } = {}) => webhook(t, "message.received", { id: `in-${events}`, from: { phone_number: JORDAN_MOBILE }, to: [{ phone_number: DEMO_NUMBER, status: "webhook_delivered" }], text, messaging_profile_id: DEMO_PROFILE, ...extra }, options);
  const report = (t: T, id: string, status: string, options: { id?: string; signed?: boolean } = {}) => webhook(t, "message.finalized", { id, to: [{ phone_number: JORDAN_MOBILE, status }], errors: status === "delivered" ? [] : [{ code: "40002" }] }, options);

  /** Everything staff do to turn the 15-minute text on. */
  async function textsOn(as: Staff, t: T, extra: Partial<{ confirmation: boolean; changes: boolean; linksAllowed: boolean }> = {}) {
    await as.mutation(api.demoTexts.checkTelnyx, {});
    await flush(t);
    await as.mutation(api.demoTexts.confirmUseCase, { confirmed: true });
    await as.mutation(api.demoFollowUp.save, { sms: { join: true, confirmation: false, changes: false, linksAllowed: true, inviteVerified: true, monthlyTexts: 200, ...extra } });
  }
  async function pageKey(t: T, uid: string) {
    const made = await t.mutation(api.demoBookings.confirm, { secret: FORM_SECRET, uid, visitorKey: "visitor-1" });
    if (made.status !== "ok") throw new Error(made.status);
    return made.key;
  }
  const choose = (t: T, key: string, agreed: boolean, phone?: string) => t.mutation(api.demoTexts.choose, { secret: FORM_SECRET, key, agreed, visitorKey: "visitor-1", ...(phone ? { phone } : {}) });
  /** A booking whose owner ticked the box, with texts on. */
  async function ready(uid = "bk_text_1", at = CALL, extra: Parameters<typeof textsOn>[2] = {}) {
    const { t, as } = await on();
    await textsOn(as, t, extra);
    await cal(t, "BOOKING_CREATED", calBooking(uid, at));
    const key = await pageKey(t, uid);
    expect(await choose(t, key, true, "(555) 555-0142")).toEqual({ status: "on" });
    return { t, as, key };
  }

  describe("permission", () => {
    it("reads the live form's phone number as no permission at all: the reminder goes by email", async () => {
      const { t, as } = await on();
      await textsOn(as, t);
      await cal(t, "BOOKING_CREATED", calBooking("bk_nobox", CALL));
      await until(t, CALL);
      expect(telnyx.sent).toEqual([]);
      expect(subjects().at(-1)).toBe("Your meeting link for 2:00 PM EST");
      expect(await stepOf(t, "join")).toMatchObject({ channel: "email", reason: "By email: They haven’t agreed to texts for this number" });
    }, LONG);

    it("takes a ticked box on the form, once one is set up there, and never an unticked one", async () => {
      process.env.DEMO_CAL_FIELDS = JSON.stringify({ smsOptIn: ["appointment-texts"] });
      const { t, as } = await on();
      await textsOn(as, t);
      const box = (value: unknown) => ({ more: { "appointment-texts": { label: "Appointment texts", value } } });
      await cal(t, "BOOKING_CREATED", calBooking("bk_box_yes", CALL, { answers: box(true) }));
      await cal(t, "BOOKING_CREATED", calBooking("bk_box_no", CALL + DAY, { answers: box(false), who: { email: "casey@example.invalid" } }));
      await cal(t, "BOOKING_CREATED", calBooking("bk_box_words", CALL + DAY, { answers: box("I agree"), who: { email: "riley@example.invalid" } }));
      const consents = await t.run((ctx) => ctx.db.query("demoSmsConsents").collect());
      expect(consents.map((row) => [row.bookingUid, row.source, row.phone, row.wording])).toEqual([["bk_box_yes", "cal_form", JORDAN_MOBILE, SMS_WORDING]]);
    });

    it("records exactly what was agreed to on the page, and takes only the number on the booking", async () => {
      const { t, as } = await on();
      await textsOn(as, t);
      await cal(t, "BOOKING_CREATED", calBooking("bk_page", CALL));
      const key = await pageKey(t, "bk_page");
      const page = (await t.query(api.demoBookings.view, { key })) as { texts: unknown };
      expect(page.texts).toEqual({ agreed: false, wording: SMS_WORDING });
      expect(JSON.stringify(page)).not.toMatch(/0142/);
      expect(await choose(t, key, true, "+1 555 555 0177")).toEqual({ status: "different_number" });
      expect(await choose(t, key, true, "+1 555 555 0142")).toEqual({ status: "on" });
      expect(((await t.query(api.demoBookings.view, { key })) as { texts: unknown }).texts).toEqual({ agreed: true, wording: SMS_WORDING });
      const [consent] = await t.run((ctx) => ctx.db.query("demoSmsConsents").collect());
      expect(consent).toMatchObject({ email: JORDAN.email, phone: JORDAN_MOBILE, source: "confirmation_page", wording: SMS_WORDING, wordingVersion: expect.any(String), at: expect.any(Number) });
      expect(await choose(t, key, false)).toEqual({ status: "off" });
      await until(t, CALL);
      expect(telnyx.sent).toEqual([]);
    }, LONG);

    it("can't be used to find out the number on a booking", async () => {
      const { t, as } = await on();
      await textsOn(as, t);
      await cal(t, "BOOKING_CREATED", calBooking("bk_guess", CALL));
      const key = await pageKey(t, "bk_guess");
      const answers = [];
      for (let i = 0; i < 12; i += 1) answers.push((await t.mutation(api.demoTexts.choose, { secret: FORM_SECRET, key, agreed: true, phone: `+1555555${1000 + i}`, visitorKey: `visitor-${i}` })).status);
      expect(answers.slice(-2)).toEqual(["limited", "limited"]);
    });

    it("needs a new yes when the booking's number changes", async () => {
      const { t } = await ready("bk_changed");
      await cal(t, "BOOKING_RESCHEDULED", calBooking("bk_changed_2", CALL + DAY, { answers: { phone: "+15555550177" }, extra: { rescheduleUid: "bk_changed" } }));
      await until(t, CALL + DAY);
      expect(telnyx.sent).toEqual([]);
      expect(subjects().at(-1)).toBe("Your meeting link for 2:00 PM EST");
    }, LONG);

    it("offers nothing on the page while texts aren't ready", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_noffer", CALL));
      const key = await pageKey(t, "bk_noffer");
      expect(((await t.query(api.demoBookings.view, { key })) as { texts: unknown }).texts).toBeNull();
      expect(await choose(t, key, true, JORDAN_MOBILE)).toEqual({ status: "invalid" });
    });
  });

  describe("what must be true first", () => {
    it("stays off until every item passes, and says which one doesn't", async () => {
      const { t, as } = await on();
      const sms = { join: true, confirmation: false, changes: false, linksAllowed: true, inviteVerified: true, monthlyTexts: 200 };
      expect(await refusal(as.mutation(api.demoFollowUp.save, { sms }))).toContain("Telnyx hasn’t been read for this number");
      telnyx.campaign = "TCR_PENDING";
      await as.mutation(api.demoTexts.checkTelnyx, {});
      await flush(t);
      expect(await refusal(as.mutation(api.demoFollowUp.save, { sms }))).toContain("Its 10DLC campaign is TCR_PENDING");
      telnyx.campaign = "MNO_PROVISIONED";
      await as.mutation(api.demoTexts.checkTelnyx, {});
      await flush(t);
      expect(await refusal(as.mutation(api.demoFollowUp.save, { sms }))).toContain("Nobody has confirmed that the registered use case");
      await as.mutation(api.demoTexts.confirmUseCase, { confirmed: true });
      await as.mutation(api.demoFollowUp.save, { sms });
      expect((await as.query(api.demoFollowUp.overview, {}))!.texting.ready).toBe(true);
      // Reading the account never changes it.
      expect(telnyx.writes).toBe(0);
    });

    it.each([
      ["another profile", () => (telnyx.number!.messaging_profile_id = "other"), "profile_match"],
      ["a number that isn't there", () => (telnyx.number = null), "account"],
      ["a number not active yet", () => (telnyx.number!.status = "purchase_pending"), "account"],
      ["callbacks that go elsewhere", () => (telnyx.profile.webhook_url = "https://elsewhere.example.invalid/hook"), "callbacks"],
      ["a profile that is off", () => (telnyx.profile.enabled = false), "profile"],
      ["an unfinished assignment", () => (telnyx.assignment = "PENDING_ASSIGNMENT"), "assignment"],
      ["no campaign", () => (telnyx.number!.messaging_campaign_id = null), "registration"],
      ["toll-free verification in progress", () => ((telnyx.number!.phone_number_type = "toll_free"), (telnyx.tollFree = "In Progress")), "registration"],
    ])("refuses %s", async (_name, breakIt, id) => {
      breakIt();
      const items = await checkNumber(telnyx.fetch, { from: DEMO_NUMBER, profileId: DEMO_PROFILE, webhookUrl: HOOK });
      expect(items.find((item) => !item.ok)).toMatchObject({ id });
      expect(JSON.stringify(items)).not.toMatch(/never-read|5550199/);
    });

    it("refuses the sign-in code sender and a cleaning company's number, whatever Telnyx says", async () => {
      const { t, as } = await on();
      const failing = async () => (await as.query(api.demoFollowUp.overview, {}))!.texting.items.filter((item) => !item.ok).map((item) => item.id);
      const owner = await company(t, "owner-tenant", "Tenant Cleaning");
      await readyMessaging(t, owner.companyId);
      await t.run(async (ctx) => {
        const profile = (await ctx.db.query("complianceProfiles").collect()).find((row) => row.messaging?.smsNumber)!;
        process.env.DEMO_SMS_FROM = profile.messaging!.smsNumber!;
      });
      expect(await failing()).toContain("not_tenant");
      process.env.DEMO_SMS_FROM = "+15555550188";
      process.env.PLATFORM_SMS_CODES_FROM = "+15555550188";
      process.env.PLATFORM_SMS_CODES_PROFILE_ID = "codes";
      const codes = await failing();
      delete process.env.PLATFORM_SMS_CODES_FROM;
      delete process.env.PLATFORM_SMS_CODES_PROFILE_ID;
      expect(codes).toContain("not_codes");
    });

    it("goes back to email if the number's check goes out of date before the reminder", async () => {
      const { t } = await ready("bk_stale", CALL);
      await t.run(async (ctx) => {
        const row = (await ctx.db.query("demoSequenceSettings").first())!;
        await ctx.db.patch(row._id, { sms: { ...row.sms, check: { ...row.sms.check!, at: Date.now() - 31 * DAY } } });
      });
      await until(t, CALL);
      expect(telnyx.sent).toEqual([]);
      expect(mailTo()).toHaveLength(4);
    }, LONG);
  });

  describe("the 15-minute reminder", () => {
    it("goes by text in place of the email, once, from the approved number", async () => {
      const { t } = await ready();
      await until(t, CALL);
      expect(telnyx.sent).toEqual([{ from: DEMO_NUMBER, to: JORDAN_MOBILE, text: "Selestial: Your call with Malik starts at 2:00 PM EST. Join here: https://meet.google.com/abc-defg-hij Reply STOP to opt out.", type: "SMS", messaging_profile_id: DEMO_PROFILE, webhook_url: HOOK, key: expect.any(String) }]);
      expect(subjects().join()).not.toContain("Your meeting link");
      // Accepted by Telnyx isn't delivered to a phone.
      expect(await stepOf(t, "join")).toMatchObject({ state: "sent", channel: "sms" });
      await webhook(t, "message.sent", { id: "tx-1", to: [{ phone_number: JORDAN_MOBILE, status: "sent" }] });
      expect((await t.run((ctx) => ctx.db.query("demoAttempts").collect())).at(-1)).toMatchObject({ state: "sent" });
      expect(await report(t, "tx-1", "delivered", { id: "dup" })).toBe(200);
      expect(await report(t, "tx-1", "delivered", { id: "dup" })).toBe(200);
      expect(await stepOf(t, "join")).toMatchObject({ state: "delivered" });
      // A late, contradictory report doesn't take a delivery back, and starts nothing.
      await report(t, "tx-1", "delivery_failed");
      expect(await stepOf(t, "join")).toMatchObject({ state: "delivered" });
      expect(telnyx.sent).toHaveLength(1);
    }, LONG);

    it("points at the calendar invite when links aren't approved for texts", async () => {
      const { t } = await ready("bk_nolinks", CALL, { linksAllowed: false });
      await until(t, CALL);
      expect(telnyx.sent[0].text).toBe("Selestial: Your call with Malik starts at 2:00 PM EST. The link is in your calendar invite. Reply STOP to opt out.");
    }, LONG);

    it("texts only between 9 AM and 7 PM where they are, and emails otherwise", async () => {
      const early = Date.UTC(2027, 2, 4, 14, 0); // 9:00 AM: the reminder is due at 8:45.
      const { t } = await ready("bk_quiet", early);
      await until(t, early);
      expect(telnyx.sent).toEqual([]);
      expect(await stepOf(t, "join")).toMatchObject({ channel: "email", state: "delivered", reason: "By email: Outside texting hours in America/New_York" });
    }, LONG);

    it("sends one email instead when Telnyx says for certain that the text failed", async () => {
      const { t } = await ready("bk_failed");
      await until(t, CALL - 14 * MINUTE);
      expect(telnyx.sent).toHaveLength(1);
      expect(await report(t, "tx-1", "delivery_failed", { id: "f1" })).toBe(200);
      await report(t, "tx-1", "delivery_failed", { id: "f1" });
      await report(t, "tx-1", "delivery_failed", { id: "f2" });
      await until(t, CALL + HOUR);
      expect(subjects().filter((subject) => subject.startsWith("Your meeting link"))).toHaveLength(1);
      expect(telnyx.sent).toHaveLength(1);
      expect(await stepOf(t, "join")).toMatchObject({ channel: "email", state: "delivered", fallback: true });
    }, LONG);

    it("falls back at once when Telnyx refuses the number", async () => {
      const { t } = await ready("bk_refused");
      telnyx.send = "refused";
      await until(t, CALL);
      expect(subjects().at(-1)).toBe("Your meeting link for 2:00 PM EST");
    }, LONG);

    it.each(["silent", "no_id"] as const)("never doubles a text it can't account for (%s)", async (how) => {
      const { t } = await ready("bk_unknown");
      telnyx.send = how;
      await until(t, CALL + HOUR);
      expect(telnyx.sent).toHaveLength(1);
      expect(subjects().join()).not.toContain("Your meeting link");
    }, LONG);

    it("shows “not confirmed” as itself, with no second reminder", async () => {
      const { t } = await ready("bk_unconfirmed");
      await until(t, CALL - 14 * MINUTE);
      await report(t, "tx-1", "delivery_unconfirmed");
      await until(t, CALL + HOUR);
      expect(await stepOf(t, "join")).toMatchObject({ state: "unconfirmed" });
      expect(telnyx.sent).toHaveLength(1);
      expect(subjects().join()).not.toContain("Your meeting link");
    }, LONG);

    it("lets two workers produce one reminder between them", async () => {
      const { t } = await ready("bk_workers");
      const join = (await stepOf(t, "join"))!;
      vi.setSystemTime(join.dueAt);
      await Promise.all([t.action(internal.demoSequence.deliver, { stepId: join._id }), t.action(internal.demoSequence.deliver, { stepId: join._id })]);
      await flush(t);
      expect(telnyx.sent.length + subjects().filter((subject) => subject.startsWith("Your meeting link")).length).toBe(1);
    });

    it("keeps one reminder, with the new time, after a move", async () => {
      const { t } = await ready("bk_text_move");
      await cal(t, "BOOKING_RESCHEDULED", calBooking("bk_text_move_2", CALL + DAY, { extra: { rescheduleUid: "bk_text_move" } }));
      await until(t, CALL + DAY);
      expect(telnyx.sent).toHaveLength(1);
    }, LONG);

    it("sends none after a cancellation", async () => {
      const { t } = await ready("bk_text_off");
      await cal(t, "BOOKING_CANCELLED", calBooking("bk_text_off", CALL));
      await until(t, CALL + HOUR);
      expect(telnyx.sent).toEqual([]);
    }, LONG);

    it("stops at the monthly limit and emails instead", async () => {
      const { t, as } = await ready("bk_limit");
      await as.mutation(api.demoFollowUp.save, { sms: { join: true, confirmation: false, changes: false, linksAllowed: true, inviteVerified: true, monthlyTexts: 0 } });
      await until(t, CALL);
      expect(telnyx.sent).toEqual([]);
      expect(await stepOf(t, "join")).toMatchObject({ channel: "email", state: "delivered" });
    }, LONG);
  });

  describe("texts that come back", () => {
    it("obeys STOP before the reminder goes, and keeps the emails", async () => {
      const { t, key } = await ready("bk_stop");
      expect(await texted(t, "STOP", { autoresponse_type: "stop" })).toBe(200);
      await until(t, CALL);
      expect(telnyx.sent).toEqual([]);
      expect(mailTo()).toHaveLength(4);
      // START lifts the opt-out, and still needs a new yes for the appointment.
      await texted(t, "START", { autoresponse_type: "start" });
      expect(await t.run((ctx) => ctx.db.query("growthSuppressions").collect())).toEqual([]);
      expect(((await t.query(api.demoBookings.view, { key })) as { texts: { agreed: boolean } | null }).texts?.agreed ?? false).toBe(false);
    }, LONG);

    it("reads CANCEL as the carriers do, and asks a person about the appointment", async () => {
      const { t } = await ready("bk_cancelword");
      await texted(t, "CANCEL", { autoresponse_type: "stop" });
      expect(await openTasks(t)).toContain("They texted CANCEL");
      expect((await bookings(t))[0].status).toBe("accepted");
    });

    it("lets Telnyx answer HELP, and tells staff when it didn't", async () => {
      const { t } = await ready("bk_help");
      await texted(t, "HELP", { autoresponse_type: "help" });
      expect((await openTasks(t)).join()).not.toMatch(/HELP/);
      await texted(t, "HELP");
      expect(await openTasks(t)).toContain("Someone texted HELP and got no answer");
      // Nothing is ever texted back by this code: the profile's own answer is the only one.
      expect(telnyx.sent).toEqual([]);
    });

    it("brings an ordinary reply to Malik, pauses his notes, and cancels nothing", async () => {
      const { t, as } = await ready("bk_reply");
      await texted(t, "Can we do Friday?", {}, { id: "r1" });
      await texted(t, "Can we do Friday?", {}, { id: "r1" });
      const [chain] = await chains(t);
      expect(chain).toMatchObject({ state: "upcoming", founderPaused: expect.any(Object), hold: { reason: "They asked for another time: settle it in Cal.com" } });
      const detail = (await as.query(api.demoFollowUp.detail, { bookingId: (await bookings(t))[0]._id }))!;
      expect(detail.chain!.replies).toHaveLength(1);
      expect(detail.chain!.replies[0]).toMatchObject({ channel: "sms", kind: "move_request", body: "Can we do Friday?" });
      expect(JSON.stringify(detail)).not.toContain(JORDAN_MOBILE);
      expect(await openTasks(t)).toContain("They asked for another time by text");
      await until(t, CALL);
      expect(mailTo().every((row) => !row.from?.includes("Malik @"))).toBe(true);
      expect(telnyx.sent).toEqual([]);
    }, LONG);

    it("treats “please cancel my appointment” as something for a person", async () => {
      const { t } = await ready("bk_please");
      await texted(t, "please cancel my appointment");
      expect(await openTasks(t)).toContain("They asked to cancel by text");
      expect((await bookings(t))[0].status).toBe("accepted");
      expect((await chains(t))[0].hold).toBeDefined();
    });

    it("asks staff which booking a text is about when one number has several", async () => {
      const { t, as } = await ready("bk_first");
      await cal(t, "BOOKING_CREATED", calBooking("bk_second", CALL + 2 * DAY));
      expect(await choose(t, await pageKey(t, "bk_second"), true, JORDAN_MOBILE)).toEqual({ status: "on" });
      await texted(t, "Running late");
      const overview = (await as.query(api.demoFollowUp.overview, {}))!;
      expect(overview.unresolved).toHaveLength(1);
      expect(overview.unresolved[0].candidates).toHaveLength(2);
      const target = overview.unresolved[0].candidates[1].chainId;
      await as.mutation(api.demoFollowUp.assignReply, { replyId: overview.unresolved[0].id, chainId: target });
      expect((await t.run((ctx) => ctx.db.query("demoReplies").collect()))[0]).toMatchObject({ chainId: target, kind: "reply" });
    });

    it("refuses a forged webhook", async () => {
      const { t } = await ready("bk_forge");
      expect(await texted(t, "STOP", {}, { signed: false })).toBe(401);
      expect(await report(t, "tx-1", "delivered", { signed: false })).toBe(401);
      expect(await t.run((ctx) => ctx.db.query("growthSuppressions").collect())).toEqual([]);
    });

    it("never touches a cleaning company's people, even one with the same mobile", async () => {
      const { t } = await ready("bk_isolated");
      const owner = await company(t, "owner-iso", "Isolated Cleaning");
      await readyMessaging(t, owner.companyId);
      const records = () => t.run(async (ctx) => Object.fromEntries(await Promise.all((["conversations", "messages", "suppressions", "tasks", "growthConversations"] as const).map(async (table) => [table, (await ctx.db.query(table).collect()).length]))));
      const before = await records();
      await texted(t, "STOP", { autoresponse_type: "stop" });
      await texted(t, "Is this about my cleaning?");
      expect(await records()).toEqual(before);
      // And a text to a company's own number never lands on a sales call.
      const number = await t.run(async (ctx) => (await ctx.db.query("complianceProfiles").collect()).find((row) => row.companyId === owner.companyId)!.messaging!.smsNumber!);
      const replies = (await t.run((ctx) => ctx.db.query("demoReplies").collect())).length;
      await texted(t, "hello", { to: [{ phone_number: number }] });
      expect(await t.run((ctx) => ctx.db.query("demoReplies").collect())).toHaveLength(replies);
    });

    it("keeps a text that arrives on the wrong messaging profile away from every booking", async () => {
      const { t } = await ready("bk_profile");
      await texted(t, "Can we do Friday?", { messaging_profile_id: "someone-elses" });
      expect((await chains(t))[0].hold).toBeUndefined();
      expect(await openTasks(t)).toContain("The appointment number is on a different messaging profile");
    });
  });

  it("sends the optional texts only when switched on, and a cancellation text once", async () => {
    const { t } = await ready("bk_optional", CALL, { confirmation: true, changes: true });
    await wait(t, 6 * MINUTE);
    expect(telnyx.sent.map((row) => row.text)).toEqual(["Selestial: Your call with Malik is confirmed for Thursday, March 4 at 2:00 PM EST. Details are in your email. Reply STOP to opt out."]);
    await cal(t, "BOOKING_RESCHEDULED", calBooking("bk_optional_2", CALL + DAY, { extra: { rescheduleUid: "bk_optional" } }));
    await cal(t, "BOOKING_CANCELLED", calBooking("bk_optional_2", CALL + DAY));
    await wait(t, DAY);
    expect(telnyx.sent.slice(1).map((row) => row.text)).toEqual(["Selestial: Your call with Malik has moved to Friday, March 5 at 2:00 PM EST. Check your updated invite. Reply STOP to opt out.", "Selestial: Your call with Malik on Friday, March 5 has been canceled. No more reminders for this booking."]);
  }, LONG);
});
