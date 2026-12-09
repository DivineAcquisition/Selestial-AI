/**
 * The intelligence layer's functions (docs/intelligence/00-architecture.md).
 *
 * - `sweep` (cron) finds the companies with work ahead or a situation open, and schedules `observe` for each.
 * - `observe` is one company's capacity pass (situations.ts). Idempotent.
 * - `situations` and `decide` are the Owner's: what is happening, and the decision on one waiting for them.
 * - `staffOverview` is Selestial staff's view across companies, counts only.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { areaBuilders, staffQuery } from "../lib/builders";
import { HORIZON_DAYS } from "./capacity";
import type { CheckStatus } from "./schema";
import { decideSituation, observeCapacity } from "./situations";

const { companyQuery, ownerMutation } = areaBuilders("operations");
const DAY = 86_400_000;
const PAGE = 200;
/** Worst first: a decision is summed up by its worst step. */
const CHECK_RANK: CheckStatus[] = ["execution_failed", "blocked", "missing_information", "requires_approval", "needs_correction", "passed"];

export const sweep = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const page = await ctx.db
      .query("jobs")
      .withIndex("by_status_start", (q) => q.eq("status", "scheduled").gt("startsAt", now).lt("startsAt", now + HORIZON_DAYS * DAY))
      .paginate({ numItems: PAGE, cursor: args.cursor ?? null });
    const companies = new Set<Id<"companies">>(page.page.map((job) => job.companyId));
    // A company whose situation is open is checked even with no work ahead, so the situation can resolve.
    if (!args.cursor) {
      const open = await ctx.db
        .query("situations")
        .withIndex("by_status_seen", (q) => q.eq("status", "open"))
        .take(500);
      for (const row of open) companies.add(row.companyId);
    }
    for (const companyId of companies) await ctx.scheduler.runAfter(0, internal.intelligence.api.observe, { companyId });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.intelligence.api.sweep, { cursor: page.continueCursor });
    return companies.size;
  },
});

export const observe = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => observeCapacity(ctx, args.companyId),
});

/** What is happening across the business: open situations, and the last ten closed. Default view answers four questions. */
export const situations = companyQuery({
  args: {},
  handler: async (ctx) => {
    const open = await ctx.db
      .query("situations")
      .withIndex("by_company_status_seen", (q) => q.eq("companyId", ctx.companyId).eq("status", "open"))
      .order("desc")
      .take(20);
    const closed = [];
    for (const status of ["resolved", "dismissed"] as const) {
      closed.push(
        ...(await ctx.db
          .query("situations")
          .withIndex("by_company_status_seen", (q) => q.eq("companyId", ctx.companyId).eq("status", status))
          .order("desc")
          .take(10)),
      );
    }
    const view = async (row: (typeof open)[number]) => {
      const decision = row.decisionId ? await ctx.db.get(row.decisionId) : null;
      const handoff = row.handoffId ? await ctx.db.get(row.handoffId) : null;
      return {
        situationId: row._id,
        kind: row.kind,
        status: row.status,
        severity: row.severity,
        // What happened, why it matters, what Selestial is doing, and whether the Owner needs to do anything.
        title: row.title,
        summary: row.summary,
        response: row.response,
        needsOwner: row.status === "open" && row.responseState === "awaiting_owner",
        responseState: row.responseState,
        reliability: row.reliability,
        days: row.capacity?.days ?? [],
        areas: row.capacity?.areas ?? [],
        handoff: handoff ? { to: handoff.to, status: handoff.status, taskId: handoff.taskId ?? null, runId: handoff.runId ?? null, outcome: handoff.outcome ?? null } : null,
        // The explanation, for when it is asked for: shown collapsed.
        explanation: decision ? { rationale: decision.rationale, alternatives: decision.alternatives, checks: decision.checks, assumptions: decision.assumptions, evidence: decision.evidence.map((e) => ({ fact: e.fact, kind: e.kind })) } : null,
        firstSeenAt: row.firstSeenAt,
        lastSeenAt: row.lastSeenAt,
        closedAt: row.closedAt ?? null,
      };
    };
    return {
      open: await Promise.all(open.map(view)),
      recent: await Promise.all(closed.sort((a, b) => b.lastSeenAt - a.lastSeenAt).slice(0, 10).map(view)),
    };
  },
});

/** The Owner sends a waiting staffing request to Recruiter, or dismisses it. Only the Owner: it commits another agent's work. */
export const decide = ownerMutation({
  args: { situationId: v.id("situations"), decision: v.union(v.literal("send"), v.literal("dismiss")) },
  handler: async (ctx, args) => decideSituation(ctx, ctx.member, args.situationId, args.decision),
});

/**
 * Staff › Intelligence: how the layer is doing across companies. Counts only: no company's name, titles or evidence,
 * so it is safe for any staff member; model cost goes to staff admins only. Each read is capped; `capped` says when a count is a floor.
 */
export const staffOverview = staffQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const since = now - 7 * DAY;
    const cap = 2000;
    const count = (into: Record<string, number>, key: string) => {
      into[key] = (into[key] ?? 0) + 1;
    };

    const openRows = await ctx.db
      .query("situations")
      .withIndex("by_status_seen", (q) => q.eq("status", "open"))
      .take(cap + 1);
    const open = openRows.slice(0, cap);
    const situations = { open: open.length, companies: new Set(open.map((r) => r.companyId)).size, byState: {} as Record<string, number>, bySeverity: {} as Record<string, number>, byReliability: {} as Record<string, number>, areaOnly: 0, needsOwner: 0, closedThisWeek: { resolved: 0, dismissed: 0 } };
    for (const row of open) {
      count(situations.byState, row.responseState);
      count(situations.bySeverity, row.severity);
      count(situations.byReliability, row.reliability.level);
      if (row.capacity && row.capacity.days.every((d) => d.shortMinutes === 0) && (row.capacity.areas?.length ?? 0) > 0) situations.areaOnly += 1;
      if (row.responseState === "awaiting_owner") situations.needsOwner += 1;
    }
    for (const status of ["resolved", "dismissed"] as const) {
      const rows = await ctx.db
        .query("situations")
        .withIndex("by_status_seen", (q) => q.eq("status", status).gte("lastSeenAt", since))
        .take(cap);
      situations.closedThisWeek[status] = rows.length;
    }

    const lanes = new Map<string, { from: string; to: string; kind: string; count: number }>();
    const handoffs = { live: [] as { from: string; to: string; kind: string; count: number }[], closedThisWeek: {} as Record<string, number>, withRun: 0, oldestLiveAt: null as number | null };
    for (const status of ["open", "accepted"] as const) {
      const rows = await ctx.db
        .query("agentHandoffs")
        .withIndex("by_status_created", (q) => q.eq("status", status))
        .take(cap);
      for (const row of rows) {
        const key = `${row.from}:${row.to}:${row.kind}`;
        const lane = lanes.get(key) ?? { from: row.from, to: row.to, kind: row.kind, count: 0 };
        lane.count += 1;
        lanes.set(key, lane);
        if (row.runId) handoffs.withRun += 1;
        handoffs.oldestLiveAt = Math.min(handoffs.oldestLiveAt ?? row.createdAt, row.createdAt);
      }
    }
    handoffs.live = [...lanes.values()].sort((a, b) => b.count - a.count);
    for (const status of ["done", "failed", "cancelled"] as const) {
      const rows = await ctx.db
        .query("agentHandoffs")
        .withIndex("by_status_created", (q) => q.eq("status", status).gte("createdAt", since))
        .take(cap);
      if (rows.length) handoffs.closedThisWeek[status] = rows.length;
    }

    const decisionRows = await ctx.db
      .query("decisionRecords")
      .withIndex("by_created", (q) => q.gte("createdAt", since))
      .take(cap + 1);
    const decisions = { thisWeek: Math.min(decisionRows.length, cap), capped: decisionRows.length > cap, byAgent: {} as Record<string, number>, byCheck: {} as Record<string, number>, byTier: {} as Record<string, number>, byLevel: {} as Record<string, number>, costMicros: 0, withAssumptions: 0 };
    for (const row of decisionRows.slice(0, cap)) {
      count(decisions.byAgent, row.agent);
      count(decisions.byTier, row.compute.tier);
      count(decisions.byLevel, String(row.compute.level));
      decisions.costMicros += row.compute.costMicros;
      if (row.evidence.some((e) => e.kind === "assumption")) decisions.withAssumptions += 1;
      // A decision's worst check: the one staff would look at first.
      const worst = row.checks.map((c) => c.status).sort((a, b) => CHECK_RANK.indexOf(a) - CHECK_RANK.indexOf(b))[0];
      if (worst) count(decisions.byCheck, worst);
    }

    // Runtime runs still working, by agent and state. Finished runs are the runtime's own report (docs/agents/runtime.md).
    const runs = { active: {} as Record<string, number>, byAgent: {} as Record<string, number>, stale: 0 };
    for (const status of ["queued", "running", "waiting_approval"] as const) {
      const rows = await ctx.db
        .query("agentRuns")
        .withIndex("by_status_heartbeat", (q) => q.eq("status", status))
        .take(cap);
      for (const row of rows) {
        count(runs.active, status);
        count(runs.byAgent, row.agent);
        if (status === "running" && (row.heartbeatAt ?? row.createdAt) < now - 10 * 60_000) runs.stale += 1;
      }
    }

    // Model cost is for staff admins only, as in Account Economics.
    const { costMicros, ...rest } = decisions;
    return { asOf: now, capped: openRows.length > cap, situations, handoffs, decisions: { ...rest, costMicros: ctx.staff.role === "admin" ? costMicros : null }, runs };
  },
});
