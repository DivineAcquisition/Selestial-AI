/**
 * Two cleaners on a visit: one reports it done, then the other is taken off. The visit has to reach review, the same as when
 * the second is taken off first.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { dispatchJob, JOB_START } from "../tests/harness";
import { api, internal } from "./_generated/api";

describe("the last cleaner still to report leaves the visit", () => {
  let undo = () => {};
  beforeEach(() => { undo = dispatchTestEnv(); });
  afterEach(() => undo());

  /** Lena has done the work and reported it. Rosa accepted and has not come. */
  async function waitingForRosa() {
    const s = await setup();
    await s.autonomous();
    const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
    await s.t.run((ctx) => ctx.db.patch(jobId, { requiredCrew: 2 }));
    await s.t.mutation(internal.dispatch.cover, { jobId });
    await flush(s.t);
    const tokens = {} as Record<"Lena" | "Rosa", string>;
    for (const name of ["Lena", "Rosa"] as const) {
      tokens[name] = (await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES[name], "offer") })).jobToken!;
      await flush(s.t);
    }
    vi.setSystemTime(JOB_START + 2 * 60_000);
    await s.t.mutation(api.links.checkInJob, { token: tokens.Lena });
    expect(await s.t.mutation(api.links.submitJob, { token: tokens.Lena, incomplete: false })).toMatchObject({ waitingOnCrew: 1 });
    await flush(s.t);
    const rosa = (await s.job(jobId)).assignments.find((row) => row.cleanerId === s.cleaners.Rosa && row.status === "accepted")!._id;
    const reported = async () => (await s.t.run((ctx) => ctx.db.get(jobId)))!.completionReportedAt;
    expect(await reported()).toBeUndefined();
    return { s, jobId, rosa, tokens, reported };
  }

  it.each(["no-show", "can't come", "released"])("%s: the visit goes to review and can be closed", async (how) => {
    const { s, jobId, rosa, tokens, reported } = await waitingForRosa();
    if (how === "no-show") await s.as.mutation(api.dispatchOps.confirmNoShow, { companyId: s.companyId, assignmentId: rosa });
    else if (how === "released") await s.as.mutation(api.assignments.release, { companyId: s.companyId, assignmentId: rosa, reason: "Not needed" });
    else await s.t.mutation(api.links.cannotAttendJob, { token: tokens.Rosa, reason: "Car broke down" });
    await flush(s.t);
    expect(await reported()).toBeDefined();
    expect((await s.tasks("needs_decision", "quality")).filter((row) => row.title.startsWith("Review the completed visit"))).toHaveLength(1);
    expect(await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId, decision: "close" })).toEqual({ status: "closed" });
  }, 30_000);
});
