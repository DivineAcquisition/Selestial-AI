/**
 * Selestial's own demo bookings from its GoHighLevel (HighLevel) calendar on /book-a-call
 * (docs/sales/demo-confirmed.md). Pure rules: checking a delivery's shared secret and reading its body.
 *
 * How a GHL booking reaches Selestial, and how sure we are of it:
 *   - GHL has no signed calendar webhook for a sub-account's own workflows. A workflow on "Customer Booked
 *     Appointment" (and "Appointment Status" for changes) runs a Custom Webhook action that POSTs to
 *     /webhooks/ghl with the header `x-selestial-secret: <secret>`. Only a delivery carrying the current secret
 *     (or the one it replaced, for an hour) is read. A Selestial admin creates and rotates the secret in
 *     HQ › Sales › Booked calls; the backend generates it, shows it once, and keeps only its hash
 *     (convex/demoBookings.ts, table ghlWebhookSecrets).
 *   - The body is the one the Owner writes in that action with GHL's merge fields (the template is in
 *     docs/sales/demo-confirmed.md). GHL's standard Webhook action body (contact_id, calendar.startTime,
 *     calendar.selectedTimezone, calendar.appointmentId, calendar.appoinmentStatus…) is read too. Neither
 *     shape is published as a reference by HighLevel: check them against one real booking before launch.
 *   - A booking is keyed by the GHL contact id (`ghl_<contactId>`): the calendar's redirect after booking
 *     carries `{{contact.id}}`, which is what links the visitor's page to the workflow's delivery. One row per
 *     contact: a later booking or a reschedule updates it; a cancellation of an older appointment doesn't.
 */
import { sha256 } from "../agreements/hash";
import { focusFromResponses, locationWords, type DemoFocus } from "./booking";
import { fitAnswersFrom, scoreFit, type FitResult } from "./fit";

/** The prefix of a booking id made from a GHL contact id, so it never collides with a Cal.com uid. */
export const GHL_PREFIX = "ghl_";
const CONTACT_ID = /^[A-Za-z0-9]{8,64}$/;

/** A GHL contact id as a booking id, or null when it isn't one. */
export function ghlUid(contactId: string | null | undefined): string | null {
  const text = contactId?.trim() ?? "";
  return CONTACT_ID.test(text) ? `${GHL_PREFIX}${text}` : null;
}

export const isGhlUid = (uid: string) => uid.startsWith(GHL_PREFIX);

/** How long a replaced secret keeps working, so GHL can be updated without losing a booking in between. */
export const GHL_SECRET_GRACE_MS = 60 * 60_000;

/** A new shared secret: 48 hex characters (letters and digits only, safe in any header field). */
export function newGhlSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The only form a secret is stored in. A header value that isn't plausibly a secret is never hashed. */
export function ghlSecretHash(presented: string | null): string | null {
  const text = presented?.trim() ?? "";
  if (text.length < 16 || text.length > 200) return null;
  return sha256(`selestial.ghl-webhook.v1:${text}`);
}

/** The last four characters, so staff can tell which secret GHL holds without seeing it. */
export const ghlSecretHint = (secret: string) => secret.slice(-4);

export type GhlEvent = {
  /** Unique per delivery as far as the body allows: the status, the appointment and its start. */
  key: string;
  uid: string;
  status: "accepted" | "cancelled";
  appointmentId: string | null;
  title: string | null;
  startTime: number | null;
  endTime: number | null;
  timeZone: string | null;
  location: string | null;
  meetingUrl: string | null;
  attendeeName: string | null;
  attendeeEmail: string | null;
  focus: DemoFocus | null;
  /**
   * The /ai-team booking questions, when the delivery carried at least one answer (the Custom Webhook body adds
   * them; docs/marketing/ai-team-campaign.md). Null when it carried none: an unscored booking, not a zero.
   */
  fit: FitResult | null;
};

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj => (value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {});
const str = (value: unknown, max = 300): string | null => (typeof value === "string" && value.trim() && !/^\{\{.*\}\}$/.test(value.trim()) ? value.trim().slice(0, max) : null);
const first = (...values: unknown[]): string | null => {
  for (const value of values) {
    const text = str(value);
    if (text) return text;
  }
  return null;
};

function validZone(zone: string | null): string | null {
  if (!zone) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

/** The instant a wall-clock time in a time zone stands for. */
export function zonedInstant(parts: { year: number; month: number; day: number; hour: number; minute: number; second?: number }, zone: string): number {
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second ?? 0);
  const format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const offset = (at: number) => {
    const got = Object.fromEntries(format.formatToParts(new Date(at)).map((part) => [part.type, part.value]));
    return Date.UTC(Number(got.year), Number(got.month) - 1, Number(got.day), Number(got.hour), Number(got.minute), Number(got.second)) - at;
  };
  // Twice, so a time near a daylight-saving change lands on the right side of it.
  const guess = wall - offset(wall);
  return wall - offset(guess);
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/**
 * A GHL time: ISO with an offset ("2026-12-03T10:00:00-05:00"), ISO without one ("2026-12-03T10:00:00",
 * wall time in the appointment's zone), or the wording merge fields use ("Thursday, December 3, 2026 10:00 AM").
 * Anything else is null: the booking is still verified, the page just shows no time.
 */
export function ghlTime(value: string | null, zone: string | null): number | null {
  if (!value) return null;
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const at = Date.parse(text);
    return Number.isFinite(at) ? at : null;
  }
  if (!zone) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (iso) return zonedInstant({ year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]), hour: Number(iso[4]), minute: Number(iso[5]), second: Number(iso[6] ?? 0) }, zone);
  const words = /^(?:[a-z]+,\s*)?([a-z]+)\s+(\d{1,2}),?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s*([ap])\.?m\.?$/i.exec(text);
  if (words) {
    const month = MONTHS.indexOf(words[1].toLowerCase()) + 1;
    if (month === 0) return null;
    const hour12 = Number(words[4]) % 12;
    return zonedInstant({ year: Number(words[3]), month, day: Number(words[2]), hour: words[6].toLowerCase() === "p" ? hour12 + 12 : hour12, minute: Number(words[5]) }, zone);
  }
  return null;
}

const httpUrl = (value: string | null): string | null => {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
};

/** "cancelled" for a cancelled, invalid or deleted appointment; any other status (booked, confirmed, showed…) keeps it on. */
function statusOf(raw: string | null): GhlEvent["status"] {
  return raw && /cancel|invalid|delet|reject/i.test(raw) ? "cancelled" : "accepted";
}

/** A delivery with the right secret, read into the facts Selestial keeps. Null when it names no contact. */
export function parseGhlEvent(body: string): GhlEvent | null {
  let parsed: Obj;
  try {
    parsed = obj(JSON.parse(body));
  } catch {
    return null;
  }
  const calendar = obj(parsed.calendar);
  const appointment = obj(parsed.appointment);
  const contact = obj(parsed.contact);
  const custom = obj(parsed.customData);
  const uid = ghlUid(first(parsed.contactId, parsed.contact_id, contact.id, custom.contactId));
  if (!uid) return null;
  const zone = validZone(first(parsed.timeZone, parsed.timezone, appointment.timezone, appointment.timeZone, calendar.selectedTimezone, calendar.timezone));
  const appointmentId = first(parsed.appointmentId, appointment.id, calendar.appointmentId, calendar.appointment_id);
  const startRaw = first(parsed.startTime, appointment.start_time, appointment.startTime, calendar.startTime, calendar.start_time);
  const endRaw = first(parsed.endTime, appointment.end_time, appointment.endTime, calendar.endTime, calendar.end_time);
  const status = statusOf(first(parsed.status, parsed.event, appointment.status, calendar.appoinmentStatus, calendar.appointmentStatus, calendar.status));
  const place = first(parsed.location, appointment.meeting_location, appointment.location, appointment.address, calendar.address, calendar.location);
  const startTime = ghlTime(startRaw, zone);
  const name = first(parsed.name, parsed.full_name, contact.name, [str(parsed.first_name), str(parsed.last_name)].filter(Boolean).join(" "));
  return {
    key: `ghl:${status}:${appointmentId ?? ""}:${startRaw ?? ""}`.slice(0, 220),
    uid,
    status,
    appointmentId: appointmentId?.slice(0, 120) ?? null,
    title: first(parsed.title, appointment.title, calendar.title, calendar.calendarName),
    startTime,
    endTime: ghlTime(endRaw, zone),
    timeZone: zone,
    location: locationWords(place),
    meetingUrl: httpUrl(first(parsed.meetingUrl, appointment.meeting_url)) ?? httpUrl(place),
    attendeeName: name ? name.slice(0, 120) : null,
    attendeeEmail: first(parsed.email, contact.email)?.slice(0, 200) ?? null,
    focus: focusFromResponses({ focus: parsed.focus, ...custom }),
    fit: fitOf(parsed),
  };
}

function fitOf(parsed: Obj): FitResult | null {
  const answers = fitAnswersFrom(parsed);
  return Object.keys(answers).length ? scoreFit(answers) : null;
}
