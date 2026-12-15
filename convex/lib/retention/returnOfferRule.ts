/**
 * The Owner's rule for inviting former customers back (Selestial Workflows › Retention › "Invite former customers
 * back", docs/workflows/13-return-offers.md). Without it, a person finds a former customer in Retention and writes each
 * return offer. With it, Retention looks once a day for former customers who are eligible and prepares the offer
 * itself, in its standard words:
 *
 *   afterDays     how long since their last completed service before they are invited.
 *   perWeek       the most offers Retention prepares in any seven days.
 *   followUpDays  if set, one follow-up after this many days with no answer. Never more than one.
 *
 * Every offer, and the follow-up, goes to Approvals and waits for a person, whatever the permission says: publishing
 * the rule is not approval of the messages it prepares (lib/retention/actions.ts#submitAction). Eligibility is
 * Retention's own and is never relaxed by a rule (lib/retention/relationships.ts#reactivationCandidates): no open
 * concern or complaint, contactable for marketing, not asked in the last 90 days, a completed service on record, and
 * not someone who asked not to be contacted. Customers who chose to cancel are left to a person, who can answer why
 * they left.
 *
 * A case keeps the rule it was opened under (`ReturnOfferPin`), so a new revision changes offers prepared from then on.
 *
 * Pure, and safe to load in the browser: the screen checks a draft with the same functions as the backend.
 */
import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import { workflowPaused, workflowsOn } from "../dispatch/coverRule";
import { returnOfferPinValidator } from "./returnOfferPin";

export const RETURN_OFFERS = "retention.return_offers";

export { returnOfferPinValidator };
export type ReturnOfferPin = typeof returnOfferPinValidator.type;

/** What an Owner edits. `followUpDays` null: no follow-up. */
export type ReturnOfferSettings = { afterDays: number; perWeek: number; followUpDays: number | null };

export const returnOfferSettingsValidator = v.object({ afterDays: v.number(), perWeek: v.number(), followUpDays: v.union(v.number(), v.null()) });

export const RETURN_OFFER_LIMITS = { minAfter: 30, maxAfter: 365, minPerWeek: 1, maxPerWeek: 25, minFollowUp: 3, maxFollowUp: 30 } as const;

/** Where a new draft starts: nothing runs by itself today, so this is a careful first rule, not what Retention does now. */
export const STARTING_RETURN_OFFERS: ReturnOfferSettings = { afterDays: 60, perWeek: 5, followUpDays: null };

/** Checks a rule. Returns the words a person reads, or null. */
export function returnOfferProblem(settings: ReturnOfferSettings): string | null {
  const { afterDays, perWeek, followUpDays } = settings;
  const L = RETURN_OFFER_LIMITS;
  if (!Number.isInteger(afterDays) || afterDays < L.minAfter || afterDays > L.maxAfter) return `Time since their last service: from ${L.minAfter} to ${L.maxAfter} days, in whole days.`;
  if (!Number.isInteger(perWeek) || perWeek < L.minPerWeek || perWeek > L.maxPerWeek) return `Offers a week: from ${L.minPerWeek} to ${L.maxPerWeek}.`;
  if (followUpDays !== null && (!Number.isInteger(followUpDays) || followUpDays < L.minFollowUp || followUpDays > L.maxFollowUp)) return `The follow-up: from ${L.minFollowUp} to ${L.maxFollowUp} days after the offer, in whole days.`;
  return null;
}

/** What a case opened now would be pinned to, or nothing: Retention prepares no offer by itself. */
export function returnOfferPinFor(company: Pick<Doc<"companies">, "workflows" | "returnOfferRule" | "pausedWorkflows">): ReturnOfferPin | undefined {
  const rule = company.returnOfferRule;
  if (!rule || !workflowsOn(company) || workflowPaused(company, RETURN_OFFERS)) return undefined;
  return { revision: rule.revision, afterDays: rule.afterDays, perWeek: rule.perWeek, ...(rule.followUpDays !== undefined ? { followUpDays: rule.followUpDays } : {}) };
}

/** The follow-up a case runs under now: its own pin's, while Workflows are on. */
export function followUpFor(company: Pick<Doc<"companies">, "workflows">, row: Pick<Doc<"retentionCases">, "returnOfferRule">): number | null {
  return workflowsOn(company) ? (row.returnOfferRule?.followUpDays ?? null) : null;
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────────

const firstName = (name: string) => name.trim().split(/\s+/)[0] || "there";

/** Retention's standard return offer. It names no price, discount or anything free: offers follow approved pricing. */
export function offerWords(input: { name: string; company: string; lastService: string | null }): string {
  return `Hi ${firstName(input.name)}, this is ${input.company}. It's been a while since your last ${input.lastService ? input.lastService.toLowerCase() : "visit"}. If you'd like us back, reply here and we'll find a time that works for you.`;
}

/** The one follow-up. It says plainly that there is no need to answer. */
export function followUpWords(input: { name: string; company: string }): string {
  return `Hi ${firstName(input.name)}, one more note from ${input.company}: if you'd like us back, just reply here. If not, there's no need to answer and we won't write about this again.`;
}

/** What Retention's offers never say, checked again before anything is prepared. Matches the check on a person's offer. */
export const NEVER_OFFERED = /\b\d{1,3}\s?%|\$\s?\d|\bdiscount|\bfree\b|\boff\b/i;

// ── For the screen ───────────────────────────────────────────────────────────────────────────────

/** "After 60 days, up to 5 a week, one follow-up after 7 days". */
export function returnOfferSummary(settings: ReturnOfferSettings): string {
  const follow = settings.followUpDays === null ? "no follow-up" : `one follow-up after ${settings.followUpDays} ${settings.followUpDays === 1 ? "day" : "days"}`;
  return `${settings.afterDays} days after their last service, up to ${settings.perWeek} a week, ${follow}`;
}
