/**
 * Selestial's own calls booked on Cal.com, filed into the acquisition pipeline (docs/sales/acquisition.md, "Cal.com").
 *
 * `demoBookings` stays the record of the booking and its run of reschedules; this is the one place that turns it into a
 * prospect and an appointment. Everything is worked out again from the booking's current record, so a repeated, late or
 * out-of-order delivery ends in the same place, and the staff reconciliation and the host's word use the same path.
 *
 *   One person       the prospect the booking's run already belongs to, else the one with the attendee's email.
 *   One appointment  Cal.com gives a moved booking a new id. Each id is kept as its own appointment; the moved one is
 *                    closed in the same step as the new one opens, so the opportunity is never cancelled in between.
 *   Not guessed      no email, or a move that names someone else, waits for a person (acquisitionInbox, "failed").
 *   Not a sale       an event type or host outside the server's list, when there is one, is never a prospect.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { byUid, chainTo, currentOf, providerOf } from "../demo/chain";
import { bookingOutcome } from "../demo/sequence/engine";
import { allowlist } from "../demo/sequence/settings";
import { ERASED_REASON, keyHash, keyOf } from "../growth/dataRights";
import { normalEmail } from "../growth/policy";
import type { Touch } from "../attribution/model";
import { activity, applyAppointments, currentAppointment, findProspect, noteHealth, settleScheduling, touchFromUtm, upsertProspect, type Actor, type AppointmentInput, type Quiet } from "./records";

type Ctx = QueryCtx | MutationCtx;
type Booking = Doc<"demoBookings">;

export const CAL_REVIEW = {
  no_email: "The booking came with no email, so nobody can be matched to it. Open it in Cal.com, then add the person to Growth.",
  other_person: "The moved booking names a different person than the one it was first booked by. It stays with the first person until someone checks.",
} as const;
export type CalReview = keyof typeof CAL_REVIEW;

/** Where a booking stands with the pipeline. `ready`: it can be filed now. */
export type CalStanding = "ready" | "filed" | "not_cal" | "unverified" | "waiting_for_host" | "never_confirmed" | "not_a_sales_call" | "own_test" | "erased" | CalReview;

/** Whether this is one of Selestial's sales calls. With no list on the server every booking counts: a lead is never dropped for a missing setting. */
export function salesCall(booking: Pick<Booking, "eventTypeId" | "organizerId" | "organizerUsername">, list = allowlist()): boolean {
  if (list.eventTypes.length && booking.eventTypeId !== undefined && !list.eventTypes.includes(String(booking.eventTypeId))) return false;
  const host = [booking.organizerId === undefined ? null : String(booking.organizerId), booking.organizerUsername?.toLowerCase() ?? null].filter((id): id is string => id !== null);
  return !(list.organizers.length && host.length && !host.some((id) => list.organizers.includes(id)));
}

async function appointmentFor(ctx: Ctx, uid: string): Promise<Doc<"prospectAppointments"> | null> {
  return ctx.db
    .query("prospectAppointments")
    .withIndex("by_provider_appt", (q) => q.eq("provider", "cal").eq("providerAppointmentId", uid))
    .first();
}

/** The record that stands for a person now, after any merges. */
async function surviving(ctx: Ctx, id: Id<"prospects">): Promise<Doc<"prospects"> | null> {
  let row = await ctx.db.get(id);
  for (let hop = 0; row?.mergedInto && hop < 5; hop += 1) row = await ctx.db.get(row.mergedInto);
  return row;
}

/** The booking's run and what the pipeline already holds for it. Read-only, for the filing and for staff's preview. */
export async function standing(ctx: Ctx, booking: Booking, organizerEmail: string | null = null): Promise<{ standing: CalStanding; current: Booking; chain: Booking[]; prospect: Doc<"prospects"> | null }> {
  const current = await currentOf(ctx, booking);
  const chain = await chainTo(ctx, current);
  let prospect: Doc<"prospects"> | null = null;
  for (const row of chain) {
    const appointment = await appointmentFor(ctx, row.uid);
    if (appointment) prospect = await surviving(ctx, appointment.prospectId);
    if (prospect) break;
  }
  const at = (is: CalStanding) => ({ standing: is, current, chain, prospect });
  if (providerOf(current) !== "cal") return at("not_cal");
  if (current.status === "pending" || current.status === "rescheduled") return at("unverified");
  // A move the host still has to approve: the earlier time stands in the pipeline until they do.
  if (current.status === "requested") return at("waiting_for_host");
  // They asked to be forgotten: nothing about this booking brings their record back. One they make later is a new one.
  if (prospect?.automationPausedReason === ERASED_REASON || (!prospect && (await erasedSince(ctx, current.attendeeEmail, chain[0].firstSeenAt)))) return at("erased");
  if (!salesCall(current)) return at("not_a_sales_call");
  if (!prospect && !chain.some((row) => row.verifiedAt !== undefined)) return at("never_confirmed");
  const email = normalEmail(current.attendeeEmail);
  if (!prospect && !email) return at("no_email");
  if (!prospect && email === normalEmail(organizerEmail ?? undefined)) return at("own_test");
  if (prospect && email && prospect.email && prospect.email !== email) return at("other_person");
  const known = await appointmentFor(ctx, current.uid);
  const same = known !== null && (current.status === "cancelled") === (known.status === "cancelled") && known.startAt === current.startTime;
  return at(same ? "filed" : "ready");
}

/** Whether an erasure for this address was asked for after the booking was made (convex/growthDataRights.ts). */
async function erasedSince(ctx: Ctx, email: string | undefined, bookedAt: number): Promise<boolean> {
  const key = email ? keyOf(email) : null;
  if (!key) return false;
  const hash = await keyHash(key);
  const rows = await ctx.db
    .query("growthDataRights")
    .withIndex("by_key", (q) => q.eq("keyHash", hash))
    .order("desc")
    .take(20);
  return rows.some((row) => row.kind === "erasure" && row.createdAt >= bookedAt);
}

async function review(ctx: MutationCtx, rootUid: string, why: CalReview) {
  const key = `cal:${rootUid}:${why}`;
  const open = await ctx.db
    .query("acquisitionInbox")
    .withIndex("by_key", (q) => q.eq("key", key))
    .first();
  if (!open) await ctx.db.insert("acquisitionInbox", { key, provider: "cal", kind: "call booked", status: "failed", detail: CAL_REVIEW[why], receivedAt: Date.now() });
}

/** Clears what was waiting for a person about this booking once it could be filed. */
async function settled(ctx: MutationCtx, rootUid: string) {
  const row = await ctx.db
    .query("acquisitionInbox")
    .withIndex("by_key", (q) => q.eq("key", `cal:${rootUid}:no_email`))
    .first();
  if (row?.status === "failed") await ctx.db.patch(row._id, { status: "processed", processedAt: Date.now() });
}

/** The campaign visits a booking carried. The earliest visit known is the first touch, whichever request brought it. */
async function applyTouches(ctx: MutationCtx, prospectId: Id<"prospects">, touches: (Touch | null | undefined)[]) {
  const prospect = await ctx.db.get(prospectId);
  if (!prospect) return;
  let { first, last, landingPage } = prospect;
  for (const touch of touches) {
    if (!touch) continue;
    if (!first || touch.at < first.at) first = touch;
    if (!last || touch.at > last.at) last = touch;
    if (!landingPage && touch.landing) landingPage = touch.landing;
  }
  if (first !== prospect.first || last !== prospect.last || landingPage !== prospect.landingPage) await ctx.db.patch(prospectId, { first, last, landingPage, updatedAt: Date.now() });
}

const inputOf = (row: Booking): AppointmentInput => ({
  providerAppointmentId: row.uid,
  status: row.status === "accepted" ? "scheduled" : "cancelled",
  startAt: row.startTime ?? null,
  endAt: row.endTime ?? null,
  timeZone: row.timeZone ?? null,
  hostName: row.hostName ?? null,
  hostEmail: null,
  cancelReason: row.status === "rescheduled" ? "Moved to a new time" : null,
  rescheduled: row.rescheduledFrom !== undefined,
  outcome: null,
  noSaleReason: null,
  providerUpdatedAt: row.lastEventAt ?? null,
  inviteeUuid: null,
  bookedAt: row.verifiedAt ?? row.firstSeenAt,
});

/** Files a booking a signed delivery was applied to. Safe to call any number of times. */
export async function fileCalBooking(ctx: MutationCtx, booking: Booking, extra: { phone?: string | null; utm?: Record<string, string>; organizerEmail?: string | null; webhook?: boolean } & Quiet = {}): Promise<CalStanding> {
  const found = await standing(ctx, booking, extra.organizerEmail ?? null);
  if (extra.webhook && found.standing !== "not_cal") await noteHealth(ctx, "cal", { ok: true }, { webhook: true });
  const root = found.chain[0].uid;
  if (found.standing === "no_email" || found.standing === "other_person") await review(ctx, root, found.standing);
  if (found.standing !== "ready" && found.standing !== "filed" && found.standing !== "other_person") return found.standing;

  const { current, chain } = found;
  const actor: Actor = { kind: "provider", provider: "cal" };
  // Someone else's name, number and company are never written over the first person's.
  const facts = found.standing === "other_person" ? {} : { name: current.attendeeName, phone: extra.phone, company: current.prep?.company?.value, timeZone: current.timeZone };
  let prospectId: Id<"prospects">;
  if (found.prospect) {
    prospectId = found.prospect._id;
    if (found.prospect.email && Object.keys(facts).length) await upsertProspect(ctx, { ...facts, email: found.prospect.email }, actor);
  } else {
    const known = await findProspect(ctx, { email: current.attendeeEmail });
    const person = known ? await surviving(ctx, known._id) : null;
    prospectId = person && person._id !== known!._id ? person._id : (await upsertProspect(ctx, { ...facts, email: current.attendeeEmail }, actor, { journeys: !extra.quiet })).prospect._id;
  }
  await applyTouches(ctx, prospectId, [chain[0].touches?.first, chain[0].touches?.last, extra.utm ? touchFromUtm(extra.utm, chain[0].verifiedAt ?? current.firstSeenAt) : null]);
  // A placeholder for a booking not delivered yet (its move came first) has no time and is left out until it is.
  const inputs = chain.filter((row) => row.startTime !== undefined).map(inputOf);
  await applyAppointments(ctx, prospectId, "cal", inputs, "cal_webhook", { quiet: extra.quiet });
  await settled(ctx, root);
  return found.standing;
}

/** The confirmation page brought the visitor's campaign visits after the booking was filed. */
export async function calTouches(ctx: MutationCtx, booking: Booking) {
  const { chain, prospect, standing: is } = await standing(ctx, booking);
  if (prospect && is !== "erased") await applyTouches(ctx, prospect._id, [chain[0].touches?.first, chain[0].touches?.last]);
}

/**
 * The host said what happened (HQ › Sales › Booked calls), so the pipeline hears it too. Only the prospect's own absence is a
 * no-show: a host who missed the call, or an absence nobody explained, changes nothing here.
 */
export async function hostOutcome(ctx: MutationCtx, booking: Booking, staffId: Id<"staff">) {
  if (booking.attended === undefined || (!booking.attended && booking.absence !== "attendee")) return;
  const provider = providerOf(booking);
  const id = provider === "ghl" ? booking.appointmentId : provider === "cal" ? booking.uid : null;
  if (!id) return;
  const appointment = await ctx.db
    .query("prospectAppointments")
    .withIndex("by_provider_appt", (q) => q.eq("provider", provider).eq("providerAppointmentId", id))
    .first();
  if (appointment && appointment.status !== "cancelled") await recordHostOutcome(ctx, appointment, booking.attended, staffId);
}

/** The same word, recorded in Growth, for the booking the Setup funnel counts. */
export async function bookingHeard(ctx: MutationCtx, appointment: Doc<"prospectAppointments">, attended: boolean, staffId: Id<"staff">) {
  if (appointment.provider !== "cal") return;
  const booking = await byUid(ctx, appointment.providerAppointmentId);
  if (!booking || booking.attended === attended) return;
  const now = Date.now();
  await ctx.db.patch(booking._id, { attended, absence: attended ? undefined : "attendee", attendedBy: staffId, attendedAt: now, updatedAt: now });
  await bookingOutcome(ctx, (await ctx.db.get(booking._id))!, staffId);
}

/** Records the host's word on an appointment, and moves the pipeline only when it is the prospect's current one. */
export async function recordHostOutcome(ctx: MutationCtx, appointment: Doc<"prospectAppointments">, attended: boolean, staffId: Id<"staff">) {
  const status = attended ? "completed" : "no_show";
  if (appointment.status === status && appointment.attendanceSource === "host") return;
  const actor: Actor = { kind: "staff", staffId };
  const before = await currentAppointment(ctx, appointment.prospectId);
  await ctx.db.patch(appointment._id, { status, attendanceSource: "host", updatedAt: Date.now() });
  await activity(ctx, appointment.prospectId, "attendance", attended ? "Host recorded the call as held" : "Host recorded a no-show", actor);
  await settleScheduling(ctx, appointment.prospectId, appointment.provider, before, before?.startAt, actor);
}
