/**
 * The intelligence layer's functions (docs/intelligence/00-architecture.md).
 *
 * - `sweep` (cron) finds the companies with work ahead or a situation open, and schedules `observe` for each.
 * - `observe` is one company's capacity pass (situations.ts). Idempotent.
 * - `situations` and `decide` are the Owner's: what is happening, and the decision on one waiting for them.
 * - `staffOverview` is Selestial staff's view across companies, counts only.
 * - `review` (cron), `improvement` and the experiment and proposal decisions are continuous improvement
 *   (improvement.ts, improvementJobs.ts): staff's, and recommendations only.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { areaBuilders, staffMutation, staffQuery } from "../lib/builders";
import { notFound, userError } from "../lib/errors";
import { CAPACITY_RULES_VERSION, HORIZON_DAYS, LIVE_RULES } from "./capacity";
import { CATEGORY_OF, EXPERIMENT_LIMITS, IMPROVEMENT_RULES, IMPROVEMENT_RULES_VERSION } from "./improvement";
import { review as reviewImprovement, tallyOf } from "./improvementJobs";
import type { CheckStatus, ExperimentStatus } from "./schema";
import { detectSituations } from "./detectors";
import { closeLapsed } from "./outcomes";
import { decideSituation, observeCapacity } from "./situations";

const { companyQuery, ownerMutation } = areaBuilders("operations");
const DAY = 86_400_000;
const PAGE = 200;
/** Worst first: a decision is summed up by its worst step. */
const CHECK_RANK: CheckStatus[] = ["execution_failed", "blocked", "missing_information", "requires_approval", "needs_correction", "passed"];

export const sweep = internalMutation({
  args: { cursor: v.optional(v.string()), now: v.optional(v.number()) },
  handler: async (ctx, args) => {
    // The first page's time, carried through: Convex refuses a cursor once the range it was given for has moved.
    const now = args.now ?? Date.now();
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
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.intelligence.api.sweep, { cursor: page.continueCursor, now });
    return companies.size;
  },
});

/** The shared detectors (detectors.ts), over every company a page at a time. Every two hours. */
export const detectSweep = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("companies").paginate({ numItems: PAGE, cursor: args.cursor ?? null });
    for (const company of page.page) if (company.deletedAt === undefined && company.closingAt === undefined) await ctx.scheduler.runAfter(0, internal.intelligence.api.detect, { companyId: company._id });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.intelligence.api.detectSweep, { cursor: page.continueCursor });
    return page.page.length;
  },
});

export const detect = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => detectSituations(ctx, args.companyId),
});

/** Outcome records whose window ended with no evidence (outcomes.ts). Hourly; a full page schedules another. */
export const closeOutcomes = internalMutation({
  args: {},
  handler: async (ctx) => {
    const closed = await closeLapsed(ctx, Date.now(), PAGE);
    if (closed === PAGE) await ctx.scheduler.runAfter(0, internal.intelligence.api.closeOutcomes, {});
    return closed;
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
        // Only the capacity shortfall asks the Owner to commit another agent's work; a detector's situation points to its lane.
        needsOwner: row.kind === "capacity_shortfall" && row.status === "open" && row.responseState === "awaiting_owner",
        findings: row.findings ?? null,
        responseState: row.responseState,
        reliability: row.reliability,
        days: row.capacity?.days ?? [],
        areas: row.capacity?.areas ?? [],
        skills: row.capacity?.skills ?? [],
        options: row.capacity?.options ?? [],
        assessment: row.capacity?.assessment ?? null,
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
    const situations = { open: open.length, companies: new Set(open.map((r) => r.companyId)).size, byState: {} as Record<string, number>, bySeverity: {} as Record<string, number>, byReliability: {} as Record<string, number>, areaOnly: 0, skillOnly: 0, needsOwner: 0, closedThisWeek: { resolved: 0, dismissed: 0 } };
    for (const row of open) {
      count(situations.byState, row.responseState);
      count(situations.bySeverity, row.severity);
      count(situations.byReliability, row.reliability.level);
      const teamFits = row.capacity !== undefined && row.capacity.days.every((d) => d.shortMinutes === 0);
      if (teamFits && (row.capacity!.areas?.length ?? 0) > 0) situations.areaOnly += 1;
      if (teamFits && (row.capacity!.skills?.length ?? 0) > 0) situations.skillOnly += 1;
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
    const runs = { active: {} as Record<string, number>, byAgent: {} as Record<string, number>, byLevel: {} as Record<string, number>, stale: 0 };
    for (const status of ["queued", "running", "waiting_approval", "waiting_reply"] as const) {
      const rows = await ctx.db
        .query("agentRuns")
        .withIndex("by_status_heartbeat", (q) => q.eq("status", status))
        .take(cap);
      for (const row of rows) {
        count(runs.active, status);
        count(runs.byAgent, row.agent);
        count(runs.byLevel, row.route ? String(row.route.level) : "not recorded");
        if (status === "running" && (row.heartbeatAt ?? row.createdAt) < now - 10 * 60_000) runs.stale += 1;
      }
    }

    // Model cost is for staff admins only, as in Account Economics.
    const { costMicros, ...rest } = decisions;
    return { asOf: now, capped: openRows.length > cap, situations, handoffs, decisions: { ...rest, costMicros: ctx.staff.role === "admin" ? costMicros : null }, runs };
  },
});

// ── Continuous improvement (improvement.ts). Staff only; recommendations only. ─────────────────────────────────

export const review = internalMutation({
  args: {},
  handler: async (ctx) => reviewImprovement(ctx),
});

/** Staff › Intelligence: improvement proposals and shadow experiments. Counts and labels only, no company's content. */
export const improvement = staffQuery({
  args: {},
  handler: async (ctx) => {
    const open = await ctx.db
      .query("improvementProposals")
      .withIndex("by_status_seen", (q) => q.eq("status", "open"))
      .order("desc")
      .take(50);
    const decided: typeof open = [];
    for (const status of ["accepted", "rejected", "cleared"] as const) {
      decided.push(
        ...(await ctx.db
          .query("improvementProposals")
          .withIndex("by_status_seen", (q) => q.eq("status", status))
          .order("desc")
          .take(10)),
      );
    }
    const experiments = [];
    for (const status of ["proposed", "running", "suspended", "stopped"] as const) {
      experiments.push(
        ...(await ctx.db
          .query("experiments")
          .withIndex("by_status", (q) => q.eq("status", status))
          .order("desc")
          .take(status === "stopped" ? 10 : 20)),
      );
    }
    const measures = await ctx.db.query("improvementMeasures").withIndex("by_at").order("desc").first();
    const proposal = (row: (typeof open)[number]) => ({ id: row._id, kind: row.kind, category: row.category ?? CATEGORY_OF[row.kind], agent: row.agent, action: row.action ?? null, title: row.title, recommendation: row.recommendation, evidence: row.evidence, status: row.status, note: row.note ?? null, firstSeenAt: row.firstSeenAt, lastSeenAt: row.lastSeenAt });
    return {
      canDecide: ctx.staff.role === "admin",
      me: ctx.staff._id,
      rules: { version: IMPROVEMENT_RULES_VERSION, ...IMPROVEMENT_RULES },
      live: { version: CAPACITY_RULES_VERSION, ...LIVE_RULES },
      limits: EXPERIMENT_LIMITS,
      measures: measures ? { at: measures.at, windowDays: measures.windowDays, capped: measures.capped, agents: measures.agents, withheld: measures.withheld, customerIssues: measures.customerIssues, companyPreferences: measures.companyPreferences } : null,
      proposals: { open: open.map(proposal), decided: decided.sort((a, b) => b.lastSeenAt - a.lastSeenAt).slice(0, 15).map(proposal) },
      experiments: experiments.map((row) => ({
        id: row._id,
        key: row.key,
        hypothesis: row.hypothesis,
        baselineVersion: row.baselineVersion,
        variant: row.variant,
        exposureBps: row.exposureBps,
        guardrail: row.guardrail,
        status: row.status,
        mine: row.createdBy === ctx.staff._id,
        approved: row.approvedBy !== undefined,
        startedAt: row.startedAt ?? null,
        endedAt: row.endedAt ?? null,
        endedBy: row.endedBy ?? null,
        endedWhy: row.endedWhy ?? null,
        results: row.results ?? null,
        createdAt: row.createdAt,
      })),
    };
  },
});

/** A staff admin accepts a proposal (staff will act on it, by a change Selestial reviews) or rejects it. */
export const decideProposal = staffMutation({
  args: { proposalId: v.id("improvementProposals"), decision: v.union(v.literal("accepted"), v.literal("rejected")), note: v.optional(v.string()) },
  adminOnly: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.proposalId);
    if (!row) notFound();
    if (row.status !== "open") throw userError("This proposal was already decided or has cleared.");
    const note = args.note?.trim().slice(0, 500);
    await ctx.db.patch(row._id, { status: args.decision, decidedBy: ctx.staff._id, closedAt: Date.now(), ...(note ? { note } : {}) });
    return { status: args.decision };
  },
});

const ACTIVE: ExperimentStatus[] = ["proposed", "running"];

/** A staff admin proposes a shadow experiment on the capacity thresholds. It runs only once an admin approves it. */
export const proposeExperiment = staffMutation({
  args: { hypothesis: v.string(), nearCapacity: v.number(), criticalWithinDays: v.number(), exposureBps: v.number() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const hypothesis = args.hypothesis.trim();
    if (hypothesis.length < 10 || hypothesis.length > 500) throw userError("Say in a sentence what the experiment should show (10 to 500 characters).");
    const { nearCapacity: near, criticalWithinDays: within, maxExposureBps, maxActive } = EXPERIMENT_LIMITS;
    if (!(args.nearCapacity >= near.min && args.nearCapacity <= near.max)) throw userError(`"Near capacity" must be between ${near.min * 100}% and ${near.max * 100}%.`);
    if (!Number.isInteger(args.criticalWithinDays) || args.criticalWithinDays < within.min || args.criticalWithinDays > within.max) throw userError(`"Critical within" must be ${within.min} to ${within.max} whole days.`);
    if (!Number.isInteger(args.exposureBps) || args.exposureBps < 1 || args.exposureBps > maxExposureBps) throw userError(`The sample must be between 0.01% and ${maxExposureBps / 100}% of companies.`);
    if (args.nearCapacity === LIVE_RULES.nearCapacity && args.criticalWithinDays === LIVE_RULES.criticalWithinDays) throw userError("These are the live rules. Change at least one threshold.");
    let active = 0;
    for (const status of ACTIVE) active += (await ctx.db.query("experiments").withIndex("by_status", (q) => q.eq("status", status)).take(maxActive)).length;
    if (active >= maxActive) throw userError(`At most ${maxActive} experiments may be proposed or running at once.`);
    const now = Date.now();
    const key = `capacity-${now.toString(36)}`;
    const id = await ctx.db.insert("experiments", {
      key,
      subject: "capacity_rules",
      hypothesis,
      baselineVersion: CAPACITY_RULES_VERSION,
      variant: { nearCapacity: args.nearCapacity, criticalWithinDays: args.criticalWithinDays },
      exposureBps: args.exposureBps,
      guardrail: { maxVariantOnlyRate: 0.25, minPasses: 50 },
      status: "proposed",
      createdBy: ctx.staff._id,
      createdAt: now,
    });
    return { experimentId: id, key };
  },
});

/**
 * Starts a proposed experiment. Another admin approves it; the admin who proposed it may approve only when Selestial
 * has no other active admin. The live rules must be the ones it was proposed against.
 */
export const approveExperiment = staffMutation({
  args: { experimentId: v.id("experiments") },
  adminOnly: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.experimentId);
    if (!row) notFound();
    if (row.status !== "proposed") throw userError("Only a proposed experiment can be approved.");
    if (row.baselineVersion !== CAPACITY_RULES_VERSION) throw userError("The live rules changed since this was proposed. Propose it again against the current rules.");
    if (row.createdBy === ctx.staff._id) {
      const admins = (await ctx.db.query("staff").take(500)).filter((s) => s.role === "admin" && s.status === "active" && s._id !== ctx.staff._id);
      if (admins.length > 0) throw userError("Another staff admin approves an experiment you proposed.");
    }
    await ctx.db.patch(row._id, { status: "running", approvedBy: ctx.staff._id, startedAt: Date.now() });
    return { status: "running" as const };
  },
});

/** Stops an experiment. Nothing to undo: a shadow experiment never acted. Its observations stay for the record. */
export const stopExperiment = staffMutation({
  args: { experimentId: v.id("experiments"), why: v.optional(v.string()) },
  adminOnly: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.experimentId);
    if (!row) notFound();
    if (row.status === "stopped") return { status: "stopped" as const };
    const now = Date.now();
    await ctx.db.patch(row._id, { status: "stopped", endedAt: now, endedBy: "staff", endedWhy: args.why?.trim().slice(0, 300) || "Stopped by staff.", results: { ...(await tallyOf(ctx, row._id)), at: now } });
    return { status: "stopped" as const };
  },
});

// ── Internal test companies (internal.ts). Staff admins mark one; every change is kept. ─────────────────────────

const TEST_WORK_DAYS = 30;

/** Staff › Companies: whether a company is internal, who marked it and why, and the test work it ran in the last 30 days. */
export const internalStatus = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get(args.companyId))) notFound();
    const history = await ctx.db
      .query("internalCompanyMarks")
      .withIndex("by_company_at", (q) => q.eq("companyId", args.companyId))
      .order("desc")
      .take(10);
    const names = new Map<string, string>();
    for (const row of history) if (!names.has(row.by)) names.set(row.by, (await ctx.db.get(row.by))?.name ?? "A staff member");
    const since = Date.now() - TEST_WORK_DAYS * DAY;
    const runs = await ctx.db
      .query("agentRuns")
      .withIndex("by_company_created", (q) => q.eq("companyId", args.companyId).gte("createdAt", since))
      .take(1000);
    // Uncharged runs that called a model: test work. Reported here, apart from customers' charged work.
    const test = runs.filter((run) => run.executionId === undefined && run.turns > 0);
    return {
      internal: history[0]?.internal === true,
      history: history.map((row) => ({ internal: row.internal, at: row.at, by: names.get(row.by)!, note: row.note })),
      testWork: { days: TEST_WORK_DAYS, runs: test.length, costMicros: ctx.staff.role === "admin" ? test.reduce((n, run) => n + run.costMicros, 0) : null, capped: runs.length >= 1000 },
    };
  },
});

/**
 * A staff admin marks a company as one of Selestial's own or an internal test company, or takes the mark off. A note
 * is required and the change is kept. In production its unpriced agent work then runs as test work, paid by Selestial;
 * release flags, plans and permissions are unchanged.
 */
export const setInternal = staffMutation({
  adminOnly: true,
  args: { companyId: v.id("companies"), internal: v.boolean(), note: v.string() },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get(args.companyId))) notFound();
    const note = args.note.trim();
    if (!note) throw userError("Say why: which team or test this company is for.");
    if (note.length > 300) throw userError("Keep the note under 300 characters.");
    const current = await ctx.db
      .query("internalCompanyMarks")
      .withIndex("by_company_at", (q) => q.eq("companyId", args.companyId))
      .order("desc")
      .first();
    if ((current?.internal === true) === args.internal) throw userError(args.internal ? "This company is already marked internal." : "This company isn't marked internal.");
    await ctx.db.insert("internalCompanyMarks", { companyId: args.companyId, internal: args.internal, by: ctx.staff._id, note, at: Date.now() });
    return { internal: args.internal };
  },
});
