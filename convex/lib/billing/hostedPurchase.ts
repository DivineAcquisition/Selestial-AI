/**
 * A hosted purchase's record (billingIntents.hosted), read the same way everywhere: whether its page is still offered,
 * and whether one is already on its way for the company. The rules about pages themselves are in hosted.ts.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { AutumnEnv } from "./autumn";
import { HOSTED_OPEN_MS, HOSTED_TTL_MS } from "./hosted";

type Intent = Doc<"billingIntents">;

export const PAGE_EXPIRED_WORDS = "The secure payment page closed before a payment was made. Nothing was charged. Start again whenever you're ready.";
export const PAGE_TIMED_OUT_WORDS = "This checkout is no longer open, and billing shows no payment for it. If you did pay, don't pay again: it will show here once billing confirms it.";
export const STARTED_OVER_WORDS = "You started over, and billing shows no payment for this checkout.";
export const PAGE_LOST_WORDS = "The secure payment page couldn't be opened, so you were never asked to pay. Nothing was charged. Start again.";
export const PAGE_REFUSED_WORDS = "The payment page billing sent back isn't one we recognise, so we didn't open it. Nothing was charged. Please contact support@selestial.io.";
export const PAGE_UNAVAILABLE_WORDS = "The secure payment page isn't available right now, so this would be paid here with your payment method on file. Nothing is charged until you choose to pay.";

/** Whether the purchase's page may be handed to its Owner now. */
export function pageOffered(row: Pick<Intent, "hosted" | "stage" | "url">, now: number): boolean {
  const hosted = row.hosted;
  return !!hosted?.openedAt && !!row.url && row.stage === "payment_needed" && hosted.closedAt === undefined && hosted.completedAt === undefined && now < closesAt(row);
}

/** When Selestial stops offering the page: the same moment Stripe was asked to close it. */
export function closesAt(row: Pick<Intent, "hosted">): number {
  return (row.hosted?.sentAt ?? row.hosted?.openedAt ?? 0) + HOSTED_TTL_MS;
}

/**
 * The hosted purchase of this kind that is on its way for the company: confirmed, and neither finished nor closed. A new
 * click, a second tab or a plan picked elsewhere gets it back, so two payable pages are never open side by side. It is
 * looked for whatever the flag says now: turning hosted checkout off must not start a second purchase beside an open one.
 */
export async function hostedOnItsWay(ctx: QueryCtx | MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; kind: Intent["kind"]; now: number; except?: Id<"billingIntents"> }): Promise<Intent | null> {
  const rows = await ctx.db
    .query("billingIntents")
    .withIndex("by_company_created", (q) => q.eq("companyId", input.companyId).gt("createdAt", input.now - HOSTED_OPEN_MS))
    .order("desc")
    .take(40);
  return rows.find((row) => row.env === input.env && row.kind === input.kind && row._id !== input.except && row.hosted !== undefined && row.fulfilledAt === undefined && row.hosted.closedAt === undefined && (row.stage === "submitting" || row.stage === "card_needed" || row.stage === "checking_card" || row.stage === "payment_needed")) ?? null;
}
