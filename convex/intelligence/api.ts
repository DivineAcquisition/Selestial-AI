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
import { decideSituation, observeCapacity } from "./situations";

const { companyQuery, ownerMutation } = areaBuilders("operations");
const DAY = 86_400_000;
const PAGE = 200;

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

/** Staff › intelligence: situations and handoffs across companies, counts only, no company's content. */
export const staffOverview = staffQuery({
  args: {},
  handler: async (ctx) => {
    const cap = 2000;
    const open = await ctx.db
      .query("situations")
      .withIndex("by_status_seen", (q) => q.eq("status", "open"))
      .take(cap + 1);
    const byState: Record<string, number> = {};
    const bySeverity: Record<string, number> = {};
    const byReliability: Record<string, number> = {};
    for (const row of open.slice(0, cap)) {
      byState[row.responseState] = (byState[row.responseState] ?? 0) + 1;
      bySeverity[row.severity] = (bySeverity[row.severity] ?? 0) + 1;
      byReliability[row.reliability.level] = (byReliability[row.reliability.level] ?? 0) + 1;
    }
    return { openSituations: Math.min(open.length, cap), capped: open.length > cap, byState, bySeverity, byReliability };
  },
});
