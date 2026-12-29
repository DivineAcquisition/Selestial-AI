/**
 * @vitest-environment edge-runtime
 *
 * The day of service, checked against what Dispatch promises: a place that loses its cleaner is covered until the visit
 * would end, what a client or cleaner is told is what the record says, and nobody is counted late before they were on it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { company, dispatchCleaner, dispatchPlace, HOUR, JOB_END, JOB_START, NOW, refusal } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { RESIDENTIAL_PRESET } from "./lib/dispatch/residential";
import { mockOutbox, resetMockProvider, setMockOutage } from "./lib/messaging/provider";

// The first test loads the whole backend, which can take longer than the default five seconds on a cold machine.
vi.setConfig({ testTimeout: 60_000 });

const MINUTE = 60_000;
type S = Awaited<ReturnType<typeof setup>>;
type Name = keyof typeof PHONES;
const nameOf = (s: S, id: string) => Object.entries(s.cleaners).find(([, one]) => one === id)![0] as Name;
/** Everyone asked about a visit, in order: "Lena accepted", "Mia cancelled dropped". */
const crewOf = async (s: S, jobId: Id<"jobs">) => (await s.job(jobId)).assignments.sort((a, b) => a.offeredAt - b.offeredAt).map((row) => [nameOf(s, row.cleanerId), row.status, row.endCause].filter(Boolean).join(" "));

/** A visit for this many cleaners, taken by that many of them, with each one's job link. */
async function crewVisit(names: Name[], requiredCrew: number) {
  const s = await setup(names);
  await s.autonomous();
  const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "Two bedrooms", startsAt: JOB_START, endsAt: JOB_END, priceCents: 16000, requiredCrew });
  await flush(s.t);
  const tokens = {} as Record<Name, string>;
  const crew: Name[] = [];
  for (let n = 0; n < requiredCrew; n += 1) {
    const name = nameOf(s, (await s.job(jobId)).assignments.find((row) => row.status === "offered")!.cleanerId);
    tokens[name] = (await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES[name], "offer") })).jobToken!;
    crew.push(name);
    await flush(s.t);
  }
  return { ...s, jobId, tokens, crew };
}

let undo = () => {};
beforeEach(() => {
  undo = dispatchTestEnv();
  resetMockProvider();
});
afterEach(() => undo());

describe("a crew visit that loses a cleaner once the others are there", () => {
  it("asks the next cleaner, who can take the place, and the visit is full again", async () => {
    const s = await crewVisit(["Lena", "Mia", "Rosa"], 2);
    expect(s.crew).toEqual(["Lena", "Mia"]);
    vi.setSystemTime(JOB_START + 2 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: s.tokens.Lena });
    await s.t.mutation(api.links.cannotAttendJob, { token: s.tokens.Mia, reason: "My car broke down" });
    await flush(s.t);
    // The visit is under way, so the offer that covers it is answered by its end, not by a start that has passed.
    expect(await crewOf(s, s.jobId)).toEqual(["Lena accepted", "Mia cancelled dropped", "Rosa offered"]);
    expect((await s.job(s.jobId)).assignments.find((row) => row.status === "offered")).toMatchObject({ offerKind: "backup", respondBy: JOB_START + 22 * MINUTE });
    expect((await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Rosa, "offer") })).status).toBe("accepted");
    await flush(s.t);
    expect((await s.job(s.jobId)).staffing).toMatchObject({ required: 2, accepted: 2, open: 0 });
    expect(await s.t.run(async (ctx) => (await ctx.db.query("coverageRequests").collect()).map((row) => row.status))).toEqual(["filled"]);
  });

  it("lets a person offer the place, and says when the visit would already be over", async () => {
    const s = await crewVisit(["Lena", "Mia", "Rosa"], 2);
    await s.allow("dispatch.run_backup_coverage", "off");
    vi.setSystemTime(JOB_START + 2 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: s.tokens.Lena });
    await s.as.mutation(api.dispatchOps.recordCannotAttend, { companyId: s.companyId, assignmentId: (await s.job(s.jobId)).assignments.find((row) => row.cleanerId === s.cleaners.Mia)!._id, reason: "Called in sick" });
    await flush(s.t);
    expect((await s.tasks("needs_decision")).map((task) => task.openQuestion)).toEqual(["Dispatch is not allowed to find cover for a visit for this company. Offer this visit to a cleaner yourself."]);
    const offer = (minutes: number) => s.as.mutation(api.assignments.offer, { companyId: s.companyId, jobId: s.jobId, cleanerId: s.cleaners.Rosa, respondBy: Date.now() + minutes * MINUTE, payCents: 5000 });
    expect(await refusal(offer(180))).toBe("The response deadline must be before the job ends.");
    await offer(20);
    expect(await crewOf(s, s.jobId)).toEqual(["Lena accepted", "Mia cancelled dropped", "Rosa offered"]);
    vi.setSystemTime(JOB_END + MINUTE);
    expect(await refusal(offer(20))).toBe("Only a scheduled job can be offered.");
  });

  it("asks a person first where the company says so, and the approved offer goes", async () => {
    const s = await crewVisit(["Lena", "Mia", "Rosa"], 2);
    await s.allow("dispatch.run_backup_coverage", "propose");
    vi.setSystemTime(JOB_START + 2 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: s.tokens.Lena });
    await s.t.mutation(api.links.cannotAttendJob, { token: s.tokens.Mia, reason: "My car broke down" });
    await flush(s.t);
    const [approval] = await s.as.query(api.approvals.list, { companyId: s.companyId });
    expect(approval.summary).toBe("Offer cover for Dana Whitfield's standard visit on Tue, Mar 2, 10:00 AM to Rosa");
    await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" });
    await flush(s.t);
    expect(await crewOf(s, s.jobId)).toEqual(["Lena accepted", "Mia cancelled dropped", "Rosa offered"]);
  });

  it("asks nobody to come for work everyone there has reported done", async () => {
    const s = await crewVisit(["Lena", "Mia", "Rosa"], 2);
    vi.setSystemTime(JOB_START + 2 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: s.tokens.Lena });
    vi.setSystemTime(JOB_START + HOUR);
    await s.t.mutation(api.links.submitJob, { token: s.tokens.Lena, incomplete: false });
    const mia = (await s.job(s.jobId)).assignments.find((row) => row.cleanerId === s.cleaners.Mia)!;
    await s.as.mutation(api.dispatchOps.confirmNoShow, { companyId: s.companyId, assignmentId: mia._id });
    await flush(s.t);
    // Lena did it alone: the visit goes to review, one cleaner short, and Rosa isn't sent to a finished house.
    expect(await crewOf(s, s.jobId)).toEqual(["Lena accepted", "Mia cancelled no_show"]);
    expect((await s.job(s.jobId)).job.completionReportedAt).toBe(JOB_START + HOUR);
  });

  it("finds cover once Dispatch is resumed, though the visit has started", async () => {
    const s = await crewVisit(["Lena", "Rosa"], 1);
    await s.as.mutation(api.companies.setPausedAgents, { companyId: s.companyId, agents: ["dispatch"] });
    vi.setSystemTime(JOB_START - 5 * MINUTE);
    await s.t.mutation(api.links.cannotAttendJob, { token: s.tokens.Lena, reason: "My car broke down" });
    await flush(s.t);
    expect((await s.tasks("open")).map((task) => task.nextAction)).toEqual(["Dispatch is paused. Resume Dispatch, or offer this visit to a cleaner yourself."]);
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.as.mutation(api.companies.setPausedAgents, { companyId: s.companyId, agents: [] });
    await s.t.mutation(internal.dispatch.sweep, {});
    await s.t.mutation(internal.dispatchOps.monitor, {});
    await flush(s.t);
    expect(await crewOf(s, s.jobId)).toEqual(["Lena cancelled dropped", "Rosa offered"]);
  });
});

/** Clients can be texted: permission is on record, and it is inside sending hours (the harness clock starts at 6 AM). */
async function reachableClient(s: S, phone = "+15125550188") {
  await s.t.run(async (ctx) => ctx.db.patch(s.place.customerId, { phone }));
  await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel: "sms", category: "operational", status: "granted", source: "web_form", evidence: "Agreed on the booking form." });
  return () => mockOutbox.filter((row) => row.to === phone && row.result === "accepted").map((row) => row.body);
}
async function moveTo(s: S, jobId: Id<"jobs">, startsAt: number, notifyCustomer = true) {
  const to = { startsAt, endsAt: startsAt + 2 * HOUR };
  const preview = await s.as.query(api.calendarMoves.previewVisit, { companyId: s.companyId, jobId, ...to });
  const moved = await s.as.mutation(api.calendarMoves.moveVisit, { companyId: s.companyId, jobId, ...to, version: preview.plan.version, notifyCustomer, quiet: [] });
  return { preview, notice: moved.customerNotice };
}

describe("what a client is told about when", () => {
  it("tells them every time a visit moves, back to an earlier time too", async () => {
    vi.setSystemTime(Date.now() + 3 * HOUR);
    const s = await setup();
    const { jobId } = await accepted(s);
    const heard = await reachableClient(s);
    for (const startsAt of [JOB_START + 2 * HOUR, JOB_START, JOB_START + 2 * HOUR]) {
      expect((await moveTo(s, jobId, startsAt)).notice.status).toBe("queued");
      vi.advanceTimersByTime(MINUTE);
      await flush(s.t);
    }
    // The visit is at noon, and the last thing they heard says so. It said 10 AM, with the third notice reported as sent.
    expect((await s.job(jobId)).job.startsAt).toBe(JOB_START + 2 * HOUR);
    expect(heard().map((body) => body.match(/moved to (.*)\. Reply/)![1])).toEqual(["Tue, Mar 2 at 12:00 PM", "Tue, Mar 2 at 10:00 AM", "Tue, Mar 2 at 12:00 PM"]);
  });

  it("never sends a notice that waited once the visit has moved again", async () => {
    vi.setSystemTime(Date.now() + 3 * HOUR);
    const s = await setup();
    const { jobId } = await accepted(s);
    const heard = await reachableClient(s);
    // The notice waits: the text service is down when it is first tried.
    setMockOutage(true);
    await moveTo(s, jobId, JOB_START + 2 * HOUR);
    await flush(s.t);
    // The office moves the visit again and calls the client themselves, so no second notice is asked for.
    await moveTo(s, jobId, JOB_START + 4 * HOUR, false);
    setMockOutage(false);
    const waiting = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((row) => row.dedupeKey.startsWith("calendar-move:"))!);
    expect(["queued", "held"]).toContain(waiting.status);
    vi.advanceTimersByTime(HOUR);
    await s.t.action(internal.messaging.deliver, { messageId: waiting._id });
    await flush(s.t);
    expect(heard()).toEqual([]);
    expect(await s.t.run(async (ctx) => ctx.db.get(waiting._id))).toMatchObject({ status: "not_sent", problem: "The visit moved again before this went." });
  });

  it("says every time to a client, and back to the cleaner, on the clock of the visit's own address", async () => {
    vi.setSystemTime(Date.now() + 3 * HOUR);
    const s = await setup();
    // The company runs on Chicago time. This client's home is in New York, an hour ahead.
    await s.t.run(async (ctx) => ctx.db.patch(s.place.propertyId, { timezone: "America/New_York" }));
    const a = await accepted(s);
    const heard = await reachableClient(s);
    const { preview } = await moveTo(s, a.jobId, JOB_START + 2 * HOUR);
    await flush(s.t);
    expect(preview.commitments).toContain("The client was told Tue, Mar 2 at 11:00 AM EST.");
    expect(heard()).toEqual(["Alpha Cleaning: your standard visit on Tue, Mar 2 at 11:00 AM has moved to Tue, Mar 2 at 1:00 PM EST. Reply to this message with any questions."]);

    await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
    await flush(s.t);
    vi.setSystemTime(JOB_START + 2 * HOUR + 5 * MINUTE);
    const token = linkFor(PHONES.Lena, "job");
    expect((await s.t.mutation(api.links.reportDelayJob, { token, etaMinutes: 55 })).etaWords).toBe("Tue, Mar 2, 2:00 PM EST");
    const [update] = await s.as.query(api.tasks.list, { companyId: s.companyId, status: "needs_decision" });
    // The office reads its own clock. The words it can send are on the client's.
    expect(update.openQuestion).toBe("Lena expects to arrive about 1:00 PM for the visit due Tue, Mar 2 at 12:00 PM. Draft: \"Hi Dana, it's Alpha Cleaning. Lena's running late. New arrival time is around 2:00 PM EST. Sorry about that!\" Send it, or call them.");
  });
});

describe("what stays open about a cleaner who arrived or left", () => {
  const waiting = async (s: S) => (await s.as.query(api.tasks.list, { companyId: s.companyId, status: "needs_decision" })).map((task) => [task.title, task.openQuestion ?? ""]);
  /** Lena says she is an hour late for a 10:00 visit, passes that too, and a person is told to call her. */
  async function late() {
    vi.setSystemTime(NOW);
    const s = await crewVisit(["Lena", "Rosa"], 1);
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.reportDelayJob, { token: s.tokens.Lena, etaMinutes: 55 });
    for (const minutes of [70, 80]) {
      vi.setSystemTime(JOB_START + minutes * MINUTE);
      await s.t.mutation(internal.dispatchOps.watch, { jobId: s.jobId });
      await flush(s.t);
    }
    expect((await waiting(s)).map(([title]) => title).sort()).toEqual(["No check-in: Lena, Tue, Mar 2 at 10:00 AM", "Tell Dana Whitfield their cleaner is running late"]);
    return { ...s, assignmentId: (await s.job(s.jobId)).assignments.find((row) => row.cleanerId === s.cleaners.Lena)!._id };
  }
  const CHANGED = ["Tell Dana Whitfield their cleaner has changed", "Lena was expected late and is no longer on this visit, so don't send Dana Whitfield a time for them. Tell them what happens next once you know who is coming."];

  it("never leaves a draft that says someone is on their way who isn't coming any more", async () => {
    const dropped = await late();
    await dropped.t.mutation(api.links.cannotAttendJob, { token: dropped.tokens.Lena, reason: "My car broke down" });
    await flush(dropped.t);
    expect(await waiting(dropped)).toEqual([CHANGED]);

    const noShow = await late();
    await noShow.as.mutation(api.dispatchOps.confirmNoShow, { companyId: noShow.companyId, assignmentId: noShow.assignmentId });
    await flush(noShow.t);
    expect(await waiting(noShow)).toEqual([CHANGED]);

    // Taken off by a person: nobody is asked to call her about a visit she isn't on.
    const released = await late();
    await released.as.mutation(api.assignments.release, { companyId: released.companyId, assignmentId: released.assignmentId, reason: "Sending someone else" });
    await flush(released.t);
    expect((await waiting(released)).filter(([title]) => !title.startsWith("Cover the"))).toEqual([CHANGED]);
    // And the place can be offered by hand, though the visit's start has passed.
    await released.as.mutation(api.assignments.offer, { companyId: released.companyId, jobId: released.jobId, cleanerId: released.cleaners.Rosa, respondBy: Date.now() + 15 * MINUTE, payCents: 5000 });
    expect(await crewOf(released, released.jobId)).toEqual(["Lena cancelled released", "Rosa offered"]);
  });

  it("closes both once the visit is cancelled or moved, or she checks in", async () => {
    const cancelled = await late();
    await cancelled.as.mutation(api.jobs.cancel, { companyId: cancelled.companyId, jobId: cancelled.jobId, reason: "Client cancelled" });
    await flush(cancelled.t);
    expect(await waiting(cancelled)).toEqual([]);

    const moved = await late();
    const to = { startsAt: JOB_START + 2 * HOUR, endsAt: JOB_END + 2 * HOUR };
    const plan = await moved.as.query(api.jobs.reschedulePreview, { companyId: moved.companyId, jobId: moved.jobId, ...to });
    await moved.as.mutation(api.jobs.reschedule, { companyId: moved.companyId, jobId: moved.jobId, ...to, version: plan.version });
    await flush(moved.t);
    expect(await waiting(moved)).toEqual([]);

    const arrived = await late();
    await arrived.t.mutation(api.links.checkInJob, { token: arrived.tokens.Lena });
    await flush(arrived.t);
    expect(await waiting(arrived)).toEqual([]);
  });
});

describe("one visit, the same words on every screen", () => {
  it("never says a cleaner is being waited for on a crew that is short with nobody asked", async () => {
    const s = await crewVisit(["Lena"], 1);
    await s.t.run(async (ctx) => ctx.db.patch(s.jobId, { requiredCrew: 2 }));
    await s.t.mutation(internal.dispatch.cover, { jobId: s.jobId });
    const id = { companyId: s.companyId };
    const live = (await s.as.query(api.fieldOps.visit, { ...id, jobId: s.jobId })).row;
    const calendar = (await s.as.query(api.calendar.range, { ...id, from: JOB_START, to: JOB_END })).items.find((item) => item.source.id === s.jobId)!;
    const detail = await s.as.query(api.details.get, { ...id, ref: { kind: "job", id: s.jobId }, asOf: Date.now() });
    expect([live.group, live.field.dims.assignment, calendar.statusLabel, detail.status.label]).toEqual(["partially_staffed", "partially_accepted", "Partly staffed · 1 of 2", "Partly staffed · 1 of 2"]);
    // Dispatch has asked a person to decide. Live Jobs said it was waiting for a cleaner's answer.
    expect((await s.tasks("needs_decision")).map((task) => task.openQuestion)).toEqual([expect.stringContaining("Decide how to cover it.")]);
    expect(live.field.next).toEqual({ words: "Decide how to cover the open place.", owner: "you" });
  });
});

describe("work that is held up or left out at volume", () => {
  it("ends every offer whose time is up in one run, whatever is wrong with one of them", async () => {
    const s = await setup(["Lena"]);
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "Two bedrooms", startsAt: JOB_START, endsAt: JOB_END, priceCents: 16000 });
    const other = await company(s.t, "owner-b", "Beta Cleaning");
    const place = await dispatchPlace(other.as, other.companyId);
    const zed = await dispatchCleaner(other.as, other.companyId, "Zed");
    const theirs = await other.as.mutation(api.jobs.create, { companyId: other.companyId, ...place, serviceType: "standard", scope: "x", startsAt: JOB_START, endsAt: JOB_END, priceCents: 16000 });
    await other.as.mutation(api.assignments.offer, { companyId: other.companyId, jobId: theirs, cleanerId: zed, respondBy: NOW + 10 * MINUTE, payCents: 5000 });
    // The other company's visit can't be worked on at all, and its offer is the first one due.
    await s.t.run(async (ctx) => ctx.db.patch(other.companyId, { timezone: "Not/AZone" }));
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...job } = (await ctx.db.get(jobId))!;
      for (let n = 0; n < 130; n += 1) {
        const id = await ctx.db.insert("jobs", { ...job, startsAt: job.startsAt + n * MINUTE, endsAt: job.endsAt + n * MINUTE });
        await ctx.db.insert("assignments", { companyId: s.companyId, jobId: id, cleanerId: s.cleaners.Lena, status: "offered", scope: "x", payCents: 5000, offeredAt: NOW, respondBy: NOW + 11 * MINUTE, jobStartsAt: job.startsAt + n * MINUTE });
      }
      return [_id, _creationTime];
    });
    vi.setSystemTime(NOW + HOUR);
    await s.t.mutation(internal.assignments.expireDue, {});
    await flush(s.t);
    const left = await s.t.run(async (ctx) => (await ctx.db.query("assignments").collect()).filter((row) => row.status === "offered").map((row) => row.companyId));
    expect(left).toEqual([other.companyId]);
  });

  it("asks the one cleaner who can take a visit, however many others the company has", async () => {
    const s = await setup(["Lena"]);
    await s.autonomous();
    // A large team, all in another city, hired before the one cleaner who works here.
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...lena } = (await ctx.db.get(s.cleaners.Lena))!;
      await ctx.db.delete(_id);
      for (let n = 0; n < 205; n += 1) await ctx.db.insert("cleaners", { ...lena, name: `Away ${n}`, serviceAreas: ["10001"], phone: undefined });
      return _creationTime;
    });
    const mia = await dispatchCleaner(s.as, s.companyId, "Mia");
    await s.as.mutation(api.cleaners.update, { companyId: s.companyId, cleanerId: mia, phone: PHONES.Mia });
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "x", startsAt: JOB_START, endsAt: JOB_END, priceCents: 16000 });
    await flush(s.t);
    expect((await s.job(jobId)).assignments.map((row) => [row.cleanerId, row.status])).toEqual([[mia, "offered"]]);
  });
});

describe("what a person was shown is what happens", () => {
  it("withdraws a proposal once the work it names has changed, and proposes it as it is now", async () => {
    const s = await setup(["Lena"]);
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "Two bedrooms", startsAt: JOB_START, endsAt: JOB_END, priceCents: 16000 });
    const [shown] = await s.as.query(api.approvals.list, { companyId: s.companyId });
    expect(shown.authorizes).toContain("Dispatch will offer this visit to Lena: Two bedrooms.");
    await s.as.mutation(api.jobs.edit, { companyId: s.companyId, jobId, expectedStartsAt: JOB_START, scope: "Whole house, five bedrooms, deep clean" });
    // Approving the old words offered her the whole house, at two bedrooms' word.
    expect(await refusal(s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: shown._id, decision: "approved" }))).toBeTruthy();
    const now = await s.as.query(api.approvals.list, { companyId: s.companyId });
    expect(now.map((row) => row.authorizes?.split(". ")[0])).toEqual(["Dispatch will offer this visit to Lena: Whole house, five bedrooms, deep clean"]);
    // A note for the crew changes nothing anyone was asked to approve.
    await s.as.mutation(api.jobs.edit, { companyId: s.companyId, jobId, expectedStartsAt: JOB_START, instructions: "Gate code 5522." });
    expect((await s.as.query(api.approvals.list, { companyId: s.companyId })).map((row) => row._id)).toEqual(now.map((row) => row._id));
  });

  it("leaves a crew's open place with a person once nobody decided on it, as the proposal says", async () => {
    const s = await setup(["Lena", "Mia", "Rosa"]);
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "x", startsAt: JOB_START, endsAt: JOB_END, priceCents: 16000, requiredCrew: 2 });
    const lena = await s.as.mutation(api.assignments.offer, { companyId: s.companyId, jobId, cleanerId: s.cleaners.Lena, respondBy: NOW + HOUR, payCents: 5000 });
    await s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId: lena, answer: "accepted" });
    const [proposal] = await s.as.query(api.approvals.list, { companyId: s.companyId });
    expect(proposal.ifWaiting).toMatch(/the visit then waits for you\.$/);
    vi.setSystemTime(proposal.decideBy + MINUTE);
    await s.t.mutation(internal.approvals.expireDue, {});
    await s.t.mutation(internal.dispatch.sweep, {});
    await flush(s.t);
    expect(await s.as.query(api.approvals.list, { companyId: s.companyId })).toEqual([]);
    expect((await s.tasks("needs_decision")).map((task) => task.openQuestion)).toEqual(["Nobody decided on offering this visit to Mia before the deadline. Offer the visit yourself, or hand it back to Dispatch."]);
  });
});

describe("a crew whose first cleaner checks in early", () => {
  it("still reminds the others, and asks if they are on their way", async () => {
    const s = await crewVisit(["Lena", "Mia"], 2);
    await s.as.mutation(api.dispatchPlaybook.apply, { companyId: s.companyId, settings: RESIDENTIAL_PRESET.settings, policy: RESIDENTIAL_PRESET.policy, expectedRevision: null });
    await s.allow("dispatch.send_reminder", "propose");
    const look = async (minutesBefore: number) => {
      vi.setSystemTime(JOB_START - minutesBefore * MINUTE);
      await s.t.mutation(internal.dispatchOps.watch, { jobId: s.jobId });
      await flush(s.t);
      return (await s.as.query(api.approvals.list, { companyId: s.companyId })).filter((row) => row.summary.includes("Mia"));
    };
    const [reminder] = await look(120);
    vi.setSystemTime(JOB_START - 100 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: s.tokens.Lena });
    const decided = await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: reminder._id, decision: "approved" });
    // It was refused because "the visit has already started", an hour and a half before it does.
    expect(decided.carriedOut).toMatchObject({ ok: true, detail: "The reminder to Mia was handed to the text service." });
    expect((await look(30)).map((row) => row.summary)).toEqual(["Ask Mia if they are on their way to the 10:00 AM visit"]);
  });
});
