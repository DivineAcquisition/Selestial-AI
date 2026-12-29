/**
 * The owner's rule for a client's complaint (Selestial Workflows › Customer Care › "Handle a client's complaint",
 * docs/workflows/12-complaint-handling.md). Care keeps the one complaint path it has (lib/clientCare/workflows.ts):
 * it acknowledges the client without findings, fault, refunds or promises, opens the Retention recovery case that
 * Quality reviews, sends a serious concern straight to the Owner, and keeps the client updated while the review runs.
 * The rule only says when each update is promised and how many check-ins Care sends before the request comes to a
 * person:
 *
 *   waits         hours to each promised update: the first after the acknowledgment, then one after each check-in.
 *                 After the last wait the request comes to a person ("taking longer than promised").
 *   seriousHours  when the Owner's check on a serious concern (safety, damage, theft, injury, conduct) is due.
 *
 * A request keeps the rule it was acknowledged under (`ComplaintPin`, stored on the request), so publishing a new
 * revision changes complaints acknowledged from then on. Switching Workflows off stops the rule at once: Care goes
 * back to its Playbook's update interval. Everything else is Care's and Retention's own and is never relaxed by a
 * rule: the words never state findings, fault, refunds or a re-clean time, a complaint holds any return offer until it
 * is resolved (lib/retention/cases.ts#openConcernsFor), and the permissions decide what goes by itself.
 *
 * Pure, and safe to load in the browser: the screen checks a draft with the same functions as the backend.
 */
import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import { localParts } from "../availability";
import { workflowPaused, workflowsOn } from "../dispatch/coverRule";
import { applyTest } from "../workflows/tests";
import { clock, dayName } from "../time";
import { complaintPinValidator } from "./complaintPin";
import { CARE_DEFAULTS } from "./defaults";
import { compose, type Voice } from "./words";

export const COMPLAINT_HANDLING = "care.complaint_handling";

export { complaintPinValidator };
export type ComplaintPin = typeof complaintPinValidator.type;

/** What an owner edits. */
export type ComplaintSettings = { waits: number[]; seriousHours: number };

export const complaintSettingsValidator = v.object({ waits: v.array(v.number()), seriousHours: v.number() });

/** The limits a rule stays inside: at least one promised update, at most six check-ins, never more than three days apart. */
export const COMPLAINT_LIMITS = { minWaits: 1, maxWaits: 7, minHours: 1, maxHours: 72, minSerious: 1, maxSerious: 24 } as const;

/** The serious-concern check Care has always promised the Owner's review by. */
export const PLAYBOOK_SERIOUS_HOURS = 4;

/** Care has always handed a complaint to a person once it had updated the client four times (the acknowledgment and three check-ins). */
export const PLAYBOOK_CHECK_INS = 3;

/** Checks a rule. Returns the words a person reads, or null. */
export function complaintProblem(settings: ComplaintSettings): string | null {
  const { waits, seriousHours } = settings;
  if (waits.length < COMPLAINT_LIMITS.minWaits) return "Promise the client at least one update after acknowledging them.";
  if (waits.length > COMPLAINT_LIMITS.maxWaits) return `At most ${COMPLAINT_LIMITS.maxWaits - 1} check-ins before it comes to you.`;
  for (const [index, hours] of waits.entries()) {
    if (!Number.isInteger(hours) || hours < COMPLAINT_LIMITS.minHours || hours > COMPLAINT_LIMITS.maxHours) {
      return `${index === 0 ? "The first update" : `The wait after check-in ${index}`}: from ${COMPLAINT_LIMITS.minHours} hour to ${COMPLAINT_LIMITS.maxHours / 24} days, in whole hours.`;
    }
  }
  if (!Number.isInteger(seriousHours) || seriousHours < COMPLAINT_LIMITS.minSerious || seriousHours > COMPLAINT_LIMITS.maxSerious) return `The Owner's check on a serious concern: from ${COMPLAINT_LIMITS.minSerious} to ${COMPLAINT_LIMITS.maxSerious} hours, in whole hours.`;
  return null;
}

/** What Care does with no workflow published: its Playbook's update interval, three check-ins, then a person. */
export function playbookComplaint(company: Pick<Doc<"companies">, "clientCare">): ComplaintSettings {
  // Care's update interval, as lib/clientCare/settings.ts#careSettings reads it.
  const every = company.clientCare?.updateEveryHours ?? CARE_DEFAULTS.updateEveryHours;
  return { waits: Array.from({ length: PLAYBOOK_CHECK_INS + 1 }, () => every), seriousHours: PLAYBOOK_SERIOUS_HOURS };
}

/** What a published complaint schedule covers: the acknowledgment and the promised updates. */
export const COMPLAINT_ACTIONS: ReadonlySet<string> = new Set(["care.complaint_intake", "care.send_update"]);

/**
 * What a complaint acknowledged now would be pinned to, or nothing: Care's Playbook applies. With `requestKey`, a
 * one-setting test running on this workflow assigns the request a side (lib/workflows/tests.ts).
 */
export function complaintPinFor(company: Pick<Doc<"companies">, "workflows" | "complaintRule" | "pausedWorkflows" | "workflowTests">, requestKey?: string): ComplaintPin | undefined {
  const live = company.complaintRule;
  if (!workflowsOn(company) || workflowPaused(company, COMPLAINT_HANDLING) || !live) return undefined;
  const rule = applyTest(company, COMPLAINT_HANDLING, live, requestKey);
  return { revision: rule.revision, waits: [...rule.waits], seriousHours: rule.seriousHours, ...(rule.test ? { test: rule.test } : {}) };
}

/** The rule a request runs under now: the one it was acknowledged under, while Workflows are on. Null: Care's Playbook. */
export function complaintRuleForRequest(company: Pick<Doc<"companies">, "workflows">, request: Pick<Doc<"careRequests">, "complaintRule">): ComplaintPin | null {
  return workflowsOn(company) ? (request.complaintRule ?? null) : null;
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────────

/** "4:00 PM today" or "4:00 PM Tue, Mar 2", relative to `now`. */
export function byWords(at: number, now: number, timezone: string): string {
  return `${clock(at, timezone)} ${localParts(at, timezone).day === localParts(now, timezone).day ? "today" : dayName(at, timezone)}`;
}

/**
 * The acknowledgment. No findings, fault, refunds or re-clean time: Quality and Retention own those. A serious concern
 * names no time either: the Owner contacts the client directly.
 */
export function acknowledgmentWords(voice: Voice, input: { serious: boolean; noShow?: boolean; visit: string | null; promise: number; now: number; timezone: string }): string {
  return input.serious
    ? compose(voice, "I'm very sorry. I've passed this straight to the owner, who will contact you directly.")
    : input.noShow
      ? compose(voice, `I'm so sorry, that's not ok. I've asked the team what happened, and I'll update you by ${byWords(input.promise, input.now, input.timezone)}.`)
      : compose(voice, `I'm sorry it wasn't right${input.visit ? ` after your visit on ${input.visit}` : ""}. I've passed it to our team to review, and I'll update you by ${byWords(input.promise, input.now, input.timezone)}.`);
}

/** A promised update while the review is still running. */
export function checkInWords(voice: Voice, input: { who: string; next: number; timezone: string }): string {
  return compose({ ...voice, first: false }, `A quick update: ${input.who} is still working on your request. I'll update you again by ${clock(input.next, input.timezone)} ${dayName(input.next, input.timezone)}.`);
}

/** When the client writes again during the review: their words go on the case, and the promise stands. */
export function addedWords(voice: Voice, input: { promised: number | null; now: number; timezone: string }): string {
  return compose(voice, `Thanks, I've added that to the review.${input.promised ? ` I'll update you by ${byWords(input.promised, input.now, input.timezone)}.` : ""}`);
}

/** Words Care never uses about a complaint: findings, fault, money back or a promise the review hasn't made. */
export const NEVER_SAID = /\b(refund\w*|money back|discount\w*|credit\w*|compensat\w*|free (?:clean|visit|service)|our fault|your fault|we were wrong|guarantee\w*|re-?clean\w*)\b/i;

// ── For the screen ───────────────────────────────────────────────────────────────────────────────

/** A wait in the owner's words: whole days as days, anything else as hours. */
export function hoursWords(hours: number): string {
  return hours % 24 === 0 ? `${hours / 24} ${hours === 24 ? "day" : "days"}` : `${hours} ${hours === 1 ? "hour" : "hours"}`;
}

/** The update schedule in words: "First update in 1 day, then 2 check-ins a day apart". */
export function scheduleSummary(waits: readonly number[]): string {
  if (!waits.length) return "No promised update";
  const checkIns = waits.length - 1;
  const rest = waits.slice(1);
  const same = rest.every((hours) => hours === rest[0]);
  const then = checkIns === 0 ? ", then it comes to you" : same ? `, then ${checkIns} ${checkIns === 1 ? "check-in" : "check-ins"} ${hoursWords(rest[0])} apart` : `, then check-ins after ${rest.map(hoursWords).join(", ")}`;
  return `First update in ${hoursWords(waits[0])}${then}`;
}
