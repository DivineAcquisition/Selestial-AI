import { describe, expect, it } from "vitest";

import { arrivalClock, askState, inCycle, nudgeKey, reachedBy } from "./arrival";

const MINUTE = 60_000;
const TEN = Date.UTC(2027, 2, 2, 16, 0);
const at = (hours: number, minutes: number, seconds = 0) => TEN + ((hours - 10) * 60 + minutes) * MINUTE + seconds * 1000;
const waits = { contactAfterMinutes: 10, alertAfterMinutes: 20, noShowAfterMinutes: 40 };
const job = { startsAt: TEN, arrivalWindowMinutes: 30 };
const late = (etaAt: number) => ({ reportedAt: TEN, etaAt });

describe("the arrival clock", () => {
  it("counts from the window's end, and from a later ETA instead", () => {
    expect(arrivalClock(job, {}, waits)).toMatchObject({ windowEndsAt: at(10, 30), etaAt: null, deadlineAt: at(10, 30), contactAt: at(10, 40), alertAt: at(10, 50), noShowAt: at(11, 10), moved: false });
    expect(arrivalClock(job, { late: late(at(11, 0)) }, waits)).toMatchObject({ windowEndsAt: at(10, 30), deadlineAt: at(11, 0), contactAt: at(11, 10), alertAt: at(11, 20), noShowAt: at(11, 40), moved: false });
  });

  it("never lets an ETA inside the window bring anything forward", () => {
    expect(arrivalClock(job, { late: late(at(10, 10)) }, waits)).toMatchObject({ deadlineAt: at(10, 30), noShowAt: at(11, 10) });
  });

  it("counts nobody late from before they took the visit", () => {
    // Taken at 10:50, after the window: the waits run from then. Taken before it closed, nothing changes.
    expect(arrivalClock(job, { respondedAt: at(10, 50, 20) }, waits)).toMatchObject({ windowEndsAt: at(10, 30), deadlineAt: at(10, 50), contactAt: at(11, 0), alertAt: at(11, 10), noShowAt: at(11, 30), moved: false });
    expect(arrivalClock(job, { respondedAt: at(10, 20) }, waits).deadlineAt).toBe(at(10, 30));
    expect(arrivalClock(job, { respondedAt: at(10, 50), late: late(at(11, 15)) }, waits).deadlineAt).toBe(at(11, 15));
  });

  it("keeps a window of zero minutes as the start itself", () => {
    expect(arrivalClock({ startsAt: TEN, arrivalWindowMinutes: 0 }, {}, waits)).toMatchObject({ windowEndsAt: TEN, contactAt: at(10, 10), noShowAt: at(10, 40) });
    expect(arrivalClock({ startsAt: TEN }, {}, waits).deadlineAt).toBe(TEN);
  });

  it("gives a cleaner asked late the whole wait from when they were asked", () => {
    // Asked at 11:30, an hour after the window: 10 minutes to the alert and 30 to a no-show, as the Owner set them.
    const asked = { contact: { stage: "contacted" as const, contactedAt: at(11, 30, 7) } };
    expect(arrivalClock(job, asked, waits)).toMatchObject({ alertAt: at(11, 40), noShowAt: at(12, 0), moved: true });
    // An alert that ran late moves the no-show too.
    expect(arrivalClock(job, { contact: { ...asked.contact, stage: "operator_alerted", alertedAt: at(11, 55) } }, waits).noShowAt).toBe(at(12, 15));
    // An alert from before they were asked said nobody could ask them. It is not a step they answered to.
    expect(arrivalClock(job, { contact: { ...asked.contact, alertedAt: at(10, 50) } }, waits)).toMatchObject({ alertAt: at(11, 40), noShowAt: at(12, 0) });
  });

  it("counts a cleaner nobody has asked as asked now at the earliest, for a screen", () => {
    expect(arrivalClock(job, {}, waits, at(11, 30)).noShowAt).toBe(at(12, 0));
    expect(arrivalClock(job, {}, waits, at(10, 35)).noShowAt).toBe(at(11, 10));
  });

  it("names each cycle's question by its deadline, so an old text never answers for a new ETA", () => {
    const first = arrivalClock(job, {}, waits);
    const second = arrivalClock(job, { late: late(at(11, 0)) }, waits);
    expect(inCycle(nudgeKey("a1", first), "a1", first)).toBe(true);
    expect(inCycle(`${nudgeKey("a1", first)}:after:m1`, "a1", first)).toBe(true);
    expect(inCycle(nudgeKey("a1", first), "a1", second)).toBe(false);
    expect(inCycle(nudgeKey("a2", first), "a1", first)).toBe(false);
  });
});

describe("whether a cleaner was asked", () => {
  const base = { clock: arrivalClock(job, {}, waits), now: at(10, 45), checkedIn: false, awaitingReview: false, skipped: false, blocked: null };
  const text = (status: string, problem?: string) => ({ status, problem }) as never;

  it("tells apart due, waiting for review, queued, held, sent, delivered, failed, unknown and blocked", () => {
    expect(askState({ ...base, text: null }).state).toBe("due");
    expect(askState({ ...base, text: null, now: at(10, 39) }).state).toBe("not_due");
    expect(askState({ ...base, text: null, awaitingReview: true }).state).toBe("awaiting_review");
    expect(askState({ ...base, text: null, blocked: "Dispatch is paused." })).toEqual({ state: "blocked", why: "Dispatch is paused." });
    for (const [status, state] of [["queued", "queued"], ["sending", "queued"], ["held", "held"], ["sent", "sent"], ["delivered", "delivered"], ["failed", "failed"], ["unconfirmed", "unknown"], ["not_sent", "blocked"]]) expect(askState({ ...base, text: text(status!) }).state, status).toBe(state);
    expect(askState({ ...base, checkedIn: true, text: text("sent") }).state).toBe("not_needed");
  });

  it("counts only a text the provider took", () => {
    for (const status of ["sent", "delivered"]) expect(reachedBy(text(status)), status).toBe(true);
    for (const status of ["queued", "sending", "held", "failed", "unconfirmed", "not_sent"]) expect(reachedBy(text(status)), status).toBe(false);
    expect(reachedBy(null)).toBe(false);
  });
});
