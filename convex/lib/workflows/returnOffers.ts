/**
 * "Invite former customers back" (docs/workflows/13-return-offers.md): Retention's first Selestial workflow. Its
 * settings, how long after a former customer's last service they are invited, how many offers a week and whether one
 * follow-up is sent, compile into one rule Retention's daily offers run reads (companies.returnOfferRule,
 * lib/retention/returnOfferRule.ts). Every offer it prepares waits for a person's approval, eligibility stays
 * Retention's own, and a complaint or open concern holds any offer until it is resolved.
 *
 * Pure, and safe to load in the browser: the same functions validate a draft, describe a change, run the Test run
 * and publish.
 */
import type { Doc } from "../../_generated/dataModel";
import { userError } from "../errors";
import { RETURN_OFFERS, returnOfferProblem, STARTING_RETURN_OFFERS, type ReturnOfferSettings } from "../retention/returnOfferRule";

export { RETURN_OFFERS };

/**
 * What is live for this company now: the published rule, or, with none, revision 0: Retention prepares no offer by
 * itself, and the settings shown are where a first draft starts.
 */
export function liveReturnOffers(company: Pick<Doc<"companies">, "returnOfferRule">): { settings: ReturnOfferSettings; revision: number } {
  const rule = company.returnOfferRule;
  if (rule) return { settings: { afterDays: rule.afterDays, perWeek: rule.perWeek, followUpDays: rule.followUpDays ?? null }, revision: rule.revision };
  return { settings: { ...STARTING_RETURN_OFFERS }, revision: 0 };
}

/** Checks a draft. Throws the words a person reads. */
export function checkedReturnOffers(input: ReturnOfferSettings): ReturnOfferSettings {
  const problem = returnOfferProblem(input);
  if (problem) throw userError(problem);
  return { afterDays: input.afterDays, perWeek: input.perWeek, followUpDays: input.followUpDays };
}

export function returnOffersFingerprint(settings: ReturnOfferSettings): string {
  return `return_offers:v1|after=${settings.afterDays}|week=${settings.perWeek}|follow=${settings.followUpDays ?? "none"}`;
}

export type ReturnOfferField = "afterDays" | "perWeek" | "followUpDays";

/** The steps on the map each setting changes. */
export const RETURN_OFFER_FIELD_STEPS: Record<ReturnOfferField, string[]> = { afterDays: ["eligible"], perWeek: ["eligible"], followUpDays: ["wait", "follow_up"] };

export type ReturnOfferChange = { field: ReturnOfferField; label: string; before: string; after: string; steps: string[] };

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
export const afterWords = (n: number) => `${days(n)} after their last service`;
export const perWeekWords = (n: number) => `Up to ${n} ${n === 1 ? "offer" : "offers"} a week`;
export const followUpWordsFor = (n: number | null) => (n === null ? "No follow-up" : `One follow-up after ${days(n)} with no answer`);

export function returnOfferChanges(before: ReturnOfferSettings, after: ReturnOfferSettings): ReturnOfferChange[] {
  const changes: ReturnOfferChange[] = [];
  if (before.afterDays !== after.afterDays) changes.push({ field: "afterDays", label: "Who is invited", before: afterWords(before.afterDays), after: afterWords(after.afterDays), steps: RETURN_OFFER_FIELD_STEPS.afterDays });
  if (before.perWeek !== after.perWeek) changes.push({ field: "perWeek", label: "How many", before: perWeekWords(before.perWeek), after: perWeekWords(after.perWeek), steps: RETURN_OFFER_FIELD_STEPS.perWeek });
  if (before.followUpDays !== after.followUpDays) changes.push({ field: "followUpDays", label: "Follow-up", before: followUpWordsFor(before.followUpDays), after: followUpWordsFor(after.followUpDays), steps: RETURN_OFFER_FIELD_STEPS.followUpDays });
  return changes;
}

/** What the Test run and the notes need to know about the company, read on the server. */
export type ReturnOfferFacts = {
  /** Former customers eligible for an offer today who didn't cancel. */
  eligibleNow: number;
  /** Eligible, but they chose to cancel: left to a person. */
  cancelledNow: number;
};

/** What the owner should know before publishing, given the company's other settings. Never blocks publishing. */
export function returnOfferNotes(settings: ReturnOfferSettings, facts: ReturnOfferFacts): string[] {
  const notes = [
    "Every offer, and the follow-up, waits for your approval in Approvals before it is sent. Publishing this doesn't approve the messages.",
    "Retention only invites former customers it may contact for marketing, with no open concern or complaint, a completed service on record, and no offer in the last 90 days.",
    "The offer names no price, discount or anything free. Offers follow your approved pricing.",
  ];
  if (facts.cancelledNow) notes.push(`${facts.cancelledNow} former ${facts.cancelledNow === 1 ? "customer chose" : "customers chose"} to cancel. Retention leaves them to you, so an offer can answer why they left.`);
  if (settings.perWeek > 10) notes.push(`Up to ${settings.perWeek} a week means up to ${settings.perWeek} approvals a week for you to review.`);
  return notes;
}
