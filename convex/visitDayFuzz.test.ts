/**
 * @vitest-environment edge-runtime
 *
 * One visit with two cleaners, in any order: checking in, answering tasks from fresh and old screens, photos, area
 * confirmations, submitting complete or not, dropping out; the office changing the list, taking a cleaner off, sending the
 * work back and closing it. Nobody's answer is lost, work reported complete is complete, and a visit everyone on it has
 * reported always reaches review.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { dispatchJob, HOUR, JOB_START } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const MINUTE = 60_000;
const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 40);
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

describe("a visit's day, in any order", () => {
  let undo = () => {};
  beforeEach(() => { undo = dispatchTestEnv(); });
  afterEach(() => undo());

  it.each(SEEDS)("keeps every answer and reaches review (seed %i)", async (seed) => {
    const next = random(seed * 7919);
    const pick = <V,>(from: readonly V[]): V => from[Math.floor(next() * from.length)];
    const s = await setup();
    await s.autonomous();
    const rules = seed % 3 !== 0;
    await s.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: s.companyId, serviceType: "Standard", items: [{ label: "Wipe counters", section: "Kitchen", areaId: "kitchen" }, { label: "Oven", section: "Kitchen", areaId: "kitchen", requiresPhoto: true }, { label: "Mirror", section: "Bath", areaId: "bath" }, { label: "Balcony" }], ...(rules ? { areas: [{ id: "bath", photos: true, confirm: true }] } : {}) });
    const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
    await s.t.run((ctx) => ctx.db.patch(jobId, { requiredCrew: 2 }));
    await s.t.mutation(internal.dispatch.cover, { jobId });
    await flush(s.t);
    type Name = "Lena" | "Rosa";
    const crew: Name[] = ["Lena", "Rosa"];
    const tokens = {} as Record<Name, string>;
    for (const name of crew) {
      tokens[name] = (await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES[name], "offer") })).jobToken!;
      await flush(s.t);
    }
    vi.setSystemTime(JOB_START + 2 * MINUTE);
    const read = () => s.t.run(async (ctx) => {
      const mine = <R extends { jobId?: unknown }>(rows: R[]) => rows.filter((row) => row.jobId === jobId);
      return {
        job: (await ctx.db.get(jobId))!,
        items: mine(await ctx.db.query("checklistItems").collect()).sort((a, b) => a.order - b.order),
        areas: mine(await ctx.db.query("checklistAreas").collect()),
        photos: mine(await ctx.db.query("evidence").collect()),
        crew: mine(await ctx.db.query("assignments").collect()).filter((row) => row.status === "accepted"),
        reviews: mine(await ctx.db.query("qualityReviews").collect()),
        reports: mine(await ctx.db.query("jobReports").collect()),
        tasks: (await ctx.db.query("tasks").collect()).filter((row) => row.key === `quality.review:${jobId}`),
      };
    });
    const id = { companyId: s.companyId };
    const done: string[] = [];
    /** What each cleaner's screen showed when it last loaded. */
    const screens = {} as Record<Name, { id: Id<"checklistItems">; revision: number; state: string }[]>;
    const load = async (name: Name) => {
      const detail = (await s.t.query(api.links.job, { token: tokens[name] })).detail;
      if (detail) screens[name] = detail.checklist.map((row) => ({ id: row.id, revision: row.revision, state: row.state }));
    };
    const go = async (words: string, work: () => Promise<unknown>) => {
      try { await work(); done.push(words); return true; } catch (error) {
        if ((error as { data?: unknown }).data === undefined) throw new Error(`FAULT seed ${seed}: ${done.slice(-10).join(" > ")} > ${words}: ${String((error as Error).stack ?? error).slice(0, 900)}`);
        done.push(`${words} (no)`);
        return false;
      }
    };
    let key = 0;
    let leftOff = false;
    for (const name of crew) await load(name);
    for (let n = 0; n < STEPS; n += 1) {
      const before = await read();
      if (before.job.status === "completed" || before.job.status === "cancelled") break;
      const name = pick(crew);
      const token = tokens[name];
      // Once one has reported, the other leaving is worth trying more often than chance gives it.
      const roll = before.crew.length === 2 && before.crew.some((row) => row.completion) && next() < 0.15 ? 0.84 + next() * 0.035 : next();
      const where = () => `seed ${seed}, step ${n}: ${done.slice(-14).join(" > ")}\n`;
      if (roll < 0.12) await go(`${name} checks in`, () => s.t.mutation(api.links.checkInJob, { token }));
      else if (roll < 0.42 && screens[name]?.length) {
        const row = pick(screens[name]);
        const state = pick(["done", "done", "skipped", "pending"] as const);
        const now = before.items.find((item) => item._id === row.id);
        const ok = await go(`${name} marks ${now?.label ?? "a task taken off"} ${state}`, () => s.t.mutation(api.links.setChecklistItem, { token, itemId: row.id, state, ...(state === "skipped" ? { skipReason: `${name}: locked` } : {}), revision: row.revision }));
        const after = (await read()).items.find((item) => item._id === row.id);
        if (ok && now && after && (after.state !== now.state || after.skipReason !== now.skipReason)) expect(row.revision, `${where()}an old screen changed a newer answer`).toBe(now.revision ?? 0);
        if (!ok && now) expect(after, `${where()}a refused answer changed the task`).toEqual(now);
        await load(name);
      } else if (roll < 0.58) {
        const kind = pick(["item", "before", "after"] as const);
        const storageId = await s.t.run((ctx) => ctx.storage.store(new Blob(["jpeg-bytes"], { type: "image/jpeg" })));
        const item = kind === "item" ? pick(before.items)?._id : undefined;
        const area = kind !== "item" && before.areas.length && next() < 0.7 ? before.areas[0].key : undefined;
        if (kind !== "item" || item) await go(`${name} adds a ${area ? "bath " : ""}${kind} photo`, () => s.t.mutation(api.links.attachPhoto, { token, storageId, kind, clientKey: `photo-${seed}-${(key += 1)}`, ...(item ? { itemId: item } : {}), ...(area ? { areaKey: area } : {}) }));
      } else if (roll < 0.62) { const photo = before.photos.length ? pick(before.photos) : null; if (photo) await go(`${name} removes a photo`, () => s.t.mutation(api.links.removePhoto, { token, evidenceId: photo._id })); }
      else if (roll < 0.67) { const area = before.areas[0]; if (area) { const status = pick(["complete", "complete", "partial"] as const); await go(`${name} says the bath is ${status}`, () => s.t.mutation(api.links.confirmArea, { token, areaKey: area.key, status, ...(status === "partial" ? { note: "No time" } : {}) })); } }
      else if (roll < 0.71) await go(`${name} checks out`, () => s.t.mutation(api.links.checkOutJob, { token }));
      else if (roll < 0.73) await go(`${name} is back`, () => s.t.mutation(api.links.backOnSiteJob, { token }));
      else if (roll < 0.8) await go(`${name} submits`, () => s.t.mutation(api.links.submitJob, { token, incomplete: false }));
      else if (roll < 0.84) await go(`${name} submits with work left`, () => s.t.mutation(api.links.submitJob, { token, incomplete: true, note: "Ran out of time" }));
      else if (roll < 0.855) { if (await go(`${name} can't attend`, () => s.t.mutation(api.links.cannotAttendJob, { token, reason: "Car broke down" }))) leftOff = true; }
      else if (roll < 0.875) { const row = before.crew.find((a) => a.cleanerId === s.cleaners[name]); if (row) { const how = pick(["release", "no-show"] as const); if (await go(`office: ${name} ${how}`, () => how === "release" ? s.as.mutation(api.assignments.release, { ...id, assignmentId: row._id, reason: "Taken off" }) : s.as.mutation(api.dispatchOps.confirmNoShow, { ...id, assignmentId: row._id }))) leftOff = true; } }
      else if (roll < 0.9) await go("office changes the list", () => s.as.mutation(api.dispatchOps.setChecklist, { ...id, jobId, items: [...before.items.filter(() => next() < 0.8).map((item) => ({ itemId: item._id, label: item.label, section: item.section, requiresPhoto: item.requiresPhoto })), { label: `Extra ${n}` }] }));
      else if (roll < 0.93) await go("office sends it back", () => s.as.mutation(api.jobs.reviewCompletion, { ...id, jobId, decision: "return", note: "Please redo the oven" }));
      else if (roll < 0.95) { for (const report of before.reports.filter((r) => r.status === "awaiting_decision")) await go("office decides a report", () => s.as.mutation(api.dispatchOps.decideReport, { ...id, reportId: report._id, decision: "acknowledged" } as never)); await go("office closes it", () => s.as.mutation(api.jobs.reviewCompletion, { ...id, jobId, decision: "close" })); }
      else { vi.setSystemTime(Date.now() + pick([5, 20, 60]) * MINUTE); done.push("time passes"); await s.t.mutation(internal.dispatchOps.monitor, {}).catch(() => undefined); }
      await flush(s.t);

      const now = await read();
      for (const item of now.items) {
        if (item.state === "pending") expect([item.byCleanerId, item.skipReason], `${where()}a task not done names someone`).toEqual([undefined, undefined]);
        else expect(item.byCleanerId, `${where()}an answered task names nobody`).toBeDefined();
        if (item.state === "skipped") expect(item.skipReason?.length ?? 0, `${where()}skipped without a reason`).toBeGreaterThan(2);
      }
      if (now.job.status === "in_progress") {
        const everyone = now.crew.length > 0 && now.crew.every((row) => row.completion);
        expect(now.job.completionReportedAt !== undefined, `${where()}everyone on the visit reported: ${everyone}, but the visit ${now.job.completionReportedAt === undefined ? "never went to review" : "is in review"}`).toBe(everyone);
        if (everyone) {
          expect(now.tasks.filter((task) => !["done", "cancelled"].includes(task.status)).length, `${where()}no one task asks a person to review it`).toBe(1);
          expect(now.reviews.filter((row) => row.status !== "superseded").length, `${where()}reviews in force`).toBeLessThanOrEqual(1);
          if (!leftOff && now.crew.every((row) => !row.completion!.incomplete) && before.job.completionReportedAt === undefined) {
            for (const item of now.items) {
              expect(item.state, `${where()}reported complete with "${item.label}" unanswered`).not.toBe("pending");
              if (item.requiresPhoto && item.state === "done") expect(now.photos.some((photo) => photo.checklistItemId === item._id), `${where()}reported complete without the photo of "${item.label}"`).toBe(true);
            }
            for (const area of now.areas.filter((row) => row.confirm && row.outcome?.status === "complete")) for (const kind of ["before", "after"]) expect(now.photos.some((photo) => photo.areaKey === area.key && photo.kind === kind), `${where()}${area.name} is complete with no ${kind} photo`).toBe(true);
          }
        }
      }
    }
    if (process.env.FUZZ_OUT) (await import("node:fs")).appendFileSync(process.env.FUZZ_OUT, `${seed}\t${(await read()).job.status}\t${done.length}\t${done.filter((row) => !row.endsWith("(no)")).length}\n`);
    expect(HOUR).toBeGreaterThan(0);
  }, 120_000);
});
