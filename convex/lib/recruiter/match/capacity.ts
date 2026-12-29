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
  for (const offer of await read("accepted")) {
    if (offer.applicationId === except) continue;
    // Accepted, then withdrawn before starting: their onboarding was cancelled and the place is free again.
    const handoff = await ctx.db.query("onboardingHandoffs").withIndex("by_company_application", (q) => q.eq("companyId", need.companyId).eq("applicationId", offer.applicationId)).first();
    if (handoff?.status === "cancelled") continue;
    hired += 1;
    if (offer.policy) byPolicy += 1;
  }
  return { openings: need.openings, hired, offered: sent.length, left: Math.max(0, need.openings - hired - sent.length), byPolicy };
}
