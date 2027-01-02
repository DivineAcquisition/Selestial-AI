/**
 * Before a daily sweep starts a model run: two checks, each behind a setting that is off by default.
 *
 *  AGENT_SWEEP_PRECHECK=on  The sweep first looks at the records with the same query its tool would run. When nothing is
 *                           waiting (no quiet opportunity for Sales, no quiet customer for Retention) no model run starts,
 *                           so no credit is charged and no provider cost is paid. Off: every sweep runs, as before.
 *  Always: a sweep is Selestial's own idea, so it starts only inside its share of the month's AI ceiling (lib/aiBudget/policy.ts).
 *  COST_GOVERNOR=enforce    A company at 95% or more of its month's provider budget has its sweeps wait for the next day
 *                           (lib/economics/governor.ts). Sweeps are Selestial's own discretionary work; nothing a person
 *                           asked for or paid for is ever held back. In observe mode the deferral is only recorded.
 */
import { hasDiscretionaryRoom } from "../../lib/aiBudget/ledger";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { Agent } from "../../lib/statuses";
import { discretionaryAllowed } from "../../lib/economics/governorStore";
import type { ToolCtx } from "../runtime/tool";
import { quietCustomers } from "../tools/retention";

const DAY = 86_400_000;

export function precheckOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.AGENT_SWEEP_PRECHECK?.trim().toLowerCase() === "on";
}

/** Whether the sweep's agent has anything to look at. Read-only; the same queries as list_waiting_opportunities and find_quiet_customers. */
export async function sweepHasWork(ctx: MutationCtx, company: Doc<"companies">, agent: Agent, now: number): Promise<boolean> {
  if (agent === "sales") {
    const before = now - 2 * DAY;
    for (const stage of ["new", "qualifying", "quoting"] as const) {
      const rows = await ctx.db
        .query("salesOpportunities")
        .withIndex("by_company_stage", (q) => q.eq("companyId", company._id).eq("stage", stage).lt("updatedAt", before))
        .take(20);
      if (rows.some((row) => row.followUps === "on")) return true;
    }
    return false;
  }
  if (agent === "retention") {
    // quietCustomers only reads (db, company, now); the rest of a tool's context is never touched.
    const reader = { db: ctx.db, company, now } as unknown as ToolCtx;
    return (await quietCustomers(reader, 180, 1)).customers.length > 0;
  }
  return true;
}

export async function sweepMayStart(ctx: MutationCtx, companyId: Id<"companies">, agent: Agent, now: number, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  const governor = await discretionaryAllowed(ctx, companyId, `sweep:${agent}`, now, env);
  if (!governor.allowed) return false;
  if (!(await hasDiscretionaryRoom(ctx, companyId, now))) return false;
  if (!precheckOn(env)) return true;
  const company = await ctx.db.get(companyId);
  if (!company) return false;
  return sweepHasWork(ctx, company, agent, now);
}
