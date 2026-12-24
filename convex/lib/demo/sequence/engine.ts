/**
 * Keeps the messages around a sales call in step with the booking (docs/sales/demo-follow-up.md, "How it works").
 *
 * Called only with a signed, verified booking. Everything is worked out again from the booking's current record, so a
 * repeated, late or out-of-order delivery ends in the same place. Nothing is sent here: a step is planned, and
 * convex/demoSequence.ts checks everything again at the moment it would go.
 */
import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { phoneRef } from "../answers";
import { chainTo, currentOf, firstVerifiedAt } from "../chain";
import type { DemoFocus } from "../booking";
import { normalEmail, normalPhone } from "../../growth/policy";
import { checkInNote, SMS_WORDING, SMS_WORDING_VERSION, type Known } from "./copy";
import type { StepKind, StepState } from "./schema";
import { isFounder, isTestRecipient, isText, notASalesCall, notOurs, sequenceSettings, smsReadiness, type SequenceSettings } from "./settings";
import { businessDaysLater, MINUTE, nextIn, planOccurrence, validZone } from "./time";

type Ctx = QueryCtx | MutationCtx;
type Chain = Doc<"demoChains">;
type Step = Doc<"demoSteps">;
type Booking = Doc<"demoBookings">;

// ── Records ──────────────────────────────────────────────────────────────────────────────────────

export async function note(ctx: MutationCtx, chainId: Id<"demoChains"> | null, kind: string, words: string, staffId?: Id<"staff">) {
  await ctx.db.insert("demoAudit", { ...(chainId ? { chainId } : {}), kind, words: words.slice(0, 400), at: Date.now(), ...(staffId ? { staffId } : {}) });
}

/** Something for a person, once per key while it is open. */
export async function openDemoTask(ctx: MutationCtx, chainId: Id<"demoChains"> | null, key: string, title: string, detail?: string) {
  const same = await ctx.db
    .query("demoTasks")
    .withIndex("by_key", (q) => q.eq("key", key))
    .collect();
  if (same.some((row) => row.doneAt === undefined)) return;
  await ctx.db.insert("demoTasks", { ...(chainId ? { chainId } : {}), key, title: title.slice(0, 200), ...(detail ? { detail: detail.slice(0, 500) } : {}), at: Date.now() });
}

export async function closeTasks(ctx: MutationCtx, chainId: Id<"demoChains">, prefix: string, staffId?: Id<"staff">) {
  const rows = await ctx.db
    .query("demoTasks")
    .withIndex("by_chain", (q) => q.eq("chainId", chainId))
    .collect();
  for (const row of rows) if (row.doneAt === undefined && row.key.startsWith(prefix)) await ctx.db.patch(row._id, { doneAt: Date.now(), ...(staffId ? { doneBy: staffId } : {}) });
}

export const stepsOf = (ctx: Ctx, chainId: Id<"demoChains">) =>
  ctx.db
    .query("demoSteps")
    .withIndex("by_chain", (q) => q.eq("chainId", chainId))
    .collect();

export const isOpen = (step: Pick<Step, "state">) => step.state === "scheduled" || step.state === "review";
/** It went, or may have: never made again. */
export const mayHaveGone = (state: StepState) => state === "sending" || state === "sent" || state === "delivered" || state === "unconfirmed";

export async function closeStep(ctx: MutationCtx, step: Step, state: Extract<StepState, "skipped" | "canceled" | "suppressed" | "failed">, reason: string, next?: string) {
  await ctx.db.patch(step._id, { state, reason: reason.slice(0, 200), next: next?.slice(0, 200), updatedAt: Date.now() });
  if (step.kind === "prep") await closeTasks(ctx, step.chainId, "draft:");
}

async function cancelOpen(ctx: MutationCtx, chainId: Id<"demoChains">, reason: string, which: (step: Step) => boolean = () => true) {
  for (const step of await stepsOf(ctx, chainId)) if (isOpen(step) && which(step)) await closeStep(ctx, step, "canceled", reason);
}

const PER_CHAIN = new Set<StepKind>(["confirmation", "prep", "no_show", "recap", "check_in", "canceled", "text_confirmation", "text_canceled"]);

/** Plans a step once. Asking again for the same effect gives back the first one, whatever became of it. */
export async function ensureStep(ctx: MutationCtx, chain: Chain, input: { kind: StepKind; dueAt: number; skip?: string; review?: string }): Promise<Step> {
  const effectKey = PER_CHAIN.has(input.kind) ? `${chain.rootUid}:${input.kind}` : `${chain.rootUid}:${chain.occurrence}:${input.kind}`;
  const existing = await ctx.db
    .query("demoSteps")
    .withIndex("by_effect", (q) => q.eq("effectKey", effectKey))
    .first();
  if (existing) return existing;
  const now = Date.now();
  const state = input.skip ? "skipped" : input.review ? "review" : "scheduled";
  const id = await ctx.db.insert("demoSteps", {
    chainId: chain._id,
    kind: input.kind,
    occurrence: chain.occurrence,
    effectKey,
    sender: isFounder(input.kind) ? "malik" : "selestial",
    channel: isText(input.kind) ? "sms" : "email",
    dueAt: input.dueAt,
    state,
    ...(input.skip || input.review ? { reason: (input.skip ?? input.review)!.slice(0, 200) } : {}),
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  });
  // A step waiting for approval is looked at once more at its time, so an unapproved one is closed and never goes late.
  if (state !== "skipped") await ctx.scheduler.runAt(Math.max(input.dueAt, now), internal.demoSequence.deliver, { stepId: id });
  return (await ctx.db.get(id))!;
}

// ── What is known ────────────────────────────────────────────────────────────────────────────────

/** The answers as they stand now: a staff correction, else the prep page, else the booking form. */
export function knownFrom(booking: Booking): Known {
  const prep = booking.prep;
  return { name: booking.attendeeName ?? null, company: prep?.company?.value ?? null, focus: booking.focus ?? null, topic: prep?.topic ?? null, tools: prep?.tools?.value ?? null, teamSize: prep?.teamSize?.value ?? null };
}

export async function bookingOf(ctx: Ctx, chain: Chain): Promise<Booking | null> {
  const row = await ctx.db
    .query("demoBookings")
    .withIndex("by_uid", (q) => q.eq("uid", chain.currentUid))
    .unique();
  return row ? currentOf(ctx, row) : null;
}

/** The chain that follows a booking, wherever in its run of reschedules the booking is. */
export async function chainFor(ctx: Ctx, booking: Booking): Promise<Chain | null> {
  for (const row of await chainTo(ctx, booking)) {
    const chain = await ctx.db
      .query("demoChains")
      .withIndex("by_root", (q) => q.eq("rootUid", row.uid))
      .first();
    if (chain) return chain;
  }
  return null;
}

// ── The booking changed ──────────────────────────────────────────────────────────────────────────

export type Delivery = { trigger: "created" | "requested" | "rescheduled" | "cancelled" | "rejected" | "updated"; occurredAt: number | null; organizerEmail: string | null; sms: string | null };

/** A signed delivery was applied to a booking (convex/demoBookings.ts webhookReceived). The only automatic way in. */
export async function bookingDelivered(ctx: MutationCtx, booking: Booking, delivery: Delivery) {
  const settings = await sequenceSettings(ctx);
  const latest = await currentOf(ctx, booking);
  let chain = await chainFor(ctx, latest);
  if (!chain) {
    if (settings.mode === "off" || latest.status !== "accepted") return;
    chain = await enroll(ctx, latest, settings, delivery);
    if (!chain) return;
  }
  await syncChain(ctx, chain, settings);
  if (delivery.sms) {
    const after = (await ctx.db.get(chain._id))!;
    const phone = normalPhone(delivery.sms);
    if (phone && after.state === "upcoming") await recordConsent(ctx, after, latest, phone, "cal_form");
  }
}

async function enroll(ctx: MutationCtx, booking: Booking, settings: SequenceSettings, delivery: Delivery): Promise<Chain | null> {
  const now = Date.now();
  if (notASalesCall(booking)) return null;
  const rows = await chainTo(ctx, booking);
  // The first booking must itself have been seen, after this was turned on. A move of an older booking, or one that
  // arrives before its original, starts nothing: people already booked are only ever written to by staff.
  if (settings.activatedAt === undefined || rows[0].events.length === 0) return null;
  if ((firstVerifiedAt(rows) ?? 0) < settings.activatedAt || (delivery.occurredAt !== null && delivery.occurredAt < settings.activatedAt)) return null;
  if (!booking.startTime || booking.startTime <= now) return null;
  return makeChain(ctx, rows[0].uid, booking, "webhook", delivery.organizerEmail);
}

/** A chain for a booking, with no steps yet. Null when nobody can be written to. */
export async function makeChain(ctx: MutationCtx, rootUid: string, booking: Booking, origin: "webhook" | "staff", organizerEmail: string | null): Promise<Chain | null> {
  const now = Date.now();
  const email = normalEmail(booking.attendeeEmail);
  if (!email || !booking.startTime) return null;
  const earlier = await ctx.db
    .query("demoChains")
    .withIndex("by_email", (q) => q.eq("email", email))
    .collect();
  let introduced = false;
  for (const other of earlier) {
    if (other.state === "attended") introduced = true;
    for (const step of await stepsOf(ctx, other._id)) {
      if (step.kind === "prep" && (mayHaveGone(step.state) || isOpen(step))) introduced = true;
      // They booked again: a missed-call note or a nudge about the last call is out of date.
      if (isOpen(step) && (step.kind === "no_show" || step.kind === "check_in")) await closeStep(ctx, step, "canceled", "They booked again");
    }
  }
  // Attendance recorded before this existed counts too.
  if (!introduced) {
    const known = await ctx.db
      .query("demoBookings")
      .withIndex("by_attendee_email", (q) => q.eq("attendeeEmail", email))
      .take(50);
    introduced = known.some((row) => row.attended === true);
  }
  const id = await ctx.db.insert("demoChains", {
    rootUid,
    currentUid: booking.uid,
    email,
    ...(booking.attendeeName ? { name: booking.attendeeName } : {}),
    ...(booking.timeZone ? { timeZone: booking.timeZone } : {}),
    startTime: booking.startTime,
    endTime: booking.endTime ?? booking.startTime + 30 * MINUTE,
    occurrence: 0,
    occurrenceKey: "",
    occurrenceAt: now,
    bookedAt: now,
    state: "waiting",
    replyKey: hexKey(),
    ...(introduced ? { priorContact: true } : {}),
    test: isTestRecipient(email, organizerEmail),
    origin,
    ...(booking.attribution?.source ? { source: booking.attribution.source } : {}),
    createdAt: now,
    updatedAt: now,
  });
  return (await ctx.db.get(id))!;
}

function hexKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

const PAST_CALL = new Set<Chain["state"]>(["needs_outcome", "attended", "no_show", "host_missed", "closed"]);

/** Brings a chain into line with its booking as it is now. Safe to run any number of times. */
export async function syncChain(ctx: MutationCtx, before: Chain, settings: SequenceSettings) {
  const now = Date.now();
  const booking = await bookingOf(ctx, before);
  if (!booking) {
    await cancelOpen(ctx, before._id, "The booking no longer exists");
    await ctx.db.patch(before._id, { state: "closed", updatedAt: now });
    return;
  }
  const email = normalEmail(booking.attendeeEmail) ?? before.email;
  const person = { currentUid: booking.uid, email, ...(booking.attendeeName ? { name: booking.attendeeName } : {}), ...(booking.timeZone ? { timeZone: booking.timeZone } : {}), updatedAt: now };

  if (booking.status === "cancelled") {
    if (before.state === "canceled") return;
    await ctx.db.patch(before._id, { ...person, state: "canceled", hold: undefined });
    await cancelOpen(ctx, before._id, "The booking was canceled");
    await closeTasks(ctx, before._id, "");
    const chain = (await ctx.db.get(before._id))!;
    // Only someone who was told about the appointment is told it's off, and only while that is news.
    if (before.occurrence > 0 && before.startTime > now && settings.mode !== "off") {
      await ensureStep(ctx, chain, { kind: "canceled", dueAt: now, skip: notOurs("canceled", settings) ?? undefined });
      if (settings.sms.changes) await ensureStep(ctx, chain, { kind: "text_canceled", dueAt: now });
    }
    return;
  }
  if (booking.status === "requested") {
    // A move the host still has to approve: the old time is off and nothing is confirmed yet.
    await cancelOpen(ctx, before._id, "Waiting for the host to confirm the time", (step) => step.kind !== "prep");
    await ctx.db.patch(before._id, { ...person, state: "waiting" });
    return;
  }
  if (booking.status !== "accepted" || !booking.startTime) return;

  const occurrenceKey = `${booking.uid}:${booking.startTime}`;
  if (occurrenceKey === before.occurrenceKey && before.state !== "waiting") {
    const end = booking.endTime ?? before.endTime;
    if (before.email !== email || before.name !== (booking.attendeeName ?? before.name) || before.timeZone !== (booking.timeZone ?? before.timeZone) || before.endTime !== end) await ctx.db.patch(before._id, { ...person, endTime: end });
    return;
  }
  // A call already held or missed doesn't restart because its record was touched; a genuinely new time does.
  if (PAST_CALL.has(before.state) && booking.startTime <= now) return;

  const first = before.occurrence === 0;
  const moved = !first && occurrenceKey !== before.occurrenceKey;
  await cancelOpen(ctx, before._id, "The time changed", (step) => step.kind !== "prep");
  const steps = await stepsOf(ctx, before._id);
  const intro = steps.find((step) => step.kind === "prep");
  await ctx.db.patch(before._id, {
    ...person,
    startTime: booking.startTime,
    endTime: booking.endTime ?? booking.startTime + 30 * MINUTE,
    occurrence: before.occurrence + (first || moved ? 1 : 0),
    occurrenceKey,
    occurrenceAt: now,
    state: "upcoming",
    // They moved it: whatever was on hold about the old time is settled.
    hold: undefined,
    ...(before.email !== email ? { founderPaused: before.founderPaused ?? { at: now, reason: "The booking’s email address changed" } } : {}),
  });
  const chain = (await ctx.db.get(before._id))!;
  if (settings.mode === "off" || booking.startTime <= now) return;
  const zone = validZone(chain.timeZone) ? chain.timeZone : null;
  const introAt = intro && (isOpen(intro) || mayHaveGone(intro.state)) ? (intro.sentAt ?? intro.dueAt) : null;
  const staffMade = chain.origin === "staff";
  const plan = planOccurrence({ now, start: chain.startTime, zone, timing: settings.timing, occurrence: chain.occurrence, introAt, introPossible: notOurs("prep", settings) === null && !staffMade });
  for (const planned of plan) {
    // An existing booking staff opened by hand gets its personal note from staff and no notice about being booked.
    if (staffMade && (planned.kind === "prep" || planned.kind === "confirmation")) continue;
    const skip = notOurs(planned.kind, settings) ?? planned.skip;
    const review = planned.kind !== "prep" ? undefined : prepReview(chain, booking, settings, zone);
    await ensureStep(ctx, chain, { kind: planned.kind, dueAt: planned.dueAt, ...(skip ? { skip } : review ? { review } : {}) });
  }
  if (first && settings.sms.confirmation) await ensureStep(ctx, chain, { kind: "text_confirmation", dueAt: now + MINUTE });
  if (moved && settings.sms.changes) await ensureStep(ctx, chain, { kind: "text_rescheduled", dueAt: now });
  if (!booking.meetingUrl) await openDemoTask(ctx, chain._id, `link:${chain._id}`, "This call has no meeting link", "Add one to the booking in Cal.com. The 15-minute reminder can’t go without it.");
  else await closeTasks(ctx, chain._id, "link:");
  // Their own website, looked at once, in the background. The note never waits for it.
  if (first && !staffMade && settings.research.mode !== "off") {
    const prep = await ensureStep(ctx, chain, { kind: "prep", dueAt: now });
    if (isOpen(prep)) await ctx.scheduler.runAfter(0, internal.demoResearch.start, { chainId: chain._id, automatic: true });
  }
}

/** Why this person's introduction needs a person to look first, if it does. */
function prepReview(chain: Chain, booking: Booking, settings: SequenceSettings, zone: string | null): string | undefined {
  if (chain.priorContact) return "They’ve heard from Malik, or had a call, before";
  if (!zone) return "Their time zone isn’t known";
  if (settings.prepReview) return "Every note is set to be approved first";
  if (booking.prep?.conflicts?.length) return "The booking form gave two different answers";
  return undefined;
}

// ── The answers changed ──────────────────────────────────────────────────────────────────────────

/** They picked something on the prep page. Unsent notes are written from the answers at the moment they go, so only drafts need a look. */
export async function focusChanged(ctx: MutationCtx, booking: Booking, focus: DemoFocus, source: "page" | "staff", applied: boolean, staffId?: Id<"staff">) {
  const chain = await chainFor(ctx, booking);
  if (!chain) return;
  await note(ctx, chain._id, applied ? "answer" : "answer_kept", applied ? `${source === "staff" ? "Staff set" : "They chose"} “${focus}” (was ${booking.focus ?? "not answered"})` : `They chose “${focus}” on the prep page; the staff correction “${booking.focus}” stands`, staffId);
  if (!applied) await openDemoTask(ctx, chain._id, `answer:${chain._id}`, "They picked a different topic from the one staff set", "Check which is right before the call.");
}

// ── After the call ───────────────────────────────────────────────────────────────────────────────

/** The person who ran the call said what happened. Nothing else decides it: not the clock, the calendar or a click. */
export async function bookingOutcome(ctx: MutationCtx, booking: Booking, staffId: Id<"staff">) {
  const chain = await chainFor(ctx, booking);
  if (!chain || booking.attended === undefined || chain.state === "canceled") return;
  const settings = await sequenceSettings(ctx);
  const now = Date.now();
  const state = booking.attended ? "attended" : booking.absence === "attendee" ? "no_show" : booking.absence === "host" ? "host_missed" : "needs_outcome";
  await ctx.db.patch(chain._id, { state, outcomeAt: now, outcomeBy: staffId, updatedAt: now });
  await closeTasks(ctx, chain._id, "outcome:", staffId);
  await note(ctx, chain._id, "outcome", { attended: "The call happened", no_show: "They didn’t come", host_missed: "Selestial missed the call", needs_outcome: "It didn’t happen; whose absence it was isn’t recorded" }[state], staffId);
  // A changed mind undoes what the last answer planned and hasn't sent.
  await cancelOpen(ctx, chain._id, "The outcome was changed", (step) => (step.kind === "no_show" && state !== "no_show") || ((step.kind === "recap" || step.kind === "check_in") && state !== "attended"));
  if (settings.mode === "off") return;
  const after = (await ctx.db.get(chain._id))!;
  if (state === "attended") {
    if (after.notes) await planRecap(ctx, after, settings);
    else await openDemoTask(ctx, chain._id, `recap:${chain._id}`, "Write down what was agreed on the call", "The recap is written from your notes only, and waits for your approval.");
  }
  if (state === "no_show") {
    const zone = validZone(chain.timeZone) ? chain.timeZone : null;
    const due = Math.max(now, chain.endTime);
    const existing = (await stepsOf(ctx, chain._id)).find((step) => step.kind === "no_show");
    if (existing?.state === "canceled" && existing.attempts === 0) await reopen(ctx, existing, zone ? nextIn(due, zone, settings.timing.founderWindow) : due);
    else await ensureStep(ctx, after, { kind: "no_show", dueAt: zone ? nextIn(due, zone, settings.timing.founderWindow) : due, skip: notOurs("no_show", settings) ?? undefined, review: personalReview(after, settings) });
  }
  if (state === "host_missed") await openDemoTask(ctx, chain._id, `host:${chain._id}`, "Selestial missed this call", "Write to them yourself. No automatic note goes, and none blames them.");
}

export async function reopen(ctx: MutationCtx, step: Step, dueAt: number) {
  await ctx.db.patch(step._id, { state: "scheduled", dueAt, reason: undefined, next: undefined, updatedAt: Date.now() });
  await ctx.scheduler.runAt(Math.max(dueAt, Date.now()), internal.demoSequence.deliver, { stepId: step._id });
}

/** After the first note, more personal email waits for a person unless replies are known to arrive here. */
export function personalReview(chain: Chain, settings: SequenceSettings): string | undefined {
  if (chain.founderPaused) return chain.founderPaused.reason;
  if (!validZone(chain.timeZone)) return "Their time zone isn’t known";
  if (settings.repliesVerifiedAt === undefined) return "Nobody has confirmed that replies to Malik arrive here, so a reply could have been missed";
  return undefined;
}

export async function planRecap(ctx: MutationCtx, chain: Chain, settings: SequenceSettings) {
  if (!chain.notes || chain.state !== "attended") return;
  const step = await ensureStep(ctx, chain, { kind: "recap", dueAt: Date.now() + 30 * MINUTE, skip: notOurs("recap", settings) ?? undefined, review: "Malik approves every recap" });
  if (step.state === "canceled" && step.attempts === 0) await ctx.db.patch(step._id, { state: "review", reason: "Malik approves every recap", dueAt: Date.now() + 30 * MINUTE, updatedAt: Date.now() });
  await closeTasks(ctx, chain._id, "recap:");
}

/** Two business days after the recap went: at most one, and only about something really shared. */
export async function planCheckIn(ctx: MutationCtx, chain: Chain, settings: SequenceSettings, sentAt: number) {
  const zone = validZone(chain.timeZone) ? chain.timeZone : null;
  if (!chain.notes || !zone || notOurs("check_in", settings)) return;
  if (chain.notes.nextStep || !checkInNote({ name: null, company: null, focus: null, topic: null, tools: null, teamSize: null }, chain.notes)) return;
  const due = nextIn(businessDaysLater(sentAt, zone, settings.timing.checkInBusinessDays), zone, settings.timing.founderWindow);
  await ensureStep(ctx, chain, { kind: "check_in", dueAt: due, review: personalReview(chain, settings) });
}

// ── Permission to text ───────────────────────────────────────────────────────────────────────────

export async function consentOf(ctx: Ctx, chain: Chain, booking: Booking | null): Promise<Doc<"demoSmsConsents"> | null> {
  const last = await ctx.db
    .query("demoSmsConsents")
    .withIndex("by_chain", (q) => q.eq("chainId", chain._id))
    .order("desc")
    .first();
  if (!last || last.revokedAt !== undefined || last.email !== chain.email) return null;
  // The number they agreed for must still be the booking's. A new number needs a new yes.
  return booking?.prep?.phoneRef === phoneRef(last.phone) ? last : null;
}

export async function recordConsent(ctx: MutationCtx, chain: Chain, booking: Booking, phone: string, source: "cal_form" | "confirmation_page"): Promise<boolean> {
  if (booking.prep?.phoneRef !== phoneRef(phone)) return false;
  const standing = await consentOf(ctx, chain, booking);
  if (standing?.phone === phone) return true;
  await ctx.db.insert("demoSmsConsents", { chainId: chain._id, email: chain.email, phone, bookingUid: booking.uid, source, wordingVersion: SMS_WORDING_VERSION, wording: SMS_WORDING, at: Date.now() });
  await note(ctx, chain._id, "text_consent", `Agreed to appointment texts (${source === "cal_form" ? "booking form" : "confirmation page"})`);
  return true;
}

/** What the confirmation page may ask. Null (nothing shown) unless a text could really follow. */
export async function textOffer(ctx: Ctx, booking: Booking): Promise<{ agreed: boolean; wording: string } | null> {
  const settings = await sequenceSettings(ctx);
  if (settings.mode === "off" || !(settings.sms.join || settings.sms.confirmation || settings.sms.changes) || !booking.prep?.phoneRef) return null;
  const chain = await chainFor(ctx, booking);
  if (!chain || chain.state !== "upcoming" || !(await smsReadiness(ctx, settings, Date.now())).ready) return null;
  return { agreed: (await consentOf(ctx, chain, booking)) !== null, wording: SMS_WORDING };
}

