/**
 * @vitest-environment edge-runtime
 *
 * Dispatch under pressure: random offers, answers, releases, moves, crew changes, cancellations and waits, in any order,
 * with Dispatch working on its own in between. After every step, what must always be true is checked from the records.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { flush, setup } from "../tests/dispatchHarness";
import { dispatchJob, HOUR, JOB_START, NOW } from "../tests/harness";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { mockOutbox } from "./lib/messaging/provider";

const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 60);
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

describe("Dispatch, in any order", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => vi.useRealTimers());

  it.each(SEEDS)("keeps every promise (seed %i)", async (seed) => {
    const next = random(seed);
    const pick = <V,>(from: readonly V[]): V | undefined => from[Math.floor(next() * from.length)];
    const s = await setup(["Lena", "Rosa", "Mia", "Noor"]);
    await s.autonomous();
    const jobs = [];
    for (const at of [0, 0.5, 2, 2.5, 4]) jobs.push(await dispatchJob(s.as, s.companyId, s.place, { startsAt: JOB_START + at * HOUR, endsAt: JOB_START + (at + 1.5) * HOUR }));
    const cleaners = Object.values(s.cleaners);
    const read = () => s.t.run(async (ctx) => ({ jobs: await ctx.db.query("jobs").collect(), rows: await ctx.db.query("assignments").collect() }));
    const done: string[] = [];
    const tally: Record<string, number> = {};
    for (let n = 0; n < STEPS; n += 1) {
      const now = await read();
      const job = pick(now.jobs.filter((row) => row.status === "scheduled") as Doc<"jobs">[]) ?? now.jobs[0];
      const live = now.rows.filter((row) => row.status === "offered" || row.status === "accepted");
      const roll = next();
      let what = "";
      const twice = next() < 0.25;
      const go = async (name: string, work: () => Promise<unknown>) => {
        what = `${name}${twice ? " x2" : ""}`;
        const results = await Promise.allSettled(twice ? [work(), work()] : [work()]);
        for (const row of results) if (row.status === "rejected") {
          // Refused in words is fine; anything else is a fault.
          if ((row.reason as { data?: unknown }).data === undefined) throw new Error(`FAULT at step ${n} (${name}), after ${done.slice(-6).join(" > ")}: ${String(row.reason).slice(0, 600)}`);
          what += " refused";
        }
      };
      if (roll < 0.28) await go("offer", () => s.as.mutation(api.assignments.offer, { companyId: s.companyId, jobId: job._id, cleanerId: pick(cleaners)!, respondBy: Date.now() + HOUR, payCents: 5000, allowTightSchedule: next() < 0.5 }));
      else if (roll < 0.58) { const row = pick(live.filter((r) => r.status === "offered")); if (row) { const answer = next() < 0.75 ? ("accepted" as const) : ("declined" as const); await go(answer, () => s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId: row._id, answer })); } }
      else if (roll < 0.68) { const row = pick(live); if (row) await go("release", () => s.as.mutation(api.assignments.release, { companyId: s.companyId, assignmentId: row._id, reason: "Random", keepWithMe: next() < 0.3 })); }
      else if (roll < 0.8) {
        const startsAt = JOB_START + Math.floor(next() * 10) * (HOUR / 2);
        await go("move", async () => {
          const plan = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId: job._id, startsAt, endsAt: startsAt + 1.5 * HOUR });
          return s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: job._id, startsAt, endsAt: startsAt + 1.5 * HOUR, version: plan.version });
        });
      } else if (roll < 0.88) await go("crew", () => s.as.mutation(api.jobs.edit, { companyId: s.companyId, jobId: job._id, expectedStartsAt: job.startsAt, requiredCrew: 1 + Math.floor(next() * 3) }));
      else if (roll < 0.9) await go("cancel", () => s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId: job._id, reason: "Random" }));
      else { vi.advanceTimersByTime(Math.floor(next() * 90) * 60_000); what = "wait"; }
      await flush(s.t);
      done.push(what || "nothing");
      const key = what || "nothing"; tally[key] = (tally[key] ?? 0) + 1;

      const after = await read();
      const where = `seed ${seed}, step ${n}: ${done.slice(-8).join(" > ")}`;
      const byJob = new Map(after.jobs.map((row) => [row._id, row]));
      for (const row of after.jobs) {
        const mine = after.rows.filter((r) => r.jobId === row._id && (r.status === "offered" || r.status === "accepted"));
        const accepted = mine.filter((r) => r.status === "accepted").length;
        expect(accepted, `${where}: more cleaners accepted than the visit needs`).toBeLessThanOrEqual(row.requiredCrew ?? 1);
        if (row.status === "cancelled") expect(mine.length, `${where}: a cancelled visit still holds a cleaner`).toBe(0);
        expect(new Set(mine.map((r) => r.cleanerId)).size, `${where}: one cleaner asked twice for one visit`).toBe(mine.length);
        if (accepted >= (row.requiredCrew ?? 1)) expect(mine.filter((r) => r.status === "offered").length, `${where}: an offer is still out for a full visit`).toBe(0);
      }
      for (const cleanerId of cleaners) {
        const held = after.rows.filter((r) => r.cleanerId === cleanerId && r.status === "accepted").map((r) => byJob.get(r.jobId)!).filter((row) => row.status === "scheduled").sort((a, b) => a.startsAt - b.startsAt);
        for (let i = 1; i < held.length; i += 1) expect(held[i].startsAt, `${where}: a cleaner is booked twice at once`).toBeGreaterThanOrEqual(held[i - 1].endsAt);
      }
      const texts = mockOutbox.map((row) => `${row.to}|${row.body}`);
      expect(new Set(texts).size, `${where}: the same text went out twice`).toBe(texts.length);
    }
    if (process.env.FUZZ_OUT) (await import("node:fs")).appendFileSync(process.env.FUZZ_OUT, `${JSON.stringify(tally)}\n`);
  }, 60_000);
});
