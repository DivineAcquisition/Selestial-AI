/**
 * The booking funnel, from what actually happened. One row per event; no names, emails, phones,
 * addresses or answers, only the step, the experience, the version, the campaign and an amount. Test
 * sessions are marked so they never count as live.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

export const FUNNEL_EVENTS = [
  "booking_started",
  "step_completed",
  /** An offer was chosen: `detail` is which kind, never which words. */
  "offer_selected",
  "quote_calculated",
  "schedule_selected",
  /** A crew's time was really kept, apart from a preferred one. */
  "time_held",
  "agreement_completed",
  "payment_started",
  "payment_verified",
  "booking_confirmed",
  /** Two visits bought at once, and a plan started, beside the purchase they belong to. */
  "bundle_confirmed",
  "plan_activated",
  "request_sent",
  "waitlist_joined",
  "needs_attention",
  "recovery_offered",
  "recovery_completed",
] as const;
export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

/** Counted once for a booking, however often it happens in it. */
const ONCE: ReadonlySet<FunnelEvent> = new Set(["step_completed", "booking_started", "payment_verified", "booking_confirmed", "bundle_confirmed", "plan_activated", "time_held", "request_sent"]);

export const OFFER_KINDS = ["service", "two_visits", "plan_visits", "plan_month"] as const;
/** Which kind of offer a price is for. */
export const offerKind = (quote: { pair?: unknown; plan?: { kind: string } } | null | undefined): (typeof OFFER_KINDS)[number] => (quote?.pair ? "two_visits" : quote?.plan ? (quote.plan.kind === "monthly" ? "plan_month" : "plan_visits") : "service");

export async function funnel(ctx: MutationCtx, session: Doc<"bookingSessions">, type: FunnelEvent, extra: { step?: string; amountCents?: number; detail?: string; visits?: number } = {}): Promise<void> {
  // A step counts once per session, so going back and forth doesn't inflate it.
  if (ONCE.has(type)) {
    const rows = await ctx.db
      .query("bookingEvents")
      .withIndex("by_company_session", (q) => q.eq("companyId", session.companyId).eq("sessionId", session._id))
      .take(200);
    if (rows.some((r) => r.type === type && (r.step ?? null) === (extra.step ?? null))) return;
  }
  await ctx.db.insert("bookingEvents", {
    companyId: session.companyId,
    experienceId: session.experienceId,
    sessionId: session._id,
    version: session.version,
    type,
    ...(extra.step ? { step: extra.step } : {}),
    test: session.test,
    ...(session.attribution.source ? { source: session.attribution.source.slice(0, 60) } : {}),
    ...(session.attribution.campaign ? { campaign: session.attribution.campaign.slice(0, 80) } : {}),
    ...(extra.amountCents !== undefined ? { amountCents: extra.amountCents } : {}),
    ...(extra.detail ? { detail: extra.detail } : {}),
    ...(extra.visits !== undefined ? { visits: extra.visits } : {}),
    at: Date.now(),
  });
}
