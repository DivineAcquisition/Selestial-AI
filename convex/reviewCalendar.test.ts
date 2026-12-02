/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-040 to P2-045): calendar and scheduling. A long history never hides a current visit,
 * Calendar events and dates a cleaner can't work hold in Dispatch, fewer places withdraw extra offers, long
 * unavailable time is seen, and a visit may end at midnight. Each test failed before its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, HOUR, JOB_END, JOB_START, NOW, refusal, seedVisit, start, TUESDAY } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const DAY = 24 * HOUR;
const respondBy = NOW + 4 * HOUR;

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const seeded = await seedVisit(as, companyId);
  const offer = (cleanerId: Id<"cleaners">, jobId: Id<"jobs">) => as.mutation(api.assignments.offer, { companyId, jobId, cleanerId, respondBy, payCents: 7200 });
  const newJob = (startsAt: number, endsAt: number) =>
    as.mutation(api.jobs.create, { companyId, customerId: seeded.customerId, propertyId: seeded.propertyId, serviceType: "standard", scope: "Another home", startsAt, endsAt });
  const memberId = (role: "owner" | "manager" | "office") =>
    t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId && row.role === role)!._id);
  return { t, as, companyId, ...seeded, offer, newJob, memberId };
}

describe("Calendar and scheduling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("still sees a long-serving cleaner's current visit when checking an overlapping offer", async () => {
    const s = await setup();
    // A cleaner with a long history: 500 visits they accepted and worked. A finished visit keeps its accepted
    // assignment (assignments.test.ts: "Completing the service does not rewrite the assignment").
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 500; i += 1) {
        const startsAt = NOW - (i + 2) * DAY;
        const jobId = await ctx.db.insert("jobs", { companyId: s.companyId, customerId: s.customerId, propertyId: s.propertyId, serviceType: "standard", scope: "Past visit", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, status: "completed", createdAt: startsAt - DAY });
        await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: s.cleanerId, status: "accepted", scope: "Past visit", payCents: 7200, offeredAt: startsAt - DAY, respondBy: startsAt - HOUR, respondedAt: startsAt - DAY, jobStartsAt: startsAt });
      }
    });
    // Tomorrow 10:00 to 12:00 she accepts the seeded visit.
    const first = await s.offer(s.cleanerId, s.jobId);
    expect(await s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId: first, answer: "accepted" })).toEqual({ status: "accepted" });
    // A second visit at 11:00 overlaps it: she cannot be in two homes at once.
    const overlapping = await s.newJob(JOB_START + HOUR, JOB_END + HOUR);
    expect(await refusal(s.offer(s.cleanerId, overlapping))).toContain("overlaps");
  });

  it("does not offer a cleaner a visit during a training session Calendar has them in", async () => {
    const s = await setup();
    const lead = await s.memberId("owner");
    // Rosa is booked into a training session tomorrow 10:00 to 12:00 (nothing else holds her then).
    await s.as.mutation(api.calendarEvents.create, { companyId: s.companyId, kind: "training", title: "Kitchen standards", startsAt: JOB_START, endsAt: JOB_END, memberIds: [], cleanerIds: [s.cleanerId], leadMemberId: lead });
    // Calendar itself treats the reverse as a hard conflict ("Rosa is on a visit then"): a cleaner cannot be in two places.
    expect(await refusal(s.offer(s.cleanerId, s.jobId))).toMatch(/training|another event|already/i);
  });

  it("refuses an acceptance on a date the cleaner has since said they cannot work", async () => {
    const s = await setup();
    const assignmentId = await s.offer(s.cleanerId, s.jobId);
    // After the offer went out, Rosa tells the office she cannot work Tuesday March 2 at all.
    await s.as.mutation(api.availability.addException, { companyId: s.companyId, cleanerId: s.cleanerId, exception: { date: "2027-03-02", kind: "unavailable" }, note: "Family event" });
    // Her answer is read again at the moment of acceptance (time off is; a date she cannot work must be too).
    expect(await refusal(s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId, answer: "accepted" }))).toMatch(/cannot work|unavailable/i);
    const job = await s.as.query(api.jobs.get, { companyId: s.companyId, jobId: s.jobId });
    expect(job.coverage).not.toBe("covered");
  });

  it("offers a visit that ends at midnight to a cleaner whose hours run until midnight", async () => {
    const s = await setup();
    // Rosa works Tuesday evenings, 18:00 to midnight (an end of 24:00 is allowed by availability.setWeek).
    await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId: s.cleanerId, windows: [{ weekday: TUESDAY, startMinute: 18 * 60, endMinute: 24 * 60 }] });
    // An office clean Tuesday 20:00 to 24:00 Chicago (Wednesday 02:00 to 06:00 UTC).
    const evening = await s.newJob(Date.UTC(2027, 2, 3, 2, 0), Date.UTC(2027, 2, 3, 6, 0));
    const assignmentId = await s.offer(s.cleanerId, evening);
    expect(assignmentId).toBeTruthy();
  });

  it("refuses a meeting for a member during their month-long unavailable time", async () => {
    const s = await setup();
    await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    const managerId = await s.memberId("manager");
    // The manager is away for 30 days from tomorrow (unavailable time may run up to 31 days).
    await s.as.mutation(api.calendarEvents.create, { companyId: s.companyId, kind: "unavailable", title: "Parental leave", startsAt: NOW + DAY, endsAt: NOW + 31 * DAY, memberIds: [managerId], cleanerIds: [] });
    // A meeting with them on day 25 of the leave is a hard conflict, as it is on day 2.
    const meeting = { companyId: s.companyId, kind: "meeting" as const, title: "Quarterly review", startsAt: NOW + 25 * DAY, endsAt: NOW + 25 * DAY + HOUR, memberIds: [managerId], cleanerIds: [] };
    const early = { ...meeting, startsAt: NOW + 2 * DAY, endsAt: NOW + 2 * DAY + HOUR };
    expect(await refusal(s.as.mutation(api.calendarEvents.create, early))).toMatch(/unavailable then/);
    expect(await refusal(s.as.mutation(api.calendarEvents.create, meeting))).toMatch(/unavailable then/);
  });

  it("withdraws an offer for a place that no longer exists when a visit needs fewer cleaners", async () => {
    const s = await setup();
    const lena = await readyCleanerNamed(s, "Lena");
    // A two-person visit: Rosa accepts, Lena still has an offer out.
    const crewJob = await s.as.mutation(api.jobs.create, { companyId: s.companyId, customerId: s.customerId, propertyId: s.propertyId, serviceType: "standard", scope: "Big house", requiredCrew: 2, startsAt: JOB_START + 5 * HOUR, endsAt: JOB_END + 5 * HOUR });
    const rosaOffer = await s.offer(s.cleanerId, crewJob);
    const lenaOffer = await s.offer(lena, crewJob);
    await s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId: rosaOffer, answer: "accepted" });
    // The client downsizes the job: it needs one cleaner now, and Rosa has that place.
    const job = await s.as.query(api.jobs.get, { companyId: s.companyId, jobId: crewJob });
    await s.as.mutation(api.jobs.edit, { companyId: s.companyId, jobId: crewJob, expectedStartsAt: job.job.startsAt, requiredCrew: 1 });
    // Lena's offer is for a place that is gone: it must be withdrawn (as when another cleaner takes the last place),
    // not left open on her phone holding her afternoon until it expires.
    const after = await s.as.query(api.jobs.get, { companyId: s.companyId, jobId: crewJob });
    expect(after.assignments.find((row) => row._id === lenaOffer)?.status).toBe("cancelled");
  });
});

async function readyCleanerNamed(s: Awaited<ReturnType<typeof setup>>, name: string) {
  const cleanerId = await s.as.mutation(api.cleaners.create, { companyId: s.companyId, name, engagement: "contractor" });
  await s.as.mutation(api.cleaners.setStatus, { companyId: s.companyId, cleanerId, status: "ready" });
  await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId, windows: [{ weekday: TUESDAY, startMinute: 8 * 60, endMinute: 23 * 60 }] });
  return cleanerId;
}
