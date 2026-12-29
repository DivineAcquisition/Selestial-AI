/**
 * @vitest-environment edge-runtime
 *
 * What happens when things cross: a timeout and a yes, a late receipt and a new cleaner, two replacements at once, one
 * cleaner's text failing while the other's goes, a number that changed. The record never goes back to an older answer,
 * nobody is taken on twice, and nothing about a visit reaches someone who is no longer on it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { dispatchJob, HOUR, JOB_END, JOB_START, refusal } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { RESIDENTIAL_PRESET } from "./lib/dispatch/residential";
import { mockOutbox, resetMockProvider } from "./lib/messaging/provider";

// The first test loads the whole backend, which can take longer than the default five seconds on a cold machine.
vi.setConfig({ testTimeout: 30_000 });

const MINUTE = 60_000;
type S = Awaited<ReturnType<typeof setup>>;
const applyPreset = (s: S, policy: Record<string, unknown> = {}) => s.as.mutation(api.dispatchPlaybook.apply, { companyId: s.companyId, settings: RESIDENTIAL_PRESET.settings, policy: { ...RESIDENTIAL_PRESET.policy, ...policy }, expectedRevision: null });
const crewJob = (s: S, requiredCrew: number) => s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "Two bedrooms", startsAt: JOB_START, endsAt: JOB_END, priceCents: 16000, requiredCrew });
const messages = (s: S) => s.t.run(async (ctx) => ctx.db.query("messages").collect());
const heard = (phone: string) => mockOutbox.filter((row) => row.to === phone && row.result === "accepted").map((row) => row.body);
const statuses = async (s: S, jobId: Id<"jobs">) => (await s.job(jobId)).assignments.map((row) => [Object.entries(s.cleaners).find(([, id]) => id === row.cleanerId)![0], row.status, row.endCause ?? null]);

describe("Dispatch: when things cross", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    resetMockProvider();
  });
  afterEach(() => undo());

  it("a yes and a timeout that cross give one answer, whichever is first", async () => {
    const s = await setup();
    await s.autonomous();
    await applyPreset(s);
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    const offer = (await s.job(jobId)).assignments[0];
    const token = linkFor(PHONES.Lena, "offer");
    // The yes lands a moment before the deadline; the timeout already set for a moment after it changes nothing.
    vi.setSystemTime(offer.respondBy - 1);
    expect((await s.t.mutation(api.links.acceptOffer, { token })).status).toBe("accepted");
    vi.setSystemTime(offer.respondBy + 5 * MINUTE);
    await s.t.mutation(internal.assignments.expireOne, { assignmentId: offer._id });
    await s.t.mutation(internal.assignments.expireDue, {});
    await flush(s.t);
    expect(await statuses(s, jobId)).toEqual([["Lena", "accepted", null]]);

    // The timeout first: a yes after it is refused, and the next cleaner keeps the offer they got.
    const second = await dispatchJob(s.as, s.companyId, s.place, { startsAt: JOB_START + 5 * HOUR, endsAt: JOB_START + 6 * HOUR });
    await flush(s.t);
    const [first] = (await s.job(second)).assignments;
    const late = linkFor(first.cleanerId === s.cleaners.Lena ? PHONES.Lena : PHONES.Rosa, "offer");
    vi.setSystemTime(first.respondBy + 1);
    await s.t.mutation(internal.assignments.expireOne, { assignmentId: first._id });
    await flush(s.t);
    expect(await refusal(s.t.mutation(api.links.acceptOffer, { token: late }))).toBe("This link is no longer active.");
    expect((await s.job(second)).assignments.map((row) => row.status)).toEqual(["expired", "offered"]);
  });

  it("two people replacing the same place at once make one offer for it, and never overfill the visit", async () => {
    const s = await setup(["Lena", "Rosa", "Mia", "Noor"]);
    await s.autonomous();
    await applyPreset(s);
    const jobId = await crewJob(s, 2);
    await flush(s.t);
    for (const name of ["Lena", "Rosa"] as const) {
      const holder = (await statuses(s, jobId)).filter(([, status]) => status === "offered").map(([who]) => who as keyof typeof PHONES);
      if (holder.includes(name) || holder.length) await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES[holder[0]], "offer") });
      await flush(s.t);
    }
    const crew = (await s.job(jobId)).assignments.filter((row) => row.status === "accepted");
    expect(crew).toHaveLength(2);
    // Both drop out in the same minute: each place is asked for once.
    await Promise.all(crew.map((row) => s.as.mutation(api.dispatchOps.recordCannotAttend, { companyId: s.companyId, assignmentId: row._id, reason: "Sick today" })));
    await flush(s.t);
    let now = (await s.job(jobId)).assignments;
    const offers = now.filter((row) => row.status === "offered");
    expect(offers).toHaveLength(2);
    expect(new Set(offers.map((row) => row.cleanerId)).size).toBe(2);
    expect(offers.every((row) => row.respondBy - row.offeredAt === 10 * MINUTE)).toBe(true);
    const phoneOf = (id: string) => PHONES[Object.entries(s.cleaners).find(([, one]) => one === id)![0] as keyof typeof PHONES];
    await Promise.allSettled(offers.map((row) => s.t.mutation(api.links.acceptOffer, { token: linkFor(phoneOf(row.cleanerId), "offer") })));
    await flush(s.t);
    now = (await s.job(jobId)).assignments;
    expect(now.filter((row) => row.status === "accepted")).toHaveLength(2);
    expect((await s.t.run(async (ctx) => ctx.db.query("coverageRequests").collect())).map((row) => row.status)).toEqual(["filled", "filled"]);
  });

  it("a late delivery receipt for someone who left changes nothing about the cleaner who has the visit", async () => {
    const s = await setup();
    const a = await accepted(s);
    const offer = (await messages(s)).find((row) => row.purpose === "offer" && row.cleanerId === s.cleaners.Lena)!;
    const confirmation = (await messages(s)).find((row) => row.purpose === "assignment_confirmed")!;
    await s.t.mutation(api.links.cannotAttendJob, { token: a.jobToken, reason: "Car broke down" });
    await flush(s.t);
    await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Rosa, "offer") });
    await flush(s.t);
    for (const [n, row] of [offer, confirmation].entries()) {
      await s.t.mutation(internal.messaging.receipt, { provider: "mock", eventId: `old-${n}`, providerMessageId: row.providerMessageId!, outcome: "failed", problem: "Undeliverable." });
    }
    await flush(s.t);
    expect(await statuses(s, a.jobId)).toEqual([["Lena", "cancelled", "dropped"], ["Rosa", "accepted", null]]);
  });

  it("keeps each cleaner's delivery apart: only the one whose text failed goes to a person", async () => {
    // Rosa's number is one the mock service always fails.
    const s = await setup(["Lena", "Rosa"]);
    await s.autonomous();
    await applyPreset(s);
    const jobId = await crewJob(s, 2);
    await flush(s.t);
    for (const name of ["Lena", "Rosa"] as const) {
      await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES[name], "offer") });
      await flush(s.t);
    }
    await s.as.mutation(api.cleaners.update, { companyId: s.companyId, cleanerId: s.cleaners.Rosa, phone: "+15550100001" });
    vi.setSystemTime(JOB_START - 2 * HOUR);
    await s.t.mutation(internal.dispatchOps.watch, { jobId });
    await flush(s.t);
    const reminders = (await messages(s)).filter((row) => row.purpose === "reminder");
    expect(reminders.map((row) => [row.cleanerId === s.cleaners.Lena ? "Lena" : "Rosa", row.status]).sort()).toEqual([["Lena", "delivered"], ["Rosa", "failed"]]);
    expect((await s.tasks("needs_decision")).filter((task) => task.title.startsWith("Check how to reach")).map((task) => task.title)).toEqual(["Check how to reach Rosa: a text did not go through"]);
    expect((await s.job(jobId)).assignments.map((row) => row.status)).toEqual(["accepted", "accepted"]);
    // The customer was sent nothing by any of it: every message is to a cleaner, or a notice to the company's own people.
    expect((await messages(s)).filter((row) => row.cleanerId === undefined).map((row) => row.purpose).filter((purpose) => purpose !== "member_notice")).toEqual([]);
  });

  it("closes what was sent to an old number, and never sends it what was waiting", async () => {
    const s = await setup();
    const a = await accepted(s);
    // A reminder waits for quiet hours to end.
    await s.as.mutation(api.compliance.updateMessaging, { companyId: s.companyId, quietHours: { start: "21:00", end: "09:00", appliesToOperational: true } });
    vi.setSystemTime(JOB_START - 2 * HOUR);
    await s.t.mutation(internal.dispatchOps.watch, { jobId: a.jobId });
    await flush(s.t);
    const waiting = (await messages(s)).find((row) => row.purpose === "reminder")!;
    expect(waiting.status).toBe("held");

    await s.as.mutation(api.cleaners.update, { companyId: s.companyId, cleanerId: s.cleaners.Lena, phone: "+15550109999" });
    expect((await messages(s)).find((row) => row._id === waiting._id)).toMatchObject({ status: "not_sent", problem: "Their phone number changed before this went." });
    expect(await s.t.query(api.links.job, { token: a.jobToken })).toMatchObject({ state: "ended", detail: null });
    expect((await s.tasks("needs_decision")).map((task) => task.title)).toContain("Send Lena new links: their number changed");
    const before = mockOutbox.length;
    vi.setSystemTime(JOB_START - HOUR);
    await s.t.action(internal.messaging.deliver, { messageId: waiting._id });
    await flush(s.t);
    expect(mockOutbox).toHaveLength(before);
    // The same number written another way is the same phone.
    const links = await s.t.run(async (ctx) => (await ctx.db.query("actionLinks").collect()).filter((row) => row.revokedAt === undefined).length);
    await s.as.mutation(api.cleaners.update, { companyId: s.companyId, cleanerId: s.cleaners.Lena, phone: "(555) 010-9999" });
    expect(await s.t.run(async (ctx) => (await ctx.db.query("actionLinks").collect()).filter((row) => row.revokedAt === undefined).length)).toBe(links);
  });

  it("moves everything with a visit that is moved: the old links and questions end, and the new time is asked afresh", async () => {
    const s = await setup(["Lena"]);
    await s.autonomous();
    await applyPreset(s);
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    const { jobToken } = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
    await flush(s.t);
    vi.setSystemTime(JOB_START - 24 * HOUR + MINUTE);
    await s.t.mutation(internal.dispatchOps.watch, { jobId });
    await flush(s.t);
    expect(heard(PHONES.Lena).filter((body) => body.includes("still good for"))).toHaveLength(1);
    await s.t.mutation(api.links.confirmAttendanceJob, { token: jobToken! });

    const move = { startsAt: JOB_START + 2 * HOUR, endsAt: JOB_END + 2 * HOUR };
    const { version } = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId, ...move });
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId, ...move, version });
    await flush(s.t);
    expect((await s.t.query(api.links.job, { token: jobToken! })).state).toBe("ended");
    await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
    await flush(s.t);
    const [, fresh] = (await s.job(jobId)).assignments;
    expect(fresh).toMatchObject({ status: "accepted", jobStartsAt: move.startsAt });
    // Reconfirming the old time says nothing about the new one.
    expect(fresh.reconfirmed).toBeUndefined();
    vi.setSystemTime(move.startsAt - 2 * HOUR);
    await s.t.mutation(internal.dispatchOps.watch, { jobId });
    await flush(s.t);
    expect(heard(PHONES.Lena).at(-1)).toContain("at 12:00 PM");
  });
});
