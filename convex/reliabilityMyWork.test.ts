/**
 * @vitest-environment edge-runtime
 *
 * A cleaner's whole day through My Work, the signed-in way in. The texted links are tested in many places and share the
 * same code; until this file no test pressed a single button here. Everything a cleaner can do on a visit, done twice, and
 * tried on somebody else's visit, from another company, and after the visit, the engagement or the connection has ended.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { company, dispatchCleaner, dispatchJob, finishFileChecks, HOUR, JOB_START, person, refusal } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

type S = Awaited<ReturnType<typeof setup>>;
const MINUTE = 60_000;

async function connect(s: { t: S["t"]; as: S["as"]; companyId: Id<"companies"> }, cleanerId: Id<"cleaners">, who: string) {
  await s.as.mutation(api.cleaners.update, { companyId: s.companyId, cleanerId, email: `${who}@example.com` });
  const { linkId } = (await s.as.mutation(api.portalAccess.invite, { companyId: s.companyId, cleanerId })) as { linkId: Id<"portalLinks"> };
  const { url } = await s.as.mutation(api.portalAccess.reveal, { companyId: s.companyId, linkId });
  const as = s.t.withIdentity(person(who));
  await as.mutation(api.myWork.connect, { token: url.split("/c/portal/")[1]! });
  return as;
}

describe("a cleaner's day through My Work", { timeout: 60_000 }, () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    undo();
    delete process.env.EMAIL_PROVIDER;
  });

  it("is answered, confirmed, started, worked and submitted once, however often each button is pressed", async () => {
    const s = await setup(["Lena"]);
    await s.autonomous();
    const lena = await connect(s, s.cleaners.Lena, "lena");
    const { companyId } = s;
    expect(await lena.query(api.myWork.companies, {})).toMatchObject([{ companyId, cleanerFirstName: "Lena", ended: false }]);
    const jobId = await dispatchJob(s.as, companyId, s.place, {});
    await s.as.mutation(api.dispatchOps.setChecklist, { companyId, jobId, items: [{ label: "Kitchen" }, { label: "Bathroom" }] });
    await flush(s.t);

    // The offer, answered twice.
    const { offers } = await lena.query(api.myWork.home, { companyId, asOf: Date.now() });
    expect(offers).toHaveLength(1);
    const assignmentId = offers[0]!.assignmentId;
    const mine = { companyId, assignmentId };
    expect((await lena.mutation(api.myWork.answer, { ...mine, accept: true })).status).toBe("accepted");
    const again = await lena.mutation(api.myWork.answer, { ...mine, accept: true });
    expect(["accepted", "refused", "already_accepted"]).toContain(again.status);
    await flush(s.t);
    expect((await s.job(jobId)).assignments.filter((row) => row.status === "accepted")).toHaveLength(1);

    expect((await lena.mutation(api.myWork.confirmAttendanceVisit, mine)).status).toBe("confirmed");
    expect((await lena.mutation(api.myWork.confirmAttendanceVisit, mine)).status).toBe("already_confirmed");
    vi.setSystemTime(JOB_START - 30 * MINUTE);
    expect((await lena.mutation(api.myWork.onMyWayVisit, { ...mine, etaMinutes: 25 })).status).toBe("on_the_way");
    expect((await lena.mutation(api.myWork.onMyWayVisit, { ...mine, etaMinutes: 25 })).status).toBe("already_on_the_way");
    const late = await lena.mutation(api.myWork.reportDelayVisit, { ...mine, etaMinutes: 45, reason: "Traffic" });
    expect(Math.round((late.etaAt - JOB_START) / MINUTE)).toBe(15);

    // Nothing can be marked before arriving.
    const [kitchen, bathroom] = (await lena.query(api.myWork.visit, mine)).detail!.checklist;
    expect(await refusal(lena.mutation(api.myWork.setChecklistItemVisit, { ...mine, itemId: kitchen!.id, state: "done" }))).toMatch(/Check in/);

    vi.setSystemTime(JOB_START + 10 * MINUTE);
    expect((await lena.mutation(api.myWork.checkInVisit, { ...mine, lat: 30.27, lng: -97.74, accuracyM: 20 })).status).toBe("checked_in");
    expect((await lena.mutation(api.myWork.checkInVisit, mine)).status).toBe("already_checked_in");
    await lena.mutation(api.myWork.setBreak, { ...mine, on: true });
    expect((await lena.mutation(api.myWork.setBreak, { ...mine, on: true })).status).toBe("already_on_break");
    vi.setSystemTime(JOB_START + 20 * MINUTE);
    await lena.mutation(api.myWork.setBreak, { ...mine, on: false });

    await lena.mutation(api.myWork.setChecklistItemVisit, { ...mine, itemId: kitchen!.id, state: "done" });
    expect(await refusal(lena.mutation(api.myWork.setChecklistItemVisit, { ...mine, itemId: bathroom!.id, state: "skipped" }))).toMatch(/Say why/);
    await lena.mutation(api.myWork.setChecklistItemVisit, { ...mine, itemId: bathroom!.id, state: "skipped", skipReason: "Locked by the customer" });

    // One photo, sent twice by a phone that lost the answer, is one photo.
    await lena.mutation(api.myWork.photoUploadUrlVisit, { ...mine, kind: "after" });
    const storageId = await s.t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])], { type: "image/jpeg" })));
    for (let i = 0; i < 2; i += 1) await lena.mutation(api.myWork.attachPhotoVisit, { ...mine, storageId, kind: "after", clientKey: "photo-key-1" });
    await finishFileChecks(s.t);
    const photos = await s.t.run((ctx) => ctx.db.query("evidence").collect());
    expect(photos).toHaveLength(1);
    await lena.mutation(api.myWork.removePhotoVisit, { ...mine, evidenceId: photos[0]!._id });
    expect((await lena.query(api.myWork.visit, mine)).detail!.photos.after).toEqual([]);

    expect(await lena.mutation(api.myWork.reportIssueVisit, { ...mine, category: "extra_work", text: "Customer asked for the oven" })).toMatchObject({ owner: "Sales" });
    await lena.mutation(api.myWork.suggestInstructionVisit, { ...mine, text: "The side gate sticks. Lift it as you push." });

    vi.setSystemTime(JOB_START + 60 * MINUTE);
    await lena.mutation(api.myWork.checkOutVisit, mine);
    vi.setSystemTime(JOB_START + 65 * MINUTE);
    await lena.mutation(api.myWork.backOnSiteVisit, mine);
    vi.setSystemTime(JOB_START + 90 * MINUTE);
    expect(await lena.mutation(api.myWork.submitVisit, { ...mine, incomplete: false })).toMatchObject({ status: "submitted_for_review", waitingOnCrew: 0 });
    expect((await lena.mutation(api.myWork.submitVisit, { ...mine, incomplete: false })).status).toBe("already_submitted");
    await flush(s.t);

    // Submitting closed the open session, and nobody was paid or the visit closed by it.
    const home = await lena.query(api.myWork.home, { companyId, asOf: Date.now() });
    expect(home.time).toMatchObject([{ assignmentId, open: false, breakMinutes: 10 }]);
    expect(home.time[0]!.netMinutes).toBe(65);
    const job = await s.t.run((ctx) => ctx.db.get(jobId));
    expect(job!.completionReportedAt).toBe(JOB_START + 90 * MINUTE);
    expect(job!.status).not.toBe("completed");
    expect(await refusal(lena.mutation(api.myWork.setChecklistItemVisit, { ...mine, itemId: kitchen!.id, state: "pending" }))).toMatch(/already submitted/);

    // A correction can be taken back while nobody has decided it, once.
    await lena.mutation(api.myWork.requestTimeCorrection, { ...mine, kind: "work", startedAt: JOB_START, endedAt: JOB_START + 10 * MINUTE, reason: "Waited outside for the key" });
    const asked = (await lena.query(api.myWork.home, { companyId, asOf: Date.now() })).time[0]!.corrections;
    expect(asked).toMatchObject([{ status: "pending" }]);
    await lena.mutation(api.myWork.withdrawTimeCorrection, { companyId, correctionId: asked[0]!.id });
    expect(await refusal(lena.mutation(api.myWork.withdrawTimeCorrection, { companyId, correctionId: asked[0]!.id }))).toMatch(/already answered/);
  });

  it("does nothing on a visit that isn't theirs, from another company, or once the visit or the engagement has ended", async () => {
    const s = await setup(["Lena", "Rosa"]);
    const { jobId, assignmentId } = await accepted(s);
    const lena = await connect(s, s.cleaners.Lena, "lena");
    const rosa = await connect(s, s.cleaners.Rosa, "rosa");
    const { as: otherOwner, companyId: otherId } = await company(s.t, "owner-b", "Beta Cleaning");
    const lenaThere = await dispatchCleaner(otherOwner, otherId, "Lena");
    // The same person cleans for both companies: one sign-in, two separate sets of work.
    await connect({ t: s.t, as: otherOwner, companyId: otherId }, lenaThere, "lena");
    expect((await lena.query(api.myWork.companies, {})).map((row) => row.companyId).sort()).toEqual([s.companyId, otherId].sort());
    vi.setSystemTime(JOB_START + 5 * MINUTE);

    await s.as.mutation(api.dispatchOps.setChecklist, { companyId: s.companyId, jobId, items: [{ label: "Kitchen" }] });
    await flush(s.t);
    const itemId = (await s.t.run((ctx) => ctx.db.query("checklistItems").collect())).find((row) => row.jobId === jobId)!._id;
    const evidenceId = await s.t.run(async (ctx) => ctx.db.insert("evidence", { companyId: s.companyId, jobId, assignmentId, cleanerId: s.cleaners.Lena, kind: "after", storageId: await ctx.storage.store(new Blob(["x"], { type: "image/jpeg" })), clientKey: "someones-photo", uploadedAt: Date.now() }));
    const every = (who: typeof lena, companyId: Id<"companies">) => {
      const mine = { companyId, assignmentId };
      return {
        visit: () => who.query(api.myWork.visit, mine),
        answer: () => who.mutation(api.myWork.answer, { ...mine, accept: false }),
        checkIn: () => who.mutation(api.myWork.checkInVisit, mine),
        checkOut: () => who.mutation(api.myWork.checkOutVisit, mine),
        backOnSite: () => who.mutation(api.myWork.backOnSiteVisit, mine),
        setBreak: () => who.mutation(api.myWork.setBreak, { ...mine, on: true }),
        confirm: () => who.mutation(api.myWork.confirmAttendanceVisit, mine),
        onMyWay: () => who.mutation(api.myWork.onMyWayVisit, mine),
        delay: () => who.mutation(api.myWork.reportDelayVisit, { ...mine, etaMinutes: 20 }),
        cannot: () => who.mutation(api.myWork.cannotAttendVisit, { ...mine, reason: "Sick today" }),
        item: () => who.mutation(api.myWork.setChecklistItemVisit, { ...mine, itemId, state: "done" as const }),
        area: () => who.mutation(api.myWork.confirmAreaVisit, { ...mine, areaKey: "kitchen", status: "complete" as const }),
        uploadUrl: () => who.mutation(api.myWork.photoUploadUrlVisit, { ...mine, kind: "issue" as const }),
        removePhoto: () => who.mutation(api.myWork.removePhotoVisit, { ...mine, evidenceId }),
        issue: () => who.mutation(api.myWork.reportIssueVisit, { ...mine, category: "other" as const, text: "Something happened" }),
        suggest: () => who.mutation(api.myWork.suggestInstructionVisit, { ...mine, text: "Use the side door" }),
        submit: () => who.mutation(api.myWork.submitVisit, { ...mine, incomplete: true, note: "Left early today" }),
        correction: () => who.mutation(api.myWork.requestTimeCorrection, { ...mine, kind: "work" as const, startedAt: JOB_START, reason: "Forgot to check in" }),
      };
    };
    const records = () =>
      s.t.run(async (ctx) => JSON.stringify([await ctx.db.query("assignments").collect(), await ctx.db.query("jobs").collect(), await ctx.db.query("checklistItems").collect(), await ctx.db.query("evidence").collect(), await ctx.db.query("timeEntries").collect(), await ctx.db.query("timeCorrections").collect(), await ctx.db.query("jobReports").collect(), await ctx.db.query("messages").collect()]));
    const before = await records();
    for (const [what, run] of Object.entries(every(rosa, s.companyId))) expect(await refusal(run()), `Rosa: ${what}`).toMatch(/not found|no longer/i);
    // Lena's own visit, asked for as the other company she works for.
    for (const [what, run] of Object.entries(every(lena, otherId))) expect(await refusal(run()), `the other company: ${what}`).toMatch(/not found|no longer/i);
    for (const [what, run] of Object.entries(every(s.t.withIdentity(person("nobody")), s.companyId))) expect(await refusal(run()), `a stranger: ${what}`).toMatch(/not found/i);
    expect(await records()).toBe(before);

    // The office cancels the visit: the buttons still on an open screen change nothing.
    await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId, reason: "Customer asked" } as never);
    await flush(s.t);
    const cancelled = await records();
    const went: string[] = [];
    for (const [what, run] of Object.entries(every(lena, s.companyId))) {
      // Reading it says it was cancelled, and a tip about the home is still worth sending.
      if (what === "visit" || what === "suggest") continue;
      const ended = (await run().catch(() => null)) as { status?: string } | null;
      if (ended && ended.status !== "refused") went.push(`${what}: ${JSON.stringify(ended)}`);
    }
    expect(went, "after the visit was cancelled").toEqual([]);
    expect(await records()).toBe(cancelled);
    expect((await lena.query(api.myWork.visit, { companyId: s.companyId, assignmentId })).detail).toBeNull();
  });

  it("lets a cleaner drop out once, and covers the place", async () => {
    const s = await setup(["Lena", "Rosa"]);
    const { jobId, assignmentId } = await accepted(s);
    const lena = await connect(s, s.cleaners.Lena, "lena");
    vi.setSystemTime(JOB_START - 3 * HOUR);
    expect(await lena.mutation(api.myWork.cannotAttendVisit, { companyId: s.companyId, assignmentId, reason: "Car broke down" })).toEqual({ status: "released" });
    expect(await refusal(lena.mutation(api.myWork.cannotAttendVisit, { companyId: s.companyId, assignmentId, reason: "Car broke down" }))).toBeTruthy();
    await flush(s.t);
    expect(await s.t.run((ctx) => ctx.db.query("coverageRequests").collect())).toHaveLength(1);
    const { assignments } = await s.job(jobId);
    expect(assignments.filter((row) => row.status === "accepted")).toHaveLength(0);
    expect(assignments.filter((row) => row.status === "offered" && row.cleanerId === s.cleaners.Rosa)).toHaveLength(1);
    expect(assignments.filter((row) => row.status === "offered" && row.cleanerId === s.cleaners.Lena)).toHaveLength(0);
  });
});
