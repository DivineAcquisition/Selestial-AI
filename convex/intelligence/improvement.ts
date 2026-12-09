/**
 * Continuous improvement (docs/intelligence/00-architecture.md). It learns only from what people already did with
 * agents' work, and only recommends:
 *
 *   signals     what a person did with each proposal (approved, changed, skipped, left to expire), the reason code
 *               they picked, whether an approved one could be carried out, and how Owners treated situations
 *   metrics     those counts per agent and action, across companies, over the last 30 days
 *   proposals   a pattern clear enough to look at, for Selestial staff: never adopted on its own
 *
 * Minimized on purpose: a signal keeps the agent, the action, the outcome and the reason code. It never keeps the
 * proposal's words, a note a person typed, a reason an agent wrote for one proposal, or any customer's details. A
 * pattern counts only when it shows at two companies or more, so no proposal describes one company's habits.
 *
 * Pure: the loader and the review job are in improvementJobs.ts.
 */
import type { Agent } from "../lib/statuses";

/** Names these thresholds. Change it whenever one changes, so a stored proposal says which rules raised it. */
export const IMPROVEMENT_RULES_VERSION = "improvement-2026-12-09";
export const WINDOW_DAYS = 30;
export const IMPROVEMENT_RULES = {
  /** Fewer decisions than this say nothing. */
  minDecided: 10,
  /** A pattern at one company is that company's preference, not something to change for everyone. */
  minCompanies: 2,
  skipRate: 0.5,
  changeRate: 0.4,
  expireRate: 0.4,
  failRate: 0.2,
  dismissRate: 0.4,
} as const;

export type Outcome = "approved" | "changed" | "skipped" | "expired";

/** One decided proposal, minimized. `reason` is a label from the list for its kind, never words a person or agent wrote. */
export type ApprovalSignal = { companyId: string; agent: Agent; action: string; outcome: Outcome; reason: string | null; carriedOutFailed: boolean };

/** One closed situation. `ownerDismissed` is the Owner saying it was not worth acting on. */
export type SituationSignal = { companyId: string; kind: string; ownerDismissed: boolean };

export type ActionMetrics = {
  agent: Agent;
  action: string;
  decided: number;
  approved: number;
  changed: number;
  skipped: number;
  expired: number;
  carriedOutFailed: number;
  companies: number;
  /** Reasons people picked when they skipped or changed it, most often first. */
  reasons: { label: string; count: number }[];
};

export type ProposalKind = "often_skipped" | "often_changed" | "often_expires" | "fails_when_carried_out" | "situations_dismissed";

export type ProposalDraft = {
  key: string;
  kind: ProposalKind;
  agent: Agent;
  action: string | null;
  title: string;
  recommendation: string;
  evidence: { windowDays: number; decided: number; matched: number; rate: number; companies: number; reasons: { label: string; count: number }[] };
};

/** Counts per agent and action. Pure. */
export function metricsFrom(signals: ApprovalSignal[]): ActionMetrics[] {
  const by = new Map<string, ActionMetrics & { companySet: Set<string>; reasonMap: Map<string, number> }>();
  for (const s of signals) {
    const key = `${s.agent}|${s.action}`;
    let m = by.get(key);
    if (!m) {
      m = { agent: s.agent, action: s.action, decided: 0, approved: 0, changed: 0, skipped: 0, expired: 0, carriedOutFailed: 0, companies: 0, reasons: [], companySet: new Set(), reasonMap: new Map() };
      by.set(key, m);
    }
    m.decided += 1;
    m[s.outcome] += 1;
    if (s.carriedOutFailed) m.carriedOutFailed += 1;
    m.companySet.add(s.companyId);
    if (s.reason && (s.outcome === "skipped" || s.outcome === "changed")) m.reasonMap.set(s.reason, (m.reasonMap.get(s.reason) ?? 0) + 1);
  }
  return [...by.values()]
    .map(({ companySet, reasonMap, ...m }) => ({
      ...m,
      companies: companySet.size,
      reasons: [...reasonMap.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, 3),
    }))
    .sort((a, b) => b.decided - a.decided || a.action.localeCompare(b.action));
}

const pct = (rate: number) => `${Math.round(rate * 100)}%`;
const reasonWords = (reasons: { label: string; count: number }[]) => (reasons.length ? ` Most often: "${reasons[0]!.label}" (${reasons[0]!.count}).` : "");

/** The patterns worth a person's look. Pure; the same input always gives the same proposals, in the same order. */
export function proposalsFrom(metrics: ActionMetrics[], situations: SituationSignal[], rules = IMPROVEMENT_RULES): ProposalDraft[] {
  const out: ProposalDraft[] = [];
  for (const m of metrics) {
    if (m.decided < rules.minDecided || m.companies < rules.minCompanies) continue;
    const ev = (matched: number, reasons: { label: string; count: number }[] = []) => ({ windowDays: WINDOW_DAYS, decided: m.decided, matched, rate: Math.round((matched / m.decided) * 100) / 100, companies: m.companies, reasons });
    const base = { agent: m.agent, action: m.action };
    if (m.skipped / m.decided >= rules.skipRate) {
      out.push({
        ...base,
        key: `often_skipped:${m.action}`,
        kind: "often_skipped",
        title: `People skip ${pct(m.skipped / m.decided)} of "${m.action}" proposals`,
        recommendation: `Review when ${m.agent} proposes this. ${m.skipped} of ${m.decided} were skipped at ${m.companies} companies.${reasonWords(m.reasons)} Consider a check before proposing, or a lower default level.`,
        evidence: ev(m.skipped, m.reasons),
      });
    }
    if (m.changed / m.decided >= rules.changeRate) {
      out.push({
        ...base,
        key: `often_changed:${m.action}`,
        kind: "often_changed",
        title: `People change ${pct(m.changed / m.decided)} of "${m.action}" proposals before approving`,
        recommendation: `${m.changed} of ${m.decided} were taken over or changed.${reasonWords(m.reasons)} Review what ${m.agent} fills in by default.`,
        evidence: ev(m.changed, m.reasons),
      });
    }
    if (m.expired / m.decided >= rules.expireRate) {
      out.push({
        ...base,
        key: `often_expires:${m.action}`,
        kind: "often_expires",
        title: `${pct(m.expired / m.decided)} of "${m.action}" proposals expire undecided`,
        recommendation: `${m.expired} of ${m.decided} reached their deadline with nobody deciding. Review the deadline, the reminder, or whether this needs a person at all.`,
        evidence: ev(m.expired),
      });
    }
    const approved = m.approved + m.changed;
    if (approved >= rules.minDecided && m.carriedOutFailed / approved >= rules.failRate) {
      out.push({
        ...base,
        key: `fails_when_carried_out:${m.action}`,
        kind: "fails_when_carried_out",
        title: `${pct(m.carriedOutFailed / approved)} of approved "${m.action}" proposals could not be carried out`,
        recommendation: `${m.carriedOutFailed} of ${approved} approved were refused when carried out. Check what changes between proposing and approving, and check it before proposing.`,
        evidence: { ...ev(m.carriedOutFailed), decided: approved, rate: Math.round((m.carriedOutFailed / approved) * 100) / 100 },
      });
    }
  }
  const byKind = new Map<string, SituationSignal[]>();
  for (const s of situations) byKind.set(s.kind, [...(byKind.get(s.kind) ?? []), s]);
  for (const [kind, rows] of [...byKind.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const companies = new Set(rows.map((r) => r.companyId)).size;
    const dismissed = rows.filter((r) => r.ownerDismissed).length;
    if (rows.length < rules.minDecided || companies < rules.minCompanies || dismissed / rows.length < rules.dismissRate) continue;
    out.push({
      key: `situations_dismissed:${kind}`,
      kind: "situations_dismissed",
      agent: "dispatch",
      action: null,
      title: `Owners dismissed ${pct(dismissed / rows.length)} of "${kind.replace(/_/g, " ")}" situations`,
      recommendation: `${dismissed} of ${rows.length} closed situations were dismissed at ${companies} companies. The rules may raise too many. Try a variant in a shadow experiment before changing them.`,
      evidence: { windowDays: WINDOW_DAYS, decided: rows.length, matched: dismissed, rate: Math.round((dismissed / rows.length) * 100) / 100, companies, reasons: [] },
    });
  }
  return out;
}

// ── Shadow experiments ──────────────────────────────────────────────────────────────────────────

/** The capacity thresholds an experiment may vary (capacity.ts `judgeCapacity`). */
export type CapacityRules = { nearCapacity: number; criticalWithinDays: number };
export const EXPERIMENT_LIMITS = {
  /** At most this share of companies, in basis points, sees any one experiment. */
  maxExposureBps: 2000,
  /** An experiment ends on its own after this long. */
  maxDays: 28,
  /** At most this many experiments propose or run at once. */
  maxActive: 3,
  nearCapacity: { min: 0.5, max: 1 },
  criticalWithinDays: { min: 1, max: 7 },
} as const;

/** Whether a company is in an experiment's sample. Stable for the same company and experiment. Pure. */
export function exposed(companyId: string, experimentKey: string, exposureBps: number): boolean {
  let h = 2166136261;
  for (const ch of `${experimentKey}:${companyId}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h % 10_000 < exposureBps;
}

export type Tally = { passes: number; agree: number; variantOnly: number; baselineOnly: number; severityDiffers: number };

/** How a variant's judgement compares with the live one's, for one pass. Pure. */
export function compareJudgements(baseline: { severity: string } | null, variant: { severity: string } | null): keyof Omit<Tally, "passes"> {
  if (!baseline && !variant) return "agree";
  if (!baseline) return "variantOnly";
  if (!variant) return "baselineOnly";
  return baseline.severity === variant.severity ? "agree" : "severityDiffers";
}

/**
 * Whether an experiment must stop now, and why. It suspends when the variant raises situations the live rules
 * don't on more than `maxVariantOnlyRate` of passes (once there are enough), and ends after its full length. Pure.
 */
export function guardrailVerdict(input: { tally: Tally; guardrail: { maxVariantOnlyRate: number; minPasses: number }; startedAt: number; now: number }): { stop: "suspended" | "stopped"; why: string } | null {
  const { tally, guardrail } = input;
  if (tally.passes >= guardrail.minPasses && tally.variantOnly / tally.passes > guardrail.maxVariantOnlyRate) {
    return { stop: "suspended", why: `The variant raised a situation the live rules did not on ${tally.variantOnly} of ${tally.passes} checks, over the ${pct(guardrail.maxVariantOnlyRate)} limit.` };
  }
  if (input.now - input.startedAt >= EXPERIMENT_LIMITS.maxDays * 86_400_000) return { stop: "stopped", why: `Ran its full ${EXPERIMENT_LIMITS.maxDays} days.` };
  return null;
}
