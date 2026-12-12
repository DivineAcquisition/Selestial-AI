/**
 * Meta's "Schedule" for a demo booking: a confirmed sales appointment, counted once per booking chain, sent from the
 * server as well as the browser (docs/marketing/meta-conversions.md, "Schedule").
 *
 *   Confirmed       only a booking the calendar's own webhook accepted (Cal.com, iClosed, GoHighLevel). A calendar
 *                   click, a pending row the browser announced, or a booking waiting for the host's approval
 *                   ("requested") is never one.
 *   Once            the event id is schedule_<ref of the chain's FIRST booking>, the same id the confirmation page's
 *                   Pixel uses. A repeat webhook delivery, a refresh, another tab, or a reschedule (a new booking
 *                   that points back at the first) all land on the same id, so Meta and the outbox keep one.
 *   Consent         the advertising choice comes from the confirmation page's own request (the visitor's choice on
 *                   that host, or the one carried in the selestial_attr cookie from the ad's landing page). Without
 *                   a "yes" no outbox row is made at all. A "yes" given later on the same page queues it then.
 *   Either order    the webhook and the confirmation page can arrive in any order: whichever comes second queues it,
 *                   so a visitor who closes the page right after the redirect still counts once the webhook lands.
 *   Cancelled       a booking cancelled before the event went out is withdrawn at the moment of sending
 *                   (convex/metaConversions.ts). One already accepted by Meta can't be recalled; Selestial Growth
 *                   keeps the cancellation.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { mayRecordMetaEvent } from "../acquisition/metaGate";
import { queueMetaEvent } from "../../metaConversions";
import { chainConsent, chainTo, currentOf, firstVerifiedAt, providerOf, scheduleEventId } from "./chain";

export { conversionRef, scheduleEventId } from "./chain";

export type ScheduleOutcome = "queued" | "exists" | "not_confirmed" | "no_consent" | "not_recorded";

/**
 * Queues the server copy of "Schedule" for the chain `row` belongs to, when the booking is confirmed and the
 * visitor allowed advertising. Safe to call on every webhook delivery and every confirmation-page write.
 */
export async function queueBookingSchedule(ctx: MutationCtx, row: Doc<"demoBookings">): Promise<ScheduleOutcome> {
  if (!mayRecordMetaEvent()) return "not_recorded";
  const current = await currentOf(ctx, row);
  if (current.status !== "accepted" || current.verifiedAt === undefined) return "not_confirmed";
  const chain = await chainTo(ctx, current);
  const consent = chainConsent(chain);
  if (!consent?.adsAllowed) return "no_consent";
  const root = chain[0];
  const result = await queueMetaEvent(ctx, {
    eventName: "Schedule",
    eventId: scheduleEventId(root.uid),
    demoBookingId: root._id,
    details: { provider: providerOf(current) },
    adsAllowed: true,
    occurredAt: firstVerifiedAt(chain) ?? current.verifiedAt,
    sourcePath: "/demo/confirmed",
  });
  return result.created ? "queued" : "exists";
}
