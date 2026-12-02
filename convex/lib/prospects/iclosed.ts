/**
 * iClosed, the scheduling and qualification provider for the launch period (docs/sales/acquisition.md, "iClosed").
 *
 * Verified against iClosed's developer portal on December 2, 2026 (developer.iclosed.io, its OpenAPI spec
 * /_bundle/openapi/v1/openapi.yaml, and the webhook, authentication, pagination and rate-limit pages):
 *   - Base URL https://public.api.iclosed.io, paths /v1/…; `Authorization: Bearer iclosed_<key>`.
 *   - GET /v1/eventCalls (page, limit ≤ 100, orderColumn=updatedAt, orderBy, inviteeEmails, ids …) → data.{eventCalls, count}.
 *     There is no "updated after" filter: reconciliation pages newest-first by updatedAt until it passes its cursor.
 *   - GET /v1/contacts (search, statuses, orderColumn, page, limit) → data.{contacts, count}.
 *   - Rate limits are per account and endpoint per 10 seconds (20 Startup, 100 Business); 429 may carry retryAfter.
 *   - Webhooks (newContactCreated, contactDetailChanged, contactByStatus, newCallScheduled, callCancelled,
 *     callRescheduled, callOutcome) are configured in the iClosed UI and are NOT signed: "HMAC-SHA256 signature
 *     verification is on the roadmap (not yet implemented)". So a delivery is only a hint: it must carry our own
 *     token (ICLOSED_WEBHOOK_TOKEN), and nothing consequential happens until the call is read back from the API with
 *     the server-side key.
 *   - A no-show is an outcome NO_SALE with noSaleReason NO_SHOW (host-entered), not a time that passed.
 * NOT verified against a live account: exact value types of `id`/`dateTimeUTC`, whether a reschedule keeps the call
 * id, and the plan's API access. The parsers below accept both strings and numbers and never guess a missing value.
 */
import { answersFromPairs, type Answer, type QuestionId } from "./scoring";

export const ICLOSED_BASE = "https://public.api.iclosed.io";

export type IclosedConfig = { apiKey: string };

/** The server-side key, or null when it isn't set or isn't shaped like an iClosed key. Never logged or returned. */
export function iclosedConfig(): IclosedConfig | null {
  const apiKey = process.env.ICLOSED_API_KEY?.trim();
  return apiKey && /^iclosed_[A-Za-z0-9_-]{8,}$/.test(apiKey) ? { apiKey } : null;
}

/** The token the webhook URL must carry. Compared in constant time. */
export function iclosedWebhookTokenOk(given: string | null): boolean {
  const expected = process.env.ICLOSED_WEBHOOK_TOKEN?.trim();
  if (!expected || expected.length < 24 || !given) return false;
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export type ApiResult<T> = { kind: "ok"; data: T } | { kind: "unauthorized" | "forbidden" | "not_found" | "invalid"; message: string } | { kind: "rate_limited"; retryAfterMs: number; message: string } | { kind: "unavailable"; message: string };

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj => (value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown, max = 300): string | null => {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
};
const time = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value > 1e12 ? value : value * 1000;
  if (typeof value !== "string" || !value.trim()) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
};
export const normalEmail = (value: unknown): string | null => {
  const text = str(value, 200)?.toLowerCase() ?? null;
  return text && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? text : null;
};

/** One GET to iClosed. Errors are described without the request's contents or the key. */
export async function iclosedGet<T = unknown>(config: IclosedConfig, path: string, params: Record<string, string | number | undefined>, fetcher: typeof fetch = fetch): Promise<ApiResult<T>> {
  const url = new URL(path, ICLOSED_BASE);
  for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, String(value));
  let response: Response;
  try {
    response = await fetcher(url.toString(), { method: "GET", headers: { Authorization: `Bearer ${config.apiKey}`, Accept: "application/json" } });
  } catch {
    return { kind: "unavailable", message: "iClosed could not be reached." };
  }
  let body: Obj = {};
  try {
    body = obj(await response.json());
  } catch {
    body = {};
  }
  if (response.ok) return { kind: "ok", data: body as T };
  if (response.status === 401) return { kind: "unauthorized", message: "iClosed refused the API key (missing, invalid or expired)." };
  if (response.status === 403) return { kind: "forbidden", message: "The iClosed API key isn't allowed to read this." };
  if (response.status === 404) return { kind: "not_found", message: "iClosed has no such record." };
  if (response.status === 429) {
    const seconds = Number(body.retryAfter ?? response.headers.get("retry-after") ?? 10);
    return { kind: "rate_limited", retryAfterMs: Math.min(Math.max(Number.isFinite(seconds) ? seconds : 10, 1), 120) * 1000, message: "iClosed's rate limit was reached." };
  }
  if (response.status >= 500) return { kind: "unavailable", message: `iClosed answered ${response.status}.` };
  return { kind: "invalid", message: `iClosed answered ${response.status}.` };
}

export type IclosedCall = {
  callId: string;
  contactId: string | null;
  inviteeEmail: string | null;
  inviteeName: string | null;
  startAt: number | null;
  endAt: number | null;
  timeZone: string | null;
  hostName: string | null;
  hostEmail: string | null;
  cancelled: boolean;
  cancelReason: string | null;
  rescheduled: boolean;
  /** Host-entered outcome, when one exists: WON, NO_SALE, … */
  outcome: string | null;
  noSaleReason: string | null;
  objection: string | null;
  answers: Partial<Record<QuestionId, Answer | null>>;
  utm: Record<string, string>;
  createdAt: number | null;
  updatedAt: number | null;
};

/** One call from GET /v1/eventCalls, read defensively. Null when it has no id. */
export function parseApiCall(raw: unknown): IclosedCall | null {
  const call = obj(raw);
  const callId = str(call.id, 120);
  if (!callId) return null;
  const contact = obj(call.contact);
  const event = obj(call.event);
  const host = obj(call.user ?? event.user);
  const tasks = arr(call.task).map(obj);
  const lastTask = tasks.at(-1) ?? {};
  const pairs = arr(call.questions).map((q) => ({ question: str(obj(q).statement) ?? str(obj(q).question) ?? "", answer: str(obj(q).answer) }));
  const utm: Record<string, string> = {};
  for (const row of arr(call.utm).map(obj)) {
    const key = str(row.utmKey, 40);
    const value = str(row.utmValue, 120);
    if (key && value && /^[a-z_]{2,40}$/i.test(key)) utm[key.toLowerCase()] = value;
  }
  const startAt = time(call.dateTimeUTC) ?? time(call.dateTime);
  const duration = typeof event.duration === "number" ? event.duration * 60_000 : null;
  return {
    callId,
    contactId: str(call.contactId, 120) ?? str(contact.id, 120),
    inviteeEmail: normalEmail(call.inviteeEmail ?? contact.email),
    inviteeName: str(call.inviteeName, 120) ?? ([str(contact.firstName), str(contact.lastName)].filter(Boolean).join(" ") || null),
    startAt,
    endAt: startAt !== null && duration !== null ? startAt + duration : null,
    timeZone: str(contact.timeZone, 60),
    hostName: [str(host.firstName), str(host.lastName)].filter(Boolean).join(" ") || str(host.name, 120),
    hostEmail: normalEmail(host.email),
    cancelled: Boolean(str(call.cancelledBy) || str(call.cancelReason) || call.canceled === true || call.cancelled === true),
    cancelReason: str(call.cancelReason, 200),
    rescheduled: Boolean(str(call.rescheduleReason)),
    outcome: str(lastTask.outcome, 40)?.toUpperCase() ?? null,
    noSaleReason: str(lastTask.noSaleReason, 40)?.toUpperCase() ?? null,
    objection: str(lastTask.objection, 300),
    answers: answersFromPairs(pairs),
    utm,
    createdAt: time(call.createdAt),
    updatedAt: time(call.updatedAt),
  };
}

export type IclosedContact = { contactId: string; email: string | null; name: string | null; phone: string | null; timeZone: string | null; status: string | null; updatedAt: number | null };

export function parseApiContact(raw: unknown): IclosedContact | null {
  const contact = obj(raw);
  const contactId = str(contact.id, 120);
  if (!contactId) return null;
  return {
    contactId,
    email: normalEmail(contact.email),
    name: [str(contact.firstName), str(contact.lastName)].filter(Boolean).join(" ") || null,
    phone: str(contact.phoneNumber, 40),
    timeZone: str(contact.timeZone, 60),
    status: str(contact.status, 40)?.toUpperCase() ?? null,
    updatedAt: time(contact.updatedAt),
  };
}

/**
 * What an (unsigned) webhook delivery points at: an email and/or a contact id, and a key that identifies this
 * delivery for de-duplication. Nothing else from the body is trusted or stored.
 */
export type IclosedHint = { key: string; kind: string; email: string | null; contactId: string | null; inviteeUuid: string | null };

export function parseIclosedHint(body: string): IclosedHint | null {
  let parsed: Obj;
  try {
    parsed = obj(JSON.parse(body));
  } catch {
    return null;
  }
  const invitee = obj(parsed.invitee);
  const event = obj(parsed.event);
  const email = normalEmail(invitee.email ?? parsed.email ?? obj(parsed.contact).email);
  const contactId = str(parsed.contactId, 120) ?? str(parsed.id, 120) ?? str(obj(parsed.contact).id, 120);
  if (!email && !contactId) return null;
  const kind = (str(parsed.hookType, 60) ?? str(parsed.event_type_name, 60) ?? "unknown").toLowerCase();
  const stamp = str(parsed.updatedAt) ?? str(event.utc_start_time) ?? str(event.uuid) ?? str(parsed.uuid) ?? "";
  return { key: `iclosed:${kind}:${email ?? contactId}:${stamp}:${event.canceled === true ? "c" : ""}`.slice(0, 240), kind, email, contactId, inviteeUuid: str(invitee.uuid, 80) };
}

/** Booking context iClosed adds to the confirmation redirect (help article "Confirmation page"). Read case-insensitively. */
export const ICLOSED_REDIRECT_PARAMS = ["assigned_to", "event_type_uuid", "closer_id", "link_prefix", "timezone", "language", "event_type_name", "event_start_time", "event_end_time", "invitee_uuid", "invitee_full_name", "invitee_email", "text_reminder_number", "answer_1", "hyros", "previewid"] as const;

/** Whether an address's query is an iClosed confirmation redirect (it names the invitee or the event type). */
export function isIclosedRedirect(params: Record<string, string | string[] | undefined>): boolean {
  const keys = Object.keys(params).map((key) => key.toLowerCase());
  return keys.includes("invitee_uuid") || keys.includes("event_type_uuid");
}
