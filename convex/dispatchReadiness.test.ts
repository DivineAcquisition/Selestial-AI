/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { company, dispatchJob, HOUR, JOB_END, JOB_START, NOW, refusal } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockOutbox } from "./lib/messaging/provider";

// The first test loads the whole backend, which can take longer than the default five seconds on a cold machine.
vi.setConfig({ testTimeout: 30_000 });

const MINUTE = 60_000;
type S = Awaited<ReturnType<typeof setup>>;
const groups = async (s: S) => Object.fromEntries((await s.as.query(api.dispatchReadiness.upcoming, { companyId: s.companyId, asOf: Date.now() })).groups.map((row) => [row.code, row]));

/** A visit as the migration leaves it: held, with a cleaner who had accepted it in the old system. */
async function hold(s: S, jobId: Id<"jobs">, held = true) {
  const migrationId = await s.as.mutation(api.migration.open, { companyId: s.companyId });
  await s.t.run(async (ctx) => ctx.db.patch(jobId, { migration: { migrationId, held } }));
}

describe("Dispatch: whether the visits ahead are ready", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("counts each reason once per visit, with what to do about it", async () => {
    const s = await setup();
    const a = await accepted(s);
    expect(await s.as.query(api.dispatchReadiness.upcoming, { companyId: s.companyId, asOf: NOW })).toMatchObject({ total: 1, ready: 1, held: 0, texting: null, groups: [] });

    await s.allow("dispatch.request_acceptance", "propose");
    const waiting = await dispatchJob(s.as, s.companyId, s.place, { startsAt: JOB_END + HOUR, endsAt: JOB_END + 3 * HOUR });
    const imported = await dispatchJob(s.as, s.companyId, s.place, { startsAt: JOB_START + 48 * HOUR, endsAt: JOB_END + 48 * HOUR });
    await hold(s, imported);
    await flush(s.t);
    await s.t.run(async (ctx) => ctx.db.patch(a.jobId, { requiredCrew: 2 }));
    await s.t.run(async (ctx) => ctx.db.patch(s.cleaners.Lena, { phone: undefined }));

    const found = await groups(s);
    expect(found.held_import).toMatchObject({ visits: 1, href: "/app/migration", items: [{ jobId: imported, customer: "Dana Whitfield" }] });
    expect(found.approval!.items.map((row) => row.jobId)).toContain(waiting);
    expect(found.short_crew).toMatchObject({ visits: 1, items: [{ jobId: a.jobId, detail: "1 of 2 accepted" }] });
    expect(found.no_contact).toMatchObject({ visits: 1, items: [{ jobId: a.jobId, detail: "Lena: no number on file" }] });
    expect(found.no_cleaner!.visits).toBe(2);
    // It only reads: nothing was released, offered or sent.
    expect((await s.t.run(async (ctx) => ctx.db.get(imported)))?.migration?.held).toBe(true);
  });

  it("says once when no text can go to anyone, and shows a company only its own visits", async () => {
    const s = await setup();
    await accepted(s);
    await s.as.mutation(api.companies.setPausedAgents, { companyId: s.companyId, agents: ["dispatch"] });
    expect((await s.as.query(api.dispatchReadiness.upcoming, { companyId: s.companyId, asOf: NOW })).texting).toBe("Dispatch is paused, so it texts nobody until you resume it.");
    const other = await company(s.t, "owner-b", "Beta Cleaning");
    expect(await other.as.query(api.dispatchReadiness.upcoming, { companyId: other.companyId, asOf: NOW })).toMatchObject({ total: 0, groups: [], texting: null });
    expect(await refusal(other.as.query(api.dispatchReadiness.upcoming, { companyId: s.companyId, asOf: NOW }))).toBeTruthy();
  });

  it("sends nothing, links nothing and decides nothing about a held visit, all day", async () => {
    const s = await setup();
    await s.as.mutation(api.dispatchOps.setPolicy, { companyId: s.companyId, policy: { beforePhotosRequired: 1, afterPhotosRequired: 1 } });
    const a = await accepted(s);
    await s.allow("dispatch.declare_no_show");
    await s.as.mutation(api.dispatchOps.setChecklist, { companyId: s.companyId, jobId: a.jobId, items: [{ label: "Kitchen" }] });
    await hold(s, a.jobId);
    const counts = () => s.t.run(async (ctx) => ({ messages: (await ctx.db.query("messages").collect()).length, links: (await ctx.db.query("actionLinks").collect()).length }));
    const before = { sent: mockOutbox.length, ...(await counts()) };
    for (let minutes = -26 * 60; minutes <= 240; minutes += 20) {
      vi.setSystemTime(JOB_START + minutes * MINUTE);
      await s.t.mutation(internal.dispatchOps.watch, { jobId: a.jobId });
      await s.t.mutation(internal.dispatch.cover, { jobId: a.jobId });
      await flush(s.t);
    }
    expect({ sent: mockOutbox.length, ...(await counts()) }).toEqual(before);
    expect(await s.t.run(async (ctx) => ctx.db.get(a.assignmentId))).toMatchObject({ status: "accepted" });
    expect((await s.t.run(async (ctx) => ctx.db.get(a.assignmentId)))?.contact).toBeUndefined();
    for (const attempt of [() => s.as.mutation(api.dispatchOps.askCleaner, { companyId: s.companyId, assignmentId: a.assignmentId }), () => s.as.mutation(api.dispatchOps.reissueLink, { companyId: s.companyId, assignmentId: a.assignmentId }), () => s.as.mutation(api.dispatchOps.confirmNoShow, { companyId: s.companyId, assignmentId: a.assignmentId })]) expect(await refusal(attempt())).toBe("This visit came from your old system and is still held. Release the schedule in Migration first.");
    expect(mockOutbox).toHaveLength(before.sent);
  });

  it("does only what is still timely once the visit is released, and nothing it missed", async () => {
    const s = await setup();
    const a = await accepted(s);
    await hold(s, a.jobId);
    // The two-hour reminder came and went while it was held.
    vi.setSystemTime(JOB_START - 90 * MINUTE);
    await s.t.mutation(internal.dispatchOps.watch, { jobId: a.jobId });
    const before = mockOutbox.length;
    // Released after the start: a reminder for a visit that has begun would be wrong, so none goes.
    await hold(s, a.jobId, false);
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(internal.dispatchOps.watch, { jobId: a.jobId });
    await flush(s.t);
    expect(mockOutbox).toHaveLength(before);
    // The missing check-in is still ahead, and is asked about at its own time.
    vi.setSystemTime(JOB_START + 10 * MINUTE);
    await s.t.mutation(internal.dispatchOps.watch, { jobId: a.jobId });
    await flush(s.t);
    expect(mockOutbox.slice(before).map((row) => row.body)).toEqual([expect.stringContaining("we don't have a check-in for your 10:00 AM job yet")]);
  });
});
