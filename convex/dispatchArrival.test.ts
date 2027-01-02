/**
 * @vitest-environment edge-runtime
 *
 * The arrival clock and the contact steps behind it. Two defects from the December audit are reproduced first: a
 * no-show counted from the original window after a cleaner gave a later ETA, and a paused Dispatch that marked a
 * cleaner as asked without asking them. Times are the audit's: a 10:00 AM visit with a 30-minute arrival window,
 * and the 10, 20 and 40 minute waits.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { HOUR, JOB_END, JOB_START, NOW, refusal } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { mockOutbox, resetMockProvider, setMockOutage } from "./lib/messaging/provider";

// The first test loads the whole backend, which can take longer than the default five seconds on a cold machine.
vi.setConfig({ testTimeout: 30_000 });

const MINUTE = 60_000;
/** "11:25" on the visit's morning, with seconds when they matter. */
const at = (clock: string) => {
  const [hours, minutes, seconds = 0] = clock.split(":").map(Number);
  return JOB_START + ((hours! - 10) * 60 + minutes!) * MINUTE + seconds! * 1000;
};
const asks = (row: { body: string }) => row.body.includes("check-in for your");
const nudges = () => mockOutbox.filter((row) => row.to === PHONES.Lena && asks(row) && row.result === "accepted");

/** A visit Lena accepted the day before, and what the tests ask about it. */
async function day() {
  vi.setSystemTime(NOW);
  resetMockProvider();
  const s = await setup();
  const a = await accepted(s);
  await s.t.run(async (ctx) => ctx.db.patch(a.jobId, { arrivalWindowMinutes: 30 }));
  const assignment = async () => (await s.t.run(async (ctx) => ctx.db.get(a.assignmentId)))!;
  const watch = async (clock: string) => {
    vi.setSystemTime(at(clock));
    await s.t.mutation(internal.dispatchOps.watch, { jobId: a.jobId });
    await flush(s.t);
    return assignment();
  };
  const member = async () => (await s.as.query(api.dispatchViews.liveJobs, { companyId: s.companyId, from: JOB_START - HOUR, to: JOB_END })).jobs.find((row) => row.jobId === a.jobId)?.crew[0];
  const eta = async (now: string, minutes: number) => {
    vi.setSystemTime(at(now));
    await s.t.mutation(api.links.reportDelayJob, { token: a.jobToken, etaMinutes: minutes, reason: "Traffic" });
    await flush(s.t);
  };
  const task = async () => (await s.tasks("needs_decision")).find((row) => row.title.startsWith("No check-in"));
  const reviews = async () => (await s.t.run(async (ctx) => ctx.db.query("approvals").collect())).filter((row) => row.proposal?.kind === "ask_cleaner");
  const texts = async () => (await s.t.run(async (ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose === "check_in_nudge");
  const pause = (agents: "dispatch"[]) => s.as.mutation(api.companies.setPausedAgents, { companyId: s.companyId, agents });
  return { ...s, ...a, assignment, watch, member, eta, pause, task, reviews, texts };
}

describe("Dispatch: one arrival clock", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("counts every step from the original window when nobody gave an ETA: 10:40, 10:50, 11:10", async () => {
    const d = await day();
    await d.allow("dispatch.declare_no_show");
    expect((await d.watch("10:39:59")).contact).toBeUndefined();
    expect((await d.watch("10:40")).contact).toMatchObject({ stage: "contacted" });
    expect((await d.watch("10:49:59")).contact?.stage).toBe("contacted");
    expect((await d.watch("10:50")).contact?.stage).toBe("operator_alerted");
    expect((await d.watch("11:09:59")).status).toBe("accepted");
    expect(await d.watch("11:10")).toMatchObject({ status: "cancelled", endCause: "no_show" });
  });

  for (const mode of ["propose", "execute"] as const)
    it(`counts every step from a later ETA (${mode === "execute" ? "Dispatch may declare a no-show" : "a person confirms"}): 11:10, 11:20, 11:40`, async () => {
      const d = await day();
      await d.allow("dispatch.declare_no_show", mode);
      await d.eta("10:05", 55);
      // Nothing is counted from the original window any more.
      expect((await d.watch("10:50")).contact).toBeUndefined();
      expect((await d.watch("11:09:59")).contact).toBeUndefined();
      expect((await d.watch("11:10")).contact?.stage).toBe("contacted");
      expect((await d.watch("11:20")).contact?.stage).toBe("operator_alerted");
      // The audit's defect: the 11:25 sweep flagged or declared a no-show.
      expect(await d.watch("11:25")).toMatchObject({ status: "accepted", contact: { stage: "operator_alerted" } });
      expect(await d.watch("11:39:59")).toMatchObject({ status: "accepted", contact: { stage: "operator_alerted" } });
      const decided = await d.watch("11:40");
      if (mode === "execute") expect(decided).toMatchObject({ status: "cancelled", endCause: "no_show" });
      else expect(decided).toMatchObject({ status: "accepted", contact: { stage: "no_show_suspected" } });
    });
});

describe("Dispatch: a cleaner nobody asked was not asked", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("keeps the question waiting while Dispatch is paused, and asks once when it resumes", async () => {
    const d = await day();
    await d.pause(["dispatch"]);
    // The audit's defect: this saved the cleaner as contacted, so the resumed Dispatch never asked.
    expect((await d.watch("10:40")).contact).toBeUndefined();
    expect(nudges()).toEqual([]);
    await d.pause([]);
    expect((await d.watch("10:45")).contact).toMatchObject({ stage: "contacted" });
    expect(nudges()).toHaveLength(1);
    await d.watch("10:46");
    expect(nudges()).toHaveLength(1);
  });

  it("gives the whole wait to a cleaner first asked after every deadline passed, and tells a person meanwhile", async () => {
    const d = await day();
    await d.allow("dispatch.declare_no_show");
    await d.pause(["dispatch"]);
    await d.watch("10:40");
    // The visit is at risk and nobody could ask. A person is told, and told that this is not a no-show.
    expect((await d.watch("10:50")).contact).toEqual({ stage: "operator_alerted", alertedAt: at("10:50") });
    expect((await d.task())?.openQuestion).toBe(
      "Lena has not checked in for Dana Whitfield's visit due Tue, Mar 2, arrive 10:00 AM to 10:30 AM. Nobody has asked them yet. Dispatch is paused, so it does nothing. Call Lena. The customer has been waiting since 10:30 AM. This is not a no-show: they have not been asked.",
    );
    expect(await d.watch("11:30")).toMatchObject({ status: "accepted", contact: { stage: "operator_alerted" } });

    await d.pause([]);
    expect((await d.watch("11:35")).contact).toMatchObject({ stage: "contacted" });
    expect(nudges()).toHaveLength(1);
    // From 11:35: ten minutes to the alert, thirty to a no-show. The screen counts down to the same times.
    expect((await d.member())?.steps).toMatchObject({ contactAt: at("10:40"), alertAt: at("11:45"), noShowAt: at("12:05"), moved: true, ask: "delivered" });
    expect((await d.watch("11:40")).contact?.stage).toBe("contacted");
    expect((await d.watch("11:45")).contact?.stage).toBe("operator_alerted");
    expect((await d.task())?.openQuestion).toContain("The text asking them was delivered.");
    expect((await d.watch("12:04:59")).status).toBe("accepted");
    expect(await d.watch("12:05")).toMatchObject({ status: "cancelled", endCause: "no_show" });
  });

  it("asks nobody who checked in, gave a new ETA or left while Dispatch was paused", async () => {
    const checked = await day();
    await checked.pause(["dispatch"]);
    await checked.watch("10:40");
    await checked.t.mutation(api.links.checkInJob, { token: checked.jobToken });
    await checked.pause([]);
    await checked.watch("10:45");
    expect(await checked.texts()).toEqual([]);

    const later = await day();
    await later.pause(["dispatch"]);
    await later.watch("10:40");
    await later.eta("10:42", 30);
    await later.pause([]);
    await later.watch("10:45");
    expect(await later.texts()).toEqual([]);

    const left = await day();
    await left.pause(["dispatch"]);
    await left.watch("10:40");
    await left.t.mutation(api.links.cannotAttendJob, { token: left.jobToken, reason: "Sick" });
    await left.pause([]);
    await left.watch("10:45");
    expect(await left.texts()).toEqual([]);
  });

  it("never holds a text that failed for good against the cleaner", async () => {
    const d = await day();
    await d.allow("dispatch.declare_no_show");
    // Her number stops working after she accepted.
    await d.t.run(async (ctx) => ctx.db.patch(d.cleaners.Lena, { phone: "+15550100001" }));
    expect((await d.watch("10:40")).contact).toBeUndefined();
    expect((await d.member())?.steps).toMatchObject({ ask: "failed", askedAt: null });
    expect((await d.watch("10:50")).contact).toMatchObject({ stage: "operator_alerted" });
    expect((await d.task())?.openQuestion).toContain("The text asking them did not go: The carrier says this number cannot receive texts.");
    for (const clock of ["11:10", "11:40", "12:30"]) expect(await d.watch(clock), clock).toMatchObject({ status: "accepted", contact: { stage: "operator_alerted" } });
    // The failing number is not tried again and again. A person can still decide, and the record says what was not met.
    expect(mockOutbox.filter(asks)).toHaveLength(1);
    const confirmed = await d.as.mutation(api.dispatchOps.confirmNoShow, { companyId: d.companyId, assignmentId: d.assignmentId });
    expect(confirmed.stepsComplete).toBe(false);
    expect(confirmed.notMet).toContain("the cleaner has not been asked yet");
  });

  it("asks when quiet hours end, and counts from then", async () => {
    const d = await day();
    await d.allow("dispatch.declare_no_show");
    await d.as.mutation(api.compliance.updateMessaging, { companyId: d.companyId, quietHours: { start: "09:00", end: "11:00", appliesToOperational: true } });
    expect((await d.watch("10:40")).contact).toBeUndefined();
    expect((await d.member())?.steps).toMatchObject({ ask: "held", askedAt: null });
    await d.watch("10:50");
    expect((await d.task())?.openQuestion).toContain("The text asking them is waiting: It is within quiet hours");
    // The sender looks again when they end.
    vi.setSystemTime(at("11:00"));
    await d.t.action(internal.messaging.deliver, { messageId: (await d.texts())[0]!._id });
    await flush(d.t);
    expect((await d.assignment()).contact?.stage).toBe("contacted");
    expect(nudges()).toHaveLength(1);
    expect((await d.watch("11:10")).contact?.stage).toBe("operator_alerted");
    expect((await d.watch("11:29:59")).status).toBe("accepted");
    expect(await d.watch("11:30")).toMatchObject({ status: "cancelled", endCause: "no_show" });
  });

  it("waits out a provider that is down, and never counts the outage as silence", async () => {
    const d = await day();
    await d.allow("dispatch.declare_no_show");
    setMockOutage(true);
    expect((await d.watch("10:40")).contact).toBeUndefined();
    expect((await d.watch("10:50")).contact).toMatchObject({ stage: "operator_alerted" });
    expect(await d.watch("11:10")).toMatchObject({ status: "accepted" });
    const [text] = await d.texts();
    expect(["queued", "held", "failed"]).toContain(text!.status);
    expect((await d.assignment()).contact?.contactedAt).toBeUndefined();
    // The provider answers again, and the text that was waiting goes. Her time to answer starts then.
    setMockOutage(false);
    await d.t.run(async (ctx) => ctx.db.patch(text!._id, { status: "queued" }));
    vi.setSystemTime(at("11:20"));
    await d.t.action(internal.messaging.deliver, { messageId: text!._id });
    await flush(d.t);
    expect((await d.member())?.steps).toMatchObject({ ask: "delivered", alertAt: at("11:30"), noShowAt: at("11:50") });
    await d.watch("11:30");
    expect((await d.watch("11:49:59")).status).toBe("accepted");
    expect((await d.watch("11:50")).endCause).toBe("no_show");
  });

  it("takes back that a cleaner was asked when the carrier reports the text never arrived", async () => {
    const d = await day();
    await d.allow("dispatch.declare_no_show");
    await d.t.run(async (ctx) => ctx.db.patch(d.cleaners.Lena, { phone: "+15550100004" }));
    expect((await d.watch("10:40")).contact?.stage).toBe("contacted");
    await d.watch("10:50");
    const [text] = await d.texts();
    expect(await d.t.mutation(internal.messaging.receipt, { provider: "mock", eventId: "fail-1", providerMessageId: text!.providerMessageId!, outcome: "failed", problem: "The number is out of service." })).toBe("failed");
    expect((await d.assignment()).contact).toEqual({ stage: "operator_alerted", alertedAt: expect.any(Number) });
    for (const clock of ["11:10", "12:00"]) expect((await d.watch(clock)).status, clock).toBe("accepted");
  });

  it("asks for approval once when the owner wants to be asked, and asks the cleaner only what is still true", async () => {
    const d = await day();
    await d.allow("dispatch.send_reminder", "propose");
    await d.allow("dispatch.declare_no_show");
    await d.watch("10:40");
    await d.watch("10:45");
    let [review] = await d.reviews();
    expect(await d.reviews()).toHaveLength(1);
    expect(review).toMatchObject({ status: "pending", summary: "Ask Lena about the missing check-in for the visit on Tue, Mar 2, 10:00 AM" });
    expect(review!.ifWaiting).toBe("Nobody asks Lena. You are told at 10:50 AM if there is still no check-in, and Dispatch cannot treat this as a no-show.");
    expect(review!.authorizes).not.toContain(d.jobToken);
    expect((await d.member())?.steps?.ask).toBe("awaiting_review");
    expect((await d.watch("11:20")).status).toBe("accepted");
    vi.setSystemTime(at("11:25"));
    await d.as.mutation(api.approvals.decide, { companyId: d.companyId, approvalId: review!._id, decision: "approved" });
    await flush(d.t);
    expect(nudges()).toHaveLength(1);
    expect((await d.assignment()).contact?.stage).toBe("contacted");
    expect((await d.watch("11:54:59")).status).toBe("accepted");

    // Another visit: she sends an ETA while the question waits, so approving it can send nothing.
    const e = await day();
    await e.allow("dispatch.send_reminder", "propose");
    await e.watch("10:40");
    [review] = await e.reviews();
    await e.eta("10:42", 30);
    expect((await e.reviews())[0]).toMatchObject({ status: "expired" });
    expect(await refusal(e.as.mutation(api.approvals.decide, { companyId: e.companyId, approvalId: review!._id, decision: "approved" }))).toBeTruthy();
    await flush(e.t);
    expect(nudges()).toEqual([]);
  });
});

describe("Dispatch: a new ETA starts over", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("counts from the latest of several ETAs, closes what the old one opened and keeps the original window", async () => {
    const d = await day();
    await d.allow("dispatch.declare_no_show");
    await d.watch("10:40");
    await d.watch("10:50");
    expect(await d.task()).toBeTruthy();
    await d.eta("10:52", 38);
    expect(await d.task()).toBeUndefined();
    expect((await d.assignment()).contact).toBeUndefined();
    expect((await d.watch("11:39:59")).contact).toBeUndefined();
    // The text of 10:40 belongs to the old question: a new one is asked, under its own key.
    expect((await d.watch("11:40")).contact?.stage).toBe("contacted");
    expect(new Set((await d.texts()).map((row) => row.dedupeKey)).size).toBe(2);
    await d.eta("11:41", 19);
    expect((await d.member())?.steps).toMatchObject({ deadlineAt: at("12:00"), contactAt: at("12:10"), alertAt: at("12:20"), noShowAt: at("12:40") });
    expect((await d.watch("12:10")).contact?.stage).toBe("contacted");
    await d.watch("12:20");
    const alert = (await d.task())!;
    expect(alert.openQuestion).toContain("Their last ETA was 12:00 PM.");
    // What the customer was told has not moved.
    expect(alert.openQuestion).toContain("The customer has been waiting since 10:30 AM.");
    expect(alert.dueAt).toBe(at("12:40"));
    // One update for the customer, and it names the latest time.
    const updates = (await d.tasks("needs_decision")).filter((row) => row.title.startsWith("Tell Dana Whitfield"));
    expect(updates).toHaveLength(1);
    expect(updates[0]!.openQuestion).toContain("around 12:00 PM");
    expect(updates[0]!.openQuestion).not.toContain("11:30 AM");
    expect((await d.watch("12:39:59")).status).toBe("accepted");
    expect((await d.watch("12:40")).status).toBe("cancelled");
  });

  it("counts from when someone took the visit, when its window had already closed", async () => {
    const d = await day();
    await d.allow("dispatch.declare_no_show");
    vi.setSystemTime(at("10:45"));
    await d.t.mutation(api.links.cannotAttendJob, { token: d.jobToken, reason: "Car broke down" });
    await flush(d.t);
    vi.setSystemTime(at("10:50:20"));
    await d.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Rosa, "offer") });
    await flush(d.t);
    const rosa = async () => (await d.job(d.jobId)).assignments.find((row) => row.cleanerId === d.cleaners.Rosa)!;
    const look = async (clock: string) => {
      await d.watch(clock);
      return rosa();
    };
    // She said yes a minute ago. She was asked where she is at once, and taken off as a no-show half an hour later.
    expect((await look("10:51")).contact).toBeUndefined();
    expect((await look("10:59")).contact).toBeUndefined();
    expect((await look("11:00")).contact?.stage).toBe("contacted");
    expect((await look("11:10")).contact?.stage).toBe("operator_alerted");
    // The client has still been waiting since the window they were given.
    expect((await d.tasks("needs_decision")).find((row) => row.title.startsWith("No check-in: Rosa"))?.openQuestion).toContain("The customer has been waiting since 10:30 AM.");
    expect((await look("11:29:59")).status).toBe("accepted");
    expect(await look("11:30")).toMatchObject({ status: "cancelled", endCause: "no_show" });
  });

  it("says what a wait is counted from, for a person who decides early", async () => {
    const d = await day();
    vi.setSystemTime(at("10:45"));
    await d.t.mutation(api.links.cannotAttendJob, { token: d.jobToken, reason: "Car broke down" });
    await flush(d.t);
    vi.setSystemTime(at("10:50"));
    await d.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Rosa, "offer") });
    await flush(d.t);
    const id = (await d.job(d.jobId)).assignments.find((row) => row.cleanerId === d.cleaners.Rosa)!._id;
    vi.setSystemTime(at("11:05"));
    expect((await d.as.mutation(api.dispatchOps.confirmNoShow, { companyId: d.companyId, assignmentId: id })).notMet).toContain("40 minutes have not passed since they took the visit");
  });

  it("changes nothing when the same ETA is sent twice", async () => {
    const d = await day();
    await d.eta("10:05", 55);
    await d.eta("10:05:10", 55);
    const events = await d.t.run(async (ctx) => ctx.db.query("events").collect());
    expect(events.filter((row) => row.type === "assignment.delay_reported")).toHaveLength(1);
    expect((await d.assignment()).late).toMatchObject({ etaAt: at("11:00"), reportedAt: at("10:05") });
  });

  it("does not let a delivery report from an old question answer the new one", async () => {
    const d = await day();
    await d.allow("dispatch.declare_no_show");
    // This number takes texts and never reports delivery, so the report can come later.
    await d.t.run(async (ctx) => ctx.db.patch(d.cleaners.Lena, { phone: "+15550100004" }));
    await d.watch("10:40");
    const [old] = await d.texts();
    expect(old!.status).toBe("sent");
    await d.eta("10:45", 45);
    expect(await d.t.mutation(internal.messaging.receipt, { provider: "mock", eventId: "late-1", providerMessageId: old!.providerMessageId!, outcome: "delivered" })).toBe("delivered");
    await flush(d.t);
    expect((await d.assignment()).contact).toBeUndefined();
    expect((await d.watch("11:39:59")).contact).toBeUndefined();
  });

  it("lets a check-in at the deadline win, whichever comes first", async () => {
    const d = await day();
    await d.allow("dispatch.declare_no_show");
    await d.watch("10:40");
    await d.watch("10:50");
    vi.setSystemTime(at("11:10"));
    expect(await d.t.mutation(api.links.checkInJob, { token: d.jobToken })).toMatchObject({ status: "checked_in" });
    expect(await d.watch("11:10")).toMatchObject({ status: "accepted", checkIn: { at: at("11:10") } });

    const e = await day();
    await e.allow("dispatch.declare_no_show");
    await e.watch("10:40");
    await e.watch("10:50");
    expect((await e.watch("11:10")).endCause).toBe("no_show");
    expect(await refusal(e.t.mutation(api.links.checkInJob, { token: e.jobToken }))).toBe("This link is no longer active.");
  });

  it("keeps a person's own decision, with what had not run", async () => {
    const d = await day();
    await d.eta("10:05", 55);
    vi.setSystemTime(at("10:45"));
    const confirmed = await d.as.mutation(api.dispatchOps.confirmNoShow, { companyId: d.companyId, assignmentId: d.assignmentId, note: "Called; she is not coming" });
    expect(confirmed.stepsComplete).toBe(false);
    expect(confirmed.notMet).toEqual(["the cleaner gave an ETA that has not passed", "the cleaner has not been asked yet", "the operator has not been alerted yet", "40 minutes have not passed since their ETA"]);
    const events = await d.t.run(async (ctx) => ctx.db.query("events").collect());
    expect(events.find((row) => row.type === "assignment.no_show_confirmed")).toMatchObject({ actor: { kind: "member" }, data: { stepsComplete: false } });
  });

  it("keeps a person's own text apart from Dispatch's step, which still runs at its own time", async () => {
    const d = await day();
    vi.setSystemTime(at("10:35"));
    await d.as.mutation(api.dispatchOps.askCleaner, { companyId: d.companyId, assignmentId: d.assignmentId });
    await flush(d.t);
    expect((await d.assignment()).contact).toBeUndefined();
    expect((await d.watch("10:40")).contact?.stage).toBe("contacted");
  });
});
