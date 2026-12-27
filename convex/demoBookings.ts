/**
 * Selestial demo bookings from the Cal.com calendar, and the confirmation page that follows one
 * (/demo/confirmed; docs/sales/demo-confirmed.md).
 *
 *   - Cal.com's signed webhook (/webhooks/cal) is the only source of a booking's details and status.
 *   - When the calendar on /book-a-call reports a booking, Selestial's web server asks `confirm` for an
 *     opaque link key. The page lives at /demo/confirmed#<key>: the key sits in the URL fragment, which no
 *     server, referrer or analytics tool ever receives. Until the webhook has arrived the page says it is
 *     confirming and shows no details; a booking the webhook never confirms is reported as unconfirmed.
 *   - The page reads through `view` (a public query that answers only for a valid key) and writes through the
 *     web server (`saveFocus`, `handoff`), which holds PUBLIC_FORM_SECRET and rate-limits by visitor.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { accountFor, billingState } from "./lib/billing/access";
import { AUTUMN, isFullPlan } from "./lib/billing/catalog";
import { publicQuery, serverMutation, staffMutation, staffQuery } from "./lib/builders";
import { phoneRef, strongest, type Answer } from "./lib/demo/answers";
import { CONFIRM_KEY_LIFE_MS, DEMO_FOCUS, DEMO_FOCUS_WORDS, HANDOFF_KEY_LIFE_MS, keyHash, manageLinks, newKey, phaseOf, type CalEvent, type DemoFocus } from "./lib/demo/booking";
import { FIT_FLAG_WORDS, FIT_TIER_WORDS, type FitResult } from "./lib/demo/fit";
import { isIclosedUid, type IclosedEvent } from "./lib/demo/iclosed";
import { GHL_SECRET_GRACE_MS, ghlSecretHint, ghlSecretHash, isGhlUid, newGhlSecret, type GhlEvent } from "./lib/demo/ghl";
import { demoFocusValidator } from "./lib/demo/schema";
import { introEligibility, introFor, recruiterCheckoutOn } from "./lib/demo/intro";
import { checkedJourney, journeyArg, type JourneyArg } from "./lib/acquisition/journey";
import { chainTo, conversionRef, firstVerifiedAt, providerOf } from "./lib/demo/chain";
import { queueBookingSchedule } from "./lib/demo/schedule";
import { queueGhlFromBooking } from "./ghlTracking";
import { bookingDelivered, bookingOutcome, focusChanged, textOffer } from "./lib/demo/sequence/engine";
import { allowlist } from "./lib/demo/sequence/settings";
import { publicApiOrigin } from "./lib/environment";
import { recordEvent } from "./lib/events";
import { normalPhone } from "./lib/growth/policy";
import { calTouches, fileCalBooking, hostOutcome } from "./lib/prospects/cal";
import { ghlAppointment } from "./prospects";
import { allow, allowShared } from "./lib/rateLimit";
import { recruiterProgress, recruiterTerms } from "./recruiterOffer";
import { capabilitiesOf } from "./lib/support/catalog";

const HOUR = 3_600_000;
const CAL_ROUTE = "/webhooks/cal";
/** How often an accepted delivery is written down (convex/operations.ts webhookAccepted). */
const ACCEPTED_NOTE_MS = 10 * 60_000;
const UID = /^[A-Za-z0-9_-]{6,120}$/;

async function rowFor(ctx: QueryCtx | MutationCtx, uid: string): Promise<Doc<"demoBookings"> | null> {
  return ctx.db
    .query("demoBookings")
    .withIndex("by_uid", (q) => q.eq("uid", uid))
    .unique();
}

/** The booking a key was issued for, followed through reschedules to the booking that is current. */
async function current(ctx: QueryCtx | MutationCtx, uid: string): Promise<{ row: Doc<"demoBookings">; moved: boolean } | null> {
  let row = await rowFor(ctx, uid);
  let moved = false;
  for (let hop = 0; row?.rescheduledTo && hop < 10; hop += 1) {
    const next = await rowFor(ctx, row.rescheduledTo);
    if (!next) break;
    row = next;
    moved = true;
  }
  return row ? { row, moved } : null;
}

async function keyFor(ctx: QueryCtx | MutationCtx, key: string, kind: "confirm" | "handoff", now: number): Promise<Doc<"demoBookingKeys"> | "expired" | null> {
  const text = key.trim();
  if (!text || text.length > 80) return null;
  const row = await ctx.db
    .query("demoBookingKeys")
    .withIndex("by_hash", (q) => q.eq("hash", keyHash(text)))
    .unique();
  if (!row || row.kind !== kind) return null;
  return row.expiresAt < now ? "expired" : row;
}

// ── Cal.com's webhook ────────────────────────────────────────────────────────────────────────────

type Prep = NonNullable<Doc<"demoBookings">["prep"]>;

/** The booking form's answers as the row keeps them. */
function formPrep(event: CalEvent, at: number): Prep | null {
  const a = event.answers;
  if (!a) return null;
  const answer = (value: string | null): Answer | undefined => (value ? { value, source: "booking", at } : undefined);
  const phone = normalPhone(a.phone);
  const prep = { company: answer(a.company), teamSize: answer(a.teamSize), tools: answer(a.tools), interest: answer(a.interest), topic: a.topic ?? undefined, conflicts: a.conflicts.length ? a.conflicts : undefined, phoneRef: phone ? phoneRef(phone) : undefined };
  return Object.values(prep).some((value) => value !== undefined) ? prep : null;
}

/** Two sets of answers for one booking chain: field by field, whoever's word counts most (lib/demo/answers.ts). */
function mergePrep(old: Prep | undefined, next: Prep | null): Prep | undefined {
  if (!old || !next) return old ?? next ?? undefined;
  return {
    company: strongest(old.company, next.company),
    teamSize: strongest(old.teamSize, next.teamSize),
    tools: strongest(old.tools, next.tools),
    interest: strongest(old.interest, next.interest),
    topic: next.interest ? next.topic : old.topic,
    conflicts: next.conflicts,
    phoneRef: next.phoneRef ?? old.phoneRef,
  };
}

/**
 * A verified Cal.com webhook (convex/http.ts). Applied once per delivery. A reschedule makes the new booking
 * current and marks the old one; a cancellation marks the booking. Deliveries can arrive in any order: a
 * reschedule seen before the original booking still links the two, and an older delivery never turns a
 * cancelled booking back into a confirmed one.
 */
export const webhookReceived = internalMutation({
  args: { event: v.any() },
  handler: async (ctx, args) => {
    const event = args.event as CalEvent;
    const now = Date.now();
    const given = {
      ...(event.title ? { title: event.title } : {}),
      ...(event.startTime !== null ? { startTime: event.startTime } : {}),
      ...(event.endTime !== null ? { endTime: event.endTime } : {}),
      ...(event.timeZone ? { timeZone: event.timeZone } : {}),
      ...(event.eventTypeId ? { eventTypeId: event.eventTypeId } : {}),
      ...(event.organizer?.id ? { organizerId: event.organizer.id } : {}),
      ...(event.organizer?.username ? { organizerUsername: event.organizer.username } : {}),
      ...(event.hostName ? { hostName: event.hostName } : {}),
      ...(event.location ? { location: event.location } : {}),
      ...(event.meetingUrl ? { meetingUrl: event.meetingUrl } : {}),
      ...(event.attendeeName ? { attendeeName: event.attendeeName } : {}),
      ...(event.attendeeEmail ? { attendeeEmail: event.attendeeEmail.toLowerCase() } : {}),
    };
    let row = await rowFor(ctx, event.uid);
    if (row?.events.includes(event.key)) return;
    const known = row;
    // Cal.com can deliver late: a delivery older than the newest one applied only fills in what isn't known yet.
    const late = known?.lastEventAt !== undefined && event.occurredAt !== null && event.occurredAt !== undefined && event.occurredAt < known.lastEventAt;
    const facts = late ? (Object.fromEntries(Object.entries(given).filter(([name]) => known[name as keyof typeof given] === undefined)) as Partial<typeof given>) : given;
    const prep = mergePrep(known?.prep, formPrep(event, now));
    // The page the calendar is on hands Cal.com its campaign parameters, so a visitor who closes the tab before the
    // confirmation page still has a source. What the confirmation page carries later adds to it.
    const plain = (value?: string) => (value && /^[\w.-]{1,80}$/.test(value) ? value : undefined);
    const campaign = known?.attribution || !(plain(event.utm?.utm_source) || plain(event.utm?.utm_campaign)) ? null : { source: plain(event.utm.utm_source), medium: plain(event.utm.utm_medium), campaign: plain(event.utm.utm_campaign) };
    const arrival = { ...(campaign ? { attribution: campaign } : {}), ...(prep ? { prep } : {}), ...(event.occurredAt && !late ? { lastEventAt: event.occurredAt } : {}) };
    // A new meeting place says nothing about whether the booking is on: only its facts change, and only for a known one.
    if (event.trigger === "updated") {
      if (!row) return;
      await ctx.db.patch(row._id, { ...facts, ...arrival, events: [...row.events, event.key].slice(-30), updatedAt: now });
      await bookingDelivered(ctx, (await ctx.db.get(row._id))!, { trigger: "updated", occurredAt: event.occurredAt ?? null, organizerEmail: event.organizer?.email ?? null, sms: null });
      return;
    }
    const status: Doc<"demoBookings">["status"] = event.trigger === "cancelled" || event.trigger === "rejected" ? "cancelled" : event.trigger === "requested" ? "requested" : "accepted";
    // A booking that was cancelled or replaced stays so: only its own facts are refreshed.
    const keep = row && (row.status === "cancelled" || row.status === "rescheduled") && status !== "cancelled";
    const fields = { ...facts, ...arrival, ...(keep ? {} : { status }), ...(status !== "cancelled" && !keep ? { verifiedAt: row?.verifiedAt ?? now } : {}), updatedAt: now };
    if (row) {
      await ctx.db.patch(row._id, { ...fields, events: [...row.events, event.key].slice(-30), ...(row.focus === undefined && event.focus ? { focus: event.focus, focusSource: "booking" as const, focusAt: now } : {}) });
    } else {
      const id = await ctx.db.insert("demoBookings", { uid: event.uid, status, ...facts, ...arrival, ...(status !== "cancelled" ? { verifiedAt: now } : {}), events: [event.key], firstSeenAt: now, updatedAt: now, ...(event.focus ? { focus: event.focus, focusSource: "booking" as const, focusAt: now } : {}) });
      row = await ctx.db.get(id);
    }
    if (event.trigger === "rescheduled" && event.rescheduleUid && event.rescheduleUid !== event.uid) {
      const old = await rowFor(ctx, event.rescheduleUid);
      const carried = {
        ...(old?.companyId ? { companyId: old.companyId, linkedBy: old.linkedBy, linkedAt: old.linkedAt } : {}),
        // What they chose on the prep page (or staff corrected) isn't undone by the booking form answered again.
        ...(old?.focus && (!row?.focus || (old.focusSource !== "booking" && row.focusSource === "booking")) ? { focus: old.focus, focusSource: old.focusSource, focusAt: old.focusAt } : {}),
        ...(old?.prep ? { prep: mergePrep(old.prep, row?.prep ?? null) } : {}),
        // The acquisition relationship stays with the first booking's campaign and choice.
        ...(old?.attribution ? { attribution: old.attribution } : {}),
        ...(old?.touches ? { touches: old.touches } : {}),
        ...(old?.meta && !row?.meta ? { meta: old.meta } : {}),
      };
      if (old) await ctx.db.patch(old._id, { status: "rescheduled", rescheduledTo: event.uid, updatedAt: now });
      else await ctx.db.insert("demoBookings", { uid: event.rescheduleUid, status: "rescheduled", rescheduledTo: event.uid, events: [], firstSeenAt: now, updatedAt: now });
      if (row) await ctx.db.patch(row._id, { rescheduledFrom: event.rescheduleUid, ...carried });
    }
    // Meta's "Schedule", once per booking chain, when the visitor's choice allows it (convex/lib/demo/schedule.ts).
    const latest = await rowFor(ctx, event.uid);
    // Selestial's own prospect record and pipeline: the same verified delivery, applied once (lib/prospects/cal.ts).
    if (latest) await fileCalBooking(ctx, latest, { phone: event.answers?.phone ?? null, utm: event.utm, organizerEmail: event.organizer?.email ?? null, webhook: true });
    if (latest) await queueBookingSchedule(ctx, latest);
    if (latest) await queueGhlFromBooking(ctx, latest, latest.status === "cancelled" ? "cancelled" : "booked");
    // Selestial's own booking emails and Malik's follow-up (convex/demoSequence.ts): a separate decision from the
    // advertising one above, made only here, from a signed delivery.
    if (latest) await bookingDelivered(ctx, latest, { trigger: event.trigger, occurredAt: event.occurredAt ?? null, organizerEmail: event.organizer?.email ?? null, sms: event.answers?.smsOptIn ? event.answers.phone : null });
  },
});

// ── GoHighLevel's workflow webhook ───────────────────────────────────────────────────────────────

/**
 * A GHL delivery (convex/http.ts), checked against the stored secret first: "refused" unless the header's hash is
 * the current secret's, or a replaced one's still in its hour of grace. Then one row per GHL contact: a booking or
 * a reschedule (re)confirms it with the latest time; a cancellation cancels it only when it is for the
 * appointment the row stands for (or the row names none), so cancelling an older appointment after booking a
 * new one changes nothing. A repeat delivery changes nothing.
 */
export const ghlReceived = internalMutation({
  args: { secretHash: v.union(v.string(), v.null()), event: v.any() },
  handler: async (ctx, args): Promise<"ok" | "refused"> => {
    const now = Date.now();
    const secret = args.secretHash
      ? await ctx.db
          .query("ghlWebhookSecrets")
          .withIndex("by_hash", (q) => q.eq("hash", args.secretHash!))
          .unique()
      : null;
    if (!secret || (secret.retiredAt !== undefined && secret.retiredAt <= now)) return "refused";
    // At most once a minute: every delivery would otherwise write here.
    if (!secret.lastUsedAt || now - secret.lastUsedAt > 60_000) await ctx.db.patch(secret._id, { lastUsedAt: now });
    if (!args.event) return "ok";
    const event = args.event as GhlEvent;
    const row = await rowFor(ctx, event.uid);
    if (row?.events.includes(event.key)) return "ok";
    // Selestial's own prospect record and pipeline (convex/prospects.ts): the same verified delivery, applied once.
    await ghlAppointment(ctx, event);
    if (event.status === "cancelled" && row?.appointmentId && event.appointmentId && row.appointmentId !== event.appointmentId) {
      await ctx.db.patch(row._id, { events: [...row.events, event.key].slice(-30), updatedAt: now });
      return "ok";
    }
    const facts = {
      ...(event.appointmentId ? { appointmentId: event.appointmentId } : {}),
      ...(event.title ? { title: event.title } : {}),
      ...(event.startTime !== null ? { startTime: event.startTime } : {}),
      ...(event.endTime !== null ? { endTime: event.endTime } : {}),
      ...(event.timeZone ? { timeZone: event.timeZone } : {}),
      ...(event.location ? { location: event.location } : {}),
      ...(event.meetingUrl ? { meetingUrl: event.meetingUrl } : {}),
      ...(event.attendeeName ? { attendeeName: event.attendeeName } : {}),
      ...(event.attendeeEmail ? { attendeeEmail: event.attendeeEmail.toLowerCase() } : {}),
    };
    const status: Doc<"demoBookings">["status"] = event.status;
    // A new appointment for the same contact replaces the old one's time: an end time it didn't send isn't kept.
    const moved = row?.appointmentId && event.appointmentId && row.appointmentId !== event.appointmentId;
    const focus = event.focus && row?.focus === undefined ? { focus: event.focus, focusSource: "booking" as const, focusAt: now } : {};
    const fit = event.fit ? { fit: storedFit(event.fit, now) } : {};
    if (row) {
      await ctx.db.patch(row._id, {
        ...(moved ? { endTime: undefined, location: undefined, meetingUrl: undefined } : {}),
        ...facts,
        ...fit,
        provider: "ghl",
        status,
        ...(status === "accepted" ? { verifiedAt: row.verifiedAt ?? now } : {}),
        ...focus,
        events: [...row.events, event.key].slice(-30),
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("demoBookings", { uid: event.uid, provider: "ghl", status, ...facts, ...fit, ...(status === "accepted" ? { verifiedAt: now } : {}), ...focus, events: [event.key], firstSeenAt: now, updatedAt: now });
    }
    const latest = await rowFor(ctx, event.uid);
    if (latest) await queueBookingSchedule(ctx, latest);
    if (latest) await queueGhlFromBooking(ctx, latest, latest.status === "cancelled" ? "cancelled" : "booked");
    return "ok";
  },
});

/** A fit result as the booking keeps it (convex/lib/demo/schema.ts fitValidator). */
function storedFit(fit: FitResult, at: number): NonNullable<Doc<"demoBookings">["fit"]> {
  return fit.complete
    ? { version: fit.version, complete: true, answers: fit.answers, score: fit.score, tier: fit.tier, flags: fit.flags, at }
    : { version: fit.version, complete: false, answers: fit.answers, missing: fit.missing, flags: fit.flags, at };
}

// ── iClosed's webhook ────────────────────────────────────────────────────────────────────────────

/**
 * An iClosed delivery that carried Selestial's secret (convex/http.ts, /webhooks/iclosed). One row per iClosed
 * call: a booking or a reschedule (re)confirms it with the latest time; a cancellation cancels it, and a booking
 * delivered after the cancellation doesn't undo it. The answers
 * are scored on every delivery that carries them, and a delivery without them never erases a stored score. A
 * repeat delivery changes nothing.
 */
export const iclosedReceived = internalMutation({
  args: { event: v.any() },
  handler: async (ctx, args) => {
    const event = args.event as IclosedEvent;
    const now = Date.now();
    const row = await rowFor(ctx, event.uid);
    if (row?.events.includes(event.key)) return null;
    const facts = {
      ...(event.title ? { title: event.title } : {}),
      ...(event.startTime !== null ? { startTime: event.startTime } : {}),
      ...(event.endTime !== null ? { endTime: event.endTime } : {}),
      ...(event.timeZone ? { timeZone: event.timeZone } : {}),
      ...(event.location ? { location: event.location } : {}),
      ...(event.meetingUrl ? { meetingUrl: event.meetingUrl } : {}),
      ...(event.attendeeName ? { attendeeName: event.attendeeName } : {}),
      ...(event.attendeeEmail ? { attendeeEmail: event.attendeeEmail.toLowerCase() } : {}),
    };
    const answered = Object.keys(event.fit.answers).length > 0;
    const fit = answered || !row?.fit ? { fit: storedFit(event.fit, now) } : {};
    // A call is booked once, so a "booked" delivery for a call already cancelled was sent before the cancellation
    // (iClosed retrying one that wasn't taken, or the two crossing). It never reopens the call and only fills in what
    // the row doesn't know yet (platform review P3-067). A reschedule keeps the call's id and carries no time it was
    // sent, so one arriving after a cancellation can't be told from a real later change: it is applied as before.
    if (row?.status === "cancelled" && event.trigger === "booked") {
      const unknown = Object.fromEntries(Object.entries(facts).filter(([name]) => row[name as keyof typeof facts] === undefined)) as Partial<typeof facts>;
      await ctx.db.patch(row._id, { ...unknown, ...fit, events: [...row.events, event.key].slice(-30), updatedAt: now });
      return null;
    }
    if (row) {
      await ctx.db.patch(row._id, { ...facts, ...fit, provider: "iclosed", status: event.status, ...(event.status === "accepted" ? { verifiedAt: row.verifiedAt ?? now } : {}), events: [...row.events, event.key].slice(-30), updatedAt: now });
    } else {
      await ctx.db.insert("demoBookings", { uid: event.uid, provider: "iclosed", status: event.status, ...facts, ...fit, ...(event.status === "accepted" ? { verifiedAt: now } : {}), events: [event.key], firstSeenAt: now, updatedAt: now });
    }
    const latest = await rowFor(ctx, event.uid);
    if (latest) await queueBookingSchedule(ctx, latest);
    if (latest) await queueGhlFromBooking(ctx, latest, latest.status === "cancelled" ? "cancelled" : "booked");
    return null;
  },
});

// ── The GHL webhook's secret (HQ › Sales › Booked calls, admins) ─────────────────────────────────────

async function ghlSecrets(ctx: QueryCtx | MutationCtx) {
  return ctx.db.query("ghlWebhookSecrets").withIndex("by_created").order("desc").take(5);
}

/** Whether a secret is set, which one (its last four characters), who made it, when GHL last used it. Never the secret. */
export const ghlSecretStatus = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    if (ctx.staff.role !== "admin") return null;
    const now = Date.now();
    const rows = await ghlSecrets(ctx);
    const current = rows.find((row) => row.retiredAt === undefined) ?? null;
    const previous = rows.find((row) => row.retiredAt !== undefined && row.retiredAt > now) ?? null;
    const creator = current ? await ctx.db.get(current.createdBy) : null;
    return {
      current: current ? { hint: current.hint, createdAt: current.createdAt, createdBy: creator?.name ?? null, lastUsedAt: current.lastUsedAt ?? null } : null,
      previous: previous ? { hint: previous.hint, endsAt: previous.retiredAt!, lastUsedAt: previous.lastUsedAt ?? null } : null,
    };
  },
});

/**
 * Creates the GHL webhook secret, or replaces it. The value is returned this once and stored only as a hash;
 * the one it replaces keeps working for an hour so GHL can be updated without a booking being refused.
 */
export const rotateGhlSecret = staffMutation({
  args: {},
  adminOnly: true,
  handler: async (ctx): Promise<{ secret: string; hint: string }> => {
    const now = Date.now();
    for (const row of await ghlSecrets(ctx)) {
      if (row.retiredAt === undefined) await ctx.db.patch(row._id, { retiredAt: now + GHL_SECRET_GRACE_MS });
    }
    const secret = newGhlSecret();
    await ctx.db.insert("ghlWebhookSecrets", { hash: ghlSecretHash(secret)!, hint: ghlSecretHint(secret), createdAt: now, createdBy: ctx.staff._id });
    return { secret, hint: ghlSecretHint(secret) };
  },
});

/** Ends a replaced secret's hour of grace at once (when it may have leaked). */
export const endPreviousGhlSecret = staffMutation({
  args: {},
  adminOnly: true,
  handler: async (ctx) => {
    const now = Date.now();
    for (const row of await ghlSecrets(ctx)) {
      if (row.retiredAt !== undefined && row.retiredAt > now) await ctx.db.patch(row._id, { retiredAt: now });
    }
    return null;
  },
});

// ── The confirmation link ────────────────────────────────────────────────────────────────────────

export type ConfirmResult = { status: "ok"; key: string } | { status: "invalid" } | { status: "limited" };

/**
 * The calendar on /book-a-call reported a booking: a link key for its confirmation page. The booking id comes
 * from the browser, so it proves nothing by itself: the page shows details only once Cal.com's signed webhook
 * has confirmed that booking, and an id the webhook never confirms shows nothing at all.
 */
/**
 * What the confirmation page's request carried about the visitor (src/lib/attribution/request.ts): campaign
 * visits, the advertising choice, and Meta's browser facts. Checked again here; nothing unchecked is kept.
 */
function bookingFacts(journey: JourneyArg | undefined, now: number): { touches: Doc<"demoBookings">["touches"]; meta: Doc<"demoBookings">["meta"] } {
  if (!journey) return { touches: undefined, meta: undefined };
  const facts = checkedJourney(journey, now);
  const first = facts.attribution?.first;
  const last = facts.attribution?.last;
  return {
    touches: first || last ? { ...(first ? { first } : {}), ...(last ? { last } : {}) } : undefined,
    meta:
      facts.consentAt === undefined && !facts.adsAllowed
        ? undefined
        : { adsAllowed: facts.adsAllowed, ...(facts.consentAt !== undefined ? { consentAt: facts.consentAt } : {}), ...(facts.fbp ? { fbp: facts.fbp } : {}), ...(facts.fbc ? { fbc: facts.fbc } : {}), ...(facts.userAgent ? { userAgent: facts.userAgent } : {}) },
  };
}

/** The choice to keep: a newer one replaces an older one, either way. */
function newerMeta(existing: Doc<"demoBookings">["meta"], incoming: Doc<"demoBookings">["meta"]): Doc<"demoBookings">["meta"] | null {
  if (!incoming) return null;
  if (!existing) return incoming;
  if ((incoming.consentAt ?? 0) < (existing.consentAt ?? 0)) return null;
  const same = existing.adsAllowed === incoming.adsAllowed && existing.consentAt === incoming.consentAt && existing.fbp === incoming.fbp && existing.fbc === incoming.fbc;
  return same ? null : incoming;
}

export const confirm = serverMutation({
  args: { uid: v.string(), visitorKey: v.string(), attribution: v.optional(v.object({ source: v.optional(v.string()), medium: v.optional(v.string()), campaign: v.optional(v.string()) })), journey: v.optional(journeyArg) },
  handler: async (ctx, args): Promise<ConfirmResult> => {
    const uid = args.uid.trim();
    if (!UID.test(uid)) return { status: "invalid" };
    if (!(await allow(ctx, `demo-confirm:${args.visitorKey.slice(0, 64)}`, 10, HOUR)) || !(await allowShared(ctx, "demo-confirm:all", 600, HOUR))) return { status: "limited" };
    const now = Date.now();
    const plain = (value?: string) => (value && /^[\w.-]{1,80}$/.test(value) ? value : undefined);
    const attribution = args.attribution ? { source: plain(args.attribution.source), medium: plain(args.attribution.medium), campaign: plain(args.attribution.campaign) } : undefined;
    const { touches, meta } = bookingFacts(args.journey, now);
    // The latest campaign visit names the booking's source when the redirect itself carried none.
    const lastTouch = touches?.last ?? touches?.first;
    const source = attribution?.source || attribution?.campaign ? attribution : lastTouch ? { source: plain(lastTouch.source), medium: plain(lastTouch.medium), campaign: plain(lastTouch.campaign) } : undefined;
    const row = await rowFor(ctx, uid);
    if (!row) {
      await ctx.db.insert("demoBookings", { uid, status: "pending", events: [], firstSeenAt: now, updatedAt: now, ...(source ? { attribution: source } : {}), ...(touches ? { touches } : {}), ...(meta ? { meta } : {}) });
    } else {
      const nextMeta = newerMeta(row.meta, meta);
      const patch = { ...(!row.attribution && source ? { attribution: source } : {}), ...(!row.touches && touches ? { touches } : {}), ...(nextMeta ? { meta: nextMeta } : {}) };
      if (Object.keys(patch).length) await ctx.db.patch(row._id, { ...patch, updatedAt: now });
      // The webhook may already have confirmed it: this request may be what makes it countable.
      const latest = (await ctx.db.get(row._id))!;
      if (!row.touches && touches) await calTouches(ctx, latest);
      await queueBookingSchedule(ctx, latest);
      await queueGhlFromBooking(ctx, latest, latest.status === "cancelled" ? "cancelled" : "booked");
    }
    const key = newKey();
    await ctx.db.insert("demoBookingKeys", { hash: keyHash(key), kind: "confirm", uid, createdAt: now, expiresAt: now + CONFIRM_KEY_LIFE_MS });
    return { status: "ok", key };
  },
});

/** The Recruiter offer as the confirmation page shows it, decided on the server from the booking and its company. */
async function offerView(ctx: QueryCtx, row: Doc<"demoBookings">, now: number) {
  const billing = billingState();
  const terms = recruiterTerms();
  if (!row.companyId || !billing.connected) {
    // Not linked to a company yet: whether the offer can be bought is decided after sign-in.
    const open = recruiterCheckoutOn() && billing.connected;
    return { state: open ? ("available" as const) : ("closed" as const), terms, progress: null };
  }
  const account = await accountFor(ctx, row.companyId, billing.env);
  // Recruiter is part of every full plan (Essentials, Operate, Expand): nothing to buy there.
  if (account && (account.plan === "recruiter" || isFullPlan(account.plan))) {
    const intro = await introFor(ctx, row.companyId, billing.env);
    return { state: account.plan === "recruiter" ? (intro && (intro.state === "claimed" || intro.state === "ended") ? ("purchased" as const) : ("subscribed" as const)) : ("included" as const), terms, progress: await recruiterProgress(ctx, row.companyId) };
  }
  const intro = await introFor(ctx, row.companyId, billing.env);
  if (intro?.state === "reserved" && intro.reservedUntil > now) return { state: "processing" as const, terms, progress: null };
  if (account?.autumnPlanId === AUTUMN.recruiterIntroPlan) return { state: "purchased" as const, terms, progress: await recruiterProgress(ctx, row.companyId) };
  const verdict = await introEligibility(ctx, { companyId: row.companyId, env: billing.env, account, now });
  const state = verdict.kind === "eligible" ? ("available" as const) : verdict.kind === "closed" ? ("closed" as const) : ("unavailable" as const);
  return { state, terms, progress: null };
}

/**
 * The confirmation page. Answers only for a valid key, and only with what that booking's own page shows: the
 * appointment (once verified), its management links, the call-preparation answer, and the Recruiter offer's
 * state. Never the attendee's name or email.
 */
export const view = publicQuery({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const key = await keyFor(ctx, args.key, "confirm", now);
    if (key === null) return { state: "invalid" as const };
    if (key === "expired") return { state: "expired" as const };
    const found = await current(ctx, key.uid);
    if (!found) return { state: "invalid" as const };
    const { row, moved } = found;
    const phase = phaseOf({ status: row.status, firstSeenAt: row.firstSeenAt, endTime: row.endTime }, now);
    if (phase === "confirming") return { state: "confirming" as const };
    if (phase === "unconfirmed") return { state: "unconfirmed" as const };
    const verified = phase === "confirmed" || phase === "requested";
    return {
      state: phase,
      rescheduled: moved,
      booking: {
        title: row.title ?? "Selestial demo",
        startTime: row.startTime ?? null,
        endTime: row.endTime ?? null,
        timeZone: row.timeZone ?? null,
        host: row.hostName ?? null,
        location: row.location ?? null,
        // A join link is the appointment's own, shown only while the appointment is on.
        meetingUrl: verified ? (row.meetingUrl ?? null) : null,
        // GHL appointments are changed from the links in GHL's own confirmation email: there is no public URL for them.
        links: verified && !isGhlUid(row.uid) && !isIclosedUid(row.uid) ? manageLinks(row.uid) : null,
      },
      /**
       * For the confirmed-booking conversion (Meta Pixel "Schedule"): an opaque reference to this booking, the
       * same on every visit, so the browser and Meta can count it once; and whether it was confirmed recently
       * enough (48 hours, Meta's deduplication window) to count at all. Never the uid itself.
       */
      conversion: phase === "confirmed" && row.verifiedAt !== undefined ? await conversionOf(ctx, row, now) : null,
      focus: row.focus ?? null,
      offer: await offerView(ctx, row, now),
      /** Whether this page may ask for permission to text about the appointment, and the answer so far. Never a number. */
      texts: phase === "confirmed" ? await textOffer(ctx, row) : null,
    };
  },
});

/**
 * The booking chain's conversion: the reference of its FIRST booking, so a reschedule is the same appointment (the
 * same event id as the server copy, convex/lib/demo/schedule.ts), and fresh only within 48 hours of the first
 * confirmation.
 */
async function conversionOf(ctx: QueryCtx, row: Doc<"demoBookings">, now: number): Promise<{ ref: string; fresh: boolean; provider: "cal" | "ghl" | "iclosed" }> {
  const chain = await chainTo(ctx, row);
  const confirmedAt = firstVerifiedAt(chain) ?? row.verifiedAt ?? now;
  return { ref: conversionRef(chain[0].uid), fresh: now - confirmedAt < 48 * HOUR, provider: providerOf(row) };
}

export type NoteConsentResult = { status: "ok" } | { status: "invalid" } | { status: "limited" };

/**
 * The visitor made (or changed) their cookie choice on the confirmation page itself: the web server passes what
 * the request now carries. A "yes" can make the confirmed booking countable as Meta's "Schedule"; a "no" stops an
 * unsent one (the choice is checked again at the moment of sending).
 */
export const noteConsent = serverMutation({
  args: { key: v.string(), visitorKey: v.string(), journey: journeyArg },
  handler: async (ctx, args): Promise<NoteConsentResult> => {
    if (!(await allow(ctx, `demo-consent:${args.visitorKey.slice(0, 64)}`, 20, HOUR))) return { status: "limited" };
    const now = Date.now();
    const key = await keyFor(ctx, args.key, "confirm", now);
    if (!key || key === "expired") return { status: "invalid" };
    const found = await current(ctx, key.uid);
    if (!found) return { status: "invalid" };
    const { touches, meta } = bookingFacts(args.journey, now);
    const nextMeta = newerMeta(found.row.meta, meta);
    const patch = { ...(!found.row.touches && touches ? { touches } : {}), ...(nextMeta ? { meta: nextMeta } : {}) };
    if (Object.keys(patch).length) await ctx.db.patch(found.row._id, { ...patch, updatedAt: now });
    await queueBookingSchedule(ctx, (await ctx.db.get(found.row._id))!);
    await queueGhlFromBooking(ctx, (await ctx.db.get(found.row._id))!, found.row.status === "cancelled" ? "cancelled" : "booked");
    return { status: "ok" };
  },
});

// ── What the page writes ─────────────────────────────────────────────────────────────────────────

export type SaveFocusResult = { status: "saved"; focus: DemoFocus } | { status: "invalid" } | { status: "limited" };

/** "What would you most like Selestial to help with?": one answer per booking, changeable, never duplicated. */
export const saveFocus = serverMutation({
  args: { key: v.string(), focus: demoFocusValidator, visitorKey: v.string() },
  handler: async (ctx, args): Promise<SaveFocusResult> => {
    if (!(await allow(ctx, `demo-focus:${args.visitorKey.slice(0, 64)}`, 30, HOUR))) return { status: "limited" };
    const now = Date.now();
    const key = await keyFor(ctx, args.key, "confirm", now);
    if (!key || key === "expired") return { status: "invalid" };
    const found = await current(ctx, key.uid);
    if (!found || found.row.status === "pending") return { status: "invalid" };
    // A staff correction stands until staff change it. The person's choice is still written down for them to see.
    if (found.row.focusSource === "staff") {
      if (found.row.focus !== args.focus) await focusChanged(ctx, found.row, args.focus, "page", false);
      return { status: "saved", focus: args.focus };
    }
    if (found.row.focus !== args.focus || found.row.focusSource !== "page") {
      const topicless = found.row.prep ? { prep: { ...found.row.prep, topic: found.row.focus === args.focus ? found.row.prep.topic : undefined } } : {};
      await ctx.db.patch(found.row._id, { focus: args.focus, focusSource: "page", focusAt: now, updatedAt: now, ...topicless });
      await focusChanged(ctx, found.row, args.focus, "page", true);
    }
    return { status: "saved", focus: args.focus };
  },
});

export type HandoffResult = { status: "ok"; handoff: string } | { status: "invalid" } | { status: "limited" };

/**
 * A short-lived key that carries this booking through sign-up into /app/recruiter-start, so the confirmation
 * link itself never travels. Only for a verified booking that is still on.
 */
export const handoff = serverMutation({
  args: { key: v.string(), visitorKey: v.string() },
  handler: async (ctx, args): Promise<HandoffResult> => {
    if (!(await allow(ctx, `demo-handoff:${args.visitorKey.slice(0, 64)}`, 20, HOUR))) return { status: "limited" };
    const now = Date.now();
    const key = await keyFor(ctx, args.key, "confirm", now);
    if (!key || key === "expired") return { status: "invalid" };
    const found = await current(ctx, key.uid);
    if (!found || (found.row.status !== "accepted" && found.row.status !== "requested")) return { status: "invalid" };
    const handoffKey = newKey();
    await ctx.db.insert("demoBookingKeys", { hash: keyHash(handoffKey), kind: "handoff", uid: found.row.uid, createdAt: now, expiresAt: now + HANDOFF_KEY_LIFE_MS });
    return { status: "ok", handoff: handoffKey };
  },
});

// ── Selestial staff ──────────────────────────────────────────────────────────────────────────────

/**
 * Whether Cal.com's bookings are getting in: its secret is set here, and when a delivery was last believed or refused
 * for its signature. A refusal means the secret in Cal.com and CAL_WEBHOOK_SECRET differ (or somebody else posted
 * there). Times only: never the secret or anything a delivery said.
 */
export const calConnection = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const accepted = await ctx.db
      .query("providerCallbacks")
      .withIndex("by_route", (q) => q.eq("route", CAL_ROUTE))
      .first();
    // One row per hour, keyed signal:route:hour (convex/lib/security/record.ts): the last key is the latest hour.
    const refusals = `access.webhook_signature_refused:${CAL_ROUTE}:`;
    const refused = await ctx.db
      .query("securityEvents")
      .withIndex("by_key", (q) => q.gte("key", refusals).lt("key", `${refusals}~`))
      .order("desc")
      .first();
    const origin = publicApiOrigin();
    const acceptedAt = accepted?.lastAcceptedAt ?? null;
    const refusedAt = refused?.at ?? null;
    const secretSet = Boolean(process.env.CAL_WEBHOOK_SECRET?.trim());
    // An accepted delivery is written down at most every ten minutes, so a refusal counts as the newer word only past that.
    const refusing = refusedAt !== null && (acceptedAt === null || refusedAt > acceptedAt + ACCEPTED_NOTE_MS);
    const { eventTypes, organizers } = allowlist();
    return {
      state: !secretSet ? ("no_secret" as const) : refusing ? ("refused" as const) : acceptedAt === null ? ("waiting" as const) : ("accepted" as const),
      acceptedAt,
      refusedAt,
      address: origin ? `${origin}${CAL_ROUTE}` : null,
      /** Without both lists, the emails and texts around a call never start (convex/lib/demo/sequence/settings.ts). */
      callsListed: eventTypes.length > 0 && organizers.length > 0,
    };
  },
});

/** HQ › Sales › Booked calls: upcoming and recent demos with what the person wants to cover, for whoever runs the call. */
export const staffList = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rows = (
      await ctx.db
        .query("demoBookings")
        .withIndex("by_first_seen", (q) => q.gte("firstSeenAt", now - 60 * 86_400_000))
        .order("desc")
        .take(200)
    ).filter((row) => row.status !== "rescheduled" && row.status !== "pending");
    const billing = billingState();
    const out = [];
    for (const row of rows.slice(0, 100)) {
      const company = row.companyId ? await ctx.db.get(row.companyId) : null;
      const intro = row.companyId && billing.connected ? await introFor(ctx, row.companyId, billing.env) : null;
      out.push({
        id: row._id,
        status: row.status,
        startTime: row.startTime ?? null,
        timeZone: row.timeZone ?? null,
        title: row.title ?? null,
        attendee: row.attendeeName ?? null,
        email: row.attendeeEmail ?? null,
        focus: row.focus ? DEMO_FOCUS_WORDS[row.focus] : null,
        focusSource: row.focusSource ?? null,
        company: company?.name ?? null,
        recruiterIntro: intro?.state ?? null,
        attended: row.attended ?? null,
        absence: row.absence ?? null,
        rescheduled: row.rescheduledFrom !== undefined,
        /** The call's time has come: attendance can be recorded. */
        past: row.startTime !== undefined && row.startTime < now,
        source: row.attribution?.source ?? null,
        provider: providerOf(row),
        fit: row.fit
          ? {
              complete: row.fit.complete,
              score: row.fit.score ?? null,
              tier: row.fit.tier ? FIT_TIER_WORDS[row.fit.tier] : null,
              flags: row.fit.flags.map((flag) => FIT_FLAG_WORDS[flag as keyof typeof FIT_FLAG_WORDS] ?? flag),
              missing: row.fit.missing?.length ?? 0,
              version: row.fit.version,
            }
          : null,
      });
    }
    /** Whether this person may see the messages around each call (convex/demoFollowUp.ts). */
    return { followUp: capabilitiesOf(ctx.staff).has("growth.read"), rows: out, focusOptions: DEMO_FOCUS.map((code) => ({ code, label: DEMO_FOCUS_WORDS[code] })) };
  },
});

/** The person who ran the call records whether it happened. The only source of "attended". */
export const markAttended = staffMutation({
  capability: "growth.edit",
  args: {
    bookingId: v.id("demoBookings"),
    attended: v.boolean(),
    /** Whose absence it was. Only "attendee", said by a person, lets Malik's missed-call note go. */
    absence: v.optional(v.union(v.literal("attendee"), v.literal("host"), v.literal("unknown"))),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.bookingId);
    if (!row) return null;
    const now = Date.now();
    await ctx.db.patch(row._id, { attended: args.attended, absence: args.attended ? undefined : (args.absence ?? "unknown"), attendedBy: ctx.staff._id, attendedAt: now, updatedAt: now });
    const recorded = (await ctx.db.get(row._id))!;
    await bookingOutcome(ctx, recorded, ctx.staff._id);
    await hostOutcome(ctx, recorded, ctx.staff._id);
    if (!args.attended && recorded.absence === "attendee") await queueGhlFromBooking(ctx, recorded, "no_show");
    if (row.companyId) await recordEvent(ctx, { companyId: row.companyId, type: args.attended ? "demo.attended" : "demo.no_show", actor: { kind: "system" }, subject: { table: "companies", id: row.companyId }, data: { source: "host" } });
    return null;
  },
});
