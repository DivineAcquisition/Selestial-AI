/**
 * Every scheduled job a deployment runs (convex/crons.ts), run once each, the way the clock would. For what must hold whatever
 * job comes along: a held import, a suspended company or a closed one that nothing may act on. A job that fails stops nobody
 * else's, as on a deployment; its name and error are returned so a test can say which ones did run.
 */
import { makeFunctionReference } from "convex/server";
import { vi } from "vitest";

import crons from "../convex/crons";
import type { T } from "./harness";

type Job = { name: string; args: [Record<string, unknown>] };
const jobs = Object.values((crons as unknown as { crons: Record<string, Job> }).crons);

export async function runEveryCron(t: T): Promise<{ ran: string[]; failed: { name: string; why: string }[] }> {
  const ran: string[] = [];
  const failed: { name: string; why: string }[] = [];
  for (const job of jobs) {
    try {
      try {
        await t.mutation(makeFunctionReference<"mutation", Record<string, unknown>>(job.name), job.args[0] ?? {});
      } catch (error) {
        if (!/is not a mutation/.test(String(error))) throw error;
        await t.action(makeFunctionReference<"action", Record<string, unknown>>(job.name), job.args[0] ?? {});
      }
      ran.push(job.name);
    } catch (error) {
      failed.push({ name: job.name, why: String(error).split("\n")[0].slice(0, 200) });
    }
  }
  for (let i = 0; i < 12; i += 1) {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  }
  return { ran, failed };
}
