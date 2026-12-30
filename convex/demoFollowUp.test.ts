/**
 * @vitest-environment edge-runtime
 *
 * Staff's side of a sales call's messages (convex/demoFollowUp.ts, convex/demoResearch.ts): who may do what, the
 * researched note and its fallback, notes for people booked earlier, the switches, deletion, and what is counted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bookings, cal, calBooking, chains, COMPANY, DAY, emailReply, flush, FORM_SECRET, HOUR, JORDAN, mailTo, MINUTE, on, openTasks, sequenceEnv, stepOf, steps, subjects, TUESDAY_10AM, turnOn, until, wait, type Staff } from "../tests/demoSequenceHarness";
import { fakeWeb, HARBOR_PINE, page, type Site } from "../tests/fakeWeb";
import { person, refusal, start, sweepAfter, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { mockEmails } from "./lib/messaging/email";

const CALL = Date.UTC(2027, 2, 4, 19, 0);
const LONG = 60_000;
// The first test in a file also loads the whole backend, which takes longer than the usual five seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

async function staffOf(t: T, role: "growth" | "support", capabilities: string[] = []) {
  const subject = `${role}-person`;
  await t.run((ctx) => ctx.db.insert("staff", { userId: subject, email: `${subject}@example.invalid`, name: subject, role, status: "active", addedAt: Date.now(), addedBy: "console", capabilities } as never));
  return t.withIdentity(person(subject, { email: `${subject}@example.invalid`, name: subject }));
}

describe("the staff side of a sales call's messages", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = sequenceEnv();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    undo();
  });

  describe("the researched note", () => {
    /** Jordan's site is known to Growth: their address is example.invalid, which is nobody's domain. */
    async function researched(mode: "review" | "approved_sentences", site: Site = HARBOR_PINE, uid = "bk_research") {
      const web = fakeWeb(site);
      vi.stubGlobal("fetch", web.go);
      const { t, as } = await on();
      await as.mutation(api.growth.create, { name: JORDAN.name, email: JORDAN.email, company: COMPANY, website: "https://harborpine.example", source: "direct_outreach" });
      await as.mutation(api.demoFollowUp.save, { research: { mode, monthlyLookups: 60, monthlySearches: 60 } });
      await cal(t, "BOOKING_CREATED", calBooking(uid, CALL));
      return { t, as, web };
    }
    const detailOf = async (t: T, as: Staff) => (await as.query(api.demoFollowUp.detail, { bookingId: (await bookings(t))[0]._id }))!.chain!;

    it("never holds up the confirmation, and shows staff what it found", async () => {
      const { t, as } = await researched("review");
      expect(subjects()).toEqual(["Your call with Malik is confirmed for Thursday, March 4"]);
      const [card] = (await detailOf(t, as)).research;
      expect(card).toMatchObject({ state: "matched", domain: "harborpine.example", automatic: true, observation: { sentence: "Your hiring page lists evening office shifts." }, relevance: expect.any(String), unanswered: expect.any(String), scenario: expect.any(String) });
      expect(card.facts[0]).toMatchObject({ url: expect.stringContaining("https://harborpine.example/"), checkedAt: expect.any(Number) });
      expect(await openTasks(t)).toContain("A researched note is ready to approve");
      // Staff only: the public page knows nothing of it.
      const made = (await t.mutation(api.demoBookings.confirm, { secret: FORM_SECRET, uid: "bk_research", visitorKey: "v" })) as { key: string };
      expect(JSON.stringify(await t.query(api.demoBookings.view, { key: made.key }))).not.toMatch(/evening|harborpine|Spreadsheets|2–5/i);
    });

    it("goes in place of the standard note once approved, and one founder email goes in all", async () => {
      const { t, as } = await researched("review");
      const step = (await stepOf(t, "prep"))!;
      await as.mutation(api.demoFollowUp.approve, { stepId: step._id, subject: step.draft!.subject, body: step.draft!.body });
      await until(t, CALL);
      const founder = mailTo().filter((row) => row.from?.includes("Malik @"));
      expect(founder.map((row) => row.subject)).toEqual(["Evening shifts at Harbor Pine Cleaning"]);
    }, LONG);

    it("lets go of research that stopped part way", async () => {
      vi.stubGlobal("fetch", fakeWeb(HARBOR_PINE).go);
      const { t } = await researched("review");
      const [row] = await t.run((ctx) => ctx.db.query("demoResearch").collect());
      await t.run((ctx) => ctx.db.patch(row._id, { state: "running", at: Date.now() }));
      await sweepAfter(t, 25 * MINUTE);
      expect(await t.run((ctx) => ctx.db.get(row._id))).toMatchObject({ state: "nothing", fallback: "It stopped part way" });
    });

    it("falls back to the booking answers when nobody approves it in time", async () => {
      const { t, as } = await researched("review");
      expect((await detailOf(t, as)).research[0].fallback).toContain("Not approved yet");
      await wait(t, 12 * MINUTE);
      expect(subjects()[1]).toBe("How do you decide who to interview at Harbor Pine Cleaning?");
      expect(mailTo()).toHaveLength(2);
      // The card says what happened, and nobody is still asked to approve a note that can't go.
      expect((await detailOf(t, as)).research[0].fallback).toBe("Nobody approved it in time, so the booking-only note went");
      expect(await openTasks(t)).not.toContain("A researched note is ready to approve");
    });

    it("may use an approved sentence by rule, still once across retries", async () => {
      const { t } = await researched("approved_sentences");
      await wait(t, 12 * MINUTE);
      expect(subjects()[1]).toBe("Evening shifts at Harbor Pine Cleaning");
      await until(t, CALL);
      expect(mailTo().filter((row) => row.from?.includes("Malik @"))).toHaveLength(1);
    }, LONG);

    it("drops the researched words when the answer behind them changes, or staff discard them", async () => {
      const { t, as } = await researched("approved_sentences");
      await as.mutation(api.demoFollowUp.correctAnswers, { bookingId: (await bookings(t))[0]._id, focus: "leads", reason: "They said so in a reply" });
      await wait(t, 12 * MINUTE);
      expect(subjects()[1]).toBe("What do you ask before you quote?");
      const second = await researched("approved_sentences", HARBOR_PINE, "bk_discard");
      await second.as.mutation(api.demoResearch.discard, { researchId: (await detailOf(second.t, second.as)).research[0].id });
      mockEmails.length = 0;
      await wait(second.t, 12 * MINUTE);
      expect(subjects()).toEqual(["How do you decide who to interview at Harbor Pine Cleaning?"]);
      expect(await second.t.run((ctx) => ctx.db.query("demoResearchCache").collect())).toEqual([]);
    });

    it("keeps an uncertain match away from the note", async () => {
      const { t } = await researched("approved_sentences", { "https://harborpine.example/": page("Harbor Oak Janitorial", "<p>Evening office cleaning shifts</p>") });
      expect(await openTasks(t)).toContain("Which website is this company’s?");
      await wait(t, 12 * MINUTE);
      expect(subjects()[1]).toBe("How do you decide who to interview at Harbor Pine Cleaning?");
    });

    it("looks once however often the booking moves, reads nothing after a cancellation, and stops at the monthly limit", async () => {
      const { t, as, web } = await researched("review");
      const reads = web.read().length;
      await cal(t, "BOOKING_RESCHEDULED", calBooking("bk_research_2", CALL + DAY, { extra: { rescheduleUid: "bk_research" } }));
      expect(web.read()).toHaveLength(reads);
      // Cancelled between queueing and reading.
      const [chain] = await chains(t);
      await as.mutation(api.demoResearch.lookAgain, { chainId: chain._id, website: "harborpine.example" });
      await t.run((ctx) => ctx.db.patch(chain._id, { state: "canceled" }));
      await flush(t);
      expect(web.read()).toHaveLength(reads);
      await as.mutation(api.demoFollowUp.save, { research: { mode: "review", monthlyLookups: 1, monthlySearches: 0 } });
      await cal(t, "BOOKING_CREATED", calBooking("bk_research_3", CALL + 2 * DAY));
      expect(web.read()).toHaveLength(reads);
      expect((await t.run((ctx) => ctx.db.query("demoResearch").collect())).at(-1)).toMatchObject({ state: "nothing", fallback: "This month’s research limit is reached" });
    });

    it("sends the search nothing about the person: without a business domain it doesn't look", async () => {
      const web = fakeWeb(HARBOR_PINE);
      vi.stubGlobal("fetch", web.go);
      const { t, as } = await on();
      await as.mutation(api.demoFollowUp.save, { research: { mode: "review", monthlyLookups: 60, monthlySearches: 60 } });
      await cal(t, "BOOKING_CREATED", calBooking("bk_personal", CALL));
      expect(web.requests).toEqual([]);
      expect((await t.run((ctx) => ctx.db.query("demoResearch").collect()))[0]).toMatchObject({ state: "nothing", fallback: "They gave only a name. A name alone can’t say which business it is" });
    });
  });

  describe("people who booked before it was on", () => {
    it("hears nothing unless staff prepare a note, read it and send it", async () => {
      const t = start();
      await cal(t, "BOOKING_CREATED", calBooking("bk_existing", CALL));
      const as = await turnOn(t);
      const [row] = await bookings(t);
      expect(await as.query(api.demoFollowUp.detail, { bookingId: row._id })).toMatchObject({ chain: null, canPrepare: true });
      await as.mutation(api.demoFollowUp.preparePersonalNote, { bookingId: row._id });
      await wait(t, HOUR);
      expect(mockEmails).toHaveLength(0);
      const step = (await stepOf(t, "prep"))!;
      const shown = (await as.query(api.demoFollowUp.detail, { bookingId: row._id }))!.chain!.steps.find((item) => item.kind === "prep")!.preview!;
      await as.mutation(api.demoFollowUp.approve, { stepId: step._id, subject: shown.subject!, body: shown.text });
      await flush(t);
      expect(subjects()).toEqual(["How do you decide who to interview at Harbor Pine Cleaning?"]);
      expect((await steps(t)).some((item) => item.kind === "confirmation")).toBe(false);
      expect(await refusal(as.mutation(api.demoFollowUp.preparePersonalNote, { bookingId: row._id }))).toContain("already has its follow-up");
    });

    it("can't prepare one for a cancelled call, one too close, someone unreachable, or anyone else's event", async () => {
      const t = start();
      await cal(t, "BOOKING_CREATED", calBooking("bk_soon", Date.now() + HOUR));
      await cal(t, "BOOKING_CREATED", calBooking("bk_foreign", CALL, { eventTypeId: 1234, who: { email: "casey@example.invalid" } }));
      await cal(t, "BOOKING_CREATED", calBooking("bk_gone", CALL, { who: { email: "riley@example.invalid" } }));
      await cal(t, "BOOKING_CANCELLED", calBooking("bk_gone", CALL, { who: { email: "riley@example.invalid" } }));
      await cal(t, "BOOKING_CREATED", calBooking("bk_blocked", CALL, { who: { email: "blocked@example.invalid" } }));
      await t.run((ctx) => ctx.db.insert("growthSuppressions", { address: "blocked@example.invalid", channel: "email", reason: "Reported as spam", at: Date.now() } as never));
      const as = await turnOn(t);
      const words = [];
      for (const row of await bookings(t)) words.push(await refusal(as.mutation(api.demoFollowUp.preparePersonalNote, { bookingId: row._id })));
      expect(words).toEqual([expect.stringContaining("too close"), expect.stringContaining("event type isn’t a listed"), expect.stringContaining("Only a confirmed call"), expect.stringContaining("can’t be written to")]);
      expect(await chains(t)).toEqual([]);
    });
  });

  describe("editing, pausing and skipping", () => {
    it("sends exactly the approved words, and looks again if an answer behind them changes", async () => {
      const { t, as } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_edit", CALL));
      const step = (await stepOf(t, "prep"))!;
      const words = { stepId: step._id, subject: "Your evening shifts", body: "Hey Jordan,\n\nWhich evenings are hardest to cover?\n\nMalik" };
      expect(await refusal(as.mutation(api.demoFollowUp.approve, { ...words, subject: "Re: your evening shifts" }))).toContain("can’t pretend to be a reply");
      expect(await refusal(as.mutation(api.demoFollowUp.approve, { ...words, subject: "a\nBcc: x@example.invalid" }))).toContain("one line");
      expect(await refusal(as.mutation(api.demoFollowUp.approve, { ...words, body: "Hey {{first_name}}, how are things going?" }))).toContain("braces");
      expect(await refusal(as.mutation(api.demoFollowUp.approve, { ...words, body: "Hey Jordan, look at http://example.invalid/x" }))).toContain("https");
      await as.mutation(api.demoFollowUp.approve, words);
      await wait(t, 12 * MINUTE);
      expect(mailTo()[1]).toMatchObject({ subject: "Your evening shifts", text: expect.stringContaining("Which evenings are hardest to cover?") });
    });

    it("skips one message, or pauses all of Malik's, and leaves the appointment emails alone", async () => {
      const { t, as } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_skip", CALL));
      await as.mutation(api.demoFollowUp.setPaused, { chainId: (await chains(t))[0]._id, paused: true });
      await as.mutation(api.demoFollowUp.skip, { stepId: (await stepOf(t, "reminder_day"))!._id, reason: "They called" });
      await until(t, CALL);
      expect((await steps(t)).filter((row) => row.sentAt !== undefined).map((row) => row.kind)).toEqual(["confirmation", "join"]);
      expect(await stepOf(t, "prep")).toMatchObject({ state: "canceled", reason: "Paused by staff" });
    }, LONG);
  });

  describe("who may do what", () => {
    it("keeps everything from people without Growth access, and the switches from Growth staff", async () => {
      const { t, as } = await on();
      await cal(t, "BOOKING_CREATED", calBooking("bk_perm", CALL));
      const [row] = await bookings(t);
      const [chain] = await chains(t);
      const outsider = t.withIdentity(person("someone"));
      expect(await refusal(outsider.query(api.demoFollowUp.overview, {}))).toBe("Not found.");
      expect(await refusal(t.query(api.demoFollowUp.detail, { bookingId: row._id }))).toMatch(/Not found|sign/i);
      const support = await staffOf(t, "support");
      expect(await refusal(support.query(api.demoFollowUp.detail, { bookingId: row._id }))).toBe("Not allowed.");
      const growth = await staffOf(t, "growth");
      expect((await growth.query(api.demoFollowUp.detail, { bookingId: row._id }))!.chain).not.toBeNull();
      expect(await refusal(growth.mutation(api.demoFollowUp.setMode, { mode: "off", audience: "test" }))).toBe("Not allowed.");
      expect(await refusal(growth.mutation(api.demoFollowUp.save, { prepReview: true }))).toBe("Not allowed.");
      expect(await refusal(growth.mutation(api.demoTexts.confirmUseCase, { confirmed: true }))).toBe("Not allowed.");
      expect(await refusal(growth.mutation(api.demoFollowUp.erase, { chainId: chain._id }))).toBe("Not allowed.");
      await as.mutation(api.demoFollowUp.erase, { chainId: chain._id });
      expect(await chains(t)).toEqual([]);
    });
  });

  describe("the switches", () => {
    it("takes a notice over only once Cal.com's copy is said to be off, and says what is missing before live", async () => {
      const t = start();
      const as = await turnOn(t, { mode: "dry_run", audience: "test" });
      await as.mutation(api.demoFollowUp.save, { owners: { confirmation: "cal", changes: "cal", cancellation: "cal", reminder_day: "cal", join: "cal" } });
      expect(await refusal(as.mutation(api.demoFollowUp.save, { owners: { confirmation: "selestial", changes: "cal", cancellation: "cal", reminder_day: "cal", join: "cal" } }))).toContain("or people get two");
      await as.mutation(api.demoFollowUp.confirmReplies, { confirmed: false });
      expect(await refusal(as.mutation(api.demoFollowUp.setMode, { mode: "live", audience: "everyone" }))).toMatch(/^Not yet: Reply to a test note and confirm it arrives here\. Nobody is copied, or told/);
      expect(await refusal(as.mutation(api.demoFollowUp.confirmReplies, { confirmed: true }))).toContain("No reply has arrived here yet");
      process.env.DEMO_CAL_EVENT_TYPE_IDS = "";
      expect(await refusal(as.mutation(api.demoFollowUp.setMode, { mode: "live", audience: "test" }))).toContain("DEMO_CAL_EVENT_TYPE_IDS");
      const history = await as.query(api.demoFollowUp.settingsHistory, {});
      expect(history.length).toBeGreaterThan(2);
    });

    it("confirms replies only after a real one arrived", async () => {
      const { t, as } = await on({ audience: "test" });
      await cal(t, "BOOKING_CREATED", calBooking("bk_replytest", CALL, { who: { name: "Test Person", email: "inbox@example.invalid" } }));
      await wait(t, 12 * MINUTE);
      await emailReply(t, "It works", { from: "inbox@example.invalid" });
      await as.mutation(api.demoFollowUp.confirmReplies, { confirmed: true });
      expect((await as.query(api.demoFollowUp.overview, {}))!.settings.repliesVerifiedAt).not.toBeNull();
    });

    it("keeps times inside sensible hours", async () => {
      const { as } = await on();
      const { timing } = (await as.query(api.demoFollowUp.overview, {}))!.settings;
      expect(await refusal(as.mutation(api.demoFollowUp.save, { timing: { ...timing, smsWindow: { startHour: 6, endHour: 23 } } }))).toContain("out of range");
      expect(await refusal(as.mutation(api.demoFollowUp.save, { timing: { ...timing, joinLeadMinutes: 60, joinMinNoticeMinutes: 60 } }))).toContain("out of range");
    });

    it("uses the hiring video only once its page opened for a stranger", async () => {
      const web = fakeWeb({ "https://video.example/watch": page("Recruiting cleaners", "<p>Watch</p>"), "https://video.example/private": page("Sign in", '<form><input type="password"></form>') });
      vi.stubGlobal("fetch", web.go);
      const { t, as } = await on();
      await as.mutation(api.demoFollowUp.setVideo, { url: "https://video.example/private", enabled: true });
      await flush(t);
      await cal(t, "BOOKING_CREATED", calBooking("bk_video1", CALL));
      await wait(t, 12 * MINUTE);
      expect(mailTo()[1].text).not.toContain("video");
      await as.mutation(api.demoFollowUp.setVideo, { url: "https://video.example/watch", enabled: true });
      await flush(t);
      await cal(t, "BOOKING_CREATED", calBooking("bk_video2", CALL + DAY, { who: { email: "casey@example.invalid" } }));
      await cal(t, "BOOKING_CREATED", calBooking("bk_video3", CALL + DAY, { who: { email: "riley@example.invalid" }, answers: { interest: "Keeping customers" } }));
      await wait(t, 12 * MINUTE);
      expect(mailTo("casey@example.invalid")[1].text).toContain("https://video.example/watch");
      expect(mailTo("riley@example.invalid")[1].text).not.toContain("video.example");
    });
  });

  it("counts attended and confirmed no-shows, and shows the calls nobody recorded as exactly that", async () => {
    const { t, as } = await on();
    const outcomes = [["bk_n1", true], ["bk_n2", true], ["bk_n3", "attendee"], ["bk_n4", "host"], ["bk_n5", null]] as const;
    for (const [i, [uid]] of outcomes.entries()) await cal(t, "BOOKING_CREATED", calBooking(uid + "_metric", Date.now() + 3 * HOUR, { who: { email: `person${i}@example.invalid` }, answers: { interest: i === 0 ? "Keeping customers" : "Hiring cleaners" } }));
    await cal(t, "BOOKING_CREATED", calBooking("bk_inside", Date.now() + 3 * HOUR, { who: { email: "someone@mail.selestial.test" } }));
    await cal(t, "BOOKING_CREATED", calBooking("bk_dropped", Date.now() + 3 * HOUR, { who: { email: "drop@example.invalid" } }));
    await cal(t, "BOOKING_CANCELLED", calBooking("bk_dropped", Date.now() + 3 * HOUR, { who: { email: "drop@example.invalid" } }));
    await wait(t, 4 * HOUR);
    const rows = await bookings(t);
    for (const [uid, what] of outcomes) if (what !== null) await as.mutation(api.demoBookings.markAttended, { bookingId: rows.find((row) => row.uid === `${uid}_metric`)!._id, attended: what === true, ...(typeof what === "string" ? { absence: what } : {}) });
    const { metrics } = (await as.query(api.demoFollowUp.overview, {}))!;
    expect(metrics.all).toMatchObject({ booked: 6, attended: 2, noShows: 1, hostMissed: 1, unrecorded: 1, canceled: 1 });
    expect(metrics.all.showRate).toBeCloseTo(2 / 3);
    expect(metrics.attendanceRecorded).toBeCloseTo(4 / 5);
    expect(metrics.byFocus.map((line) => line.booked).reduce((a, b) => a + b)).toBe(6);
  }, LONG);

  it("goes with the person when they ask to be forgotten, leaves the appointment, and a later callback doesn't bring them back", async () => {
    const { t, as } = await on();
    await cal(t, "BOOKING_CREATED", calBooking("bk_forget", CALL));
    await emailReply(t, "Thanks, see you then");
    expect(await as.mutation(api.growthDataRights.erase, { key: JORDAN.email, confirm: "ERASE", reason: "They asked us to by email" })).toMatchObject({ status: "started" });
    expect(await chains(t)).toEqual([]);
    // The booking is a prospect too since Cal.com reaches the pipeline, so the erasure covers that record as well.
    const prospect = () => t.run((ctx) => ctx.db.query("prospects").collect());
    const [erased] = await prospect();
    expect(erased.email).toBeUndefined();
    expect(await steps(t)).toEqual([]);
    expect((await bookings(t))[0]).toMatchObject({ status: "accepted" });
    expect((await bookings(t))[0].prep).toBeUndefined();
    await until(t, CALL);
    expect(mailTo()).toHaveLength(1);
    // Cal.com can still call about the appointment that was left.
    await cal(t, "BOOKING_RESCHEDULED", { ...calBooking("bk_forget_2", CALL + DAY), rescheduleUid: "bk_forget" });
    const after = await prospect();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ _id: erased._id, name: erased.name });
    expect(after[0].email).toBeUndefined();
    expect(after[0].phone).toBeUndefined();
  }, LONG);

  it("has nothing to read for a booking that isn't there", async () => {
    const { t, as } = await on();
    await cal(t, "BOOKING_CREATED", calBooking("bk_temp", TUESDAY_10AM + DAY));
    const [row] = await bookings(t);
    await t.run((ctx) => ctx.db.delete(row._id));
    expect(await as.query(api.demoFollowUp.detail, { bookingId: row._id })).toBeNull();
    // Its messages go too.
    await t.mutation(internal.demoSequence.purge, {});
    expect(await chains(t)).toEqual([]);
  });
});
