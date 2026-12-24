/**
 * @vitest-environment edge-runtime
 *
 * The emails around a booked Selestial sales call (convex/demoSequence.ts, docs/sales/demo-follow-up.md), end to end on
 * a fake clock: Cal.com's signed webhook in, messages out through the mock email service, and nothing it shouldn't send.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bookings, cal, calBooking, chains, DAY, delivery, emailReply, flush, FORM_SECRET, HOUR, JORDAN, mailTo, MINUTE, on, openTasks, post, sequenceEnv, stepOf, steps, subjects, TUESDAY_10AM, turnOn, until, wait } from "../tests/demoSequenceHarness";
import { refusal, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { mockEmails } from "./lib/messaging/email";
import { setMetaTransportForTests } from "./lib/meta/capi";

const THURSDAY_2PM = Date.UTC(2027, 2, 4, 19, 0);
const LONG = 60_000;
// The first test in a file also loads the whole backend, which takes longer than the usual five seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

describe("messages around a booked sales call", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = sequenceEnv();
  });
  afterEach(() => undo());

  describe("one appointment, start to finish", () => {
    it("gives a hiring appointment exactly its steps, on time, once, whatever Cal.com repeats", async () => {
      const { t } = await on();
      const created = delivery("BOOKING_CREATED", calBooking("bk_hiring_1", THURSDAY_2PM));
      expect(await post(t, created)).toBe(200);
      expect(subjects()).toEqual(["Your call with Malik is confirmed for Thursday, March 4"]);
      expect(await post(t, created)).toBe(200);

      await wait(t, 9 * MINUTE);
      expect(mailTo()).toHaveLength(1);
      await wait(t, 2 * MINUTE);
      const prep = mailTo()[1];
      expect(prep).toMatchObject({ from: '"Malik @ Selestial" <malik@mail.selestial.test>', subject: "How do you decide who to interview at Harbor Pine Cleaning?" });
      expect(prep.replyTo).toMatch(/^d-[0-9a-f]{32}@reply\.selestial\.test$/);
      expect(prep.text).toContain("You mentioned hiring cleaners is what you’d like to cover.");

      // The same booking reported again, with a new delivery time: still nothing new.
      await cal(t, "BOOKING_CREATED", calBooking("bk_hiring_1", THURSDAY_2PM));
      await until(t, THURSDAY_2PM + HOUR);
      expect(subjects()).toEqual([
        "Your call with Malik is confirmed for Thursday, March 4",
        "How do you decide who to interview at Harbor Pine Cleaning?",
        "Tomorrow at 2:00 PM EST with Malik",
        "Your meeting link for 2:00 PM EST",
      ]);
      const sent = (await steps(t)).filter((row) => row.sentAt !== undefined);
      expect(sent.map((row) => [row.kind, row.dueAt])).toEqual([
        ["confirmation", expect.any(Number)],
        ["prep", expect.any(Number)],
        ["reminder_day", THURSDAY_2PM - DAY],
        ["join", THURSDAY_2PM - 15 * MINUTE],
      ]);
      expect(new Set(mockEmails.map((row) => row.idempotencyKey)).size).toBe(4);
      // The time passing says nothing about who came: a person is asked, and nobody is written to.
      expect(await openTasks(t)).toContain("Did this call happen?");
      expect((await chains(t))[0].state).toBe("needs_outcome");
      await until(t, THURSDAY_2PM + 3 * DAY);
      expect(mailTo()).toHaveLength(4);
    }, LONG);

    it("writes only to the person who booked, and never puts private details in an email", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_guests", THURSDAY_2PM, { guests: [{ name: "Sam Guest", email: "sam@example.invalid", timeZone: "America/New_York" }] }));
      await until(t, THURSDAY_2PM);
      expect(new Set(mockEmails.map((row) => row.to))).toEqual(new Set([JORDAN.email]));
      expect(JSON.stringify(mockEmails)).not.toMatch(/5550142|sam@|Sam Guest|2–5/);
    }, LONG);

    it("keeps one advertising event and one set of emails, neither depending on the other", async () => {
      const names = ["META_PIXEL_ID", "META_CONVERSIONS_API_ACCESS_TOKEN", "META_CONVERSIONS_API_ENABLED", "META_TEST_EVENT_CODE", "SITE_ORIGIN"];
      Object.assign(process.env, { META_PIXEL_ID: "1177194188060448", META_CONVERSIONS_API_ACCESS_TOKEN: "EAAtest_only_not_a_real_token_0123456789", META_CONVERSIONS_API_ENABLED: "1", META_TEST_EVENT_CODE: "TEST123", SITE_ORIGIN: "https://www.selestial.io" });
      setMetaTransportForTests((async () => new Response(JSON.stringify({ events_received: 1 }), { status: 200 })) as typeof fetch);
      try {
        const { t } = await on();
        const events = () => t.run((ctx) => ctx.db.query("metaEvents").collect());
        const created = delivery("BOOKING_CREATED", calBooking("bk_ads_none", THURSDAY_2PM));
        await post(t, created);
        await post(t, created);
        // No advertising choice was made, so there is no event. The email goes all the same, once.
        expect(await events()).toHaveLength(0);
        expect(mailTo()).toHaveLength(1);
        // Saying yes on the page queues the one event, and no second email.
        await t.mutation(api.demoBookings.confirm, { secret: FORM_SECRET, uid: "bk_ads_none", visitorKey: "v", journey: { consent: { ads: true, at: Date.now() }, userAgent: "Mozilla/5.0" } });
        await flush(t);
        await post(t, created);
        expect((await events()).map((row) => row.eventName)).toEqual(["Schedule"]);
        expect(mailTo()).toHaveLength(1);
      } finally {
        setMetaTransportForTests(null);
        for (const name of names) delete process.env[name];
      }
    });
  });

  describe("what counts as a booking", () => {
    it("sends nothing for a forged delivery, a page visit, or a booking nobody signed for", async () => {
      const { t } = await on();
      expect(await post(t, delivery("BOOKING_CREATED", calBooking("bk_forged", THURSDAY_2PM)), "wrong-secret")).toBe(401);
      await t.mutation(api.demoBookings.confirm, { secret: "test-form-secret", uid: "bk_forged", visitorKey: "visitor-1" });
      await wait(t, HOUR);
      expect(mockEmails).toHaveLength(0);
      expect(await chains(t)).toHaveLength(0);
    });

    it("follows only listed event types with a listed host, whatever the title says", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_other_event", THURSDAY_2PM, { eventTypeId: 7777 }));
      await cal(t, "BOOKING_CREATED", calBooking("bk_other_host", THURSDAY_2PM, { organizer: { id: 999, username: "someone-else", email: "x@example.invalid" } }));
      await cal(t, "BOOKING_CREATED", calBooking("bk_no_type", THURSDAY_2PM, { extra: { eventTypeId: undefined } }));
      expect(await bookings(t)).toHaveLength(3);
      expect(await chains(t)).toHaveLength(0);
      expect(mockEmails).toHaveLength(0);
      // With no list at all, nothing qualifies.
      process.env.DEMO_CAL_EVENT_TYPE_IDS = "";
      await cal(t, "BOOKING_CREATED", calBooking("bk_unlisted", THURSDAY_2PM));
      expect(await chains(t)).toHaveLength(0);
    });

    it("waits for a request to be accepted", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_REQUESTED", calBooking("bk_request", THURSDAY_2PM, { extra: { status: "PENDING" } }));
      expect(mockEmails).toHaveLength(0);
      await cal(t, "BOOKING_CREATED", calBooking("bk_request", THURSDAY_2PM));
      expect(subjects()).toHaveLength(1);
    });

    it("never writes to people who booked before it was turned on, or before it was opened to everyone", async () => {
      const t = start();
      await cal(t, "BOOKING_CREATED", calBooking("bk_before", THURSDAY_2PM));
      await wait(t, MINUTE);
      const as = await turnOn(t, { audience: "test" });
      await cal(t, "BOOKING_CREATED", calBooking("bk_during_test", THURSDAY_2PM, { who: { email: "casey@example.invalid" } }));
      await wait(t, 20 * MINUTE);
      expect(mockEmails).toHaveLength(0);
      process.env.DEMO_HOST_EMAIL = "alerts@example.invalid";
      await as.mutation(api.demoFollowUp.setMode, { mode: "live", audience: "everyone" });
      process.env.DEMO_HOST_EMAIL = "";
      // The older booking moves: its first booking was before the switch, so it still gets nothing.
      await cal(t, "BOOKING_RESCHEDULED", calBooking("bk_before_2", THURSDAY_2PM + DAY, { extra: { rescheduleUid: "bk_before" } }));
      await until(t, THURSDAY_2PM + 2 * DAY);
      expect(mockEmails).toHaveLength(0);
      expect(await chains(t)).toHaveLength(1);
    }, LONG);

    it("is off by default", async () => {
      const t = start();
      await cal(t, "BOOKING_CREATED", calBooking("bk_off", THURSDAY_2PM));
      await wait(t, HOUR);
      expect(await chains(t)).toHaveLength(0);
      expect(mockEmails).toHaveLength(0);
    });
  });

  describe("moving and cancelling", () => {
    it("retires the old reminders on a move, says the new time once, and introduces Malik once", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_m1", THURSDAY_2PM));
      await wait(t, 11 * MINUTE);
      const friday = THURSDAY_2PM + DAY;
      const move = delivery("BOOKING_RESCHEDULED", calBooking("bk_m2", friday, { extra: { rescheduleUid: "bk_m1" } }));
      await post(t, move);
      await post(t, move);
      const monday = Date.UTC(2027, 2, 8, 19, 0);
      await cal(t, "BOOKING_RESCHEDULED", calBooking("bk_m3", monday, { link: "https://meet.google.com/new-link-now", extra: { rescheduleUid: "bk_m2" } }));
      await until(t, monday);
      expect(subjects()).toEqual([
        "Your call with Malik is confirmed for Thursday, March 4",
        "How do you decide who to interview at Harbor Pine Cleaning?",
        "Your new time with Malik is Friday, March 5 at 2:00 PM",
        "Your new time with Malik is Monday, March 8 at 2:00 PM",
        "Tomorrow at 2:00 PM EST with Malik",
        "Your meeting link for 2:00 PM EST",
      ]);
      // Every reminder that went names the last time and the last link.
      expect(mailTo().at(-1)!.text).toContain("https://meet.google.com/new-link-now");
      expect((await steps(t)).filter((row) => row.kind === "join").map((row) => [row.occurrence, row.state])).toEqual([[1, "canceled"], [2, "canceled"], [3, "delivered"]]);
      expect(await chains(t)).toHaveLength(1);
    }, LONG);

    it("ends in the same place when deliveries arrive out of order", async () => {
      const { t } = await on();
      const created = delivery("BOOKING_CREATED", calBooking("bk_o1", THURSDAY_2PM), Date.now() + HOUR);
      const moved = delivery("BOOKING_RESCHEDULED", calBooking("bk_o2", THURSDAY_2PM + DAY, { extra: { rescheduleUid: "bk_o1" } }), Date.now() + 3 * HOUR);
      await post(t, moved);
      expect(mockEmails).toHaveLength(0);
      await post(t, created);
      expect(subjects()).toEqual(["Your call with Malik is confirmed for Friday, March 5"]);
      await until(t, THURSDAY_2PM + 2 * HOUR);
      // Nothing about Thursday ever goes.
      expect(subjects().join()).not.toMatch(/Thursday/);
      expect(await chains(t)).toHaveLength(1);
    }, LONG);

    it("ends everything on a cancellation, says so once, and isn't revived by a late delivery", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_c1", THURSDAY_2PM));
      const cancel = delivery("BOOKING_CANCELLED", calBooking("bk_c1", THURSDAY_2PM));
      await wait(t, MINUTE);
      await post(t, cancel);
      await post(t, cancel);
      await cal(t, "BOOKING_CREATED", calBooking("bk_c1", THURSDAY_2PM));
      await until(t, THURSDAY_2PM + HOUR);
      expect(subjects()).toEqual(["Your call with Malik is confirmed for Thursday, March 4", "Your Selestial call has been canceled"]);
      expect((await steps(t)).filter((row) => ["prep", "reminder_day", "join"].includes(row.kind)).every((row) => row.state === "canceled")).toBe(true);
    }, LONG);

    it("loses the race to a cancellation that lands a moment before a send", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_race", THURSDAY_2PM));
      const prep = (await stepOf(t, "prep"))!;
      vi.setSystemTime(prep.dueAt);
      // The booking is cancelled in the record, but its steps haven't been closed yet when the worker claims.
      await t.run(async (ctx) => {
        const row = (await ctx.db.query("demoBookings").first())!;
        await ctx.db.patch(row._id, { status: "cancelled" });
      });
      expect(await t.mutation(internal.demoSequence.claim, { stepId: prep._id })).toBeNull();
      expect(await stepOf(t, "prep")).toMatchObject({ state: "canceled", reason: "The booking was canceled" });
    });

    it("lets one worker have a step, not two", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_two", THURSDAY_2PM));
      const prep = (await stepOf(t, "prep"))!;
      vi.setSystemTime(prep.dueAt);
      const claims = await Promise.all([t.mutation(internal.demoSequence.claim, { stepId: prep._id }), t.mutation(internal.demoSequence.claim, { stepId: prep._id })]);
      expect(claims.filter(Boolean)).toHaveLength(1);
    });
  });

  describe("short notice, time zones and the clock changing", () => {
    it.each([
      [30 * MINUTE, ["confirmation"]],
      [6 * HOUR, ["confirmation", "prep", "join"]],
      [35 * HOUR, ["confirmation", "prep", "join"]],
    ])("booked %i ms ahead: %j", async (ahead, wanted) => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_short", Date.now() + ahead));
      await wait(t, ahead + 5 * MINUTE);
      const sent = (await steps(t)).filter((row) => row.sentAt !== undefined).map((row) => row.kind);
      expect(sent).toEqual(wanted);
      expect(mockEmails).toHaveLength(wanted.length);
      // What was left out says why.
      for (const row of await steps(t)) if (!wanted.includes(row.kind)) expect(row).toMatchObject({ state: "skipped", reason: expect.any(String) });
    }, LONG);

    it("moved to 40 minutes from now: the new time, and no join reminder on its heels", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_s1", THURSDAY_2PM));
      await wait(t, 12 * MINUTE);
      const soon = Date.now() + 40 * MINUTE;
      await cal(t, "BOOKING_RESCHEDULED", calBooking("bk_s2", soon, { extra: { rescheduleUid: "bk_s1" } }));
      await until(t, soon + 5 * MINUTE);
      expect(subjects()).toHaveLength(3);
      expect(await stepOf(t, "join", 2)).toMatchObject({ state: "skipped", reason: "Moved less than 1 hour ahead" });
    }, LONG);

    it("holds Malik's note until 8:00 where the person is, across the date line, and still 24 hours before by the clock", async () => {
      const { t } = await on();
      // 10:00 Tuesday in New York is 00:00 Wednesday in Tokyo.
      const call = Date.UTC(2027, 2, 6, 1, 0); // 10:00 Saturday in Tokyo, Friday evening in New York.
      await cal(t, "BOOKING_CREATED", calBooking("bk_tokyo", call, { who: { timeZone: "Asia/Tokyo" } }));
      expect(subjects()[0]).toBe("Your call with Malik is confirmed for Saturday, March 6");
      expect((await stepOf(t, "prep"))!.dueAt).toBe(Date.UTC(2027, 2, 2, 23, 0)); // 08:00 Wednesday in Tokyo.
      await until(t, call);
      expect(subjects()).toContain("Tomorrow at 10:00 AM GMT+9 with Malik");
      expect(mailTo()).toHaveLength(4);
    }, LONG);

    it("keeps the local time right when daylight saving starts between booking and call", async () => {
      vi.setSystemTime(Date.UTC(2027, 2, 12, 15, 0)); // Friday 10:00 EST; clocks change Sunday.
      const { t } = await on();
      const call = Date.UTC(2027, 2, 15, 18, 0); // Monday 2:00 PM EDT.
      await cal(t, "BOOKING_CREATED", calBooking("bk_dst", call));
      expect(mailTo()[0].text).toContain("2:00–2:30 PM EDT");
      await until(t, call);
      const reminder = mailTo().find((row) => row.subject.startsWith("Tomorrow"))!;
      expect(reminder.subject).toBe("Tomorrow at 2:00 PM EDT with Malik");
      expect(mailTo().at(-1)!.subject).toBe("Your meeting link for 2:00 PM EDT");
    }, LONG);

    it("doesn't guess an unreadable time zone: Malik's note waits for staff", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_zone", THURSDAY_2PM, { who: { timeZone: "Mars/Olympus" } }));
      await wait(t, 20 * MINUTE);
      expect(mockEmails).toHaveLength(0);
      expect(await stepOf(t, "prep")).toMatchObject({ state: "review", reason: "Their time zone isn’t known" });
      expect(await stepOf(t, "confirmation")).toMatchObject({ state: "failed" });
    });

    it("never crowds: the day-before reminder steps aside when Malik's note went within three hours of it", async () => {
      vi.setSystemTime(Date.UTC(2027, 2, 2, 23, 30)); // 6:30 PM in New York: the note waits for 8:00 AM.
      const { t } = await on();
      const call = Date.UTC(2027, 2, 4, 14, 0); // Thursday 9:00 AM, 38.5 hours ahead; its reminder is due 9:00 AM Wednesday.
      await cal(t, "BOOKING_CREATED", calBooking("bk_close", call));
      await until(t, call);
      expect((await steps(t)).filter((row) => row.sentAt !== undefined).map((row) => row.kind)).toEqual(["confirmation", "prep", "join"]);
      expect(await stepOf(t, "reminder_day")).toMatchObject({ state: "skipped", reason: "Within 3 hours of Malik’s note" });
    }, LONG);

    it("never backfills: after a day-long outage the missed steps are skipped, not sent late", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_outage", THURSDAY_2PM));
      vi.setSystemTime(THURSDAY_2PM - 14 * HOUR);
      await t.mutation(internal.demoSequence.sweep, {});
      await flush(t);
      expect(await stepOf(t, "reminder_day")).toMatchObject({ state: "skipped", reason: "Its time passed, and it isn’t sent late" });
      expect(subjects().join()).not.toMatch(/Tomorrow/);
    });
  });

  describe("the meeting link", () => {
    it("says plainly when there is none, asks staff for one, and uses it once Cal.com has it", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_link", THURSDAY_2PM, { link: null }));
      expect(mailTo()[0].text).toContain("Your meeting link isn’t ready yet. We’re adding it to your booking, and you can check it there.");
      expect(mailTo()[0].text).not.toMatch(/Join /);
      expect(await openTasks(t)).toContain("This call has no meeting link");
      await cal(t, "BOOKING_LOCATION_UPDATED", calBooking("bk_link", THURSDAY_2PM, { link: "https://meet.google.com/added-later" }));
      await until(t, THURSDAY_2PM);
      expect(mailTo().at(-1)).toMatchObject({ subject: "Your meeting link for 2:00 PM EST", text: expect.stringContaining("https://meet.google.com/added-later") });
      expect(mailTo()).toHaveLength(4);
    }, LONG);

    it("sends no join reminder without a link, and tells staff", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_nolink", Date.now() + 5 * HOUR, { link: null }));
      await wait(t, 5 * HOUR);
      expect(await stepOf(t, "join")).toMatchObject({ state: "skipped", reason: "There’s no meeting link to send" });
      expect(await openTasks(t)).toContain("A call starts soon and has no meeting link");
    }, LONG);
  });

  describe("the answers behind Malik's note", () => {
    it("uses the topic they chose on the prep page when they choose it before the note goes", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_late_answer", THURSDAY_2PM));
      const { key } = (await t.mutation(api.demoBookings.confirm, { secret: "test-form-secret", uid: "bk_late_answer", visitorKey: "visitor-1" })) as { key: string };
      await wait(t, 5 * MINUTE);
      expect(await t.mutation(api.demoBookings.saveFocus, { secret: "test-form-secret", key, focus: "retention", visitorKey: "visitor-1" })).toEqual({ status: "saved", focus: "retention" });
      await wait(t, 10 * MINUTE);
      expect(mailTo()[1].subject).toBe("When a customer cancels a recurring clean");
      // A choice made after it went changes the record, not what was sent, and starts nothing.
      await t.mutation(api.demoBookings.saveFocus, { secret: "test-form-secret", key, focus: "leads", visitorKey: "visitor-1" });
      await wait(t, HOUR);
      expect(mailTo()).toHaveLength(2);
      expect((await bookings(t))[0]).toMatchObject({ focus: "leads", focusSource: "page" });
    });

    it("lets a staff correction stand over a later choice, and keeps it through a move", async () => {
      const { t, as } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_staff", THURSDAY_2PM));
      const { key } = (await t.mutation(api.demoBookings.confirm, { secret: "test-form-secret", uid: "bk_staff", visitorKey: "visitor-1" })) as { key: string };
      const [row] = await bookings(t);
      await as.mutation(api.demoFollowUp.correctAnswers, { bookingId: row._id, company: "Harbor Pine Cleaning Co.", focus: "team", reason: "They told us by phone" });
      await t.mutation(api.demoBookings.saveFocus, { secret: "test-form-secret", key, focus: "leads", visitorKey: "visitor-1" });
      expect(await openTasks(t)).toContain("They picked a different topic from the one staff set");
      await cal(t, "BOOKING_RESCHEDULED", calBooking("bk_staff_2", THURSDAY_2PM + DAY, { extra: { rescheduleUid: "bk_staff" } }));
      await wait(t, 12 * MINUTE);
      expect(mailTo().find((mail) => mail.from?.startsWith('"Malik'))!.subject).toBe("When a cleaner calls out");
      const moved = (await bookings(t)).find((item) => item.uid === "bk_staff_2")!;
      expect(moved).toMatchObject({ focus: "team", focusSource: "staff", prep: { company: { value: "Harbor Pine Cleaning Co.", source: "staff" }, teamSize: { value: "2–5" } } });
    });

    it("keeps good answers when a move arrives without them", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_keep", THURSDAY_2PM));
      await cal(t, "BOOKING_RESCHEDULED", calBooking("bk_keep_2", THURSDAY_2PM + DAY, { extra: { rescheduleUid: "bk_keep", responses: {} } }));
      const moved = (await bookings(t)).find((item) => item.uid === "bk_keep_2")!;
      expect(moved).toMatchObject({ focus: "hiring", prep: { company: { value: "Harbor Pine Cleaning" }, tools: { value: "Spreadsheets/texts" } } });
    });

    it("sends conflicting answers to staff, and neutral words if nobody looks", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_conflict", THURSDAY_2PM, { answers: { interest: ["Hiring cleaners", "Keeping customers"] } }));
      expect((await bookings(t))[0].focus).toBeUndefined();
      expect(await stepOf(t, "prep")).toMatchObject({ state: "review", reason: "The booking form gave two different answers" });
      expect(mailTo()[0].text).toContain("We’ll start with whichever part of your week you’d like to see first.");
    });
  });

  describe("replies, opt-outs and people already known", () => {
    it("stops Malik's note when they write first, and keeps the appointment emails", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_reply", THURSDAY_2PM));
      expect(await emailReply(t, "Looking forward to it! Could you show the interview part?")).toEqual({ taken: true, why: "demo" });
      await until(t, THURSDAY_2PM);
      expect(mailTo().every((row) => !row.from?.includes("Malik @"))).toBe(true);
      expect(mailTo()).toHaveLength(3);
      expect(await stepOf(t, "prep")).toMatchObject({ state: "canceled", reason: "They replied first" });
    }, LONG);

    it("holds reminders when a reply asks to move or cancel, and leaves the booking to Cal.com", async () => {
      const { t, as } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_ask", THURSDAY_2PM));
      await emailReply(t, "Something came up. Can we do Friday instead?");
      expect(await openTasks(t)).toContain("They asked for another time by email");
      await until(t, THURSDAY_2PM - 20 * HOUR);
      expect(mailTo()).toHaveLength(1);
      expect((await bookings(t))[0].status).toBe("accepted");
      await as.mutation(api.demoFollowUp.releaseHold, { chainId: (await chains(t))[0]._id });
      await until(t, THURSDAY_2PM);
      expect(subjects().at(-1)).toBe("Your meeting link for 2:00 PM EST");
    }, LONG);

    it("files a repeated reply once, and trusts nobody else's words", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_dup", THURSDAY_2PM));
      await emailReply(t, "please cancel", { from: "stranger@example.invalid", providerId: "same-1" });
      await emailReply(t, "please cancel", { from: "stranger@example.invalid", providerId: "same-1" });
      await emailReply(t, "unsubscribe", { failedAuthentication: true });
      await emailReply(t, "I am out of office", { automatic: true });
      const [chain] = await chains(t);
      expect(chain.founderPaused).toBeUndefined();
      expect(chain.hold).toBeUndefined();
      expect((await t.run((ctx) => ctx.db.query("demoReplies").collect())).map((row) => row.kind)).toEqual(["unverified", "unverified"]);
      expect(await t.run((ctx) => ctx.db.query("growthSuppressions").collect())).toEqual([]);
    });

    it("keeps marketing opt-outs out of appointment email, and Malik's notes out of opted-out inboxes", async () => {
      const { t } = await on();
      await t.run((ctx) => ctx.db.insert("growthSuppressions", { address: JORDAN.email, channel: "email", reason: "Unsubscribed from a Growth email", at: Date.now() } as never));
      await cal(t, "BOOKING_CREATED", calBooking("bk_optout", THURSDAY_2PM));
      await until(t, THURSDAY_2PM);
      expect(mailTo()).toHaveLength(3);
      expect(mailTo().every((row) => !row.from?.includes("Malik @"))).toBe(true);
      expect(await stepOf(t, "prep")).toMatchObject({ state: "suppressed" });
    }, LONG);

    it("treats an unsubscribe reply as no more notes, not a cancelled call", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_unsub", THURSDAY_2PM));
      expect(await emailReply(t, "", { subject: "unsubscribe" })).toMatchObject({ why: "opt_out" });
      await until(t, THURSDAY_2PM);
      expect(mailTo()).toHaveLength(3);
      expect(await stepOf(t, "prep")).toMatchObject({ state: "suppressed" });
    }, LONG);

    it("never writes past a bounce or the provider's own block", async () => {
      const { t } = await on();
      const who = { email: "bounce-jordan@example.invalid" };
      await cal(t, "BOOKING_CREATED", calBooking("bk_bounce", THURSDAY_2PM, { who }));
      await until(t, THURSDAY_2PM);
      expect(mockEmails).toHaveLength(1);
      expect(await stepOf(t, "join")).toMatchObject({ state: "suppressed", reason: "Bounced" });
      expect(await openTasks(t)).toContain("An appointment email can’t reach this person");
    }, LONG);

    it("copies Malik on every email to the person, and never on one that is already to him", async () => {
      const { t } = await on();
      process.env.DEMO_HOST_EMAIL = "malik@example.invalid";
      await cal(t, "BOOKING_CREATED", calBooking("bk_copy", THURSDAY_2PM));
      await until(t, THURSDAY_2PM);
      expect(mailTo()).toHaveLength(4);
      expect(mailTo().map((mail) => mail.cc)).toEqual(Array(4).fill(["malik@example.invalid"]));
    }, LONG);

    it("doesn't copy Malik on an email that is already to him", async () => {
      const { t } = await on();
      process.env.DEMO_HOST_EMAIL = JORDAN.email;
      await cal(t, "BOOKING_CREATED", calBooking("bk_own_copy", THURSDAY_2PM));
      expect(mailTo()).toHaveLength(1);
      expect(mailTo()[0].cc).toBeUndefined();
    }, LONG);

    it("doesn't write a person off for a bounce that may be Malik's copy: the next email goes to them alone", async () => {
      const { t } = await on();
      process.env.DEMO_HOST_EMAIL = "malik@example.invalid";
      const who = { email: "bounce-jordan@example.invalid" };
      await cal(t, "BOOKING_CREATED", calBooking("bk_copy_bounce", THURSDAY_2PM, { who }));
      const copies = () => mockEmails.filter((mail) => mail.to === who.email).map((mail) => mail.cc);
      expect(copies()).toEqual([["malik@example.invalid"]]);
      expect((await openTasks(t)).join("\n")).toMatch(/or Malik’s copy of it, didn’t arrive/);
      await until(t, THURSDAY_2PM);
      // Alone, the second bounce is about them, and nothing more is sent.
      expect(copies()).toEqual([["malik@example.invalid"], undefined]);
      expect(await stepOf(t, "join")).toMatchObject({ state: "suppressed", reason: "Bounced" });
    }, LONG);

    it("says so when Malik's plain Reply to his copy came here and not to the person", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_copy_reply", THURSDAY_2PM));
      process.env.DEMO_HOST_EMAIL = "malik@example.invalid";
      await emailReply(t, "unsubscribe", { from: "Malik <malik@example.invalid>" });
      expect(await openTasks(t)).toContain("Malik replied to his copy: check it reached them");
      expect((await chains(t))[0].founderPaused).toBeUndefined();
    }, LONG);

    it("doesn't introduce Malik again to someone who already had a call: staff look first", async () => {
      const { t } = await on();
      await t.run((ctx) => ctx.db.insert("demoBookings", { uid: "bk_old_call", status: "accepted", attendeeEmail: JORDAN.email, startTime: TUESDAY_10AM - 30 * DAY, endTime: TUESDAY_10AM - 30 * DAY + HOUR / 2, attended: true, events: ["old"], firstSeenAt: TUESDAY_10AM - 31 * DAY, updatedAt: TUESDAY_10AM - 30 * DAY } as never));
      await cal(t, "BOOKING_CREATED", calBooking("bk_again", THURSDAY_2PM));
      await until(t, THURSDAY_2PM);
      expect(await stepOf(t, "prep")).toMatchObject({ state: "skipped", reason: "Nobody approved it in time" });
      expect(mailTo()).toHaveLength(3);
    }, LONG);
  });

  describe("when the email service misbehaves", () => {
    it("tries again under the same key, and the person gets one email", async () => {
      const { t } = await on();
      const who = { email: "flaky-jordan@example.invalid" };
      await cal(t, "BOOKING_CREATED", calBooking("bk_flaky", THURSDAY_2PM, { who }));
      expect(await stepOf(t, "confirmation")).toMatchObject({ state: "scheduled", attempts: 1 });
      await wait(t, 15 * MINUTE);
      const tries = mockEmails.filter((row) => row.subject.includes("confirmed"));
      expect(tries.map((row) => row.result)).toEqual(["failed", "failed", "accepted"]);
      expect(new Set(tries.map((row) => row.idempotencyKey)).size).toBe(1);
      expect(new Set(tries.map((row) => row.html)).size).toBe(1);
      expect(await stepOf(t, "confirmation")).toMatchObject({ state: "delivered", attempts: 3 });
    });

    it("asks once more under the same key when a send got no answer, then leaves it to a person", async () => {
      const { t, as } = await on();
      const who = { email: "crash-jordan@example.invalid" };
      await cal(t, "BOOKING_CREATED", calBooking("bk_crash", THURSDAY_2PM, { who }));
      await wait(t, 9 * MINUTE);
      const tries = mockEmails.filter((row) => row.subject.includes("confirmed"));
      expect(tries).toHaveLength(2);
      expect(new Set(tries.map((row) => row.idempotencyKey)).size).toBe(1);
      const step = (await stepOf(t, "confirmation"))!;
      expect(step.state).toBe("unconfirmed");
      expect(await refusal(as.mutation(api.demoFollowUp.retry, { stepId: step._id }))).toContain("isn’t sent again");
    });

    it("picks up a worker that died mid-send without sending twice under a new key", async () => {
      const { t } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_dead", THURSDAY_2PM));
      const prep = (await stepOf(t, "prep"))!;
      vi.setSystemTime(prep.dueAt);
      const claimed = (await t.mutation(internal.demoSequence.claim, { stepId: prep._id }))!;
      vi.setSystemTime(prep.dueAt + 11 * MINUTE);
      await t.mutation(internal.demoSequence.sweep, {});
      await flush(t);
      const tries = mockEmails.filter((row) => row.subject.startsWith("How do you decide"));
      expect(tries.map((row) => row.idempotencyKey)).toEqual([claimed.key]);
      expect(await stepOf(t, "prep")).toMatchObject({ state: "delivered" });
    });

    it("fails out loud when a sender isn't set up, and a person can retry it once it is", async () => {
      const { t, as } = await on();
      process.env.DEMO_FOUNDER_EMAIL_FROM = "malik@not-ours.example.invalid";
      process.env.NOTIFY_EMAIL_FROM = "messages@mail.selestial.test";
      process.env.EMAIL_PROVIDER = "resend-not-set-up";
      await cal(t, "BOOKING_CREATED", calBooking("bk_sender", THURSDAY_2PM));
      await wait(t, 11 * MINUTE);
      expect(mockEmails).toHaveLength(0);
      const step = (await stepOf(t, "confirmation"))!;
      expect(step.state).toBe("failed");
      process.env.EMAIL_PROVIDER = "mock";
      delete process.env.NOTIFY_EMAIL_FROM;
      await as.mutation(api.demoFollowUp.retry, { stepId: step._id });
      await flush(t);
      expect(subjects()).toEqual(["Your call with Malik is confirmed for Thursday, March 4"]);
    });
  });

  describe("who sends what, and to whom", () => {
    it("leaves to Cal.com what Cal.com sends, and sends only Malik's note", async () => {
      const { t } = await on({ owners: { confirmation: "cal", changes: "cal", cancellation: "cal", reminder_day: "cal", join: "cal" } });
      await cal(t, "BOOKING_CREATED", calBooking("bk_cal_owns", THURSDAY_2PM));
      await wait(t, 12 * MINUTE);
      await cal(t, "BOOKING_RESCHEDULED", calBooking("bk_cal_owns_2", THURSDAY_2PM + DAY, { extra: { rescheduleUid: "bk_cal_owns" } }));
      await wait(t, HOUR);
      await cal(t, "BOOKING_CANCELLED", calBooking("bk_cal_owns_2", THURSDAY_2PM + DAY));
      await wait(t, DAY);
      expect(subjects()).toEqual(["How do you decide who to interview at Harbor Pine Cleaning?"]);
      expect(await stepOf(t, "confirmation")).toMatchObject({ state: "skipped", reason: "Cal.com sends this one" });
    }, LONG);

    it("only writes things down in a dry run, and in test only writes to the test inbox", async () => {
      const { t } = await on({ mode: "dry_run" });
      await cal(t, "BOOKING_CREATED", calBooking("bk_dry", THURSDAY_2PM));
      await wait(t, 12 * MINUTE);
      expect(mockEmails).toHaveLength(0);
      expect(await stepOf(t, "prep")).toMatchObject({ state: "dry_run", subject: "How do you decide who to interview at Harbor Pine Cleaning?" });
      expect((await stepOf(t, "confirmation"))!.body).not.toContain("abc-defg-hij");
    });

    it("sends the test inbox its emails and nobody else's", async () => {
      const { t } = await on({ audience: "test" });
      await cal(t, "BOOKING_CREATED", calBooking("bk_real_person", THURSDAY_2PM));
      await cal(t, "BOOKING_CREATED", calBooking("bk_test", THURSDAY_2PM, { who: { name: "Test Person", email: "inbox@example.invalid" } }));
      await wait(t, 12 * MINUTE);
      expect(mockEmails.map((row) => row.to)).toEqual(["inbox@example.invalid", "inbox@example.invalid"]);
      expect((await chains(t)).map((row) => row.test)).toEqual([false, true]);
    });

    it("sends nothing from a deployment that hasn't been told it may, or while Growth is stopped", async () => {
      const { t, as } = await on();
      process.env.DEMO_SEQUENCE_SENDING = "";
      await cal(t, "BOOKING_CREATED", calBooking("bk_not_allowed", THURSDAY_2PM));
      expect(mockEmails).toHaveLength(0);
      expect(await stepOf(t, "confirmation")).toMatchObject({ state: "dry_run" });
      process.env.DEMO_SEQUENCE_SENDING = "on";
      await as.mutation(api.growthSettings.stopAll, { reason: "Checking something" });
      await wait(t, 12 * MINUTE);
      expect(mockEmails).toHaveLength(0);
      // Lifted while the note is still useful: it goes then.
      await as.mutation(api.growthSettings.resumeAll, {});
      await wait(t, 6 * MINUTE);
      expect(mailTo()).toHaveLength(1);
    });

    it("stops at once when it's turned off, mid-sequence", async () => {
      const { t, as } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_rollback", THURSDAY_2PM));
      await as.mutation(api.demoFollowUp.setMode, { mode: "off", audience: "test" });
      await until(t, THURSDAY_2PM + HOUR);
      expect(mailTo()).toHaveLength(1);
      expect((await steps(t)).filter((row) => row.state === "scheduled")).toEqual([]);
    }, LONG);
  });

  describe("after the call", () => {
    const held = async (attended: boolean, absence?: "attendee" | "host" | "unknown") => {
      const { t, as } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_after", Date.now() + 4 * HOUR));
      await wait(t, 4 * HOUR + 50 * MINUTE);
      const before = mailTo().length;
      await as.mutation(api.demoBookings.markAttended, { bookingId: (await bookings(t))[0]._id, attended, ...(absence ? { absence } : {}) });
      await flush(t);
      return { t, as, before };
    };

    it("sends one missed-call note only after a person says they didn't come", async () => {
      const { t, as, before } = await held(false, "attendee");
      expect(mailTo()).toHaveLength(before + 1);
      expect(mailTo().at(-1)).toMatchObject({ subject: "Would another time work?", from: expect.stringContaining("Malik @ Selestial") });
      expect(mailTo().at(-1)!.text).not.toMatch(/no.?show|missed your/i);
      await as.mutation(api.demoBookings.markAttended, { bookingId: (await bookings(t))[0]._id, attended: false, absence: "attendee" });
      await wait(t, 3 * DAY);
      expect(mailTo()).toHaveLength(before + 1);
    }, LONG);

    it.each([["host", "Selestial missed this call"], ["unknown", null]] as const)("sends nothing when it was %s", async (absence, task) => {
      const { t, before } = await held(false, absence);
      await wait(t, DAY);
      expect(mailTo()).toHaveLength(before);
      if (task) expect(await openTasks(t)).toContain(task);
    }, LONG);

    it("writes the recap from Malik's notes only, and sends it only when he approves", async () => {
      const { t, as, before } = await held(true);
      expect(await openTasks(t)).toContain("Write down what was agreed on the call");
      const [chain] = await chains(t);
      await as.mutation(api.demoFollowUp.saveNotes, { chainId: chain._id, notes: { topic: "hiring", process: "how you handle applications", obstacle: "calls come in while you’re on a job", recommendation: "Start with one application form for evening shifts", sharedItem: "the sample application", detail: "the questions" } });
      await wait(t, 2 * HOUR);
      expect(mailTo()).toHaveLength(before);
      const step = (await stepOf(t, "recap"))!;
      expect(step).toMatchObject({ state: "review" });
      const detail = (await as.query(api.demoFollowUp.detail, { bookingId: (await bookings(t))[0]._id }))!;
      const preview = detail.chain!.steps.find((row) => row.kind === "recap")!.preview!;
      expect(preview.subject).toBe("Harbor Pine Cleaning’s next step for hiring");
      await as.mutation(api.demoFollowUp.approve, { stepId: step._id, subject: preview.subject!, body: preview.text });
      await flush(t);
      expect(mailTo().at(-1)!.text).toContain("You mentioned that calls come in while you’re on a job.");
      // One check-in, two business days later, only because something was shared; then silence. It's off by default.
      await wait(t, 6 * DAY);
      expect(mailTo()).toHaveLength(before + 1);
    }, LONG);

    it("checks in once, two business days after the recap, when that note is on and something was shared", async () => {
      const { t, as, before } = await held(true);
      await as.mutation(api.demoFollowUp.save, { founder: { prep: true, no_show: true, recap: true, check_in: true } });
      const [chain] = await chains(t);
      await as.mutation(api.demoFollowUp.saveNotes, { chainId: chain._id, notes: { topic: "hiring", process: "how you handle applications", obstacle: "calls come in on a job", recommendation: "Start with one form", sharedItem: "the sample application", detail: "the questions" } });
      const step = (await stepOf(t, "recap"))!;
      await as.mutation(api.demoFollowUp.approve, { stepId: step._id, subject: "Harbor Pine Cleaning’s next step for hiring", body: "Hey Jordan,\n\nThanks for walking me through it.\n\nMalik" });
      await flush(t);
      const recapAt = (await stepOf(t, "recap"))!.sentAt!;
      await wait(t, 9 * DAY);
      expect(mailTo()).toHaveLength(before + 2);
      expect(mailTo().at(-1)!.text).toContain("did you get a chance to look at the sample application?");
      const checkIn = (await stepOf(t, "check_in"))!;
      expect(checkIn.sentAt! - recapAt).toBeGreaterThanOrEqual(2 * DAY - MINUTE);
      expect(checkIn.sentAt! - recapAt).toBeLessThan(2 * DAY + HOUR);
    }, LONG);
  });

  it("tells Malik that something waits, never what anyone wrote or who they are", async () => {
    const { t } = await on();
    process.env.DEMO_HOST_EMAIL = "alerts@example.invalid";
    await cal(t, "BOOKING_CREATED", calBooking("bk_alert", THURSDAY_2PM));
    await emailReply(t, "My daughter is ill, can we do Friday?");
    await wait(t, 11 * MINUTE);
    const alerts = mockEmails.filter((row) => row.to === "alerts@example.invalid");
    expect(alerts).toHaveLength(1);
    expect(alerts[0].text).toContain("They asked for another time by email");
    expect(JSON.stringify(alerts[0])).not.toMatch(/Jordan|daughter|Harbor|example\.invalid.*jordan/i);
  });

  it("deletes a call's messages, replies and form answers six months on, and keeps the appointment", async () => {
    const { t } = await on();
    await cal(t, "BOOKING_CREATED", calBooking("bk_old", THURSDAY_2PM));
    await emailReply(t, "Thanks!");
    vi.setSystemTime(THURSDAY_2PM + 181 * DAY);
    await t.mutation(internal.demoSequence.purge, {});
    expect(await chains(t)).toEqual([]);
    for (const table of ["demoSteps", "demoAttempts", "demoReplies", "demoTasks"] as const) expect(await t.run((ctx) => ctx.db.query(table).collect())).toEqual([]);
    const [row] = await bookings(t);
    expect(row.status).toBe("accepted");
    expect(row.prep).toBeUndefined();
  });

});
