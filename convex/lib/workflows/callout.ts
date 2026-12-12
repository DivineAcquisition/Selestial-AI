/**
 * "Cover a cleaner callout" (docs/workflows/03-callout-cover.md): the first Selestial workflow. It is not a second
 * engine. Its settings compile into what Dispatch already reads: the backup offer window (dispatchPolicy) and the
 * owner's callout rule (companies.coverRule). Dispatch's cover sequence stays the one owner of every offer.
 *
 * Pure: the same functions validate a draft, describe a change, run the Test run and publish.
 */
import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import { checkedCoverRule, COVER_RULE_LIMITS, type CoverRule } from "../dispatch/coverRule";
import { dispatchPolicy, POLICY_LIMITS } from "../dispatch/policy";
import { userError } from "../errors";

export const CALLOUT = "dispatch.callout_cover";

/** What an owner edits. Null means "no limit" for the window and the asks. */
export type CalloutSettings = {
  /** Minutes each cleaner has to answer a cover offer (dispatchPolicy.backupOfferWindowMinutes). */
  offerMinutes: number;
  /** The cover steps run for a drop-out this many hours or less before the visit; earlier, the visit is offered like any open visit. */
  withinHours: number | null;
  /** Different cleaners asked before the owner is alerted. */
  maxAttempts: number | null;
  /** Care prepares an update for the customer once cover is confirmed, for a person to review. */
  careUpdate: boolean;
};

export const calloutSettingsValidator = v.object({
  offerMinutes: v.number(),
  withinHours: v.union(v.number(), v.null()),
  maxAttempts: v.union(v.number(), v.null()),
  careUpdate: v.boolean(),
});

export const CALLOUT_LIMITS = {
  offerMinutes: { min: POLICY_LIMITS.backupOfferWindowMinutes.min, max: POLICY_LIMITS.backupOfferWindowMinutes.max },
  withinHours: { min: COVER_RULE_LIMITS.withinHours.min, max: COVER_RULE_LIMITS.withinHours.max },
  maxAttempts: { min: COVER_RULE_LIMITS.maxAttempts.min, max: COVER_RULE_LIMITS.maxAttempts.max },
} as const;

/** Selestial's starting point: exactly how Dispatch covers a lost place with no rule of the owner's. */
export const CALLOUT_STANDARD: CalloutSettings = { offerMinutes: 20, withinHours: null, maxAttempts: null, careUpdate: false };

/** What is live for this company now: read from the settings Dispatch uses, so it can never drift from them. */
export function liveCallout(company: Pick<Doc<"companies">, "dispatchPolicy" | "coverRule">): { settings: CalloutSettings; revision: number } {
  const rule = company.coverRule;
  return {
    settings: {
      offerMinutes: dispatchPolicy(company).backupOfferWindowMinutes,
      withinHours: rule?.withinHours ?? null,
      maxAttempts: rule?.maxAttempts ?? null,
      careUpdate: rule?.careUpdate === true,
    },
    revision: rule?.revision ?? 0,
  };
}

/** Checks a draft. Throws the words a person reads. */
export function checkedCallout(input: CalloutSettings): CalloutSettings {
  const { min, max } = CALLOUT_LIMITS.offerMinutes;
  if (!Number.isInteger(input.offerMinutes) || input.offerMinutes < min || input.offerMinutes > max) {
    throw userError(`The time each cleaner has to answer must be a whole number of minutes from ${min} to ${max}.`);
  }
  const rule = checkedCoverRule(toRule(input));
  return { offerMinutes: input.offerMinutes, withinHours: rule.withinHours ?? null, maxAttempts: rule.maxAttempts ?? null, careUpdate: rule.careUpdate === true };
}

/** The part of the settings that becomes the owner's callout rule. */
export function toRule(settings: CalloutSettings): CoverRule {
  return {
    ...(settings.withinHours !== null ? { withinHours: settings.withinHours } : {}),
    ...(settings.maxAttempts !== null ? { maxAttempts: settings.maxAttempts } : {}),
    ...(settings.careUpdate ? { careUpdate: true } : {}),
  };
}

/** One string per distinct setting, so a test run and a publish can be bound to exactly what was reviewed. */
export function fingerprint(settings: CalloutSettings): string {
  return `callout:v1|offer=${settings.offerMinutes}|within=${settings.withinHours ?? "any"}|asks=${settings.maxAttempts ?? "any"}|care=${settings.careUpdate ? 1 : 0}`;
}

export type CalloutField = keyof CalloutSettings;

/** The steps on the map each setting changes, so a change is highlighted where it acts. */
export const FIELD_STEPS: Record<CalloutField, string[]> = {
  offerMinutes: ["offer"],
  withinHours: ["lost", "regular"],
  maxAttempts: ["wait", "you"],
  careUpdate: ["care"],
};

export const FIELD_LABELS: Record<CalloutField, string> = {
  offerMinutes: "Time each cleaner has to answer",
  withinHours: "Which drop-outs get these steps",
  maxAttempts: "Cleaners asked before you're alerted",
  careUpdate: "Customer update once covered",
};

export function fieldWords(field: CalloutField, settings: CalloutSettings): string {
  switch (field) {
    case "offerMinutes":
      return `${settings.offerMinutes} minutes`;
    case "withinHours":
      return settings.withinHours === null ? "Any drop-out" : `Within ${settings.withinHours} ${settings.withinHours === 1 ? "hour" : "hours"} of the visit`;
    case "maxAttempts":
      return settings.maxAttempts === null ? "Everyone eligible" : `${settings.maxAttempts} ${settings.maxAttempts === 1 ? "cleaner" : "cleaners"}`;
    case "careUpdate":
      return settings.careUpdate ? "Care drafts it for your review" : "None";
  }
}

export type CalloutChange = { field: CalloutField; label: string; before: string; after: string; steps: string[] };

/** What a draft changes, setting by setting, in the order the owner reads them. Unchanged settings are left out. */
export function calloutChanges(before: CalloutSettings, after: CalloutSettings): CalloutChange[] {
  const out: CalloutChange[] = [];
  for (const field of ["withinHours", "offerMinutes", "maxAttempts", "careUpdate"] as const) {
    if (before[field] === after[field]) continue;
    out.push({ field, label: FIELD_LABELS[field], before: fieldWords(field, before), after: fieldWords(field, after), steps: FIELD_STEPS[field] });
  }
  return out;
}

/**
 * What the owner should know before publishing, in their words. These never block publishing: each one says how
 * the published rule will behave given the company's other settings, so nothing about it is a surprise later.
 */
export function calloutNotes(settings: CalloutSettings, facts: { coverLevel: string; careAvailable: boolean }): string[] {
  const notes: string[] = [];
  if (facts.coverLevel === "off") notes.push("Dispatch isn't allowed to find cover (Permissions › Find cover for a visit is Off), so a lost place comes straight to you and none of these steps run.");
  if (facts.coverLevel === "propose") notes.push("Dispatch asks you before each cover offer (Permissions › Find cover for a visit is Ask first), so each offer waits for your approval and the clock starts when you approve.");
  if (settings.careUpdate && !facts.careAvailable) notes.push("Care isn't on your plan, so the customer update arrives as a draft in your Inbox for you to send yourself.");
  return notes;
}
