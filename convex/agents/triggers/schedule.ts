/**
 * The runtime's own schedule: once a day per company, the sweeps that look for work no single event announces
 * (Sales' quiet opportunities, Retention's quiet customers), and every few minutes the sweep that closes runs whose
 * worker stopped. A sweep starts a run only where the Owner turned the runtime on; one run per agent per day.
 */
import { internalMutation } from "../../_generated/server";
import type { Agent } from "../../lib/statuses";
import { enqueueAgentRun } from "../runtime/runs";
import { dayOf } from "../runtime/settings";

export const DAILY_SWEEPS: Partial<Record<Agent, string>> = {
  sales: "Daily follow-up check. List the opportunities waiting on the company (list_waiting_opportunities), read each, and follow up where it fits. Leave the rest.",
  retention: "Daily quiet-customer check. Find customers whose visits are slowing or stopped (find_quiet_customers). For each without an open case, open a continuity concern; check in where it fits, and tell the owner about accounts at risk.",
};

export const daily = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const day = dayOf(now);
    const rows = await ctx.db.query("agentRuntimeSettings").take(2000);
    let started = 0;
    for (const row of rows) {
      const goal = row.enabled ? DAILY_SWEEPS[row.agent] : undefined;
      if (!goal) continue;
      const queued = await enqueueAgentRun(ctx, { companyId: row.companyId, agent: row.agent, trigger: { kind: "schedule", name: `daily:${row.agent}` }, entityKey: `sweep:${row.agent}`, dedupKey: `sweep:${row.agent}:${day}`, goal });
      if (queued && queued.outcome === "started") started += 1;
    }
    return started;
  },
});
