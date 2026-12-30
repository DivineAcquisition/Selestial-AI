/**
 * The booking work that runs on its own: finishing a paid booking, letting holds go when they end, and
 * keeping sessions honest when a customer walks away. Each step is idempotent, so the scheduler, a
 * webhook and a sweep can all ask for the same thing and it happens once.
 */
import { noticesReleased } from "./lib/notices/settings";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { releaseHolds } from "./lib/booking/capacity";
import { closeUnpaidCheckout } from "./lib/booking/checkout";
import { commitBooking, needsAttention, tellBooked as tellEverybodyBooked } from "./lib/booking/handoff";
import { releaseCredit } from "./lib/booking/credit";
import { bookingPaymentChanged } from "./lib/booking/payments";
import { settleReferral } from "./lib/booking/referral";
import { funnel } from "./lib/booking/funnel";
import { customerName, load, recalc } from "./lib/booking/session";
import { liveTaskByKey, openTask, setTaskState } from "./lib/taskState";
import { recordEvent } from "./lib/events";
import { cancelStartedPayments } from "./finance";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** A payment was received (or a booking needs no payment): commit it, or say why not. */
export const finalize = internalMutation({
  args: { sessionId: v.id("bookingSessions") },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    if (!session || session.test || session.jobId) return { outcome: "skipped" as const };
    // Money for a booking that was already closed (sent as a request, or left for a week): a person has to see it.
    if (["requested", "expired", "abandoned"].includes(session.status) && session.paymentState === "succeeded") {
      const company = await ctx.db.get(session.companyId);
      if (!company) return { outcome: "skipped" as const };
      await needsAttention(ctx, session, await load(ctx, session, company), "A payment arrived for a booking that had already been closed. Call the customer to agree a time, or refund them.");
      return { outcome: "needs_attention" as const };
    }
    if (session.status !== "active") return { outcome: "skipped" as const };
    return { outcome: await commitBooking(ctx, args.sessionId) };
  },
});

/** Everybody is told about a booking that was just made (lib/booking/handoff.ts makeVisit). */
export const tellBooked = internalMutation({
  args: { sessionId: v.id("bookingSessions") },
  handler: (ctx, args) => tellEverybodyBooked(ctx, args.sessionId),
});

/** The Owner recorded money for a booking's invoice themselves, or took that record back (finance.recordPayment, voidPayment). */
export const recorded = internalMutation({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    if (payment?.source !== "manual") return;
    await bookingPaymentChanged(ctx, payment);
    const sessionId = (await ctx.db.get(payment.invoiceId))?.bookingSessionId;
    if (sessionId && (await ctx.db.get(sessionId))?.status === "active") await recalc(ctx, sessionId);
  },
});

/**
 * Everything the customer paid was refunded before there was a visit (lib/finance/ledger.ts recompute). The booking is
 * over: it can't be finished or confirmed any more, its time is let go, its invoice asks for nothing, and the office's
 * tasks about it are done. The customer's page says it was refunded instead of asking them to wait. A refund the bank
 * sends back later is Finance's to settle; it doesn't bring the booking back.
 */
export const refunded = internalMutation({
  args: { sessionId: v.id("bookingSessions") },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    if (!session || session.test || session.jobId || session.status === "confirmed" || session.status === "cancelled") return null;
    const invoice = session.invoiceId ? await ctx.db.get(session.invoiceId) : null;
    // Looked at again here: another payment may have arrived, or be on its way.
    if (!invoice || invoice.jobId || invoice.totals.refundedCents <= 0 || invoice.totals.paidCents - invoice.totals.refundedCents > 0 || invoice.totals.processingCents > 0) return null;
    const now = Date.now();
    await releaseHolds(ctx, session.companyId, session._id);
    await releaseCredit(ctx, session.companyId, session._id);
    if (invoice.status !== "void") {
      await cancelStartedPayments(ctx, invoice._id);
      await ctx.db.patch(invoice._id, { status: "void", voided: { at: now, reason: "The payment was refunded before a visit was booked." }, updatedAt: now });
    }
    await ctx.db.patch(session._id, { status: "cancelled", confirmationState: "cancelled", timeToConfirm: undefined, blockers: [], updatedAt: now });
    for (const key of ["booking-time", "booking-recovery", "booking-details"]) {
      const task = await liveTaskByKey(ctx, session.companyId, `${key}:${session._id}`);
      if (task) await setTaskState(ctx, task, "done", { outcome: "The payment was refunded, so there is nothing to book.", closedAt: now }, { kind: "system" });
    }
    await recordEvent(ctx, { companyId: session.companyId, type: "booking.cancelled", actor: { kind: "system" }, subject: { table: "bookingSessions", id: session._id }, data: { refunded: true } });
    return null;
  },
});

/**
 * A customer paid and hasn't added their details half an hour later. Their time is still held; the office is told
 * once, so a paid booking never waits unseen. The task closes itself when the booking is confirmed.
 */
export const paidWithoutDetails = internalMutation({
  args: { sessionId: v.id("bookingSessions") },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    if (!session || session.test || session.status !== "active" || session.paymentState !== "succeeded" || session.answersState === "complete") return;
    const key = `booking-details:${session._id}`;
    if (await liveTaskByKey(ctx, session.companyId, key)) return;
    await openTask(ctx, {
      companyId: session.companyId,
      agent: "sales",
      title: `Paid booking is missing its details: ${customerName(session) || "a customer"}`.slice(0, 200),
      nextAction: "The payment was received, but the customer hasn't added the address or answers the visit needs. Contact them and ask them to finish on their booking page. Their time stays held for a day.",
      dueAt: Date.now() + 4 * 60 * MINUTE,
      completionCondition: "The booking has its details and is confirmed, or the customer is refunded.",
      about: { table: "bookingSessions", id: session._id },
      key,
      actor: { kind: "system" },
    });
  },
});

/** A hold reached its end. Marked expired unless it was extended, committed or released meanwhile. */
export const expireHold = internalMutation({
  args: { holdId: v.id("bookingHolds") },
  handler: async (ctx, args) => {
    const hold = await ctx.db.get(args.holdId);
    if (!hold || hold.status !== "held") return;
    if (hold.expiresAt > Date.now()) {
      await ctx.scheduler.runAt(hold.expiresAt, internal.bookingOps.expireHold, { holdId: hold._id });
      return;
    }
    await ctx.db.patch(hold._id, { status: "expired", updatedAt: Date.now() });
    const session = await ctx.db.get(hold.sessionId);
    if (session && session.status === "active") await recalc(ctx, session._id);
  },
});

/**
 * Every few minutes: holds that ended without the scheduler noticing, and sessions nobody touched for a
 * week (abandoned) or whose link ran out (expired). A paid session is never abandoned: it stays with the
 * office until it is confirmed or refunded.
 */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), now: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    // Later pages of stale sessions only: holds are expired from the first step.
    if (args.cursor) return markStale(ctx, now, args.cursor);
    // Credit a customer kept for a booking they left is theirs to use elsewhere. One being paid for keeps it.
    // Before the holds: working a booking out again would take it anew.
    const kept = await ctx.db
      .query("creditUses")
      .withIndex("by_status_until", (q) => q.eq("status", "reserved").lt("reservedUntil", now))
      .take(200);
    const holds = await ctx.db
      .query("bookingHolds")
      .withIndex("by_status_expires", (q) => q.eq("status", "held").lt("expiresAt", now))
      .take(200);
    // Each booking lets go in a step that can fail by itself: one that can't be worked out again never keeps every other
    // company's times held.
    for (const sessionId of new Set([...kept, ...holds].map((row) => row.sessionId))) {
      const step = { sessionId, useIds: kept.filter((use) => use.sessionId === sessionId).map((use) => use._id), holdIds: holds.filter((hold) => hold.sessionId === sessionId).map((hold) => hold._id), now };
      try {
        await ctx.runMutation(internal.bookingOps.letGo, step);
      } catch {
        await ctx.scheduler.runAfter(0, internal.bookingOps.letGo, step);
      }
    }
    await markStale(ctx, now, null);
    // Paid, with its details, and still not booked a minute later: the step that books it was lost (lib/booking/payments.ts).
    const paid = await ctx.db
      .query("bookingSessions")
      .withIndex("by_status_payment_updated", (q) => q.eq("status", "active").eq("paymentState", "succeeded").lt("updatedAt", now - 60_000))
      .order("desc")
      .take(200);
    for (const session of paid) if (!session.test && !session.jobId && session.answersState === "complete") await ctx.scheduler.runAfter(0, internal.bookingOps.finalize, { sessionId: session._id });
    // Companies that let Selestial remind people to finish: each in its own step (convex/notices.ts).
    if (noticesReleased()) await ctx.scheduler.runAfter(0, internal.notices.remindUnfinishedBookings, { now });
  },
});

/** Lets go of what one booking kept past its time: the customer's credit first, then the times it held. */
export const letGo = internalMutation({
  args: { sessionId: v.id("bookingSessions"), useIds: v.array(v.id("creditUses")), holdIds: v.array(v.id("bookingHolds")), now: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const { sessionId, now } = args;
    const session = await ctx.db.get(sessionId);
    if (args.useIds.length && session?.paymentState !== "processing" && session?.paymentState !== "succeeded") {
      for (const useId of args.useIds) if ((await ctx.db.get(useId))?.status === "reserved") await ctx.db.patch(useId, { status: "released", updatedAt: now });
      // Left too long: it is taken again only when they come back and ask.
      if (session?.verified) await ctx.db.patch(sessionId, { verified: { ...session.verified, use: false } });
      if (session?.status === "active") await recalc(ctx, sessionId);
    }
    for (const holdId of args.holdIds) {
      const hold = await ctx.db.get(holdId);
      if (hold?.status !== "held") continue;
      await ctx.db.patch(holdId, { status: "expired", updatedAt: now });
      if ((await ctx.db.get(sessionId))?.status === "active") await recalc(ctx, sessionId);
    }
  },
});

/**
 * Sessions untouched for a week are marked abandoned or expired. One with a payment under way is left as it is, and
 * stays in the list, so the list is read to the end a page at a time (platform review P5-008: it read the first 200
 * of all companies, and once 200 customers had started paying and left, no other session was ever marked).
 */
async function markStale(ctx: MutationCtx, now: number, cursor: string | null): Promise<void> {
  const page = await ctx.db
    .query("bookingSessions")
    .withIndex("by_status_updated", (q) => q.eq("status", "active").lt("updatedAt", now - 7 * DAY))
    .paginate({ cursor, numItems: 200 });
  for (const session of page.page) {
    if (session.paymentState === "succeeded" || session.paymentState === "processing" || session.paymentState === "started") continue;
    await closeUnpaidCheckout(ctx, session, "The customer left before paying, so the booking wasn't made.");
    await ctx.db.patch(session._id, { status: session.expiresAt < now ? "expired" : "abandoned", updatedAt: now });
    if (!session.test) await recordEvent(ctx, { companyId: session.companyId, type: "booking.abandoned", actor: { kind: "system" }, subject: { table: "bookingSessions", id: session._id }, data: { step: session.step } });
  }
  if (!page.isDone) await ctx.scheduler.runAfter(0, internal.bookingOps.sweep, { cursor: page.continueCursor, now });
}

/** Daily: referrals whose visit was cancelled, or was finished while something about it still had to be settled. */
export const settleReferrals = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("referrals")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    for (const referral of page.page) await settleReferral(ctx, referral);
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.bookingOps.settleReferrals, { cursor: page.continueCursor });
  },
});

/** The recovery note a person chose to send: recorded for the funnel. */
export const recoveryOffered = internalMutation({
  args: { sessionId: v.id("bookingSessions") },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    if (!session) return;
    await funnel(ctx, session, "recovery_offered");
  },
});
