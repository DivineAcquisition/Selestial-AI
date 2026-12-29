/**
 * The Residential playbook: a set of rules an Owner can lay over their own for visits at homes. `forVisit` answers with
 * the company as that visit sees it, so every path that reads Dispatch's rules for a visit (offers, reminders, the
 * arrival steps, photos, links) reads the same ones. Nothing here is saved over the company's own rules, and offices,
 * commercial sites and short-term rentals never see it.
 *
 * The preset follows operating practices a residential cleaning company described. They are a starting point to edit, and
 * none of it is on until an Owner applies it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { segmentOfKind } from "../properties/requirements";
import { dispatchPolicy, POLICY_DEFAULTS, type DispatchPolicy } from "./policy";
import { dispatchSettings } from "./settings";

export type Playbook = NonNullable<Doc<"companies">["residentialPlaybook"]>;
export type PlaybookRules = Pick<Playbook, "settings" | "policy">;
/** The message steps an Owner can switch on and off. */
export type PlaybookStep = keyof NonNullable<Playbook["since"]>;

/** The preset. Photos are left alone on purpose: asking for them is the Owner's decision, never a default. */
export const RESIDENTIAL_PRESET: PlaybookRules = {
  settings: { offerWindowMinutes: 15, travelBufferMinutes: 60 },
  policy: {
    backupOfferWindowMinutes: 10,
    reminderEnabled: true,
    reconfirmLeadMinutes: 24 * 60,
    reminderLeadMinutes: 120,
    departureLeadMinutes: 30,
    departureFlagMinutes: 15,
    contactAfterMinutes: 10,
    alertAfterMinutes: 15,
    noShowAfterMinutes: 30,
    skipElapsed: true,
    ranking: "weighted",
    weights: POLICY_DEFAULTS.weights,
    driveTime: true,
  },
};

/** The rules this playbook may set. Pay, access and how many are asked at once stay the company's own. */
export const PLAYBOOK_KEYS = ["backupOfferWindowMinutes", "reminderEnabled", "reconfirmLeadMinutes", "reminderLeadMinutes", "departureLeadMinutes", "departureFlagMinutes", "contactAfterMinutes", "alertAfterMinutes", "noShowAfterMinutes", "skipElapsed", "beforePhotosRequired", "afterPhotosRequired", "sendBeforePhotoLink", "sendAfterPhotoLink", "photosPerCleaner", "texts", "ranking", "weights", "driveTime"] as const satisfies readonly (keyof DispatchPolicy)[];

/** Which message steps these rules send. The reminder is on unless it was switched off. */
export function stepsOn(policy: Partial<DispatchPolicy>): Record<PlaybookStep, boolean> {
  return { reconfirm: (policy.reconfirmLeadMinutes ?? 0) > 0, reminder: policy.reminderEnabled !== false, departure: (policy.departureLeadMinutes ?? 0) > 0 };
}

/**
 * Whether a step's time had already passed for this cleaner before it could apply to them: they took the visit later
 * than that, and were just told all of it, or the Owner switched the step on later than that. Either way it is skipped,
 * so nobody gets a backlog. Without a playbook only what was sent before is sent.
 */
export function elapsed(company: Pick<Doc<"companies">, "residentialPlaybook" | "dispatchPolicy">, assignment: Pick<Doc<"assignments">, "respondedAt" | "offeredAt">, step: PlaybookStep | null, dueAt: number): boolean {
  if (!dispatchPolicy(company).skipElapsed) return false;
  return (assignment.respondedAt ?? assignment.offeredAt) > dueAt || (step !== null && (company.residentialPlaybook?.since?.[step] ?? 0) > dueAt);
}

/** Whether these rules put cleaners in order by their own records, so every page that shows those records can say it. */
export function weighsRecords(company: Doc<"companies">): boolean {
  const playbook = company.residentialPlaybook;
  const policy = dispatchPolicy(playbook?.on ? withPlaybook(company, playbook) : company);
  return policy.ranking === "weighted" && policy.weights.reliability > 0;
}

type Db = Pick<QueryCtx | MutationCtx, "db">;

export async function isResidential(ctx: Db, propertyId: Id<"properties">): Promise<boolean> {
  const property = await ctx.db.get(propertyId);
  return property !== null && segmentOfKind(property.kind) === "residential";
}

/** The company with the playbook's rules laid over its own. Only for reading rules: never written back. */
export function withPlaybook(company: Doc<"companies">, rules: PlaybookRules): Doc<"companies"> {
  return { ...company, dispatch: { ...dispatchSettings(company), ...rules.settings }, dispatchPolicy: { ...company.dispatchPolicy, ...rules.policy } };
}

/** Whether the playbook is on and this visit is at a home. */
export async function onPlaybook(ctx: Db, companyId: Id<"companies">, job: Pick<Doc<"jobs">, "propertyId">): Promise<boolean> {
  const company = await ctx.db.get(companyId);
  return company?.residentialPlaybook?.on === true && (await isResidential(ctx, job.propertyId));
}

/** The company's rules for one visit. The same company when it has no playbook, or the visit is not at a home. */
export async function forVisit(ctx: Db, company: Doc<"companies">, job: Pick<Doc<"jobs">, "propertyId">): Promise<Doc<"companies">> {
  const playbook = company.residentialPlaybook;
  return playbook?.on && (await isResidential(ctx, job.propertyId)) ? withPlaybook(company, playbook) : company;
}
