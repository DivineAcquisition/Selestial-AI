/**
 * @vitest-environment edge-runtime
 *
 * Field Operations end to end: the cleaner's visit (time, issues, the checklist), My Work, the office's Live
 * Jobs projection, and the customer's visit link. Test records and the mock text service only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { addMember, dispatchJob, HOUR, JOB_END, JOB_START, person, refusal } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

type S = Awaited<ReturnType<typeof setup>>;
const MINUTE = 60_000;

async function day(s: S, as = s.as) {
  return as.query(api.fieldOps.day, { companyId: s.companyId, from: JOB_START - 12 * HOUR, to: JOB_START + 12 * HOUR });
}

async function portalToken(s: S, cleanerId: Id<"cleaners">) {
  const { linkId } = (await s.as.mutation(api.portalAccess.invite, { companyId: s.companyId, cleanerId })) as { linkId: Id<"portalLinks"> };
  const { url } = await s.as.mutation(api.portalAccess.reveal, { companyId: s.companyId, linkId });
  return url.split("/c/portal/")[1]!;
}

describe("field operations", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    undo();
    delete process.env.EMAIL_PROVIDER;
  });

  it("keeps time on the visit: check-in, a break, check-out, back on site, and a correction the office decides", async () => {
    const s = await setup();
    const { jobId, jobToken } = await accepted(s);
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: jobToken });
    await s.t.mutation(api.links.setBreak, { token: jobToken, on: true });
    vi.setSystemTime(JOB_START + 20 * MINUTE);
    await s.t.mutation(api.links.setBreak, { token: jobToken, on: false });
    // A double tap never opens a second, overlapping break.
    await s.t.mutation(api.links.setBreak, { token: jobToken, on: true });
    expect(await s.t.mutation(api.links.setBreak, { token: jobToken, on: true })).toMatchObject({ status: "already_on_break" });
    await s.t.mutation(api.links.setBreak, { token: jobToken, on: false });
    vi.setSystemTime(JOB_START + 60 * MINUTE);
    await s.t.mutation(api.links.checkOutJob, { token: jobToken });
    vi.setSystemTime(JOB_START + 65 * MINUTE);
    await s.t.mutation(api.links.backOnSiteJob, { token: jobToken });
    vi.setSystemTime(JOB_START + 90 * MINUTE);
    await s.t.mutation(api.links.checkOutJob, { token: jobToken });

    const page = await s.t.query(api.links.job, { token: jobToken, asOf: Date.now() });
    const time = page.detail!.time!;
    expect(time.entries.filter((e) => e.kind === "work")).toHaveLength(2);
    expect(time.workMinutes).toBe(80);
    expect(time.breakMinutes).toBe(15);

    // The cleaner asks for a correction; it changes nothing until the office decides.
    const first = time.entries.find((e) => e.kind === "work")!;
    await s.t.mutation(api.links.requestTimeCorrection, { token: jobToken, entryId: first.id, kind: "work", startedAt: JOB_START, endedAt: JOB_START + 60 * MINUTE, reason: "I arrived on time but checked in late" });
    const visit = await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId });
    const lena = visit.progress.time!.find((m) => m.name === "Lena")!;
    expect(lena.corrections).toHaveLength(1);
    expect(lena.entries[0]!.startedAt).toBe(JOB_START + 5 * MINUTE);
    expect((await day(s)).visits[0]!.field.attention.map((a) => a.code)).toContain("time_correction");
    await s.as.mutation(api.fieldTime.decide, { companyId: s.companyId, correctionId: lena.corrections[0]!.id, approve: true });
    const after = await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId });
    expect(after.progress.time!.find((m) => m.name === "Lena")!.entries[0]!.startedAt).toBe(JOB_START);
    // Every step is on the visit's activity, in words.
    expect(after.activity.some((e) => e.text.includes("approved a time correction"))).toBe(true);
  });

  it("never lets a correction make two sessions overlap, so no minute is paid twice", async () => {
    const s = await setup();
    const { jobId, jobToken } = await accepted(s);
    const at = (minutes: number) => JOB_START + minutes * MINUTE;
    vi.setSystemTime(at(0));
    await s.t.mutation(api.links.checkInJob, { token: jobToken });
    vi.setSystemTime(at(60));
    await s.t.mutation(api.links.checkOutJob, { token: jobToken });
    vi.setSystemTime(at(80));
    await s.t.mutation(api.links.backOnSiteJob, { token: jobToken });
    vi.setSystemTime(at(110));
    await s.t.mutation(api.links.checkOutJob, { token: jobToken });
    const time = async () => (await s.t.query(api.links.job, { token: jobToken, asOf: Date.now() })).detail!.time;
    const [first, second] = (await time()).entries;
    expect((await time()).workMinutes).toBe(90);
    const ask = (entryId: typeof first.id, times: { startedAt?: number; endedAt?: number }) => s.t.mutation(api.links.requestTimeCorrection, { token: jobToken, entryId, kind: "work", ...times, reason: "I stayed longer than that" });
    const assignmentId = (await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId })).progress.time!.find((m) => m.name === "Lena")!.assignmentId;
    const office = (entryId: typeof first.id, times: { startedAt?: number; endedAt?: number }) => s.as.mutation(api.fieldTime.correct, { companyId: s.companyId, assignmentId, entryId, kind: "work", ...times, reason: "The client confirmed the times." });
    // Neither the cleaner nor the office can stretch one session into the other.
    expect(await refusal(ask(first.id, { endedAt: at(95) }))).toMatch(/overlaps a work session/);
    expect(await refusal(ask(second.id, { startedAt: at(40) }))).toMatch(/overlaps a work session/);
    expect(await refusal(office(first.id, { endedAt: at(95) }))).toMatch(/overlaps a work session/);
    expect((await time()).workMinutes).toBe(90);
    // Right up to the other one is fine.
    await office(first.id, { endedAt: at(80) });
    expect((await time()).workMinutes).toBe(110);
    // Fine when it was asked, overlapping by the time it is approved.
    await office(first.id, { endedAt: at(60) });
    await ask(second.id, { startedAt: at(65) });
    await office(first.id, { endedAt: at(75) });
    const waiting = (await s.as.query(api.fieldTime.pending, { companyId: s.companyId }))[0];
    expect(await refusal(s.as.mutation(api.fieldTime.decide, { companyId: s.companyId, correctionId: waiting.id, approve: true }))).toMatch(/overlaps a work session/);
    expect((await time()).workMinutes).toBe(105);
  });

  it("lets a focused link do only its part: no time records and no issues", async () => {
    const s = await setup();
    await s.autonomous();
    const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
    await s.as.mutation(api.dispatchOps.setChecklist, { companyId: s.companyId, jobId, items: [{ label: "Kitchen" }] });
    await flush(s.t);
    await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
    await flush(s.t);
    const focused = linkFor(PHONES.Lena, "checklist");
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    expect(await refusal(s.t.mutation(api.links.setBreak, { token: focused, on: true }))).toBe("Not allowed.");
    expect(await refusal(s.t.mutation(api.links.checkOutJob, { token: focused }))).toBe("Not allowed.");
    expect(await refusal(s.t.mutation(api.links.reportIssueJob, { token: focused, category: "other", text: "Hello there" }))).toBe("Not allowed.");
    expect(await refusal(s.t.mutation(api.links.requestTimeCorrection, { token: focused, kind: "work", startedAt: JOB_START, reason: "Forgot to check in" }))).toBe("Not allowed.");
  });

  it("routes each issue to one owner and never calls an acknowledgment a resolution", async () => {
    const s = await setup();
    const { jobId, jobToken } = await accepted(s);
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    const noAccess = await s.t.mutation(api.links.reportIssueJob, { token: jobToken, category: "no_access", text: "Nobody home and the lockbox is empty", canContinue: false });
    expect(noAccess).toMatchObject({ status: "awaiting_decision", owner: "Dispatch" });
    const extra = await s.t.mutation(api.links.reportIssueJob, { token: jobToken, category: "extra_work", text: "Customer wants the oven done" });
    expect(extra.owner).toBe("Sales");
    const safety = await s.t.mutation(api.links.reportIssueJob, { token: jobToken, category: "damage_safety", text: "Water leaking under the sink", urgency: "routine" });
    // A safety concern is always urgent, whatever was chosen.
    expect(safety.urgency).toBe("urgent");
    // Running late has its own path.
    expect(await refusal(s.t.mutation(api.links.reportIssueJob, { token: jobToken, category: "running_late", text: "Traffic" }))).toMatch(/late/i);

    const visit = await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId });
    expect(visit.progress.reports).toHaveLength(3);
    const report = visit.progress.reports.find((r) => r.category === "no_access")!;
    expect(report.statusWords).toContain("nobody has answered");
    await s.as.mutation(api.dispatchOps.decideReport, { companyId: s.companyId, reportId: report.id, decision: "acknowledged" });
    const page = await s.t.query(api.links.job, { token: jobToken, asOf: Date.now() });
    const seen = page.detail!.reports.find((r) => r.category === "no_access")!;
    expect(seen.statusWords).toContain("not a resolution");
    // The urgent issue needs a person on Live Jobs.
    const live = (await day(s)).visits[0]!;
    expect(live.field.attention.some((a) => a.code === "issue")).toBe(true);
  });

  it("projects the day with overlapping counts, keeps money from the office role, and lists unmapped addresses", async () => {
    const s = await setup();
    const { jobId } = await accepted(s);
    const owner = await day(s);
    expect(owner.visits).toHaveLength(1);
    const v = owner.visits[0]!;
    expect(v.field.dims.execution).toBe("scheduled");
    expect(v.field.dims.quality.state).toBe("not_submitted");
    expect(v.field.dims.payment).not.toBeNull();
    expect(owner.summary.scheduled).toBe(1);
    // The seeded address has no location yet: it is not placed anywhere approximate.
    expect(v.field.point).toBeNull();
    expect(v.field.unmapped?.why).toBe("not_located_yet");

    const office = await addMember(s.t, s.as, s.companyId, "office-1", "office");
    const seen = await day(s, office);
    expect(seen.visits[0]!.field.dims.payment).toBeNull();
    expect(seen.visits[0]!.field.dims.cleanerPay).toBeNull();
    const drawer = await office.query(api.fieldOps.visit, { companyId: s.companyId, jobId });
    expect(drawer.visit.accessInstructions).toBeNull();
    expect(drawer.progress.time).toBeNull();
    // Locating is for Owners and Managers.
    expect(await refusal(office.mutation(api.fieldOps.locate, { companyId: s.companyId, propertyIds: [s.place.propertyId] }))).toBeTruthy();
  });

  it("connects My Work only for the proven cleaner, and shows nothing of anyone else's", async () => {
    const s = await setup(["Lena", "Rosa"]);
    await s.as.mutation(api.cleaners.update, { companyId: s.companyId, cleanerId: s.cleaners.Lena, email: "lena@example.com" });
    const { jobId, assignmentId } = await accepted(s);
    const token = await portalToken(s, s.cleaners.Lena);

    // Someone else holding the link cannot connect it: their email is not Lena's, and no code was confirmed.
    const stranger = s.t.withIdentity(person("stranger"));
    expect(await refusal(stranger.mutation(api.myWork.connect, { token }))).toMatch(/Confirm it's you/);

    const lena = s.t.withIdentity(person("lena"));
    const { companyId } = await lena.mutation(api.myWork.connect, { token });
    expect(companyId).toBe(s.companyId);
    const home = await lena.query(api.myWork.home, { companyId, asOf: Date.now() });
    expect([...home.upcoming, ...home.today].some((row) => row.assignmentId === assignmentId)).toBe(true);
    const visit = await lena.query(api.myWork.visit, { companyId, assignmentId });
    expect(visit.detail).toBeTruthy();

    // The binding is not office access.
    expect(await refusal(lena.query(api.fieldOps.day, { companyId, from: JOB_START - HOUR, to: JOB_END }))).toBeTruthy();
    expect(await refusal(lena.query(api.jobs.get, { companyId, jobId }))).toBeTruthy();

    // Another cleaner's assignment is not found through My Work.
    const rosaAssignment = await s.t.run(async (ctx) =>
      ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: s.cleaners.Rosa, status: "offered", scope: "As booked", payCents: 8000, offeredAt: Date.now(), respondBy: JOB_START - HOUR }),
    );
    expect(await refusal(lena.query(api.myWork.visit, { companyId, assignmentId: rosaAssignment }))).toMatch(/not found/i);

    // The office disconnects it, and My Work stops answering.
    const access = await s.as.query(api.portalAccess.access, { companyId: s.companyId, cleanerId: s.cleaners.Lena });
    await s.as.mutation(api.portalAccess.revokeMyWork, { companyId: s.companyId, accountId: access.myWork[0]!.accountId });
    expect(await refusal(lena.query(api.myWork.home, { companyId, asOf: Date.now() }))).toBeTruthy();
  });

  it("gives the customer a visit link without internal details, and a reschedule request moves nothing", async () => {
    const s = await setup();
    await s.t.run(async (ctx) => ctx.db.patch(s.place.propertyId, { accessInstructions: "Lockbox 4471" }));
    const { jobId } = await accepted(s);
    const { url } = await s.as.mutation(api.fieldOps.shareVisitLink, { companyId: s.companyId, jobId });
    const token = url.split("/").pop()!;
    const page = (await s.t.query(api.retentionCare.view, { token }))!;
    expect(JSON.stringify(page)).not.toContain("4471");
    expect(JSON.stringify(page)).not.toContain("Lena");
    expect(page).toMatchObject({ purpose: "visit" });

    const shared = await s.t.mutation(api.retentionCare.shareAccess, { token, text: "Garage code 9911" });
    expect(shared.ok).toBe(true);
    // The crew sees it; the customer's page never shows it again.
    expect(JSON.stringify(await s.t.query(api.retentionCare.view, { token }))).not.toContain("9911");
    const drawer = await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId });
    expect(drawer.visit.customerAccess?.text).toBe("Garage code 9911");

    const before = (await s.job(jobId)).job.startsAt;
    const asked = await s.t.mutation(api.retentionCare.requestReschedule, { token, preferred: "Thursday morning" });
    expect(asked.ok && asked.words).toContain("has not moved");
    expect((await s.job(jobId)).job.startsAt).toBe(before);
  });

  it("backfills the open session of a cleaner checked in before time records existed", async () => {
    const s = await setup();
    const { jobToken, assignmentId } = await accepted(s);
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: jobToken });
    // As it was before this shipped: a check-in on the assignment and no time record.
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("timeEntries").collect()) await ctx.db.delete(row._id);
    });
    expect(await refusal(s.t.mutation(api.links.checkOutJob, { token: jobToken }))).toMatch(/not checked in/);
    expect(await s.t.mutation(internal.fieldTime.backfillOpenSessions, {})).toEqual({ created: 1, done: true });
    expect(await s.t.mutation(internal.fieldTime.backfillOpenSessions, {})).toEqual({ created: 0, done: true });
    const entries = await s.t.run(async (ctx) => ctx.db.query("timeEntries").collect());
    expect(entries).toMatchObject([{ assignmentId, kind: "work", startedAt: JOB_START + 5 * MINUTE }]);
    expect(await s.t.mutation(api.links.checkOutJob, { token: jobToken })).toMatchObject({ status: "checked_out" });
  });

  it("the sweep opens the session on its own for a visit in progress, once", async () => {
    const s = await setup();
    const { jobToken, assignmentId } = await accepted(s);
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: jobToken });
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("timeEntries").collect()) await ctx.db.delete(row._id);
    });
    await s.t.mutation(internal.fieldTime.sweep, {});
    await s.t.mutation(internal.fieldTime.sweep, {});
    expect(await s.t.run(async (ctx) => ctx.db.query("timeEntries").collect())).toMatchObject([{ assignmentId, kind: "work", startedAt: JOB_START + 5 * MINUTE }]);
    expect(await s.t.mutation(api.links.checkOutJob, { token: jobToken })).toMatchObject({ status: "checked_out" });
  });

  it("asks Quality to retry a review only for a submitted visit", async () => {
    const s = await setup();
    const { jobId } = await accepted(s);
    expect(await refusal(s.as.mutation(api.fieldOps.retryReview, { companyId: s.companyId, jobId }))).toMatch(/not submitted/);
  });
});
