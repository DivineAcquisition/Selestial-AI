/**
 * Reminding someone to finish a booking they left. Whether a person presses the button or the company lets it happen by
 * itself, the same checks decide, so automation can never reach anyone a person couldn't.
 *
 * It is marketing: it needs that person's recorded agreement to marketing email, the company's mailing address and a
 * working way to stop. An online visitor who never became a customer has given no such agreement, and none is invented.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { Actor } from "../events";
import { currentPermission } from "../compliance/permissions";
import { funnel } from "./funnel";
import { messageByKey } from "../messaging/outbox";
import { queueBookingMessage } from "./messages";
import { bookingSettingsOf } from "./settings";
import { unsubscribeLinksConfigured } from "./unsubscribe";

export type Refusal = { why: string; /** Something about this booking or person, not a setting somebody can fix. */ final: boolean };

/** Why a reminder can't be sent for this booking now, or null. */
export async function recoveryRefusal(ctx: MutationCtx, company: Doc<"companies">, session: Doc<"bookingSessions">): Promise<Refusal | null> {
  if (session.test) return { why: "Test bookings never send messages.", final: true };
  if (session.status !== "active") return { why: "This booking is already finished.", final: true };
  if (!session.contact?.email) return { why: "This customer didn't leave an email address.", final: true };
  if (session.recoveryOfferedAt) return { why: "A reminder was already sent for this booking.", final: true };
  const experience = await ctx.db.get(session.experienceId);
  if (!experience || experience.draft.behavior.offerRecovery === false) return { why: "Reminders are turned off for this experience.", final: false };
  // Marketing email carries the company's postal address and a working unsubscribe link.
  if (!(await bookingSettingsOf(ctx, company)).profile.mailingAddress) return { why: "Add the company's mailing address in Booking rules first: reminders are marketing email, which must include it.", final: false };
  if (!unsubscribeLinksConfigured()) return { why: "Unsubscribe links aren't set up on this deployment yet, so reminders can't be sent.", final: false };
  return null;
}

/** The customer record this visitor is, when they already have one. A visitor without one is not made one by leaving. */
export async function knownCustomer(ctx: MutationCtx, session: Doc<"bookingSessions">): Promise<Id<"customers"> | null> {
  if (session.customerId) return session.customerId;
  const rows = await ctx.db
    .query("customers")
    .withIndex("by_company_email", (q) => q.eq("companyId", session.companyId).eq("email", session.contact!.email.trim().toLowerCase()))
    .take(5);
  return rows.find((c) => c.status === "active")?._id ?? null;
}

const recoveryKey = (session: Pick<Doc<"bookingSessions">, "_id">) => `booking:${session._id}:recovery`;

export async function remindToFinish(ctx: MutationCtx, session: Doc<"bookingSessions">, customerId: Id<"customers">, actor: Actor): Promise<Doc<"messages"> | null> {
  if (!session.customerId) await ctx.db.patch(session._id, { customerId });
  // One refused before (no permission yet, say) never went: once that is put right it can be sent, under a key of its own.
  const key = recoveryKey(session);
  const refused = (await messageByKey(ctx, session.companyId, key))?.status === "not_sent";
  const message = await queueBookingMessage(ctx, { sessionId: session._id, purpose: "booking_recovery", dedupeKey: refused ? `${key}:${Date.now()}` : key, actor });
  if (!message || message.status === "not_sent") return message;
  // Counts as a change, so a reminder waiting for quiet hours to end is not dropped by the stale sweep (platform review P2-079).
  await ctx.db.patch(session._id, { recoveryOfferedAt: Date.now(), updatedAt: Date.now() });
  await funnel(ctx, (await ctx.db.get(session._id))!, "recovery_offered");
  return message;
}

const HOUR = 60 * 60_000;

/**
 * One company's unfinished bookings that have been quiet for `minutes`, and no longer than three days. Each is looked at
 * until it is reminded once or can't be. Only someone whose marketing agreement is on record is sent anything.
 */
export async function remindUnfinished(ctx: MutationCtx, company: Doc<"companies">, minutes: number, now: number): Promise<number> {
  const rows = await ctx.db
    .query("bookingSessions")
    .withIndex("by_company_status_updated", (q) => q.eq("companyId", company._id).eq("status", "active").gt("updatedAt", now - 72 * HOUR).lt("updatedAt", now - minutes * 60_000))
    .take(100);
  let sent = 0;
  for (const session of rows) {
    // Money moving, or waiting on the office, is not someone who wandered off.
    if (session.paymentState === "started" || session.paymentState === "processing" || session.paymentState === "succeeded" || session.expiresAt <= now) continue;
    if (await recoveryRefusal(ctx, company, session)) continue;
    const customerId = await knownCustomer(ctx, session);
    if (!customerId) continue;
    const permission = await currentPermission(ctx, company._id, { kind: "customer", id: customerId }, "email", "marketing");
    if (permission?.status !== "granted" || permission.source === "import") continue;
    // Refused once, it isn't tried again by itself every few minutes. A person can, once what was in the way is put right.
    if (await messageByKey(ctx, company._id, recoveryKey(session))) continue;
    // They finished, or started again and finished, under another session since.
    const later = await ctx.db
      .query("bookingSessions")
      .withIndex("by_company_created", (q) => q.eq("companyId", company._id).gt("createdAt", session.createdAt))
      .take(200);
    if (later.some((other) => other._id !== session._id && other.contact?.email.trim().toLowerCase() === session.contact!.email.trim().toLowerCase() && (other.status === "confirmed" || other.status === "requested" || other.recoveryOfferedAt))) continue;
    await remindToFinish(ctx, session, customerId, { kind: "system" });
    sent += 1;
  }
  return sent;
}
