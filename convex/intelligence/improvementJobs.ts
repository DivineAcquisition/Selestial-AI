/**
 * Continuous improvement's database side (improvement.ts holds the rules):
 *
 *   shadowCapacity   inside a capacity pass, judge the same forecast with each running experiment's thresholds, for
 *                    the companies in its sample, and count how the two judgements compare. Never acts on it.
 *   review           (cron) read the last 30 days of decided proposals and closed situations, refresh the
 *                    improvement proposals, tally each running experiment and stop it when a guardrail trips.
 *
 * Experiments are proposed by a staff admin and run only once an admin approves them: another admin when there is
 * one. Stopping one changes nothing a company sees, because nothing a shadow judged was ever acted on. Adopting a
 * variant is a code change to the live rules with a new CAPACITY_RULES_VERSION: it never happens from here.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { reasonsFor } from "../lib/approvalReasons";
import { judgeCapacity, type CapacityFinding, type Forecast, type Groups } from "./capacity";
import { AGENT_PROFILES } from "../lib/departments";
import { AGENTS, type Agent } from "../lib/statuses";
import { CATEGORY_OF, compareJudgements, exposed, guardrailVerdict, measuresFrom, metricsFrom, outcomeProposalsFrom, proposalsFrom, WINDOW_DAYS, IMPROVEMENT_RULES_VERSION, type ApprovalSignal, type GapSignal, type OutcomeSignal, type RunSignal, type SituationSignal, type Tally } from "./improvement";

const DAY = 86_400_000;
/** Decided proposals one review reads per outcome, and closed situations per status. Past it the counts are floors. */
export const REVIEW_READ = 2000;

/** One company's shadow judgements for this pass. Cheap when nothing runs: one indexed read. */
export async function shadowCapacity(ctx: MutationCtx, companyId: Id<"companies">, forecast: Forecast, groups: Groups, live: CapacityFinding | null, now: number): Promise<number> {
  const running = await ctx.db
    .query("experiments")
    .withIndex("by_status", (q) => q.eq("status", "running"))
    .take(10);
  let observed = 0;
  for (const experiment of running) {
    if (experiment.subject !== "capacity_rules" || !exposed(companyId, experiment.key, experiment.exposureBps)) continue;
    const variant = judgeCapacity(forecast, groups, experiment.variant);
    const outcome = compareJudgements(live, variant);
    const row = await ctx.db
      .query("experimentObservations")
      .withIndex("by_company_experiment", (q) => q.eq("companyId", companyId).eq("experimentId", experiment._id))
      .unique();
    if (row) await ctx.db.patch(row._id, { passes: row.passes + 1, [outcome]: row[outcome] + 1, lastAt: now });
    else await ctx.db.insert("experimentObservations", { companyId, experimentId: experiment._id, passes: 1, agree: 0, variantOnly: 0, baselineOnly: 0, severityDiffers: 0, [outcome]: 1, lastAt: now });
    observed += 1;
  }
  return observed;
}

/** A reason's label from the fixed list for the proposal's kind. A reason an agent wrote for one proposal is not kept. */
function reasonLabel(approval: Doc<"approvals">): string | null {
  if (!approval.reasonCode) return null;
  const reasons = reasonsFor({ proposal: approval.proposal, suggestedReasons: undefined });
  const all = [...reasons.skip, ...reasons.change];
  return all.find((r) => r.code === approval.reasonCode)?.label ?? (approval.reasonCode === "other" ? "Other" : "A reason the agent suggested");
}

export async function loadSignals(ctx: QueryCtx, now: number): Promise<{ approvals: ApprovalSignal[]; situations: SituationSignal[]; capped: boolean }> {
  const since = now - WINDOW_DAYS * DAY;
  const approvals: ApprovalSignal[] = [];
  let capped = false;
  for (const outcome of ["approved", "changed", "skipped", "expired"] as const) {
    // By deadline, as Business at a glance reads them (convex/platformMetrics.ts); decidedAt narrows to the window.
    const rows = await ctx.db
      .query("approvals")
      .withIndex("by_status_decideBy", (q) => q.eq("status", outcome).gt("decideBy", since))
      .take(REVIEW_READ + 1);
    if (rows.length > REVIEW_READ) capped = true;
    for (const row of rows.slice(0, REVIEW_READ)) {
      if ((row.decidedAt ?? row.decideBy) < since) continue;
      approvals.push({ companyId: row.companyId, agent: row.agent, action: row.action, outcome, reason: reasonLabel(row), carriedOutFailed: row.carriedOut?.ok === false });
    }
  }
  const situations: SituationSignal[] = [];
  for (const status of ["resolved", "dismissed"] as const) {
    const rows = await ctx.db
      .query("situations")
      .withIndex("by_status_seen", (q) => q.eq("status", status).gte("lastSeenAt", since))
      .take(REVIEW_READ + 1);
    if (rows.length > REVIEW_READ) capped = true;
    for (const row of rows.slice(0, REVIEW_READ)) situations.push({ companyId: row.companyId, kind: row.kind, ownerDismissed: status === "dismissed" });
  }
  return { approvals, situations, capped };
}

const AGENT_BY_NAME = new Map<string, Agent>(AGENTS.map((agent) => [AGENT_PROFILES[agent].name.toLowerCase(), agent]));

/** What happened after the work: closed outcomes, finished runs and knowledge gaps, minimized as they are read. */
export async function loadOutcomeSignals(ctx: QueryCtx, now: number): Promise<{ outcomes: OutcomeSignal[]; runs: RunSignal[]; gaps: GapSignal[]; capped: boolean }> {
  const since = now - WINDOW_DAYS * DAY;
  let capped = false;
  const closed = await ctx.db
    .query("outcomeRecords")
    .withIndex("by_open_window", (q) => q.eq("open", false).gte("windowEndsAt", since))
    .take(REVIEW_READ + 1);
  if (closed.length > REVIEW_READ) capped = true;
  const outcomes: OutcomeSignal[] = closed
    .slice(0, REVIEW_READ)
    .filter((row) => (row.closedAt ?? row.updatedAt) >= since)
    .map((row) => ({ companyId: row.companyId, agent: row.agent, workflow: row.workflow, state: row.state, attempts: row.attempts, createdAt: row.createdAt, closedAt: row.closedAt ?? null, outcomeKind: row.outcome?.kind ?? null }));
  const runs: RunSignal[] = [];
  for (const status of ["done", "failed"] as const) {
    const rows = await ctx.db
      .query("agentRuns")
      .withIndex("by_status_heartbeat", (q) => q.eq("status", status).gte("heartbeatAt", since))
      .take(REVIEW_READ + 1);
    if (rows.length > REVIEW_READ) capped = true;
    // A run fails only when the provider can't be set up or a model call fails (agents/runtime/loop.ts); limits stop it.
    for (const row of rows.slice(0, REVIEW_READ)) runs.push({ companyId: row.companyId, agent: row.agent, status, costMicros: row.costMicros, providerFailure: status === "failed" });
  }
  const gapRows = await ctx.db
    .query("knowledgeReviews")
    .withIndex("by_kind_created", (q) => q.eq("kind", "gap").gte("createdAt", since))
    .take(REVIEW_READ + 1);
  if (gapRows.length > REVIEW_READ) capped = true;
  const gaps: GapSignal[] = [];
  for (const row of gapRows.slice(0, REVIEW_READ)) {
    if (row.detail.kind !== "gap") continue;
    // Only who was stopped and whether it blocked: never the question, which is the company's own words.
    for (const name of row.detail.agents) {
      const agent = AGENT_BY_NAME.get(name.toLowerCase());
      if (agent) gaps.push({ companyId: row.companyId, agent, blocking: row.detail.blocking });
    }
  }
  return { outcomes, runs, gaps, capped };
}

export type ReviewResult = { proposals: { opened: number; refreshed: number; cleared: number }; experiments: { tallied: number; ended: number }; capped: boolean };

export async function review(ctx: MutationCtx, now = Date.now()): Promise<ReviewResult> {
  const signals = await loadSignals(ctx, now);
  const after = await loadOutcomeSignals(ctx, now);
  const drafts = [...proposalsFrom(metricsFrom(signals.approvals), signals.situations), ...outcomeProposalsFrom(after)];
  const capped = signals.capped || after.capped;
  const result: ReviewResult = { proposals: { opened: 0, refreshed: 0, cleared: 0 }, experiments: { tallied: 0, ended: 0 }, capped };
  // The measures, kept for staff to compare agents by what happened, not by how often people approved.
  await ctx.db.insert("improvementMeasures", { at: now, rulesVersion: IMPROVEMENT_RULES_VERSION, capped, ...measuresFrom({ approvals: signals.approvals, ...after }) });
  for (const old of await ctx.db.query("improvementMeasures").withIndex("by_at", (q) => q.lt("at", now - 90 * DAY)).take(50)) await ctx.db.delete(old._id);

  const seen = new Set<string>();
  for (const draft of drafts) {
    seen.add(draft.key);
    const existing = await ctx.db
      .query("improvementProposals")
      .withIndex("by_key", (q) => q.eq("key", draft.key))
      .first();
    const fields = { kind: draft.kind, category: CATEGORY_OF[draft.kind], agent: draft.agent, ...(draft.action ? { action: draft.action } : {}), title: draft.title, recommendation: draft.recommendation, evidence: draft.evidence, rulesVersion: IMPROVEMENT_RULES_VERSION, lastSeenAt: now };
    if (!existing) {
      await ctx.db.insert("improvementProposals", { key: draft.key, ...fields, status: "open", firstSeenAt: now });
      result.proposals.opened += 1;
    } else if (existing.status === "cleared") {
      // The pattern came back: open it again for a fresh look.
      await ctx.db.patch(existing._id, { ...fields, status: "open", closedAt: undefined });
      result.proposals.opened += 1;
    } else {
      // Staff's decision stands; only the evidence is brought up to date.
      await ctx.db.patch(existing._id, fields);
      result.proposals.refreshed += 1;
    }
  }
  // An open proposal whose pattern is gone clears. Partial counts never clear one: a floor can't show it went away.
  if (!capped) {
    const open = await ctx.db
      .query("improvementProposals")
      .withIndex("by_status_seen", (q) => q.eq("status", "open"))
      .take(500);
    for (const row of open) {
      if (seen.has(row.key)) continue;
      await ctx.db.patch(row._id, { status: "cleared", closedAt: now });
      result.proposals.cleared += 1;
    }
  }

  const running = await ctx.db
    .query("experiments")
    .withIndex("by_status", (q) => q.eq("status", "running"))
    .take(10);
  for (const experiment of running) {
    const tally = await tallyOf(ctx, experiment._id);
    await ctx.db.patch(experiment._id, { results: { ...tally, at: now } });
    result.experiments.tallied += 1;
    const verdict = guardrailVerdict({ tally, guardrail: experiment.guardrail, startedAt: experiment.startedAt ?? experiment.createdAt, now });
    if (verdict) {
      await ctx.db.patch(experiment._id, { status: verdict.stop, endedAt: now, endedBy: verdict.stop === "suspended" ? "guardrail" : "time", endedWhy: verdict.why });
      result.experiments.ended += 1;
    }
  }
  return result;
}

export async function tallyOf(ctx: QueryCtx, experimentId: Id<"experiments">): Promise<Tally & { companies: number }> {
  const rows = await ctx.db
    .query("experimentObservations")
    .withIndex("by_experiment", (q) => q.eq("experimentId", experimentId))
    .take(5000);
  const tally = { companies: rows.length, passes: 0, agree: 0, variantOnly: 0, baselineOnly: 0, severityDiffers: 0 };
  for (const row of rows) {
    tally.passes += row.passes;
    tally.agree += row.agree;
    tally.variantOnly += row.variantOnly;
    tally.baselineOnly += row.baselineOnly;
    tally.severityDiffers += row.severityDiffers;
  }
  return tally;
}
