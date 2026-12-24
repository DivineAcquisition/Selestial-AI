/**
 * The runtime's own schedule: once a day per company, the sweeps that look for work no single event announces
 * (Sales' quiet opportunities, Retention's quiet customers), and every few minutes the sweep that closes runs whose
 * worker stopped. A sweep starts a run only where the runtime can work for that agent now; one run per agent per day.
 */
import { v } from "convex/values";

import { internal } from "../../_generated/api";
import { internalMutation } from "../../_generated/server";
import type { Agent } from "../../lib/statuses";
import { enqueueAgentRun } from "../runtime/runs";
import { dayOf, eventsOnByDefault } from "../runtime/settings";
import { closedCompany } from "../runtime/takeover";
import { sweepMayStart } from "./sweepGate";

export const DAILY_SWEEPS: Partial<Record<Agent, string>> = {
  sales: "Daily follow-up check. List the opportunities waiting on the company (list_waiting_opportunities), read each, and follow up where it fits. Leave the rest.",
  retention: "Daily quiet-customer check. Find customers whose visits are slowing or stopped (find_quiet_customers). For each without an open case, open a continuity concern; check in where it fits, and tell the owner about accounts at risk.",
};

const BATCH = 100;

/** The companies that switched an agent on by hand, a page at a time, however many there are. Then every other one. */
export const daily = internalMutation({
  args: { day: v.optional(v.string()), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const day = args.day ?? dayOf(now);
    const page = await ctx.db.query("agentRuntimeSettings").paginate({ cursor: args.cursor ?? null, numItems: BATCH });
    let started = 0;
    for (const row of page.page) {
      const goal = row.enabled ? DAILY_SWEEPS[row.agent] : undefined;
      if (!goal || closedCompany(await ctx.db.get(row.companyId))) continue;
      if (!(await sweepMayStart(ctx, row.companyId, row.agent, now))) continue;
      const queued = await enqueueAgentRun(ctx, { companyId: row.companyId, agent: row.agent, trigger: { kind: "schedule", name: `daily:${row.agent}` }, entityKey: `sweep:${row.agent}`, dedupKey: `sweep:${row.agent}:${day}`, goal });
      if (queued && queued.outcome === "started") started += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.agents.triggers.schedule.daily, { day, cursor: page.continueCursor });
    // On by default (the Owner's decision of December 11, 2026): every other company gets its sweeps too, a batch at a
    // time. Each starts only where the runtime can work now (enqueueAgentRun asks takeover.ts); one run per day.
    else if (eventsOnByDefault()) await ctx.scheduler.runAfter(0, internal.agents.triggers.schedule.sweepBatch, { day });
    return started;
  },
});

export const sweepBatch = internalMutation({
  args: { day: v.string(), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: BATCH });
    let started = 0;
    for (const company of page.page) {
      if (closedCompany(company)) continue;
      for (const [agent, goal] of Object.entries(DAILY_SWEEPS) as [Agent, string][]) {
        if (!(await sweepMayStart(ctx, company._id, agent, Date.now()))) continue;
        const queued = await enqueueAgentRun(ctx, { companyId: company._id, agent, trigger: { kind: "schedule", name: `daily:${agent}` }, entityKey: `sweep:${agent}`, dedupKey: `sweep:${agent}:${args.day}`, goal });
        if (queued && queued.outcome === "started") started += 1;
      }
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.agents.triggers.schedule.sweepBatch, { day: args.day, cursor: page.continueCursor });
    return started;
  },
});
