/**
 * The owner's rule for a cleaner callout (docs/workflows/03-callout-cover.md): which drop-outs get the cover
 * steps, how many cleaners are asked before the owner hears, and whether Care prepares a word for the customer
 * once cover is confirmed. It is written only by publishing the "Cover a cleaner callout" workflow, and read by
 * Dispatch's own cover sequence (`coverJob`), which stays the one owner of every offer. With no rule, or with
 * workflows switched off for the company, Dispatch covers exactly as it did before.
 *
 * Pure functions over facts already read, so the live sequence and the Test run decide the same way.
 */
import type { Doc } from "../../_generated/dataModel";
import { userError } from "../errors";

const HOUR = 60 * 60 * 1000;

export type CoverRule = {
  /** The cover steps run when the cleaner drops out this many hours or less before the visit. Absent: whenever they drop out. */
  withinHours?: number;
  /** Distinct cleaners asked for one lost place before the owner is alerted. Absent: keep asking while anyone eligible is left. */
  maxAttempts?: number;
  /** Once a cleaner accepts and the visit is fully staffed again, Care prepares an update for the customer, for a person to review. */
  careUpdate?: boolean;
};

export const COVER_RULE_LIMITS = {
  withinHours: { min: 1, max: 168, label: "The hours before a visit that count as a callout" },
  maxAttempts: { min: 1, max: 10, label: "How many cleaners are asked before you are alerted" },
} as const;

/** Checks a rule before it is published. Whole numbers inside the limits, nothing else. */
export function checkedCoverRule(input: CoverRule): CoverRule {
  const out: CoverRule = {};
  for (const key of ["withinHours", "maxAttempts"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    const { min, max, label } = COVER_RULE_LIMITS[key];
    if (!Number.isInteger(value) || value < min || value > max) throw userError(`${label} must be a whole number from ${min} to ${max}.`);
    out[key] = value;
  }
  if (input.careUpdate === true) out.careUpdate = true;
  return out;
}

/**
 * The rule Dispatch applies for this company right now, or null for the cover it always did. Selestial staff
 * switch workflows on per company (`workflows.enabled`); switching them off is the stop for every new
 * behaviour here, and Dispatch carries on as before.
 */
export function coverRuleOf(company: Pick<Doc<"companies">, "coverRule" | "workflows" | "pausedWorkflows">): PinnedRule | null {
  if (!workflowsOn(company) || workflowPaused(company, "dispatch.callout_cover")) return null;
  return company.coverRule ?? null;
}

/**
 * A rule as a revision set it, kept on each coverage request opened under it, with the cover offer window in force
 * at that moment (`offerMinutes`), so the cover keeps the version it started under even if a new one is published.
 */
export type PinnedRule = CoverRule & { revision: number; offerMinutes?: number };

/**
 * The platform stop (docs/workflows/14-results-and-rollout.md): the deployment setting WORKFLOWS_STOPPED=on halts every
 * published workflow for every company at its next step, the same as switching each company off, without touching a
 * company's own switch, drafts or revisions. Unset it and each company is as its own switch says.
 */
export function workflowsStopped(env: Record<string, string | undefined> = typeof process === "undefined" ? {} : process.env): boolean {
  const value = env.WORKFLOWS_STOPPED?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "on";
}

/**
 * The company's own switch, leaving the platform stop aside: what the staff console shows and changes. What Selestial
 * staff set for the company always wins; a company nobody has set has Workflows on, unless the deployment setting
 * WORKFLOWS_DEFAULT is "off".
 */
export function companySwitchOn(company: Pick<Doc<"companies">, "workflows">): boolean {
  return company.workflows ? company.workflows.enabled === true : process.env.WORKFLOWS_DEFAULT?.trim().toLowerCase() !== "off";
}

/**
 * Whether published workflows run for this company, built-in and its own: its switch is on and the platform stop is
 * off. On with nothing published changes nothing: every agent follows its Playbook.
 */
export function workflowsOn(company: Pick<Doc<"companies">, "workflows">): boolean {
  return companySwitchOn(company) && !workflowsStopped();
}

/**
 * Whether the company paused this published workflow (docs/workflows/08-running-work.md). Paused, new work follows
 * the agent's Playbook as if nothing were published; work already started keeps the revision it started under.
 */
export function workflowPaused(company: Pick<Doc<"companies">, "pausedWorkflows">, key: Doc<"workflowDrafts">["workflowKey"]): boolean {
  return (company.pausedWorkflows ?? []).some((row) => row.key === key);
}

/**
 * Whether the company put this workflow on hold: work already started waits where it is, and nothing it prepared goes,
 * until it is resumed (lib/workflows/running.ts). New work follows the Playbook, as when it is paused.
 */
export function workflowHeld(company: Pick<Doc<"companies">, "pausedWorkflows">, key: Doc<"workflowDrafts">["workflowKey"]): boolean {
  return (company.pausedWorkflows ?? []).some((row) => row.key === key && row.held === true);
}

/**
 * The rule a lost place is covered under: the one in force when it was lost, so publishing a new revision never
 * changes cover already under way. Workflows switched off for the company means none, at once.
 */
export function ruleForRequest(company: Pick<Doc<"companies">, "workflows">, request: Pick<Doc<"coverageRequests">, "rule">): PinnedRule | null {
  if (!workflowsOn(company)) return null;
  return request.rule ?? null;
}

/**
 * Whether a lost place gets the cover steps: when the drop-out came inside the rule's window before the visit.
 * Outside it the visit is offered like any open visit, at Dispatch's regular offer window, with no limit on asks.
 */
export function inCoverWindow(rule: CoverRule | null, openedAt: number, startsAt: number): boolean {
  if (!rule || rule.withinHours === undefined) return true;
  return openedAt >= startsAt - rule.withinHours * HOUR;
}

/** An offer as far as counting asks needs it: a stored assignment, or one in a Test run. */
type Asked = { cleanerId: string; status: string; coverageRequestId?: string; endCause?: string; offeredAt: number };

/**
 * The distinct cleaners already asked to cover these lost places, in the order they were asked. An offer
 * that never went because the company's texts were not going out does not count: nobody was asked, and the
 * same cleaner is asked again once texts work.
 */
export function coverAttempts(assignments: readonly Asked[], requestIds: ReadonlySet<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const row of [...assignments].sort((a, b) => a.offeredAt - b.offeredAt)) {
    if (!row.coverageRequestId || !requestIds.has(row.coverageRequestId)) continue;
    if (row.status === "cancelled" && row.endCause === "sending_blocked") continue;
    if (seen.has(row.cleanerId)) continue;
    seen.add(row.cleanerId);
    out.push(row.cleanerId);
  }
  return out;
}

/** How many more cleaners may be asked, or null when the rule sets no limit. Proposals waiting on a person hold a place. */
export function attemptsLeft(limit: number | null, asked: number, pendingProposals: number): number | null {
  if (limit === null) return null;
  return Math.max(0, limit - asked - pendingProposals);
}

/**
 * The asks allowed across the lost places being covered together: each place's own limit, added up. One place
 * with no limit means none for the set.
 */
export function askLimit(rules: readonly (CoverRule | null)[]): number | null {
  let total = 0;
  for (const rule of rules) {
    if (!rule || rule.maxAttempts === undefined) return null;
    total += rule.maxAttempts;
  }
  return rules.length === 0 ? null : total;
}

/** The deadline for an answer: the window from now, and never past the visit's start (or its end, for a place still open once it began). */
export function respondByFor(now: number, windowMinutes: number, job: Pick<Doc<"jobs">, "startsAt" | "endsAt">, lateCover: boolean): number {
  return Math.min(now + windowMinutes * 60_000, lateCover ? job.endsAt : job.startsAt);
}

/** What an asked cleaner's offer came to, in the words the owner reads. */
export function outcomeWords(row: { status: string; endCause?: string }): string {
  if (row.status === "accepted") return "accepted";
  if (row.status === "declined") return "declined";
  if (row.status === "expired") return "did not answer in time";
  if (row.status === "offered") return "has not answered yet";
  if (row.endCause === "undelivered") return "could not be reached";
  if (row.endCause === "job_covered") return "was not needed in the end";
  return "is no longer asked";
}

/**
 * What the owner reads when the rule's asks are used up: each cleaner asked and what came of it, the
 * deadline, and the action left to them. Nothing about the visit is moved: its time stays as the customer booked it.
 */
export function exhaustedWords(input: { asked: { name: string; outcome: string }[]; maxAttempts: number; decideBy: string }): string {
  const list = input.asked.map((row) => `${row.name} ${row.outcome}`).join("; ");
  return `Dispatch asked ${input.asked.length} of ${input.maxAttempts} ${input.maxAttempts === 1 ? "cleaner" : "cleaners"} and none took the visit: ${list}. Assign a cleaner yourself by ${input.decideBy}. The visit keeps its time; nothing was moved.`;
}

/**
 * The update Care prepares for the customer once cover is confirmed, in the company's words. A person reviews
 * and sends it: it is never sent from here. It names the cleaner by first name only, when one is on record, and repeats
 * the booked time.
 */
export function careUpdateDraft(input: { customerFirstName: string; when: string; cleanerFirstName: string | null; companyName: string }): string {
  return `Hi ${input.customerFirstName}, a quick update from ${input.companyName}: your cleaning on ${input.when} is confirmed at the same time.${input.cleanerFirstName ? ` ${input.cleanerFirstName} will be your cleaner.` : ""} Reply here if you have any questions.`;
}

export const careUpdateKey = (requestId: string) => `customer_care.cover_update:${requestId}`;
