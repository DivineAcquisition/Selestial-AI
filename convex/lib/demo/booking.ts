/**
 * Selestial's own demo bookings, made on the Cal.com calendar at /book-a-call (docs/sales/demo-confirmed.md).
 * Pure rules: the call-preparation answers, reading Cal.com's signed webhook, the links Cal.com uses to manage
 * a booking, and what the confirmation page may show for a booking in each state.
 *
 * Provider facts, and how sure we are of them:
 *   - Webhook signature: header `x-cal-signature-256`, an HMAC-SHA256 of the raw body with the webhook's
 *     secret, lowercase hex (some sources show a `sha256=` prefix; both are accepted).
 *   - BOOKING_RESCHEDULED: `payload.uid` is the new booking, `payload.rescheduleUid` the one it replaced.
 *   - Management links: https://app.cal.com/reschedule/{uid} and https://app.cal.com/booking/{uid}?cancel=true,
 *     the formats Cal.com's own emails use. Taken from Cal.com's issue tracker, not its reference docs:
 *     check them against a real booking before launch (docs/sales/demo-confirmed.md, "Before launch").
 */
import { sha256 } from "../agreements/hash";
import { readAnswers, type FormAnswers } from "./answers";

/** The Cal.com instance the calendar is on (src/lib/marketing/content.ts BOOK_CALL_CAL.origin). */
export const CAL_ORIGIN = "https://app.cal.com";

/** How long a confirmation link works, and how long a sign-up handoff works. */
export const CONFIRM_KEY_LIFE_MS = 45 * 86_400_000;
export const HANDOFF_KEY_LIFE_MS = 2 * 3_600_000;
/** A booking the browser announced and Cal.com never confirmed is reported as unconfirmed after this long. */
export const UNCONFIRMED_AFTER_MS = 15 * 60_000;

// ── Call preparation ─────────────────────────────────────────────────────────────────────────────

export const DEMO_FOCUS = ["hiring", "leads", "team", "retention", "platform"] as const;
export type DemoFocus = (typeof DEMO_FOCUS)[number];
export const DEMO_FOCUS_WORDS: Record<DemoFocus, string> = {
  hiring: "Hiring reliable cleaners.",
  leads: "Following up with leads.",
  team: "Coordinating my team.",
  retention: "Keeping customers coming back.",
  platform: "Understanding the full platform.",
};

const loose = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");

/** One of the call-preparation page's own five options, word for word (or its code). */
export function focusOption(value: string): DemoFocus | null {
  return DEMO_FOCUS.find((code) => loose(code) === loose(value) || loose(DEMO_FOCUS_WORDS[code]) === loose(value)) ?? null;
}

/** What the person most wants help with, from the booking form's answers (convex/lib/demo/answers.ts). */
export function focusFromResponses(responses: unknown): DemoFocus | null {
  return readAnswers({ responses }, focusOption).focus;
}

// ── Keys ─────────────────────────────────────────────────────────────────────────────────────────

export function newKey(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(36).padStart(2, "0")).join("").slice(0, 40);
}

export const keyHash = (key: string) => sha256(`selestial.demo.v1:${key}`);

// ── Cal.com's webhook ────────────────────────────────────────────────────────────────────────────

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** True when the signature header was made with this webhook's secret over this exact body. */
export async function verifyCalSignature(input: { secret: string; header: string | null; body: string }): Promise<boolean> {
  if (!input.secret || !input.header) return false;
  const given = input.header.trim().replace(/^sha256=/i, "").toLowerCase();
  const expected = await hmacHex(input.secret, input.body);
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

export async function signCalForTests(secret: string, body: string): Promise<string> {
  return hmacHex(secret, body);
}

export type CalEvent = {
  /** Unique per delivery as far as Cal.com's payload allows: the trigger, the booking and Cal.com's timestamp. */
  key: string;
  trigger: "created" | "requested" | "rescheduled" | "cancelled" | "rejected" | "updated";
  uid: string;
  rescheduleUid: string | null;
  title: string | null;
  startTime: number | null;
  endTime: number | null;
  timeZone: string | null;
  hostName: string | null;
  location: string | null;
  meetingUrl: string | null;
  attendeeName: string | null;
  attendeeEmail: string | null;
  focus: DemoFocus | null;
  /** When Cal.com says it happened, for deliveries that arrive out of order. */
  occurredAt: number | null;
  /** Which event type and host the booking is for: what the follow-up's server allowlist reads. */
  eventTypeId: number | null;
  organizer: { id: number | null; username: string | null; email: string | null };
  /** People invited besides the person who booked. Counted only: nothing is sent to them. */
  otherAttendees: number;
  answers: FormAnswers;
  /** The campaign parameters the embed handed Cal.com as booking metadata (src/components/campaign/cal-widget.tsx). */
  utm: Record<string, string>;
};

/** The embed's own tracking keys, and nothing else from a booking's metadata. */
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_id", "utm_content", "utm_term", "placement"] as const;

const TRIGGERS: Record<string, CalEvent["trigger"]> = {
  BOOKING_CREATED: "created",
  BOOKING_REQUESTED: "requested",
  BOOKING_RESCHEDULED: "rescheduled",
  BOOKING_CANCELLED: "cancelled",
  BOOKING_REJECTED: "rejected",
  // The host (or Cal.com) changed the meeting's place: the join link is refreshed, nothing else.
  BOOKING_LOCATION_UPDATED: "updated",
};

const str = (value: unknown, max = 300): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);
const time = (value: unknown): number | null => {
  const text = str(value, 60);
  if (!text) return null;
  const at = Date.parse(text);
  return Number.isFinite(at) ? at : null;
};
const httpUrl = (value: unknown): string | null => {
  const text = str(value, 500);
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
};

const APPS: Record<string, string> = { daily: "Cal Video", "google:meet": "Google Meet", googlemeet: "Google Meet", zoom: "Zoom", "office365video": "Microsoft Teams", msteams: "Microsoft Teams" };

/** Cal.com's location field in words. A conferencing app is named; a link is shown as the join link instead. */
export function locationWords(location: string | null): string | null {
  if (!location) return null;
  if (location.startsWith("integrations:")) {
    const app = location.slice("integrations:".length).toLowerCase();
    return APPS[app] ?? "Video call";
  }
  if (httpUrl(location)) return "Video call";
  return location.slice(0, 200);
}

/** A verified webhook body, read into the facts Selestial keeps. Anything else is null and ignored. */
export function parseCalEvent(body: string): CalEvent | null {
  let parsed: { triggerEvent?: unknown; createdAt?: unknown; payload?: Record<string, unknown> };
  try {
    parsed = JSON.parse(body) as typeof parsed;
  } catch {
    return null;
  }
  const trigger = typeof parsed.triggerEvent === "string" ? TRIGGERS[parsed.triggerEvent] : undefined;
  const p = parsed.payload;
  const uid = str(p?.uid, 120);
  if (!trigger || !p || !uid) return null;
  const organizer = (p.organizer ?? {}) as Record<string, unknown>;
  const attendees = Array.isArray(p.attendees) ? (p.attendees as Record<string, unknown>[]) : [];
  const attendee = attendees[0] ?? {};
  const metadata = (p.metadata ?? {}) as Record<string, unknown>;
  const location = str(p.location, 300);
  const answers = readAnswers({ responses: p.responses, userFieldsResponses: p.userFieldsResponses, customInputs: p.customInputs }, focusOption);
  const whole = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null);
  return {
    key: `${String(parsed.triggerEvent)}:${uid}:${str(parsed.createdAt, 60) ?? ""}`.slice(0, 220),
    trigger,
    uid,
    rescheduleUid: str(p.rescheduleUid, 120),
    title: str(p.title, 200),
    startTime: time(p.startTime),
    endTime: time(p.endTime),
    timeZone: str(attendee.timeZone, 80) ?? str(organizer.timeZone, 80),
    hostName: str(organizer.name, 120),
    location: locationWords(location),
    meetingUrl: httpUrl(metadata.videoCallUrl) ?? httpUrl(location) ?? httpUrl((p.videoCallData as { url?: unknown } | null | undefined)?.url),
    attendeeName: str(attendee.name, 120),
    attendeeEmail: str(attendee.email, 200),
    focus: answers.focus,
    occurredAt: time(parsed.createdAt),
    eventTypeId: whole(p.eventTypeId),
    organizer: { id: whole(organizer.id), username: str(organizer.username, 80), email: str(organizer.email, 200)?.toLowerCase() ?? null },
    otherAttendees: Math.max(0, attendees.length - 1),
    answers,
    utm: Object.fromEntries(UTM_KEYS.flatMap((name) => (str(metadata[name], 200) ? [[name, str(metadata[name], 200)!]] : []))),
  };
}

// ── Managing a booking ───────────────────────────────────────────────────────────────────────────

export function manageLinks(uid: string): { reschedule: string; cancel: string; manage: string } {
  const id = encodeURIComponent(uid);
  return { reschedule: `${CAL_ORIGIN}/reschedule/${id}`, cancel: `${CAL_ORIGIN}/booking/${id}?cancel=true`, manage: `${CAL_ORIGIN}/booking/${id}` };
}

/** What the page shows for a booking: never details the webhook didn't confirm. */
export type BookingPhase = "confirming" | "unconfirmed" | "requested" | "confirmed" | "cancelled" | "past";

export function phaseOf(row: { status: string; firstSeenAt: number; endTime?: number }, now: number): BookingPhase {
  if (row.status === "pending") return now - row.firstSeenAt > UNCONFIRMED_AFTER_MS ? "unconfirmed" : "confirming";
  if (row.status === "requested") return "requested";
  if (row.status === "cancelled") return "cancelled";
  if (row.endTime !== undefined && row.endTime < now) return "past";
  return "confirmed";
}
