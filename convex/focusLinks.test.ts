/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { dispatchJob, JOB_END, JOB_START, refusal } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { mockOutbox } from "./lib/messaging/provider";

const MINUTE = 60 * 1000;
type S = Awaited<ReturnType<typeof setup>>;

async function photo(s: S, token: string, kind: "before" | "after" | "item", clientKey: string) {
  const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob(["jpeg-bytes"], { type: "image/jpeg" })));
  return s.t.mutation(api.links.attachPhoto, { token, storageId, kind, clientKey });
}

/** A job with a checklist set before anyone is offered it, accepted by Lena through her texted offer link. */
async function acceptedWithChecklist(s: S) {
  await s.autonomous();
  const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
  await s.as.mutation(api.dispatchOps.setChecklist, { companyId: s.companyId, jobId, items: [{ label: "Kitchen counters" }, { label: "Bathroom mirror" }] });
  await flush(s.t);
  const answer = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
  await flush(s.t);
  return { jobId, jobToken: answer.jobToken! };
}

const texts = (words: string) => mockOutbox.filter((row) => row.body.includes(words));

describe("focused links: the checklist and the photos, each on its own text", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    undo();
    delete process.env.EMAIL_PROVIDER;
  });

  it("texts the checklist on its own link when the cleaner accepts, and that link does only the checklist", async () => {
    const s = await setup();
    await s.t.run(async (ctx) => ctx.db.patch(s.place.propertyId, { accessInstructions: "Lockbox 4471" }));
    const { jobId, jobToken } = await acceptedWithChecklist(s);
    expect(texts("your checklist")).toHaveLength(1);
    expect(texts("your checklist")[0].body).toMatch(/\(2 items\)\. Tick each one off as you go: https:\/\/selestial\.io\/c\/checklist\//);
    const token = linkFor(PHONES.Lena, "checklist");
    expect(token).not.toBe(jobToken);

    // The checklist page has the job's when and where, and not the way in or the pay.
    const page = await s.t.query(api.links.job, { token });
    expect(page.focus).toMatchObject({ purpose: "checklist", photoKind: null });
    expect(page.detail).toMatchObject({ accessInstructions: null, estimatedPay: null, address: { line1: "12 Elm St" } });
    expect((await s.t.query(api.links.job, { token: jobToken })).detail?.accessInstructions).toBe("Lockbox 4471");

    // It checks in and works the list; it cannot send an ETA, report, or add before photos.
    expect(await refusal(s.t.mutation(api.links.reportDelayJob, { token, etaMinutes: 15 }))).toBe("Not allowed.");
    expect(await refusal(s.t.mutation(api.links.report, { token, kind: "condition", text: "Broken window" }))).toBe("Not allowed.");
    vi.setSystemTime(JOB_START);
    await s.t.mutation(api.links.checkInJob, { token });
    expect(await refusal(photo(s, token, "before", "before-from-checklist"))).toBe("Not allowed.");
    const [first] = page.detail!.checklist;
    await s.t.mutation(api.links.setChecklistItem, { token, itemId: first.id, state: "done" });

    // Progress is kept on the job: the full job link sees it, and so does the checklist page opened again.
    expect((await s.t.query(api.links.job, { token: jobToken })).detail!.checklist[0]).toMatchObject({ state: "done", by: "Lena" });
    expect((await s.t.query(api.links.job, { token })).detail!.checklist[0].state).toBe("done");

    // The watch running again does not send the checklist twice.
    await s.t.mutation(internal.dispatchOps.watch, { jobId });
    await flush(s.t);
    expect(texts("your checklist")).toHaveLength(1);
  });

  it("sends before photos ten minutes before the start and after photos ten minutes before the finish, once each", async () => {
    const s = await setup();
    await s.as.mutation(api.dispatchOps.setPolicy, { companyId: s.companyId, policy: { beforePhotosRequired: 2, afterPhotosRequired: 1 } });
    const { jobId } = await acceptedWithChecklist(s);
    const watch = async (at: number) => {
      vi.setSystemTime(at);
      await s.t.mutation(internal.dispatchOps.watch, { jobId });
      await flush(s.t);
    };

    await watch(JOB_START - 11 * MINUTE);
    expect(texts("before photos")).toHaveLength(0);
    await watch(JOB_START - 9 * MINUTE);
    await watch(JOB_START - 4 * MINUTE);
    expect(texts("before photos")).toHaveLength(1);
    expect(texts("before photos")[0].body).toContain("when you arrive, add your before photos (2 needed)");
    const before = linkFor(PHONES.Lena, "photos");
    expect((await s.t.query(api.links.job, { token: before })).focus).toMatchObject({ purpose: "photos", photoKind: "before" });

    // Checking in after the text sends nothing more.
    vi.setSystemTime(JOB_START);
    await s.t.mutation(api.links.checkInJob, { token: before });
    await flush(s.t);
    expect(texts("before photos")).toHaveLength(1);

    // The before link adds before photos only, and cannot report the job done.
    expect(await photo(s, before, "before", "before-photo-0001")).toMatchObject({ duplicate: false });
    expect(await refusal(photo(s, before, "after", "after-from-before"))).toBe("Not allowed.");
    expect(await refusal(s.t.mutation(api.links.submitJob, { token: before, incomplete: true, note: "Left early" }))).toBe("Not allowed.");

    // After photos: checked in at the start, so expected to finish at the planned end.
    await watch(JOB_END - 11 * MINUTE);
    expect(texts("after photos")).toHaveLength(0);
    await watch(JOB_END - 9 * MINUTE);
    await watch(JOB_END - 2 * MINUTE);
    expect(texts("after photos")).toHaveLength(1);
    const after = linkFor(PHONES.Lena, "photos");
    expect(after).not.toBe(before);
    expect(await photo(s, after, "after", "after-photo-00001")).toMatchObject({ duplicate: false });
    expect(await refusal(photo(s, after, "before", "before-from-after"))).toBe("Not allowed.");
    // The after link can report the job done, here as incomplete since the checklist was not worked.
    expect(await s.t.mutation(api.links.submitJob, { token: after, incomplete: true, note: "Ran out of time on the mirror" })).toMatchObject({ status: "submitted_for_review" });
    // The Owner hears about the report once: a second tap is the same report and plans nothing more.
    expect(await s.t.mutation(api.links.submitJob, { token: after, incomplete: true, note: "Ran out of time on the mirror" })).toMatchObject({ status: "already_submitted" });
    await flush(s.t);
    const notices = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.notice?.event === "visit_reported"));
    expect(notices).toHaveLength(1);
    expect({ status: notices[0].status, problem: notices[0].problem ?? null }).toEqual({ status: "delivered", problem: null });
    const purposes = (await s.record(jobId)).messages.map((row) => row.purpose);
    expect(purposes.filter((p) => p === "before_photos" || p === "after_photos" || p === "checklist_link")).toEqual(["checklist_link", "before_photos", "after_photos"]);
  });

  it("sends no photo link for photos already added", async () => {
    const s = await setup();
    await s.as.mutation(api.dispatchOps.setPolicy, { companyId: s.companyId, policy: { afterPhotosRequired: 1 } });
    const { jobId, jobToken } = await acceptedWithChecklist(s);
    vi.setSystemTime(JOB_START);
    await s.t.mutation(api.links.checkInJob, { token: jobToken });
    await flush(s.t);
    // No before photos are asked for, so none are texted.
    expect(texts("before photos")).toHaveLength(0);
    await photo(s, jobToken, "after", "after-photo-early1");
    vi.setSystemTime(JOB_END - 5 * MINUTE);
    await s.t.mutation(internal.dispatchOps.watch, { jobId });
    await flush(s.t);
    expect(texts("after photos")).toHaveLength(0);
  });

  it("sends no photo link while Dispatch is paused, and sends what is still due once it resumes", async () => {
    const s = await setup();
    await s.as.mutation(api.dispatchOps.setPolicy, { companyId: s.companyId, policy: { beforePhotosRequired: 1 } });
    const { jobId } = await acceptedWithChecklist(s);
    await s.as.mutation(api.companies.pauseAgent, { companyId: s.companyId, agent: "dispatch" });
    vi.setSystemTime(JOB_START - 5 * MINUTE);
    await s.t.mutation(internal.dispatchOps.watch, { jobId });
    await flush(s.t);
    expect(texts("before photos")).toHaveLength(0);
    await s.as.mutation(api.companies.resumeAgent, { companyId: s.companyId, agent: "dispatch" });
    await s.t.mutation(internal.dispatchOps.watch, { jobId });
    await flush(s.t);
    expect(texts("before photos")).toHaveLength(1);
  });

  it("closes the checklist and photo links with the assignment", async () => {
    const s = await setup();
    await s.as.mutation(api.dispatchOps.setPolicy, { companyId: s.companyId, policy: { beforePhotosRequired: 1 } });
    const { jobId, jobToken } = await acceptedWithChecklist(s);
    vi.setSystemTime(JOB_START - 9 * MINUTE);
    await s.t.mutation(internal.dispatchOps.watch, { jobId });
    await flush(s.t);
    const checklist = linkFor(PHONES.Lena, "checklist");
    const before = linkFor(PHONES.Lena, "photos");

    await s.t.mutation(api.links.cannotAttendJob, { token: jobToken, reason: "Car broke down" });
    await flush(s.t);
    for (const token of [checklist, before]) {
      expect(await s.t.query(api.links.job, { token })).toMatchObject({ state: "ended", detail: null });
      expect(await refusal(s.t.mutation(api.links.checkInJob, { token }))).toBe("This link is no longer active.");
    }
    // A token with its signature changed opens nothing.
    const forged = `${checklist.split(".")[0]}.${"A".repeat(43)}`;
    expect(await refusal(s.t.query(api.links.job, { token: forged }))).toMatch(/Not found|no longer/);
  });
});
