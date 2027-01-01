/**
 * @vitest-environment edge-runtime
 *
 * What clients and crews are told, from the doors people really use (docs/notifications/01-matrix.md): reminders, on the
 * way, running late at every level of permission, arrival, moves and cancellations, reports, approval, and what happens
 * when a message can't go, isn't known to have gone, or stops being true before it does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, linkFor } from "../tests/dispatchHarness";
import { addMember, company, HOUR, JOB_START, NOW, person, refusal } from "../tests/harness";
import { chooseNotices, CLIENT_EMAIL, CLIENT_PHONE, emailsTo, look, MINUTE, obligations, openTasks, pass, reachable, textsTo, uncrewed, visit } from "../tests/noticesHarness";
import { api, internal } from "./_generated/api";
import { addSuppression } from "./lib/compliance/permissions";
import { normalAddress } from "./lib/compliance/recipients";
import { watchJob } from "./lib/dispatch/live";
import { owe } from "./lib/notices/engine";
import { mockEmails, mockNotices } from "./lib/messaging/email";
import { sayHowToStop, toldHowToStop, withStopLine } from "./lib/messaging/outbox";
import { mockOutbox, resetMockProvider, setMockOutage } from "./lib/messaging/provider";

vi.setConfig({ testTimeout: 30_000 });

const ENV = { EMAIL_PROVIDER: "mock", APP_ORIGIN: "https://app.selestial.test", LINK_ORIGIN: "https://link.selestial.test" };
let undo = () => {};
const kept: Record<string, string | undefined> = {};
beforeEach(() => {
  undo = dispatchTestEnv();
  resetMockProvider();
  for (const [key, value] of Object.entries(ENV)) {
    kept[key] = process.env[key];
    process.env[key] = value;
  }
  mockEmails.length = 0;
  mockNotices.length = 0;
  // 8 AM in Chicago, inside the hours a client may be texted.
  vi.setSystemTime(NOW + 2 * HOUR);
});
afterEach(() => {
  undo();
  delete process.env.VISIT_NOTICES;
  for (const key of Object.keys(ENV)) {
    if (kept[key] === undefined) delete process.env[key];
    else process.env[key] = kept[key];
  }
});

const DAY_BEFORE = { reminder_day_before: { enabled: true } };
const ALL_REMINDERS = { reminder_early: { enabled: true }, reminder_day_before: { enabled: true }, reminder_morning: { enabled: true }, reminder_arrival: { enabled: true } };

// ── Whether any of it runs ───────────────────────────────────────────────────────────────────────

describe("Whether automatic notices run at all", () => {
  it("sends nothing by itself until the deployment releases it and the Owner turns it on", async () => {
    const s = await visit({ rules: ALL_REMINDERS, state: "off" });
    await look(s, s.jobId, JOB_START - 24 * HOUR);
    expect(textsTo()).toEqual([]);
    expect(await obligations(s.t, s.companyId)).toEqual([]);

    await chooseNotices(s.t, s.companyId, ALL_REMINDERS, "on");
    delete process.env.VISIT_NOTICES;
    await look(s, s.jobId, JOB_START - 24 * HOUR);
    expect(textsTo()).toEqual([]);
    expect(await refusal(s.as.mutation(api.notices.setState, { companyId: s.companyId, state: "on", expectedRevision: 2 }))).toContain("aren't available on this account yet");
  });

  it("previewing records who would have been told and sends nothing", async () => {
    const s = await visit({ rules: DAY_BEFORE, state: "preview" });
    await look(s, s.jobId, JOB_START - 24 * HOUR);
    expect(textsTo()).toEqual([]);
    expect((await obligations(s.t, s.companyId)).map((row) => row.state)).toEqual(["preview"]);
  });

  it("the pause stops what is waiting, and lifting it sends only what is still true", async () => {
    const s = await visit({ rules: { ...DAY_BEFORE, reminder_day_before: { enabled: true, minutes: 27 * 60 } } });
    // 7 AM the day before: it waits for 8 AM.
    await look(s, s.jobId, JOB_START - 27 * HOUR);
    expect(textsTo()).toEqual([]);
    await s.as.mutation(api.notices.pause, { companyId: s.companyId, reason: "Wrong wording" });
    await pass(s.t, 2 * HOUR);
    expect(textsTo()).toEqual([]);
    const [waiting] = await s.t.run((ctx) => ctx.db.query("messages").withIndex("by_company_hold", (q) => q.eq("companyId", s.companyId).eq("holdReason", "notices_paused")).collect());
    expect(waiting.status).toBe("held");
    const back = await s.as.mutation(api.notices.resume, { companyId: s.companyId });
    expect(back.checked).toBe(1);
    await flush(s.t);
    expect(textsTo()).toHaveLength(1);
  });

  it("a person's own message still goes while automatic ones are off or paused", async () => {
    const s = await visit({ state: "off" });
    const result = await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId: s.jobId, reason: "Client asked", client: "notify" });
    expect(result.customerNotice.status).toBe("queued");
    await flush(s.t);
    expect(textsTo()).toHaveLength(1);
    expect(textsTo()[0]).toContain("is cancelled, so nobody will come then");
  });
});

describe("Rolling back with messages and timers already waiting", () => {
  it("turning the release off refuses what waits, sends nothing late, keeps people's own messages, and replays nothing when it is on again", async () => {
    const s = await visit({ rules: { ...ALL_REMINDERS, reminder_day_before: { enabled: true, minutes: 27 * 60 }, running_late: { enabled: true } } });
    await s.allow("dispatch.notify_running_late", "propose");
    // Held for eight in the morning, with its timer set.
    await look(s, s.jobId, JOB_START - 27 * HOUR);
    const waiting = async () => (await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.obligationId && (row.status === "held" || row.status === "queued"));
    expect(await waiting()).toHaveLength(1);

    delete process.env.VISIT_NOTICES;
    await pass(s.t, 3 * HOUR);
    expect(textsTo()).toEqual([]);
    expect(await waiting()).toEqual([]);
    const [refused] = (await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.obligationId);
    expect(refused).toMatchObject({ status: "not_sent", refusal: "notices_off" });
    // Dispatch goes on as it did before any of this: a late cleaner is the office's to-do, with the draft it always had.
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.reportDelayJob, { token: s.jobToken, etaMinutes: 60, reason: "Traffic" });
    await pass(s.t, 10 * MINUTE);
    expect(textsTo()).toEqual([]);
    expect((await openTasks(s.t, s.companyId, /running late/))[0].openQuestion).toContain("Draft:");
    // A person's own choice still goes, and a site from before the release, which never asks, tells nobody.
    const other = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "Another", startsAt: JOB_START + 48 * HOUR, endsAt: JOB_START + 50 * HOUR });
    expect((await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: other, startsAt: JOB_START + 49 * HOUR, endsAt: JOB_START + 51 * HOUR })).customerNotice.status).toBe("not_chosen");
    expect((await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId: other, reason: "Asked", client: "notify" })).customerNotice.status).toBe("queued");
    await flush(s.t);
    expect(textsTo()).toHaveLength(1);

    process.env.VISIT_NOTICES = "on";
    await pass(s.t, 12 * HOUR);
    expect(textsTo()).toHaveLength(1);
  });
});

// ── Reminders ────────────────────────────────────────────────────────────────────────────────────

describe("Reminders", () => {
  it("sends each once, on the visit's own clock, and never two in one look", async () => {
    const s = await visit({ rules: ALL_REMINDERS });
    // Booked two days before, so the early one was never due.
    for (const at of [-47, -26, -24, -23.5, -23]) await look(s, s.jobId, JOB_START + at * HOUR);
    expect(textsTo()).toHaveLength(1);
    expect(textsTo()[0]).toBe(`Hi Dana, a reminder from Alpha Cleaning: your standard visit is Tuesday, March 2, between 10 and 10:30 AM. How to get in, or ask for a change: ${textsTo()[0].split(": ").at(-1)}`);
    expect(textsTo()[0]).toMatch(/: https:\/\/link\.selestial\.test\/c\/care\/\S+ Reply STOP to opt out\.$/);
    // The morning check stays away: they are known to have it.
    await look(s, s.jobId, JOB_START - 4 * HOUR);
    await look(s, s.jobId, JOB_START - 3.5 * HOUR);
    expect(textsTo()).toHaveLength(1);
    await look(s, s.jobId, JOB_START - 60 * MINUTE);
    await look(s, s.jobId, JOB_START - 55 * MINUTE);
    expect(textsTo()).toHaveLength(2);
    expect(textsTo()[1]).toBe("Hi Dana, Alpha Cleaning is scheduled to arrive between 10 and 10:30 AM today. We'll text you if that changes.");
  });

  it("checks in the morning when the day-before one is not known to have arrived", async () => {
    const s = await visit({ rules: ALL_REMINDERS, phone: "+15125550004" });
    await look(s, s.jobId, JOB_START - 24 * HOUR);
    // 6 AM: due, and it waits for 8.
    await look(s, s.jobId, JOB_START - 4 * HOUR);
    expect(textsTo("+15125550004")).toHaveLength(1);
    await pass(s.t, 2 * HOUR + MINUTE);
    expect(textsTo("+15125550004")).toHaveLength(2);
    expect(textsTo("+15125550004")[1]).toContain("Good morning Dana. Alpha Cleaning is scheduled to be with you today");
  });

  it("keeps the visit's time across a clock change", async () => {
    // Monday, March 15, 2027, 10 AM in Chicago. The clocks went forward on the 14th.
    const startsAt = Date.UTC(2027, 2, 15, 15, 0);
    const s = await uncrewed(Date.UTC(2027, 2, 9, 15, 0), startsAt, { rules: DAY_BEFORE });
    await look(s, s.jobId, startsAt - 24 * HOUR);
    expect(textsTo()).toHaveLength(1);
    expect(textsTo()[0]).toContain("Monday, March 15, between 10 and 10:30 AM");
  });

  it("an overnight visit is reminded inside sending hours, for its own day", async () => {
    // 11 PM on March 2 in Chicago to 1 AM.
    const startsAt = Date.UTC(2027, 2, 3, 5, 0);
    const s = await uncrewed(NOW + 2 * HOUR, startsAt, { rules: DAY_BEFORE });
    await look(s, s.jobId, startsAt - 24 * HOUR);
    expect(textsTo()).toEqual([]);
    await pass(s.t, 9 * HOUR + MINUTE);
    expect(textsTo()).toHaveLength(1);
    expect(textsTo()[0]).toContain("Tuesday, March 2, between 11 and 11:30 PM");
  });

  it("a visit moved while its reminder waits is never reminded at the old time", async () => {
    const s = await visit({ rules: { reminder_day_before: { enabled: true, minutes: 27 * 60 } } });
    await look(s, s.jobId, JOB_START - 27 * HOUR);
    const to = { startsAt: JOB_START + 2 * HOUR, endsAt: JOB_START + 4 * HOUR };
    const preview = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId: s.jobId, ...to });
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: s.jobId, ...to, version: preview.version, client: "notify" });
    await pass(s.t, 3 * HOUR);
    expect(textsTo()).toHaveLength(1);
    expect(textsTo()[0]).toContain("has moved from Tuesday, March 2, between 10 and 10:30 AM to Tuesday, March 2, between 12 and 12:30 PM");
    expect((await obligations(s.t, s.companyId, "reminder_day_before"))[0]).toMatchObject({ state: "superseded" });
  });

  it("goes by email when they have no phone, with one button and one attribution", async () => {
    const s = await visit({ rules: DAY_BEFORE, phone: null, email: CLIENT_EMAIL });
    await look(s, s.jobId, JOB_START - 24 * HOUR);
    const [mail] = emailsTo();
    expect(mail.subject).toBe("Reminder: your standard visit is Tuesday, March 2");
    expect(mail.html!.match(/Manage visit/g)!.length).toBeGreaterThan(0);
    expect(mail.html!.match(/v:roundrect /g)).toHaveLength(1);
    expect(mail.html!.match(/Powered by Selestial/g)).toHaveLength(1);
    expect(mail.text.match(/Powered by Selestial/g)).toHaveLength(1);
  });

  it("asked for the same reminder ten times at once, sends one", async () => {
    const s = await visit({ rules: DAY_BEFORE });
    vi.setSystemTime(JOB_START - 24 * HOUR);
    await Promise.all(Array.from({ length: 10 }, () => s.t.mutation(internal.notices.remind, { jobId: s.jobId })));
    await flush(s.t);
    expect(textsTo()).toHaveLength(1);
  });
});

// ── How to stop, once for each customer (the owner's decision, December 30, 2026) ─────────────────

describe("How to stop", () => {
  const LINE = " Reply STOP to opt out.";
  const RULES_ON = { ...DAY_OF, ...DAY_BEFORE };
  const messages = (s: Awaited<ReturnType<typeof visit>>) => s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.purpose === "visit_notice"));
  /** The day-before reminder, then the cleaner's check-in: two texts to one customer. */
  async function both(s: Awaited<ReturnType<typeof visit>>) {
    await look(s, s.jobId, JOB_START - 23 * HOUR);
    vi.setSystemTime(JOB_START + 3 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: s.jobToken });
    await flush(s.t);
    return textsTo();
  }

  it("is said by the first text a customer gets, kept with it, and not by the next", async () => {
    const s = await visit({ rules: RULES_ON });
    const [first, second] = await both(s);
    expect(first.endsWith(LINE)).toBe(true);
    expect(second).toContain("we checked in");
    expect(second).not.toContain("STOP");
    const [row] = (await messages(s)).filter((message) => message.stopLine);
    expect(row.body!.endsWith(LINE)).toBe(true);
  });

  it("reads the same when that text has to be tried again", async () => {
    const s = await visit({ rules: DAY_BEFORE });
    await look(s, s.jobId, JOB_START - 23 * HOUR);
    const [row] = await messages(s);
    await s.t.run((ctx) => ctx.db.patch(row._id, { status: "queued" }));
    await s.t.mutation(internal.messaging.claim, { messageId: row._id }).then((claimed) => expect((claimed as { body: string }).body).toBe(textsTo()[0]));
    expect((await messages(s))[0].body!.match(/Reply STOP/g)).toHaveLength(1);
  });

  it("is never added to a text that was tried without it, so a check with the provider repeats its words", async () => {
    const s = await visit({ rules: DAY_BEFORE });
    await look(s, s.jobId, JOB_START - 23 * HOUR);
    const [row] = await messages(s);
    const words = row.body!.replace(LINE, "");
    // As it was sent before customers were told, or while another text had told them and then failed. `outcome`: it isn't known, or it is tried again.
    for (const outcome of [{ reconcile: { requestedAt: Date.now(), deadline: Date.now() + HOUR, by: "test" } }, { reconcile: undefined }]) {
      const said = await s.t.run(async (ctx) => {
        await ctx.db.patch(row._id, { status: "queued", stopLine: undefined, body: words, attempts: 1, ...outcome });
        return sayHowToStop(ctx, (await ctx.db.get(row._id))!, false, words);
      });
      expect(said).toBe(words);
      expect((await messages(s))[0]).toMatchObject({ body: words });
      expect((await messages(s))[0].stopLine).toBeUndefined();
    }
  });

  it("is said by the next text when the first one never went", async () => {
    const s = await visit({ rules: RULES_ON });
    await look(s, s.jobId, JOB_START - 23 * HOUR);
    const [row] = await messages(s);
    await s.t.run((ctx) => ctx.db.patch(row._id, { status: "failed" }));
    const texts = await both(s);
    expect(texts.at(-1)).toMatch(/we checked in at .* Reply STOP to opt out\.$/);
  });

  it("leaves a person's own message as they wrote it, and counts a text that says it in its own words", async () => {
    const s = await visit({ rules: RULES_ON });
    const own = await s.t.run(async (ctx) => {
      const base = { companyId: s.companyId, customerId: s.customerId, channel: "sms" as const, to: normalAddress("sms", CLIENT_PHONE)!, attempts: 1, status: "sent" as const, queuedAt: Date.now() };
      const memberId = (await ctx.db.query("members").first())!._id;
      const typed = (await ctx.db.get(await ctx.db.insert("messages", { ...base, purpose: "customer_message", authorId: memberId, body: "See you soon", dedupeKey: "typed" })))!;
      const receipt = (await ctx.db.get(await ctx.db.insert("messages", { ...base, purpose: "payment_reminder", body: "Paid, thank you. Reply STOP to stop texts.", dedupeKey: "own-words" })))!;
      return { typed: await sayHowToStop(ctx, typed, false, typed.body!), before: await toldHowToStop(ctx, s.companyId, typed.to), receipt: await sayHowToStop(ctx, receipt, false, receipt.body!), after: await toldHowToStop(ctx, s.companyId, typed.to) };
    });
    expect(own).toEqual({ typed: "See you soon", before: false, receipt: "Paid, thank you. Reply STOP to stop texts.", after: true });
    expect((await both(s)).join(" ")).not.toContain("STOP");
  });

  it("never runs into a link or the end of a sentence", () => {
    expect(withStopLine("Your page: https://link.selestial.test/c/care/abc")).toBe(`Your page: https://link.selestial.test/c/care/abc${LINE}`);
    expect(withStopLine("Your page: {link}")).toBe(`Your page: {link}${LINE}`);
    expect(withStopLine("See you Tuesday")).toBe(`See you Tuesday.${LINE}`);
    expect(withStopLine("Can we stop by at 3?")).toBe(`Can we stop by at 3?${LINE}`);
    expect(withStopLine(withStopLine("See you Tuesday."))).toBe(`See you Tuesday.${LINE}`);
  });
});

// ── The day itself ───────────────────────────────────────────────────────────────────────────────

const DAY_OF = { on_the_way: { enabled: true }, arrived: { enabled: true }, running_late: { enabled: true } };

describe("On the way and arrived", () => {
  it("says one of the crew is on the way, never all, once, and only from someone's own word", async () => {
    const s = await visit({ rules: DAY_OF, requiredCrew: 2 });
    vi.setSystemTime(JOB_START - 30 * MINUTE);
    expect(textsTo()).toEqual([]);
    await s.t.mutation(api.links.onMyWayJob, { token: s.jobToken, etaMinutes: 25 });
    await flush(s.t);
    await s.t.mutation(api.links.onMyWayJob, { token: s.jobToken });
    await flush(s.t);
    expect(textsTo()).toEqual(["Hi Dana, Alpha Cleaning here. One of your 2 cleaners is on the way and should arrive around 9:55 AM. Reply STOP to opt out."]);
    // No cleaner is named to a client.
    expect(textsTo().join(" ")).not.toContain("Lena");
  });

  it("a cleaner's page offers the button the notice waits for, whatever Dispatch itself asks", async () => {
    // Found on a real backend: Dispatch's own question is off to begin with, and without it nobody could ever say they had left.
    const offered = async (rules: NonNullable<Parameters<typeof visit>[0]>["rules"], state?: "off" | "preview" | "on") => {
      const s = await visit({ rules, state });
      vi.setSystemTime(JOB_START - 30 * MINUTE);
      return (await s.t.query(api.links.job, { token: s.jobToken })).detail!.before.canSayOnTheWay;
    };
    expect(await offered(DAY_OF)).toBe(true);
    expect(await offered(DAY_OF, "preview")).toBe(true);
    expect(await offered(DAY_OF, "off")).toBe(false);
    expect(await offered({ arrived: { enabled: true } })).toBe(false);
  });

  it("leaves the window as it is when they give no time", async () => {
    const s = await visit({ rules: DAY_OF });
    vi.setSystemTime(JOB_START - 30 * MINUTE);
    await s.t.mutation(api.links.onMyWayJob, { token: s.jobToken });
    await flush(s.t);
    expect(textsTo()).toEqual(["Hi Dana, Alpha Cleaning here. Your cleaner is on the way and should arrive between 10 and 10:30 AM. Reply STOP to opt out."]);
  });

  it("never says on the way when they are already too late for the window: that is the late message", async () => {
    const s = await visit({ rules: DAY_OF });
    await s.allow("dispatch.notify_running_late", "execute");
    vi.setSystemTime(JOB_START);
    await s.t.mutation(api.links.onMyWayJob, { token: s.jobToken, etaMinutes: 60 });
    await flush(s.t);
    expect(textsTo()).toEqual(["Hi Dana, Alpha Cleaning here. Our updated arrival estimate is 11 AM. Does that still work for you? Reply here if you need another time. Reply STOP to opt out."]);
  });

  it("a client told that their only cleaner is on the way is put right when that cleaner can't come; one of a crew isn't the crew", async () => {
    for (const [requiredCrew, told, asked] of [[1, true, 1], [1, false, 0], [2, true, 0]] as const) {
      const s = await visit({ rules: DAY_OF, requiredCrew });
      vi.setSystemTime(JOB_START - 30 * MINUTE);
      if (told) await s.t.mutation(api.links.onMyWayJob, { token: s.jobToken, etaMinutes: 25 });
      await flush(s.t);
      expect(textsTo()).toHaveLength(told ? 1 : 0);
      await s.t.mutation(api.links.cannotAttendJob, { token: s.jobToken, reason: "The car broke down" });
      await flush(s.t);
      expect(await openTasks(s.t, s.companyId, /their cleaner has changed/)).toHaveLength(asked);
      mockOutbox.length = 0;
    }
  });

  it("arrival is told once, from a check-in, whoever of the crew is first", async () => {
    const s = await visit({ rules: DAY_OF });
    vi.setSystemTime(JOB_START + 3 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: s.jobToken });
    await s.t.mutation(api.links.checkInJob, { token: s.jobToken });
    await flush(s.t);
    expect(textsTo()).toEqual(["Hi Dana, Alpha Cleaning here. Your cleaning started: we checked in at 10:03 AM. Reply STOP to opt out."]);
  });
});

describe("Running late", () => {
  const LATE = { running_late: { enabled: true } };
  const report = async (s: Awaited<ReturnType<typeof visit>>, etaMinutes = 60) => {
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.reportDelayJob, { token: s.jobToken, etaMinutes, reason: "Traffic" });
    await flush(s.t);
  };

  it("Ask me first: it waits, is passed on before the window ends, and goes once when approved", async () => {
    const s = await visit({ rules: LATE });
    await s.allow("dispatch.notify_running_late", "propose");
    await report(s);
    expect(textsTo()).toEqual([]);
    const [draft] = await obligations(s.t, s.companyId, "running_late");
    expect(draft.state).toBe("awaiting_approval");
    // The window ends at 10:30; it is passed on after five minutes, well before that.
    expect(draft.draft!.dueAt).toBe(JOB_START + 10 * MINUTE);
    // The to-do shows the words that wait, and no other draft; no cleaner is named in what a client would read.
    const [todo] = await openTasks(s.t, s.companyId, /running late/);
    expect(todo.openQuestion).toContain(`\u201c${draft.draft!.words.sms}\u201d`);
    expect(todo.openQuestion).not.toContain("Draft:");
    expect(draft.draft!.words.sms).not.toContain("Lena");
    mockNotices.length = 0;
    await pass(s.t, 6 * MINUTE);
    expect((await obligations(s.t, s.companyId, "running_late"))[0].escalatedAt).toBeDefined();
    expect(mockNotices.filter((row) => /waiting|late/i.test(row.subject))).toHaveLength(1);
    expect(await openTasks(s.t, s.companyId, /running late/)).toHaveLength(1);

    // The screen that shows it carries the version it showed.
    const seen = (await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId: s.jobId, asOf: Date.now() })).notices;
    expect(seen.blocker?.words).toBe("Running late: the words are waiting for approval.");
    const row = seen.rows.find((one) => one.rule === "running_late")!;
    expect(row.draft?.body).toBe("Hi Dana, Alpha Cleaning here. Our updated arrival estimate is 11:05 AM. Does that still work for you? Reply here if you need another time. Reply STOP to opt out.");
    expect(await refusal(s.as.mutation(api.notices.approve, { companyId: s.companyId, obligationId: row.id, seen: row.seen - 1 }))).toContain("changed since you opened them");
    await s.as.mutation(api.notices.approve, { companyId: s.companyId, obligationId: row.id, seen: row.seen });
    // Two people pressing it is one message.
    expect(await refusal(s.as.mutation(api.notices.approve, { companyId: s.companyId, obligationId: row.id, seen: row.seen }))).toContain("already decided");
    await flush(s.t);
    expect(textsTo()).toEqual([row.draft!.body]);
    expect(await openTasks(s.t, s.companyId, /running late/)).toEqual([]);
  });

  it("never approved, it stops waiting once its arrival time has passed, and the to-do to reach them stays", async () => {
    const s = await visit({ rules: LATE });
    await s.allow("dispatch.notify_running_late", "propose");
    await report(s, 60);
    await pass(s.t, 62 * MINUTE);
    const [row] = await obligations(s.t, s.companyId, "running_late");
    expect(row).toMatchObject({ state: "blocked", code: "not_approved" });
    expect(row.draft).toBeUndefined();
    expect(textsTo()).toEqual([]);
    expect(await openTasks(s.t, s.companyId, /running late/)).toHaveLength(1);
    const seen = (await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId: s.jobId, asOf: Date.now() })).notices;
    expect(seen.blocker?.words).toBe("Running late: Nobody approved it before the arrival time it named, so it wasn't sent.");
  });

  it.each(["execute_and_report", "execute"] as const)("%s: it goes at once, and nobody is left a to-do", async (level) => {
    const s = await visit({ rules: LATE });
    await s.allow("dispatch.notify_running_late", level);
    await report(s);
    expect(textsTo()).toHaveLength(1);
    expect(await openTasks(s.t, s.companyId, /running late/)).toEqual([]);
    const reported = (await s.t.run((ctx) => ctx.db.query("events").collect())).filter((row) => row.type === "dispatch.reported" && row.data?.action === "dispatch.notify_running_late");
    expect(reported).toHaveLength(level === "execute_and_report" ? 1 : 0);
  });

  it("Off: nothing goes and the office keeps its to-do", async () => {
    const s = await visit({ rules: LATE });
    await s.allow("dispatch.notify_running_late", "off");
    await report(s);
    expect(textsTo()).toEqual([]);
    expect(await obligations(s.t, s.companyId, "running_late")).toEqual([]);
    expect(await openTasks(s.t, s.companyId, /late/i)).toHaveLength(1);
  });

  it("a newer estimate replaces the draft, and an approval of the old one is refused", async () => {
    const s = await visit({ rules: LATE });
    await s.allow("dispatch.notify_running_late", "propose");
    await report(s, 60);
    const [old] = await obligations(s.t, s.companyId, "running_late");
    await s.t.mutation(api.links.reportDelayJob, { token: s.jobToken, etaMinutes: 90, reason: "Still stuck" });
    await flush(s.t);
    const rows = await obligations(s.t, s.companyId, "running_late");
    expect(rows.map((row) => row.state)).toEqual(["superseded", "awaiting_approval"]);
    expect(await refusal(s.as.mutation(api.notices.approve, { companyId: s.companyId, obligationId: old._id, seen: old.updatedAt }))).toContain("already decided");
    await s.as.mutation(api.notices.approve, { companyId: s.companyId, obligationId: rows[1]._id, seen: rows[1].updatedAt });
    await flush(s.t);
    expect(textsTo()).toHaveLength(1);
    expect(textsTo()[0]).toContain("11:35 AM");
  });

  it("told already, they hear again only when the time moved by ten minutes or more", async () => {
    const s = await visit({ rules: LATE });
    await s.allow("dispatch.notify_running_late", "execute");
    await report(s, 60);
    await s.t.mutation(api.links.reportDelayJob, { token: s.jobToken, etaMinutes: 65, reason: "Nearly" });
    await flush(s.t);
    expect(textsTo()).toHaveLength(1);
    await s.t.mutation(api.links.reportDelayJob, { token: s.jobToken, etaMinutes: 100, reason: "Accident ahead" });
    await flush(s.t);
    expect(textsTo()).toHaveLength(2);
    expect(textsTo()[1]).toContain("11:45 AM");
  });

  it("arriving, or being replaced, ends a draft nobody has sent", async () => {
    for (const end of ["arrive", "replaced"] as const) {
      const s = await visit({ rules: LATE });
      await s.allow("dispatch.notify_running_late", "propose");
      await report(s);
      const [draft] = await obligations(s.t, s.companyId, "running_late");
      if (end === "arrive") await s.t.mutation(api.links.checkInJob, { token: s.jobToken });
      else await s.t.mutation(api.links.cannotAttendJob, { token: s.jobToken, reason: "The car broke down" });
      await flush(s.t);
      expect((await obligations(s.t, s.companyId, "running_late"))[0].state).toBe("superseded");
      expect(await refusal(s.as.mutation(api.notices.approve, { companyId: s.companyId, obligationId: draft._id, seen: draft.updatedAt }))).toContain("already decided");
      await pass(s.t, 10 * MINUTE);
      expect(textsTo()).toEqual([]);
      mockOutbox.length = 0;
    }
  });

  it.each(["they drop out", "the office takes them off"] as const)("a client who was given an arrival time is put right when %s: somebody is asked to, once", async (how) => {
    const s = await visit({ rules: LATE });
    await s.allow("dispatch.notify_running_late", "execute");
    await report(s);
    expect(textsTo()).toHaveLength(1);
    // Told, so nobody has anything to do about it yet.
    expect(await openTasks(s.t, s.companyId, /^Tell Dana/)).toEqual([]);
    if (how === "they drop out") await s.t.mutation(api.links.cannotAttendJob, { token: s.jobToken, reason: "The car broke down" });
    else await s.as.mutation(api.assignments.release, { companyId: s.companyId, assignmentId: s.assignmentId, reason: "Sent to another visit" });
    await flush(s.t);
    const asked = await openTasks(s.t, s.companyId, /^Tell Dana/);
    expect(asked.map((row) => row.title)).toEqual(["Tell Dana Whitfield their cleaner has changed"]);
    expect(asked[0].openQuestion).toContain("was given Lena's arrival time, and Lena is no longer on this visit");
    // Nobody knows yet who is coming, so nothing is sent by itself.
    expect(textsTo()).toHaveLength(1);
  });

  it("raises later visits for the office by their times, and names no other client", async () => {
    const s = await visit({ rules: LATE });
    const other = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Priya Raman", kind: "home" });
    const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId: other, kind: "home", address: { line1: "9 Oak Ave", city: "Austin", region: "TX", postalCode: "78701" } });
    await s.t.run(async (ctx) => {
      const jobId = await ctx.db.insert("jobs", { ...(await ctx.db.get(s.jobId))!, _id: undefined, _creationTime: undefined, customerId: other, propertyId, startsAt: JOB_START + 3 * HOUR, endsAt: JOB_START + 5 * HOUR, status: "scheduled" } as never);
      await ctx.db.insert("assignments", { ...(await ctx.db.get(s.assignmentId))!, _id: undefined, _creationTime: undefined, jobId, jobStartsAt: JOB_START + 3 * HOUR } as never);
    });
    await s.allow("dispatch.notify_running_late", "execute");
    await report(s, 150);
    const [task] = await openTasks(s.t, s.companyId, /Later visits affected/);
    expect(task.openQuestion).toContain("1:00 PM visit");
    expect(textsTo().join(" ")).not.toMatch(/Priya|Oak Ave|1:00 PM/);
  });
});

// ── Moves and cancellations ──────────────────────────────────────────────────────────────────────

describe("When a change's message can't do its job", () => {
  it("a notice of a move that was waiting when this shipped is still asked whether it is true", async () => {
    for (const [change, status] of [["none", "delivered"], ["moved", "not_sent"], ["cancelled", "not_sent"]] as const) {
      const s = await visit({ state: "off" });
      mockOutbox.length = 0;
      const messageId = await s.t.run(async (ctx) => {
        const job = (await ctx.db.get(s.jobId))!;
        // As Calendar queued it before: no notice of its own, and the time it names in its key.
        const id = await ctx.db.insert("messages", { companyId: s.companyId, purpose: "customer_message", channel: "sms", customerId: job.customerId, jobId: job._id, to: CLIENT_PHONE, body: "Your visit has moved.", dedupeKey: `calendar-move:${job._id}:${job.startsAt}`, status: "queued", attempts: 0, queuedAt: Date.now() });
        if (change === "moved") await ctx.db.patch(job._id, { startsAt: job.startsAt + HOUR });
        if (change === "cancelled") await ctx.db.patch(job._id, { status: "cancelled" });
        return id;
      });
      await s.t.action(internal.messaging.deliver, { messageId });
      await flush(s.t);
      expect((await s.t.run((ctx) => ctx.db.get(messageId)))?.status).toBe(status);
      expect(textsTo()).toHaveLength(status === "delivered" ? 1 : 0);
    }
  });

  const cancel = (s: Awaited<ReturnType<typeof visit>>, client: "notify" | "told" | "none" = "notify") => s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId: s.jobId, reason: "Client asked", client });

  it("cancelling stands when they can't be reached: one to-do, with a time, and nobody called told", async () => {
    const s = await visit({ phone: null });
    const preview = await s.as.query(api.jobs.cancelPreview, { companyId: s.companyId, jobId: s.jobId });
    expect(preview.customerNotice).toMatchObject({ ready: false });
    expect(preview.crew.map((row) => row.name)).toEqual(["Lena"]);
    const result = await cancel(s);
    expect(result.customerNotice.status).toBe("not_sent");
    await flush(s.t);
    expect((await s.job(s.jobId)).job.status).toBe("cancelled");
    const tasks = await openTasks(s.t, s.companyId, /^Tell Dana Whitfield their visit is cancelled$/);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].dueAt).toBeGreaterThan(Date.now());
    expect(tasks[0].dueAt).toBeLessThan(JOB_START);
    const [row] = await obligations(s.t, s.companyId, "visit_cancelled");
    await s.as.mutation(api.notices.markContacted, { companyId: s.companyId, obligationId: row._id, note: "Called, spoke to her" });
    await s.as.mutation(api.notices.markContacted, { companyId: s.companyId, obligationId: row._id });
    const [met] = await obligations(s.t, s.companyId, "visit_cancelled");
    expect(met).toMatchObject({ state: "met", override: { note: "Called, spoke to her" } });
    expect(await openTasks(s.t, s.companyId, /Dana/)).toEqual([]);
  });

  it("“I already told them” keeps who and when, and sends nothing", async () => {
    const s = await visit();
    const result = await cancel(s, "told");
    expect(result.customerNotice.status).toBe("told");
    await flush(s.t);
    expect(textsTo()).toEqual([]);
    const [row] = await obligations(s.t, s.companyId, "visit_cancelled");
    expect(row.override?.at).toBe(row.createdAt);
    const data = await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId: s.jobId, asOf: Date.now() });
    expect(data.notices.lastConfirmed).toMatchObject({ how: "told", label: "Visit cancelled" });
  });

  it("falls back to email when the text definitely didn't arrive, and stops there", async () => {
    const s = await visit({ phone: "+15125550001", email: CLIENT_EMAIL });
    await cancel(s);
    await flush(s.t);
    expect(emailsTo()).toHaveLength(1);
    expect((await obligations(s.t, s.companyId, "visit_cancelled"))[0].state).toBe("delivered");
    expect(await openTasks(s.t, s.companyId, /Dana/)).toEqual([]);
  });

  it("STOP is never worked around by switching to email", async () => {
    const s = await visit({ phone: "+15125550007", email: CLIENT_EMAIL });
    await cancel(s);
    await flush(s.t);
    expect(textsTo("+15125550007")).toEqual([]);
    expect(emailsTo()).toEqual([]);
    expect(await openTasks(s.t, s.companyId, /Dana/)).toHaveLength(1);
  });

  it("STOP that arrives while a message waits for morning stops it", async () => {
    const s = await visit();
    vi.setSystemTime(NOW - 1 * HOUR + 24 * HOUR);
    const preview = await s.as.query(api.jobs.cancelPreview, { companyId: s.companyId, jobId: s.jobId });
    // 5 AM: it can go, but not yet, and the person choosing is told when.
    expect(preview.customerNotice.ready).toBe(true);
    expect(preview.customerNotice.words).toContain("but not yet");
    expect((await cancel(s)).customerNotice.status).toBe("held");
    await s.t.run((ctx) => addSuppression(ctx, { companyId: s.companyId, channel: "sms", address: CLIENT_PHONE, scope: "all", reason: "stop_keyword", at: Date.now(), actor: { kind: "system" } }));
    await pass(s.t, 4 * HOUR);
    expect(textsTo()).toEqual([]);
    expect(await openTasks(s.t, s.companyId, /Dana/)).toHaveLength(1);
  });

  it("a notice waiting for an address that is no longer theirs never goes there: a client's email or phone, or a cleaner's", async () => {
    for (const kind of ["email", "phone", "cleaner"] as const) {
      const s = await visit(kind === "email" ? { phone: null, email: CLIENT_EMAIL } : kind === "cleaner" ? { rules: { report_approved: { enabled: true } } } : {});
      // The provider is down, so it waits.
      setMockOutage(true);
      const id = await s.t.run(async (ctx) => {
        const own = (await ctx.db.get(s.companyId))!;
        const job = (await ctx.db.get(s.jobId))!;
        const cleaner = (await ctx.db.get((await ctx.db.get(s.assignmentId))!.cleanerId))!;
        await ctx.db.patch(job._id, kind === "cleaner" ? { status: "completed", completionReview: { decision: "closed", at: Date.now(), by: (await ctx.db.query("members").first())!._id } } : { status: "cancelled" });
        const row = await owe(ctx, { company: own, rule: kind === "cleaner" ? "report_approved" : "visit_cancelled", moment: `${job._id}`, ...(kind === "cleaner" ? { cleaner, assignmentId: s.assignmentId } : { customer: (await ctx.db.get(job.customerId))! }), jobId: job._id, visitAt: job.startsAt, expiresAt: Date.now() + 24 * HOUR, vars: { first_name: "Dana", company: "Alpha Cleaning", service: "standard visit", when: "Tuesday", day: "Tuesday" } as never, byPerson: true, actor: { kind: "system" } } as never);
        const message = (await ctx.db.query("messages").withIndex("by_obligation", (q) => q.eq("obligationId", row!._id)).first())!;
        if (kind === "cleaner") await ctx.db.patch(cleaner._id, { phone: "+15125550177" });
        else await ctx.db.patch(job.customerId, kind === "email" ? { email: "new@example.com" } : { phone: "+15125550177" });
        return message._id;
      });
      const [sms, mail] = [mockOutbox.length, mockEmails.length];
      setMockOutage(false);
      await s.t.action(internal.messaging.deliver, { messageId: id });
      await flush(s.t);
      expect([kind, await s.t.run(async (ctx) => (await ctx.db.get(id))?.refusal)]).toEqual([kind, "address_changed"]);
      expect([kind, mockOutbox.length - sms, mockEmails.length - mail]).toEqual([kind, 0, 0]);
      // What matters is somebody's to do.
      if (kind !== "cleaner") expect(await openTasks(s.t, s.companyId, /Dana/)).toHaveLength(1);
      mockOutbox.length = 0;
      mockEmails.length = 0;
    }
  });

  it("never repeats a text it lost track of, and asks a person instead", async () => {
    const s = await visit({ phone: "+15125550006", email: CLIENT_EMAIL });
    await cancel(s);
    await flush(s.t);
    // Accepted by the provider, then the connection died. Nobody knows, so nothing more goes, by any channel.
    await pass(s.t, 6 * MINUTE);
    await s.t.mutation(internal.messaging.sweepStuck, {});
    await flush(s.t);
    expect(mockOutbox.filter((row) => row.to === "+15125550006" && row.result === "accepted")).toHaveLength(1);
    expect(emailsTo()).toEqual([]);
    const [row] = await obligations(s.t, s.companyId, "visit_cancelled");
    expect(row.state).toBe("unknown");
    expect(await refusal(s.as.mutation(api.notices.retry, { companyId: s.companyId, obligationId: row._id }))).toContain("Nobody knows yet");
    expect(await openTasks(s.t, s.companyId, /Dana/)).toHaveLength(1);
  });

  it("rides out a provider's outage with one message, and one charge's worth of sends", async () => {
    const s = await visit();
    setMockOutage(true);
    await cancel(s);
    await flush(s.t);
    expect(mockOutbox.filter((row) => row.to === CLIENT_PHONE && row.result === "accepted")).toEqual([]);
    setMockOutage(false);
    await pass(s.t, 30 * MINUTE);
    expect(mockOutbox.filter((row) => row.to === CLIENT_PHONE && row.result === "accepted")).toHaveLength(1);
    expect(await obligations(s.t, s.companyId, "visit_cancelled")).toHaveLength(1);
  });

  it("the same delivery report ten times changes nothing more", async () => {
    const s = await visit({ phone: "+15125550004" });
    await cancel(s);
    await flush(s.t);
    const [message] = (await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose === "visit_notice");
    for (let i = 0; i < 10; i += 1) await s.t.mutation(internal.messaging.receipt, { provider: "mock", eventId: "evt-1", providerMessageId: message.providerMessageId!, outcome: "delivered" });
    // A late report that it was only sent never takes a delivery back.
    await s.t.mutation(internal.messaging.receipt, { provider: "mock", eventId: "evt-0", providerMessageId: message.providerMessageId!, outcome: "sent" } as never).catch(() => null);
    const [row] = await obligations(s.t, s.companyId, "visit_cancelled");
    expect(row.state).toBe("delivered");
    const events = (await s.t.run((ctx) => ctx.db.query("events").collect())).filter((one) => one.type === "notice.delivered");
    expect(events).toHaveLength(1);
  });

  it("a visit that moves again leaves one to-do, about the time it has now", async () => {
    const s = await visit({ phone: null });
    vi.setSystemTime(NOW + 4 * HOUR);
    for (const hours of [1, 2]) {
      const to = { startsAt: JOB_START + hours * HOUR, endsAt: JOB_START + (hours + 2) * HOUR };
      const preview = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId: s.jobId, ...to });
      await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: s.jobId, ...to, version: preview.version, client: "notify" });
      await flush(s.t);
    }
    expect(await openTasks(s.t, s.companyId, /^Tell Dana/)).toHaveLength(1);
    expect((await obligations(s.t, s.companyId, "visit_moved")).map((row) => row.state)).toEqual(["superseded", "blocked"]);
  });

  it("moved and put back before anyone was told, there is nothing to tell them", async () => {
    const s = await visit();
    // 5 AM: the first message would wait for eight.
    vi.setSystemTime(NOW - 1 * HOUR);
    const move = async (hours: number) => {
      const to = { startsAt: JOB_START + hours * HOUR, endsAt: JOB_START + (hours + 2) * HOUR };
      const preview = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId: s.jobId, ...to });
      const result = await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: s.jobId, ...to, version: preview.version, client: "notify" });
      return { preview, result };
    };
    await move(2);
    const back = await move(0);
    expect(back.preview.customerNotice).toMatchObject({ nothing: true, words: "They were never told about the other time, so there is nothing to correct." });
    expect(back.result.customerNotice.status).toBe("told");
    await pass(s.t, 4 * HOUR);
    expect(textsTo()).toEqual([]);
    expect(await openTasks(s.t, s.companyId, /^Tell Dana/)).toEqual([]);
  });

  it("moved and put back when nobody knows whether the first text arrived: they are told", async () => {
    const s = await visit({ phone: "+15125550006" });
    vi.setSystemTime(NOW + 4 * HOUR);
    for (const hours of [2, 0]) {
      const to = { startsAt: JOB_START + hours * HOUR, endsAt: JOB_START + (hours + 2) * HOUR };
      const preview = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId: s.jobId, ...to });
      await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: s.jobId, ...to, version: preview.version, client: "notify" });
      await flush(s.t);
      await pass(s.t, 6 * MINUTE);
      await s.t.mutation(internal.messaging.sweepStuck, {});
      await flush(s.t);
    }
    const bodies = mockOutbox.filter((row) => row.to === "+15125550006" && row.result === "accepted").map((row) => row.body);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toContain("has moved from Tuesday, March 2, between 12 and 12:30 PM to Tuesday, March 2, between 10 and 10:30 AM");
  });

  it("moved, then cancelled, before they heard: the visit they know of is the one called off", async () => {
    const s = await visit();
    // 5 AM the day before: it waits for morning.
    vi.setSystemTime(NOW - 1 * HOUR);
    const to = { startsAt: s.startsAt + 48 * HOUR, endsAt: s.startsAt + 50 * HOUR };
    const plan = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId: s.jobId, ...to });
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: s.jobId, ...to, version: plan.version, client: "notify" });
    const preview = await s.as.query(api.jobs.cancelPreview, { companyId: s.companyId, jobId: s.jobId });
    await cancel(s);
    await pass(s.t, 4 * HOUR);
    expect(textsTo()).toHaveLength(1);
    expect(textsTo()[0]).toContain("Tuesday, March 2");
    expect(textsTo()[0]).not.toContain("March 4");
    expect(preview.customerNotice.message!.body).toBe(textsTo()[0]);
  });

  it("two moves in a row: the first notice doesn't go after the second is made", async () => {
    const s = await visit();
    vi.setSystemTime(NOW - 1 * HOUR);
    const move = async (hours: number) => {
      const to = { startsAt: JOB_START + hours * HOUR, endsAt: JOB_START + (hours + 2) * HOUR };
      const preview = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId: s.jobId, ...to });
      return s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: s.jobId, ...to, version: preview.version, client: "notify" });
    };
    expect((await move(2)).customerNotice.status).toBe("held");
    expect((await move(4)).customerNotice.status).toBe("held");
    await pass(s.t, 4 * HOUR);
    expect(textsTo()).toHaveLength(1);
    // They were never told about noon, so the old time named is the one they had.
    expect(textsTo()[0]).toContain("has moved from Tuesday, March 2, between 10 and 10:30 AM to Tuesday, March 2, between 2 and 2:30 PM");
    expect((await obligations(s.t, s.companyId, "visit_moved")).map((row) => row.state)).toEqual(["superseded", "delivered"]);
  });
});

// ── The work reported ────────────────────────────────────────────────────────────────────────────

describe("Reports, approval and the client's summary", () => {
  const RULES = { completion_missing: { enabled: true }, report_approved: { enabled: true }, visit_summary: { enabled: true } };

  async function working(rules = RULES) {
    const s = await visit({ rules, email: CLIENT_EMAIL });
    vi.setSystemTime(JOB_START);
    await s.t.mutation(api.links.checkInJob, { token: s.jobToken });
    await flush(s.t);
    mockOutbox.length = 0;
    return s;
  }

  it("asks only the cleaner whose report is missing, once, then a manager", async () => {
    const s = await working();
    const asked = () => textsTo(s.phone.Lena).filter((body) => body.includes("don't have your report"));
    const watch = async (at: number) => {
      vi.setSystemTime(at);
      await s.t.run((ctx) => watchJob(ctx, s.jobId));
      await flush(s.t);
    };
    // Due to finish at noon. Nothing before 45 minutes after that.
    await watch(JOB_START + 2 * HOUR + 40 * MINUTE);
    expect(asked()).toEqual([]);
    await watch(JOB_START + 2 * HOUR + 46 * MINUTE);
    await watch(JOB_START + 2 * HOUR + 50 * MINUTE);
    expect(asked()).toHaveLength(1);
    expect(await openTasks(s.t, s.companyId, /^Get Lena's report/)).toEqual([]);
    await watch(JOB_START + 3 * HOUR + 35 * MINUTE);
    await watch(JOB_START + 3 * HOUR + 40 * MINUTE);
    expect(asked()).toHaveLength(1);
    expect(asked()[0]).toMatch(/submit it here: https:\/\/\S+$/);
    expect(await openTasks(s.t, s.companyId, /^Get Lena's report/)).toHaveLength(1);
    expect(textsTo().filter((body) => body.includes("report"))).toEqual([]);
  });

  it("says approved only after a manager's review, and never for a visit closed without one", async () => {
    const s = await working();
    vi.setSystemTime(JOB_START + 2 * HOUR);
    await s.t.mutation(api.links.submitJob, { token: s.jobToken, incomplete: false });
    await flush(s.t);
    expect(textsTo(s.phone.Lena).filter((body) => body.includes("approved"))).toEqual([]);
    await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId: s.jobId, decision: "close" });
    await flush(s.t);
    expect(textsTo(s.phone.Lena).filter((body) => body.includes("approved"))).toEqual(["Hi Lena, Alpha Cleaning approved your report for Tuesday, March 2, between 10 and 10:30 AM."]);
    const [mail] = emailsTo();
    expect(mail.subject).toBe("Your standard visit on Tuesday, March 2 is finished");
    expect(mail.text).not.toMatch(/Lena|\$/);

    const other = await working();
    await other.as.mutation(api.jobs.closeWithoutReview, { companyId: other.companyId, jobId: other.jobId, reason: "Crew left early" });
    await flush(other.t);
    expect(textsTo(other.phone.Lena).filter((body) => body.includes("approved"))).toEqual([]);
  });

  it("sends no summary while the client has a concern open", async () => {
    const s = await working();
    vi.setSystemTime(JOB_START + 2 * HOUR);
    await s.t.mutation(api.links.submitJob, { token: s.jobToken, incomplete: false });
    await s.as.mutation(api.retentionAgent.openCase, { companyId: s.companyId, customerId: s.customerId, jobId: s.jobId, description: "The shower was not cleaned.", origin: "conversation" });
    await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId: s.jobId, decision: "close" });
    await flush(s.t);
    expect(emailsTo()).toEqual([]);
  });
});

// ── Who may see and change them ──────────────────────────────────────────────────────────────────

describe("Settings", () => {
  it("only Owners and Managers see them, only the Owner turns them on or publishes words, and no other company reaches them", async () => {
    const s = await reachable();
    const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    const office = await addMember(s.t, s.as, s.companyId, "office-a", "office");
    const rival = await company(s.t, "owner-b", "Bravo Cleaning");
    expect((await manager.query(api.notices.overview, { companyId: s.companyId })).rules).toHaveLength(24);
    for (const [who, call] of [
      ["office reads", () => office.query(api.notices.overview, { companyId: s.companyId })],
      ["office saves", () => office.mutation(api.notices.saveRule, { companyId: s.companyId, rule: "arrived", choice: { enabled: true }, expectedRevision: 1 })],
      ["manager turns on", () => manager.mutation(api.notices.setState, { companyId: s.companyId, state: "off", expectedRevision: 1 })],
      ["manager publishes", () => manager.mutation(api.notices.publishWords, { companyId: s.companyId, rule: "arrived", version: 1 })],
      ["another company reads", () => rival.as.query(api.notices.overview, { companyId: s.companyId })],
      ["another company pauses", () => rival.as.mutation(api.notices.pause, { companyId: s.companyId })],
      ["nobody signed in", () => s.t.query(api.notices.overview, { companyId: s.companyId })],
      ["a stranger", () => s.t.withIdentity(person("stranger")).query(api.notices.overview, { companyId: s.companyId })],
    ] as const) expect(await refusal(call()), who).not.toBe("");
  });

  it("says which other name a customer could meet: the one the carriers have, whatever Settings was changed to since", async () => {
    const s = await reachable();
    const names = async () => {
      const { identity } = await s.as.query(api.notices.overview, { companyId: s.companyId });
      return { shown: identity.name, registered: identity.registeredName, agents: identity.textingName };
    };
    const file = (displayName: string, status: "active" | "rejected", requestedAt: number) =>
      s.t.run(async (ctx) => {
        const owner = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).first())!;
        const brand = { displayName, companyName: displayName, phone: "+15125550100", street: "1 Main St", city: "Austin", state: "TX", postalCode: "78701", email: "owner@example.com", website: "https://example.com", vertical: "PROFESSIONAL" };
        await ctx.db.insert("textingRequests", { companyId: s.companyId, status, phoneNumber: "+15125550100", brand, consentWording: "Reply STOP to opt out.", requestedBy: owner._id, requestedAt } as never);
      });
    const { shown } = await names();
    await s.as.mutation(api.compliance.updateMessaging, { companyId: s.companyId, senderName: shown!.toUpperCase() });
    // Nothing filed, and the sender name differs only in its capitals.
    expect(await names()).toEqual({ shown, registered: null, agents: null });
    await file("Holdings Nine LLC", "active", 1);
    await s.as.mutation(api.compliance.updateMessaging, { companyId: s.companyId, senderName: "Holdings Nine LLC" });
    expect(await names()).toEqual({ shown, registered: "Holdings Nine LLC", agents: "Holdings Nine LLC" });
    // Changing the sender name in Settings puts the agents right, and says nothing to the carriers.
    await s.as.mutation(api.compliance.updateMessaging, { companyId: s.companyId, senderName: shown! });
    expect(await names()).toEqual({ shown, registered: "Holdings Nine LLC", agents: null });
    // A newer request that was turned down registered nothing.
    await file(shown!, "rejected", 2);
    expect((await names()).registered).toBe("Holdings Nine LLC");
    // Turning them on stays the Owner's choice.
    const { revision } = await s.as.query(api.notices.overview, { companyId: s.companyId });
    await s.as.mutation(api.notices.setState, { companyId: s.companyId, state: "off", expectedRevision: revision });
    await s.as.mutation(api.notices.setState, { companyId: s.companyId, state: "on", expectedRevision: revision + 1 });
    expect((await s.as.query(api.notices.overview, { companyId: s.companyId })).state).toBe("on");
  });

  it("a second tab can't undo a newer save, and a time outside the range is refused", async () => {
    const s = await reachable();
    const save = (minutes: number, expectedRevision: number) => s.as.mutation(api.notices.saveRule, { companyId: s.companyId, rule: "reminder_day_before", choice: { enabled: true, minutes }, expectedRevision });
    await save(20 * 60, 1);
    expect(await refusal(save(24 * 60, 1))).toContain("Someone else saved");
    expect(await refusal(save(5, 2))).toContain("Choose a time from");
    expect(await refusal(s.as.mutation(api.notices.saveRule, { companyId: s.companyId, rule: "arrived", choice: { enabled: true, email: true }, expectedRevision: 2 }))).toContain("doesn't go by email");
  });

  it("words are drafted, previewed, published, used, and taken back", async () => {
    const s = await visit({ rules: { arrived: { enabled: true } } });
    const words = { sms: "{company}: we are here, {first_name}, since {time}.", subject: "", preheader: "", email: "", action: "" };
    expect(await refusal(s.as.mutation(api.notices.saveWords, { companyId: s.companyId, rule: "arrived", words: { ...words, sms: "We're here. See https://evil.example" }, expectedVersion: 0 }))).toContain("Leave web addresses out");
    const { version } = await s.as.mutation(api.notices.saveWords, { companyId: s.companyId, rule: "arrived", words, expectedVersion: 0 });
    const shown = await s.as.query(api.notices.template, { companyId: s.companyId, rule: "arrived" });
    expect(shown!.preview.sms!.body).toBe("Alpha Cleaning: we are here, Maya, since 9:12 AM.");
    expect(shown!.current.version).toBe(0);
    await s.as.mutation(api.notices.publishWords, { companyId: s.companyId, rule: "arrived", version });
    vi.setSystemTime(JOB_START + 3 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: s.jobToken });
    await flush(s.t);
    expect(textsTo()).toEqual(["Alpha Cleaning: we are here, Dana, since 10:03 AM. Reply STOP to opt out."]);
    await s.as.mutation(api.notices.restoreWords, { companyId: s.companyId, rule: "arrived", version: 0 });
    const after = await s.as.query(api.notices.template, { companyId: s.companyId, rule: "arrived" });
    expect(after!.current).toMatchObject({ version: 2, words: { sms: expect.stringContaining("Your cleaning started") } });
    expect(after!.versions.map((row) => [row.version, row.status])).toEqual([[2, "published"], [1, "retired"]]);
  });

  it("a captured test is the same letter as the preview, and reaches no provider", async () => {
    const s = await reachable();
    const before = mockEmails.length + mockOutbox.length;
    for (const rule of ["visit_moved", "visit_cancelled", "plan_changed", "running_late", "visit_summary", "assignment_email"] as const) {
      const captured = await s.as.mutation(api.notices.captureTest, { companyId: s.companyId, rule });
      expect(captured.problem, rule).toBeNull();
      expect(captured.agrees, rule).toBe(true);
    }
    await flush(s.t);
    expect(mockEmails.length + mockOutbox.length).toBe(before);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.obligationId).length)).toBe(0);
  });

  it("the cleaner's own link carries nothing about what the client was told", async () => {
    const s = await visit({ rules: DAY_OF });
    const job = JSON.stringify(await s.t.query(api.links.job, { token: linkFor(s.phone.Lena, "job") }));
    expect(job).not.toMatch(/noticeObligations|Dana Whitfield told|\+15125550188/);
  });
});
