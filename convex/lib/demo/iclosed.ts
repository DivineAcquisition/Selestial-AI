/**
 * Selestial's own call bookings from its iClosed scheduler on /ai-team (docs/marketing/ai-team-campaign.md).
 * Pure rules: the webhook's shared secret, reading a delivery, and the booking id the pre-call page links to.
 *
 * Provider facts, and how sure we are of them (iClosed help center, read December 2, 2026):
 *   - Webhooks are a beta for Business and Enterprise plans (Settings › Developer). Triggers include Call booked,
 *     Call cancelled and Call rescheduled. The article documents NO signature, so a delivery is trusted only when
 *     it carries Selestial's own secret: in the webhook address (/webhooks/iclosed/<secret>) or the header
 *     `x-selestial-secret`. The secret is ICLOSED_WEBHOOK_SECRET on the Convex deployment.
 *   - The call's id is the "Call ID" (`uuid` of the event data); the confirmation redirect forwards the same id
 *     as `previewId`. Questions arrive as "1_question" / "1_response" pairs and label-keyed.
 *   - The exact JSON nesting is NOT published: the reader below looks in the documented names at the top level
 *     and under `data`, `eventData`, `call` and `eventCall`. Check it against one real delivery before launch.
 *   - The lead score iClosed computes is not in any documented payload, so Selestial scores the answers itself
 *     (convex/lib/demo/fit.ts), with the same table iClosed is configured with.
 */
import { fitAnswersFrom, scoreFit, type FitResult } from "./fit";
import { locationWords } from "./booking";

/** The prefix of a booking id made from an iClosed call id, so it never collides with Cal.com or GHL ids. */
export const ICLOSED_PREFIX = "icl_";
/** iClosed call ids look like `call_v27ljxxai1fG` (letters, digits, `_` and `-`). */
const CALL_ID = /^[A-Za-z0-9_-]{6,80}$/;

/** An iClosed call id as a booking id, or null when it isn't one. */
export function iclosedUid(callId: string | null | undefined): string | null {
  const text = callId?.trim() ?? "";
  return CALL_ID.test(text) ? `${ICLOSED_PREFIX}${text}` : null;
}

export const isIclosedUid = (uid: string) => uid.startsWith(ICLOSED_PREFIX);

/** Constant-time comparison of the presented secret with the configured one. False when either is missing or short. */
export function iclosedSecretOk(configured: string | undefined, presented: string | null | undefined): boolean {
  const want = configured?.trim() ?? "";
  const got = presented?.trim() ?? "";
  if (want.length < 24 || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i += 1) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

export type IclosedEvent = {
  key: string;
  uid: string;
  status: "accepted" | "cancelled";
  /** What the delivery says happened: the call was booked, moved or cancelled. Null when it doesn't say. */
  trigger: "booked" | "rescheduled" | "cancelled" | null;
  title: string | null;
  startTime: number | null;
  endTime: number | null;
  timeZone: string | null;
  location: string | null;
  meetingUrl: string | null;
  attendeeName: string | null;
  attendeeEmail: string | null;
  fit: FitResult;
};

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj => (value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {});
const str = (value: unknown, max = 300): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);
const first = (...values: unknown[]): string | null => {
  for (const value of values) {
    const text = str(value);
    if (text) return text;
  }
  return null;
};
const time = (value: string | null): number | null => {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
};
const httpsUrl = (value: string | null): string | null => {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
};

/** A delivery that carried the right secret, read into the facts Selestial keeps. Null when it names no call. */
export function parseIclosedEvent(body: string): IclosedEvent | null {
  let root: Obj;
  try {
    root = obj(JSON.parse(body));
  } catch {
    return null;
  }
  const data = obj(root.data);
  const eventData = obj(root.eventData ?? data.eventData);
  const call = obj(root.call ?? root.eventCall ?? data.call ?? data.eventCall);
  const invitee = obj(root.invitee ?? data.invitee ?? eventData.invitee ?? call.invitee);
  const layers = [root, data, eventData, call];
  const pick = (...names: string[]) => first(...layers.flatMap((layer) => names.map((name) => layer[name])));
  const uid = iclosedUid(first(root.previewId, root.callId, root.call_id, call.uuid, call.id, eventData.uuid, data.previewId, data.callId, data.uuid));
  if (!uid) return null;
  const hook = pick("hookType", "trigger", "type", "event", "status") ?? "";
  const cancelled = /cancel|delet/i.test(hook) || layers.some((layer) => layer.canceled === true || layer.cancelled === true);
  const startRaw = pick("invitee_start_time", "startTime", "start_time", "event_start_time");
  const place = pick("location", "meetingLocation", "meeting_location");
  const name = first(invitee.fullName, invitee.full_name, invitee.name, pick("invitee_full_name", "inviteeName"));
  return {
    key: `icl:${cancelled ? "cancelled" : "accepted"}:${hook.slice(0, 40)}:${startRaw ?? ""}`.slice(0, 220),
    uid,
    status: cancelled ? "cancelled" : "accepted",
    trigger: cancelled ? "cancelled" : /resched/i.test(hook) ? "rescheduled" : /book|creat|schedul/i.test(hook) ? "booked" : null,
    title: pick("event_type_name", "eventName", "title"),
    startTime: time(startRaw),
    endTime: time(pick("invitee_end_time", "endTime", "end_time", "event_end_time")),
    timeZone: pick("timeZone", "timezone", "invitee_timezone"),
    location: locationWords(place),
    meetingUrl: httpsUrl(pick("meetingUrl", "meeting_url", "joinUrl")) ?? httpsUrl(place),
    attendeeName: name ? name.slice(0, 120) : null,
    attendeeEmail: first(invitee.email, pick("invitee_email", "Invitee_email", "email"))?.slice(0, 200) ?? null,
    fit: scoreFit(fitAnswersFrom(root, data, eventData, call)),
  };
}

/**
 * The iClosed parameters the pre-call page keeps in its address, so the call-details widget (which reads the
 * page's query) can show the booking. Only opaque ids and the event's own times: the invitee's name, email,
 * phone and answers are dropped by the server before anything renders.
 */
export const ICLOSED_CONTEXT_PARAMS = ["previewId", "invitee_uuid", "event_type_uuid", "event_type_name", "event_start_time", "event_end_time", "timeZone", "language", "link_prefix", "assigned_to", "closer_id"] as const;

export function iclosedContext(params: Record<string, string | string[] | undefined>): URLSearchParams | null {
  const out = new URLSearchParams();
  for (const name of ICLOSED_CONTEXT_PARAMS) {
    const raw = params[name];
    const value = Array.isArray(raw) ? raw[0] : raw;
    // Plain words, ids, times and zones only (letters, digits, spaces and . : + - / _). Never an email address.
    if (value && /^[\w .:+\-/]{1,120}$/.test(value)) out.set(name, value);
  }
  return out.get("previewId") && iclosedUid(out.get("previewId")) ? out : null;
}
