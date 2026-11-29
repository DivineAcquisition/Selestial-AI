/**
 * A company's acquisition journey (acquisitionJourneys): written when its Owner creates it, refreshed when the
 * Owner opens a checkout. Everything coming from a browser is untrusted and checked here.
 *
 * Kept apart from the event log on purpose: this file never records events, so convex/lib/events.ts can call it
 * (Recruiter activation) without a loop.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { checkAttribution, isCampaign, type Attribution, type Touch } from "../attribution/model";
import { verifiedPlan } from "../billing/access";
import { cleanUserAgent, fbcFromClick, validFbc, validFbp } from "../meta/capi";
import { touchValidator } from "./schema";

/** What a browser in the workspace may pass at sign-up or checkout (src/lib/attribution/browser.ts journeyContext). */
export const journeyArg = v.object({
  first: v.optional(touchValidator),
  last: v.optional(touchValidator),
  consent: v.optional(v.object({ ads: v.boolean(), at: v.number() })),
  fbp: v.optional(v.string()),
  fbc: v.optional(v.string()),
  userAgent: v.optional(v.string()),
});
export type JourneyArg = typeof journeyArg.type;

export async function journeyOf(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"acquisitionJourneys"> | null> {
  return ctx.db
    .query("acquisitionJourneys")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
}

/** The checked facts from a browser's journey context. Nothing unchecked survives. */
export function checkedJourney(input: JourneyArg | undefined, now: number): { attribution: Attribution | null; adsAllowed: boolean; consentAt: number | undefined; fbp: string | null; fbc: string | null; userAgent: string | null } {
  if (!input) return { attribution: null, adsAllowed: false, consentAt: undefined, fbp: null, fbc: null, userAgent: null };
  const attribution = checkAttribution({ v: 1, first: input.first, last: input.last, consent: input.consent }, now);
  const adsAllowed = attribution?.consent?.ads === true;
  const clickTouch = [attribution?.last, attribution?.first].find((touch) => touch?.fbclid);
  return {
    attribution,
    adsAllowed,
    consentAt: attribution?.consent?.at,
    // Meta's ids only under an advertising choice. fbc comes from Meta's own cookie, or from a real ad click id.
    fbp: adsAllowed ? validFbp(input.fbp) : null,
    fbc: adsAllowed ? (validFbc(input.fbc) ?? (clickTouch?.fbclid ? fbcFromClick(clickTouch.fbclid, clickTouch.at) : null)) : null,
    userAgent: cleanUserAgent(input.userAgent),
  };
}

const sameTouch = (a: Touch | undefined, b: Touch | undefined) => Boolean(a && b && a.at === b.at && a.source === b.source && a.campaign === b.campaign);

/**
 * Writes or refreshes the journey. The first campaign visit is never replaced; the latest only by a newer
 * campaign visit. A later "no" to advertising clears Meta's ids; a later "yes" doesn't revive old ones.
 */
export async function upsertJourney(ctx: MutationCtx, companyId: Id<"companies">, input: JourneyArg | undefined, extra: { ownerMemberId?: Id<"members">; registeredAt?: number } = {}): Promise<Doc<"acquisitionJourneys">> {
  const now = Date.now();
  const facts = checkedJourney(input, now);
  const existing = await journeyOf(ctx, companyId);
  const first = existing?.first ?? (isCampaign(facts.attribution?.first) ? facts.attribution!.first : undefined);
  const incoming = facts.attribution?.last;
  const last = incoming && isCampaign(incoming) && (!existing?.last || incoming.at > existing.last.at) ? incoming : existing?.last;
  // Only a choice made after the one already kept can change it.
  const consentNewer = facts.consentAt !== undefined && (existing?.consentAt === undefined || facts.consentAt >= existing.consentAt);
  const adsAllowed = consentNewer ? facts.adsAllowed : (existing?.adsAllowed ?? false);
  const fields = {
    ...(first ? { first } : {}),
    ...(last ? { last } : {}),
    adsAllowed,
    ...(consentNewer ? { consentAt: facts.consentAt } : {}),
    fbp: adsAllowed ? (facts.fbp ?? existing?.fbp) : undefined,
    fbc: adsAllowed ? (facts.fbc ?? existing?.fbc) : undefined,
    userAgent: facts.userAgent ?? existing?.userAgent,
    ...extra,
    updatedAt: now,
  };
  if (!adsAllowed) {
    // A "no" never keeps an ad click id, in either touch.
    if (fields.first?.fbclid) fields.first = { ...fields.first, fbclid: undefined };
    if (fields.last?.fbclid) fields.last = { ...fields.last, fbclid: undefined };
  }
  if (existing) {
    if (sameTouch(existing.last, fields.last) && existing.adsAllowed === adsAllowed && existing.fbp === fields.fbp && existing.fbc === fields.fbc && !extra.ownerMemberId) return existing;
    await ctx.db.patch(existing._id, fields);
    return (await ctx.db.get(existing._id))!;
  }
  const id = await ctx.db.insert("acquisitionJourneys", { companyId, ...fields });
  return (await ctx.db.get(id))!;
}

/**
 * Recruiter activation: the first time a company whose plan includes Recruiter has a hiring role open for
 * applications (an applicant can actually apply). Internal only; never sent to Meta. Called from the event
 * log when a role's public application turns on.
 */
export async function noteRecruiterActivated(ctx: MutationCtx, companyId: Id<"companies">): Promise<boolean> {
  const company = await ctx.db.get(companyId);
  if (!company || !verifiedPlan(company)) return false;
  const existing = await journeyOf(ctx, companyId);
  if (existing?.recruiterActivatedAt !== undefined) return false;
  const now = Date.now();
  if (existing) await ctx.db.patch(existing._id, { recruiterActivatedAt: now, updatedAt: now });
  else await ctx.db.insert("acquisitionJourneys", { companyId, adsAllowed: false, recruiterActivatedAt: now, updatedAt: now });
  return true;
}
