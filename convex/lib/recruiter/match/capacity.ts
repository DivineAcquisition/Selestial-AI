/**
 * The openings a role has left, counted from its offers each time it is asked. There is no counter to fall out of step:
 * an opening is taken by an offer that can still be accepted, or by one that was, and stops being taken when neither is
 * true any more. A person's offers and the hiring path's are the same offers, so they share the same openings.
 *
 * Read inside the change that takes an opening, so two people can never be given the last one: whichever change lands
 * second is run again against what the first one wrote.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";

type Ctx = QueryCtx | MutationCtx;

/** An offer whose link can still be used to accept it. Past its date it can't be, whether or not anyone has tidied it up. */
export const isStanding = (offer: Pick<Doc<"hiringOffers">, "status" | "expiresAt">, now: number) => offer.status === "sent" && (offer.expiresAt === undefined || now < offer.expiresAt);

export type Openings = { openings: number; hired: number; offered: number; left: number; byPolicy: number };

const CANCELLED = 1_000;
/**
 * Whether someone accepted and then withdrew before starting: their onboarding was cancelled and the place is free again.
 * Asked by what was cancelled, not hire by hire: a new hire's onboarding changes with each of their first steps, and this is
 * read inside every offer, so reading theirs made each offer under way start again whenever anyone hired signed or answered.
 */
async function cancelledStarts(ctx: Ctx, companyId: Id<"companies">): Promise<(applicationId: Id<"applications">) => boolean | Promise<boolean>> {
  const rows = await ctx.db.query("onboardingHandoffs").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "cancelled")).order("desc").take(CANCELLED);
  const gone = new Set(rows.map((row) => row.applicationId));
  if (rows.length < CANCELLED) return (applicationId) => gone.has(applicationId);
  // More than this many over the years: the ones it didn't reach are asked for by name, so the count is still exact.
  return async (applicationId) => gone.has(applicationId) || (await ctx.db.query("onboardingHandoffs").withIndex("by_company_application", (q) => q.eq("companyId", companyId).eq("applicationId", applicationId)).first())?.status === "cancelled";
}

/** `except`: an application whose own offer is left out, for asking whether it could take the place it holds. */
export async function openingsOf(ctx: Ctx, need: Pick<Doc<"hiringNeeds">, "_id" | "companyId" | "openings">, now: number, except?: Id<"applications">): Promise<Openings> {
  const read = (status: "sent" | "accepted") =>
    ctx.db
      .query("hiringOffers")
      .withIndex("by_company_need_status", (q) => q.eq("companyId", need.companyId).eq("needId", need._id).eq("status", status))
      .take(1_000);
  const sent = (await read("sent")).filter((offer) => isStanding(offer, now) && offer.applicationId !== except);
  let hired = 0;
  let byPolicy = sent.filter((offer) => offer.policy).length;
  const accepted = (await read("accepted")).filter((offer) => offer.applicationId !== except);
  const cancelled = accepted.length ? await cancelledStarts(ctx, need.companyId) : null;
  for (const offer of accepted) {
    if (await cancelled!(offer.applicationId)) continue;
    hired += 1;
    if (offer.policy) byPolicy += 1;
  }
  return { openings: need.openings, hired, offered: sent.length, left: Math.max(0, need.openings - hired - sent.length), byPolicy };
}
