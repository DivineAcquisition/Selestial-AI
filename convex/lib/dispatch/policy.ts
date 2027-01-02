/**
 * The rest of how Dispatch works for a company: messaging, the day of service and recovery. These are
 * the Owner's values. The defaults are Selestial's starting point, not any one company's policy.
 *
 * Everything added with the Residential playbook (residential.ts) is off by default, so a company that never applies
 * it sends exactly what it sent before.
 */
import type { Doc } from "../../_generated/dataModel";
import { userError } from "../errors";
import type { CrewPay } from "./pay";
import { checkedText } from "./texts";

export type DispatchPolicy = {
  broadcastEnabled: boolean;
  broadcastSize: number;
  backupOfferWindowMinutes: number;
  reminderLeadMinutes: number;
  contactAfterMinutes: number;
  alertAfterMinutes: number;
  noShowAfterMinutes: number;
  jobAccessGraceHours: number;
  beforePhotosRequired: number;
  afterPhotosRequired: number;
  sendBeforePhotoLink: boolean;
  /** How a cleaner on a share is paid on a job that needs more than one cleaner. */
  crewPayMode: "share_of_whole" | "split_by_crew";
  /** Extra pay for the lead of a crew, as a percentage of what they would otherwise get. */
  leadPremiumPercent: number;
  /** Hours in a week after which a person is told. 0 is off. */
  weeklyHoursMark: number;
  /** Text the reminder at all. On by default: it is the one reminder every company already has. */
  reminderEnabled: boolean;
  /** Ask each cleaner to say they are still coming this long before the start. 0 is off. */
  reconfirmLeadMinutes: number;
  /** Ask each cleaner whether they are on their way this long before the start. 0 is off. */
  departureLeadMinutes: number;
  /** With no word by this long before the start, say so to the office. Never a text, never a no-show. 0 is off. */
  departureFlagMinutes: number;
  /** A cleaner who takes a visit late gets its confirmation, not the reminders whose time had already passed. */
  skipElapsed: boolean;
  /** Text the after-photos link though none are required. */
  sendAfterPhotoLink: boolean;
  /** Required photos are asked of each cleaner, and checked for each. Otherwise they are the visit's, from anyone on it. */
  photosPerCleaner: boolean;
  /** The Owner's own words for a step. The company's name, the time and the link are always there (texts.ts). */
  texts: Partial<Record<TextKey, string>>;
  /** How cleaners who all qualify are ordered: who knows the customer, then the lighter day; or the weights below. */
  ranking: "familiar" | "weighted";
  weights: Weights;
  /** Add the estimated drive between two properties to the time kept between jobs, where both are on the map. */
  driveTime: boolean;
};

export const TEXT_KEYS = ["reconfirm", "reminder", "departure", "checkInNudge"] as const;
export type TextKey = (typeof TEXT_KEYS)[number];
export const WEIGHT_KEYS = ["proximity", "rating", "workload", "reliability"] as const;
export type Weights = Record<(typeof WEIGHT_KEYS)[number], number>;

export const POLICY_DEFAULTS: DispatchPolicy = {
  broadcastEnabled: false,
  broadcastSize: 3,
  backupOfferWindowMinutes: 20,
  reminderLeadMinutes: 120,
  contactAfterMinutes: 10,
  alertAfterMinutes: 20,
  noShowAfterMinutes: 40,
  jobAccessGraceHours: 24,
  beforePhotosRequired: 0,
  afterPhotosRequired: 0,
  sendBeforePhotoLink: false,
  crewPayMode: "share_of_whole",
  leadPremiumPercent: 0,
  weeklyHoursMark: 40,
  reminderEnabled: true,
  reconfirmLeadMinutes: 0,
  departureLeadMinutes: 0,
  departureFlagMinutes: 0,
  skipElapsed: false,
  sendAfterPhotoLink: false,
  photosPerCleaner: false,
  texts: {},
  ranking: "familiar",
  weights: { proximity: 30, rating: 25, workload: 25, reliability: 20 },
  driveTime: false,
};

type Switch = "broadcastEnabled" | "sendBeforePhotoLink" | "reminderEnabled" | "skipElapsed" | "sendAfterPhotoLink" | "photosPerCleaner" | "driveTime";
const SWITCHES: readonly string[] = ["broadcastEnabled", "sendBeforePhotoLink", "reminderEnabled", "skipElapsed", "sendAfterPhotoLink", "photosPerCleaner", "driveTime"] satisfies Switch[];

export const POLICY_LIMITS: Record<Exclude<keyof DispatchPolicy, Switch | "crewPayMode" | "texts" | "ranking" | "weights">, { min: number; max: number; label: string }> = {
  broadcastSize: { min: 2, max: 10, label: "How many cleaners are asked at once" },
  backupOfferWindowMinutes: { min: 5, max: 240, label: "The time a cleaner has to answer a backup offer" },
  reminderLeadMinutes: { min: 15, max: 48 * 60, label: "How long before the start the reminder goes out" },
  contactAfterMinutes: { min: 0, max: 240, label: "The wait before asking a cleaner who has not checked in" },
  alertAfterMinutes: { min: 0, max: 240, label: "The wait before alerting the operator" },
  noShowAfterMinutes: { min: 5, max: 480, label: "The wait before a no-show can be declared" },
  jobAccessGraceHours: { min: 1, max: 168, label: "How long the job link works after the job ends" },
  beforePhotosRequired: { min: 0, max: 20, label: "Before photos required" },
  afterPhotosRequired: { min: 0, max: 20, label: "After photos required" },
  leadPremiumPercent: { min: 0, max: 100, label: "The lead's extra pay" },
  weeklyHoursMark: { min: 0, max: 168, label: "The weekly hours to warn at" },
  reconfirmLeadMinutes: { min: 0, max: 48 * 60, label: "How long before the start a cleaner is asked to reconfirm" },
  departureLeadMinutes: { min: 0, max: 180, label: "How long before the start a cleaner is asked if they are on their way" },
  departureFlagMinutes: { min: 0, max: 180, label: "How long before the start you are told nobody has said they left" },
};

/** The crew pay rule in the shape the pay calculation takes. */
export function crewPayOf(company: Pick<Doc<"companies">, "dispatchPolicy"> & Partial<Pick<Doc<"companies">, "payTiers">>): CrewPay {
  const policy = dispatchPolicy(company);
  return { mode: policy.crewPayMode, leadPremiumPercent: policy.leadPremiumPercent, tiers: company.payTiers ?? [] };
}

export function dispatchPolicy(company: Pick<Doc<"companies">, "dispatchPolicy">): DispatchPolicy {
  return { ...POLICY_DEFAULTS, ...(company.dispatchPolicy ?? {}) };
}

/** Checks the values the Owner changed and returns them merged over what the company already has. */
export function checkedPolicy(current: Doc<"companies">["dispatchPolicy"], input: Partial<DispatchPolicy>): NonNullable<Doc<"companies">["dispatchPolicy"]> {
  const next: Partial<DispatchPolicy> = { ...(current ?? {}) };
  for (const key of Object.keys(input) as (keyof DispatchPolicy)[]) {
    const value = input[key];
    if (value === undefined) continue;
    if (SWITCHES.includes(key)) {
      next[key as Switch] = value === true;
      continue;
    }
    if (key === "texts") {
      const texts: Partial<Record<TextKey, string>> = {};
      for (const [name, words] of Object.entries(value as Partial<Record<TextKey, string>>) as [TextKey, string][]) if (words?.trim()) texts[name] = checkedText(words);
      next.texts = Object.keys(texts).length ? texts : undefined;
      continue;
    }
    if (key === "ranking") {
      if (value !== "familiar" && value !== "weighted") throw userError("Choose how Dispatch orders the cleaners who qualify.");
      next.ranking = value;
      continue;
    }
    if (key === "weights") {
      const weights = value as Weights;
      if (WEIGHT_KEYS.some((name) => !Number.isInteger(weights[name]) || weights[name] < 0 || weights[name] > 100)) throw userError("Each weight must be a whole number from 0 to 100.");
      if (WEIGHT_KEYS.reduce((sum, name) => sum + weights[name], 0) !== 100) throw userError("The four weights must add up to 100.");
      next.weights = { proximity: weights.proximity, rating: weights.rating, workload: weights.workload, reliability: weights.reliability };
      continue;
    }
    if (key === "crewPayMode") {
      if (value !== "share_of_whole" && value !== "split_by_crew") throw userError("Choose how a crew is paid.");
      next.crewPayMode = value;
      continue;
    }
    const limit = POLICY_LIMITS[key as keyof typeof POLICY_LIMITS];
    if (typeof value !== "number" || !Number.isInteger(value) || value < limit.min || value > limit.max) {
      throw userError(`${limit.label} must be a whole number from ${limit.min} to ${limit.max}.`);
    }
    next[key as keyof typeof POLICY_LIMITS] = value;
  }
  const merged = { ...POLICY_DEFAULTS, ...next };
  if (merged.departureLeadMinutes > 0 && merged.departureFlagMinutes >= merged.departureLeadMinutes) throw userError("Ask a cleaner if they are on their way before you are told that nobody has said so.");
  if (merged.reconfirmLeadMinutes > 0 && merged.reminderEnabled && merged.reconfirmLeadMinutes <= merged.reminderLeadMinutes) throw userError("The day-before question goes out earlier than the reminder.");
  if (merged.departureLeadMinutes > 0 && merged.reminderEnabled && merged.departureLeadMinutes >= merged.reminderLeadMinutes) throw userError("The reminder goes out before a cleaner is asked if they are on their way.");
  if (!(merged.contactAfterMinutes <= merged.alertAfterMinutes && merged.alertAfterMinutes <= merged.noShowAfterMinutes)) {
    throw userError("The steps run in order: ask the cleaner, then alert the operator, then a no-show. Each wait must be at least as long as the one before.");
  }
  return next;
}
