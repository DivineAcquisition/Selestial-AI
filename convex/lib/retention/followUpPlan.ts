/**
 * The follow-up plan Retention drafts for the Owner: who it is about, when to reach out, and the words. Pure.
 *
 * It names no price, discount or anything free (offers follow approved pricing), counts only customers on record, and
 * is a private draft: nothing is sent or prepared from it. Preparing offers is the Owner's own published rule
 * (returnOfferRule.ts, "Invite former customers back"), and sending always follows Retention's permissions.
 */
import { NEVER_OFFERED, RETURN_OFFER_LIMITS, STARTING_RETURN_OFFERS } from "./returnOfferRule";
import type { FollowUpPlan, PlanCadence } from "./schema";

export const PLAN_LAPSE_DAYS = STARTING_RETURN_OFFERS.afterDays;
export const PLAN_FOLLOW_UP_DAYS = 7;
export const PLAN_MESSAGE_MAX = 600;

const EVERY: Record<PlanCadence, string> = { weekly: "every week", biweekly: "every two weeks", monthly: "once a month" };
export const CHANNEL_WORDS: Record<string, string> = { text: "Text message", email: "Email", person: "You contact them yourself" };

/** The drafted message, with {first name} left as a blank for each customer. */
export function planMessage(company: string, cadence: PlanCadence | null): string {
  return cadence
    ? `Hi {first name}, this is ${company}. Thank you for having us. If you'd like your place kept up without having to think about it, we can come back ${EVERY[cadence]}. Reply here and we'll find a day that works for you.`
    : `Hi {first name}, this is ${company}. It's been a while since your last visit. If you'd like us back, reply here and we'll find a time that works for you.`;
}

export function draftPlan(input: { company: string; cadence: PlanCadence | null; lapseDays: number | null; channels: string[]; eligible: number; inputsKey: string; now: number; before?: FollowUpPlan }): FollowUpPlan {
  return {
    cadence: input.cadence,
    lapseDays: Math.min(RETURN_OFFER_LIMITS.maxAfter, Math.max(RETURN_OFFER_LIMITS.minAfter, input.lapseDays ?? PLAN_LAPSE_DAYS)),
    followUpDays: PLAN_FOLLOW_UP_DAYS,
    channels: input.channels.filter((value) => value in CHANNEL_WORDS),
    message: planMessage(input.company, input.cadence),
    eligible: input.eligible,
    inputsKey: input.inputsKey,
    revision: (input.before?.revision ?? 0) + 1,
    createdAt: input.before?.createdAt ?? input.now,
    updatedAt: input.now,
  };
}

/** Checks what the Owner typed. Returns the words they read, or null. */
export function planProblem(input: { lapseDays: number; followUpDays: number; message: string; channels: string[] }): string | null {
  const L = RETURN_OFFER_LIMITS;
  if (!Number.isInteger(input.lapseDays) || input.lapseDays < L.minAfter || input.lapseDays > L.maxAfter) return `Time since the last visit: from ${L.minAfter} to ${L.maxAfter} days, in whole days.`;
  if (!Number.isInteger(input.followUpDays) || input.followUpDays < L.minFollowUp || input.followUpDays > L.maxFollowUp) return `The follow-up: from ${L.minFollowUp} to ${L.maxFollowUp} days after the first message.`;
  const message = input.message.trim();
  if (message.length < 20) return "Write the message you'd want a past customer to read.";
  if (message.length > PLAN_MESSAGE_MAX) return `Keep the message under ${PLAN_MESSAGE_MAX} characters.`;
  if (NEVER_OFFERED.test(message)) return "Leave out prices, discounts and anything free. Offers follow the prices you approve in Sales.";
  if (input.channels.some((value) => !(value in CHANNEL_WORDS))) return "Choose from the channels listed.";
  return null;
}
