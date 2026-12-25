/**
 * Everything checked at the moment a message would go, and what is written then (docs/sales/demo-follow-up.md, "At the
 * moment of sending"). Planning a step never means it goes: the booking, the person's choices and the switches are read
 * again here, and the answer is one of: send this, not yet, or no and why.
 */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { siteOrigin } from "../../dispatch/links";
import { emailAssets } from "../../email/templates/shared";
import { sendBlocked } from "../../environment";
import { conversationOf, growthSettings } from "../../growth/records";
import { SELESTIAL_POSTAL_ADDRESS } from "../../growth/unsubscribe";
import { countSegments } from "../../messagingBilling/segments";
import { manageLinks } from "../booking";
import { appointmentEmail, appointmentText, basisOf, checkInNote, founderEmail, joinLink, noShowNote, prepNote, recapNote, type Appointment, type Known, type Note, type Rendered } from "./copy";
import { consentOf, knownFrom } from "./engine";
import { demoSmsSender, founderSender, hostEmail, isFounder, isText, logisticsSender, notASalesCall, notOurs, sendingAllowed, smsReadiness, testHandset, testInbox, type SequenceSettings } from "./settings";
import { lastUseful, nextIn, validZone, within } from "./time";

type Ctx = QueryCtx | MutationCtx;
type Chain = Doc<"demoChains">;
type Step = Doc<"demoSteps">;
type Booking = Doc<"demoBookings">;

export const bookingUrl = () => `${siteOrigin()}/book-a-call`;
export const videoOf = (settings: SequenceSettings) => (settings.video.enabled && settings.video.checkedAt !== undefined && !settings.video.problem ? (settings.video.url ?? null) : null);

// ── Suppression ──────────────────────────────────────────────────────────────────────────────────

/** Why an address may not be written to. `hard`: the address or the provider refuses it, so nothing goes. */
export async function suppression(ctx: Ctx, address: string, channel: "email" | "sms"): Promise<{ hard: boolean; reason: string } | null> {
  const rows = await ctx.db
    .query("growthSuppressions")
    .withIndex("by_address", (q) => q.eq("address", address).eq("channel", channel))
    .collect();
  if (!rows.length) return null;
  // Asking for no more marketing doesn't cancel the emails about an appointment they booked. A bounce, a spam report or a
  // provider's own block does.
  const soft = (reason: string) => channel === "email" && (/^Unsubscribed\b/.test(reason) || /\(reply_stop\)/.test(reason));
  const hard = rows.find((row) => !soft(row.reason));
  return hard ? { hard: true, reason: hard.reason } : { hard: false, reason: rows[0].reason };
}

/** Something elsewhere at Selestial that means Malik's automatic notes should stop. */
async function handledElsewhere(ctx: Ctx, email: string): Promise<string | null> {
  const prospect = await ctx.db
    .query("prospects")
    .withIndex("by_email", (q) => q.eq("email", email))
    .filter((q) => q.eq(q.field("mergedInto"), undefined))
    .first();
  if (!prospect) return null;
  if (prospect.stage === "customer_paid") return "They’re a customer now";
  if (prospect.stage === "closed_lost") return "Their opportunity was closed";
  if (prospect.consent.email === "revoked") return "They asked for no more email";
  if (prospect.automationPausedAt !== undefined) return "Automation is paused for them in Growth";
  if ((await conversationOf(ctx, prospect._id))?.takeover) return "A person has taken over their conversation in Growth";
  return null;
}

// ── What it says ─────────────────────────────────────────────────────────────────────────────────

export function appointmentOf(chain: Chain, booking: Booking, now: number): Appointment | null {
  if (!validZone(chain.timeZone)) return null;
  const links = manageLinks(chain.currentUid);
  return { now, start: chain.startTime, end: chain.endTime, zone: chain.timeZone, joinUrl: booking.meetingUrl ?? null, reschedule: links.reschedule, cancel: links.cancel, manage: links.manage };
}

/** Whether staff's or research's own words stand: approved, and written from the answers as they are now. */
export const draftStands = (step: Step, known: Known) => step.draft?.approvedAt !== undefined && step.draft.basis === basisOf(known);

export function templateNote(step: Pick<Step, "kind">, chain: Chain, known: Known, settings: SequenceSettings): Note | null {
  switch (step.kind) {
    case "prep":
      return prepNote(known, { video: videoOf(settings), hiringVersion: settings.hiringVersion });
    case "no_show":
      return noShowNote(known, bookingUrl());
    case "recap":
      return chain.notes ? recapNote(known, chain.notes) : null;
    case "check_in":
      return chain.notes ? checkInNote(known, chain.notes) : null;
    default:
      return null;
  }
}

export function renderEmailStep(step: Step, chain: Chain, booking: Booking, settings: SequenceSettings, now: number): Rendered | null {
  const known = knownFrom(booking);
  if (isFounder(step.kind)) {
    const words = draftStands(step, known) ? { subject: step.draft!.subject, body: step.draft!.body } : templateNote(step, chain, known, settings);
    return words ? founderEmail(words, SELESTIAL_POSTAL_ADDRESS) : null;
  }
  const at = appointmentOf(chain, booking, now);
  if (!at || isText(step.kind)) return null;
  return appointmentEmail(step.kind as Parameters<typeof appointmentEmail>[0], known, at, { postal: SELESTIAL_POSTAL_ADDRESS, markUrl: emailAssets(siteOrigin()).mark });
}

export function renderText(step: Step, chain: Chain, booking: Booking, settings: SequenceSettings, now: number): string | null {
  const at = appointmentOf(chain, booking, now);
  if (!at || !(isText(step.kind) || step.kind === "join")) return null;
  return appointmentText(step.kind as Parameters<typeof appointmentText>[0], at, settings.sms);
}

// ── The decision ─────────────────────────────────────────────────────────────────────────────────

export type Outgoing = { channel: "email" | "sms"; to: string; cc?: string[]; from: string; replyTo?: string; subject?: string; text: string; html?: string; profileId?: string; headers?: Record<string, string> };
export type Decision =
  | { do: "send"; message: Outgoing; why?: string }
  | { do: "record"; message: Outgoing; why: string }
  /** `review`: what was approved no longer stands, so a person looks again. */
  | { do: "wait"; until: number | null; why: string; review?: boolean }
  | { do: "close"; state: "skipped" | "canceled" | "suppressed" | "failed"; why: string; next?: string; task?: string };

const close = (state: Extract<Decision, { do: "close" }>["state"], why: string, next?: string, task?: string): Decision => ({ do: "close", state, why, ...(next ? { next } : {}), ...(task ? { task } : {}) });

/** The state a chain must be in for a kind to make sense. */
function belongs(step: Step, chain: Chain): string | null {
  if (step.kind === "canceled" || step.kind === "text_canceled") return chain.state === "canceled" ? null : "The booking is on";
  if (step.kind === "no_show") return chain.state === "no_show" ? null : "Nobody recorded that they didn’t come";
  if (step.kind === "recap" || step.kind === "check_in") return chain.state === "attended" ? null : "The call isn’t recorded as held";
  if (chain.state !== "upcoming") return "The appointment isn’t on";
  if (step.kind !== "prep" && step.occurrence !== chain.occurrence) return "The time changed";
  return null;
}

/** Whether the text can carry this message now. A string is why it can't; the email path then stands. */
export async function textRoute(ctx: Ctx, step: Step, chain: Chain, booking: Booking, settings: SequenceSettings, now: number): Promise<{ message: Outgoing } | { why: string }> {
  if (step.fallback) return { why: "The text failed" };
  const consent = await consentOf(ctx, chain, booking);
  if (!consent) return { why: "They haven’t agreed to texts for this number" };
  const ready = await smsReadiness(ctx, settings, now);
  if (!ready.ready) return { why: ready.items.find((item) => !item.ok)!.words };
  if (await suppression(ctx, consent.phone, "sms")) return { why: "This number opted out of texts" };
  if (!validZone(chain.timeZone)) return { why: "Their time zone isn’t known" };
  if (!within(now, chain.timeZone, settings.timing.smsWindow)) return { why: `Outside texting hours in ${chain.timeZone}` };
  const month = new Date(now);
  const since = Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1);
  const used = await ctx.db
    .query("demoAttempts")
    .withIndex("by_channel_at", (q) => q.eq("channel", "sms").gte("at", since))
    .take(settings.sms.monthlyTexts);
  if (used.length >= settings.sms.monthlyTexts) return { why: "This month’s text limit is reached" };
  const text = renderText(step, chain, booking, settings, now);
  if (!text) return { why: "The meeting link can’t go in a text, and the calendar invite isn’t confirmed" };
  if (countSegments(text).tooLong) return { why: "The text is too long" };
  const sender = demoSmsSender()!;
  return { message: { channel: "sms", to: consent.phone, from: sender.from, profileId: sender.profileId, text } };
}

export async function decide(ctx: Ctx, step: Step, chain: Chain, booking: Booking | null, settings: SequenceSettings, now: number): Promise<Decision> {
  if (settings.mode === "off") return close("skipped", "Demo follow-up is turned off");
  if (!booking) return close("canceled", "The booking no longer exists");
  const founder = isFounder(step.kind);
  const approved = step.approvedAt !== undefined;
  const off = notOurs(step.kind, settings);
  if (off) return close("skipped", off);
  const other = notASalesCall(booking);
  if (other) return close("skipped", other);
  const gone = belongs(step, chain);
  if (gone) return close("canceled", gone);
  // Turning this on, or opening it to everyone, never reaches back to people who had already booked.
  if (chain.origin === "webhook" && !approved && chain.createdAt < (settings.activatedAt ?? Infinity)) return close("skipped", "Booked before this was turned on");
  const useful = lastUseful(step.kind, { dueAt: approved ? Math.max(step.dueAt, step.approvedAt!) : step.dueAt, start: chain.startTime, timing: settings.timing });
  const late = step.kind === "prep" ? close("skipped", "Too close to the call to be useful") : close("skipped", "Its time passed, and it isn’t sent late");
  if (now > useful) return late;
  const stopped = (await growthSettings(ctx)).stopped;
  if (stopped) return { do: "wait", until: null, why: `Every Selestial message is stopped in Growth: ${stopped.reason}` };
  if (chain.hold && step.kind !== "canceled" && step.kind !== "text_canceled") return { do: "wait", until: null, why: chain.hold.reason };
  if (step.state === "review") return { do: "wait", until: null, why: step.reason ?? "Waiting for approval" };

  const email = chain.email;
  if (founder) {
    // A person approved these exact words. If the answers behind them changed, they look again; the first note alone has
    // an approved template to go in its place.
    if (step.kind !== "prep" && step.draft?.approvedAt !== undefined && !draftStands(step, knownFrom(booking))) return { do: "wait", until: null, why: "An answer changed after this was approved: read it again", review: true };
    if (chain.founderPaused && !(approved && step.approvedAt! >= chain.founderPaused.at)) return close("canceled", chain.founderPaused.reason);
    const elsewhere = await handledElsewhere(ctx, email);
    if (elsewhere && !(step.kind === "recap" && approved && elsewhere === "They’re a customer now")) return close("canceled", elsewhere);
    if (step.kind === "no_show" || step.kind === "check_in") {
      const newer = await ctx.db
        .query("demoChains")
        .withIndex("by_email", (q) => q.eq("email", email).gt("startTime", now))
        .first();
      if (newer && newer._id !== chain._id && newer.state !== "canceled") return close("canceled", "They booked again");
    }
    if (!validZone(chain.timeZone)) return close("skipped", "Their time zone isn’t known");
    const open = nextIn(now, chain.timeZone, settings.timing.founderWindow);
    if (open > now) return open > useful ? late : { do: "wait", until: open, why: `Waits for ${settings.timing.founderWindow.startHour}:00 where they are` };
  }

  // The day-before reminder never crowds Malik's note, wherever that note ended up.
  if (step.kind === "reminder_day") {
    const prep = await ctx.db
      .query("demoSteps")
      .withIndex("by_effect", (q) => q.eq("effectKey", `${chain.rootUid}:prep`))
      .first();
    if (prep?.sentAt && Math.abs(now - prep.sentAt) < settings.timing.spacingHours * 3_600_000) return close("skipped", `Within ${settings.timing.spacingHours} hours of Malik’s note`);
  }

  let message: Outgoing | null = null;
  let why: string | undefined;
  if (isText(step.kind) || (step.kind === "join" && settings.sms.join)) {
    const route = await textRoute(ctx, step, chain, booking, settings, now);
    if ("message" in route) message = route.message;
    else if (isText(step.kind)) return close("skipped", route.why);
    else why = `By email: ${route.why}`;
  }
  if (!message) {
    const blocked = await suppression(ctx, email, "email");
    if (blocked && (blocked.hard || founder)) return close("suppressed", blocked.reason, "Reach them another way if it matters", founder ? undefined : "An appointment email can’t reach this person");
    const rendered = renderEmailStep(step, chain, booking, settings, now);
    if (!rendered) {
      if (step.kind === "join" && !joinLink(booking.meetingUrl)) return close("skipped", "There’s no meeting link to send", "Add the link to the booking in Cal.com and tell them yourself", "A call starts soon and has no meeting link");
      return close("failed", founder ? "There’s nothing specific to write" : "Their time zone can’t be read", "Write to them yourself");
    }
    const sender = founder ? founderSender(chain.replyKey) : logisticsSender(chain.replyKey);
    if (!sender.ok && settings.mode === "live") return close("failed", sender.words, "Set it up, then retry");
    const from = sender.ok ? sender.from : "(sender not set up)";
    const replyTo = sender.ok ? sender.replyTo : "";
    // Malik sees every email about a booked call go out, except one that is already to him.
    const host = hostEmail();
    message = {
      channel: "email",
      to: email,
      ...(host && host !== email && !chain.copyOff ? { cc: [host] } : {}),
      from,
      ...(replyTo ? { replyTo } : {}),
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      headers: founder ? (replyTo ? { "List-Unsubscribe": `<mailto:${replyTo}?subject=unsubscribe>` } : {}) : { "Auto-Submitted": "auto-generated" },
    };
  }

  const test = message.channel === "email" ? testInbox() : testHandset();
  const outside = settings.audience === "test" && message.to !== test;
  if (settings.mode === "dry_run") return { do: "record", message, why: "Dry run: checked and written down, not sent" };
  if (!sendingAllowed()) return { do: "record", message, why: "Not sent: DEMO_SEQUENCE_SENDING isn’t on for this deployment" };
  if (outside) return { do: "record", message, why: "Not sent: only the internal test inbox and handset are written to right now" };
  if (settings.audience === "everyone" && founder && settings.repliesVerifiedAt === undefined && !approved) return close("skipped", "Nobody has confirmed that replies to Malik arrive here", "Send a test reply, then confirm it in the settings");
  const refused = sendBlocked(message.to);
  if (refused) return { do: "record", message, why: refused };
  return { do: "send", message, ...(why ? { why } : {}) };
}
