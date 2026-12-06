/**
 * The Selestial API, version 1: the one contract the HTTP handlers (convex/developerApi.ts), the OpenAPI
 * document (./openapi.ts), the public developer documentation (src/app/developers) and the owner screens all
 * read. Nothing here touches the database, so the website can import it and the tests can check every
 * documented example against the same validators the API runs.
 *
 * What the API is, and is not (docs/developer/00-architecture.md):
 *  - It accepts a new sales inquiry or job application, reads back the limited status of the records the
 *    same connection submitted, lists a company's open roles, and describes its own connection.
 *  - It never books, quotes, charges, refunds, hires, rejects, exports documents or commands an agent.
 *    Everything it accepts goes through the same intake, review, approval, pause and sending rules as the
 *    app's own forms.
 *  - The company is always the one the credential is bound to. A company named in a request is refused.
 */

export const API_VERSION = "v1" as const;
/** The version of the webhook payload format. A new version is announced before it is sent. */
export const WEBHOOK_SCHEMA_VERSION = "2026-12-01" as const;

// ── Credentials ──────────────────────────────────────────────────────────────────────────────────

export const KEY_MODES = ["live", "test"] as const;
export type KeyMode = (typeof KEY_MODES)[number];

/**
 * `sel_live_<id>_<secret>` or `sel_test_<id>_<secret>`. The id (12 lower-case letters and digits) names the
 * key in logs and screens and is safe to show; the secret (40 letters and digits) is shown once, when the key
 * is made, and only its SHA-256 hash is kept.
 */
export const KEY_PATTERN = /^sel_(live|test)_([a-z0-9]{12})_([A-Za-z0-9]{40})$/;
export const KEY_ID_LENGTH = 12;
export const KEY_SECRET_LENGTH = 40;
/** A webhook signing secret: `whsec_` and 40 letters and digits. */
export const WEBHOOK_SECRET_PREFIX = "whsec_";

export type ParsedKey = { mode: KeyMode; keyId: string; secret: string };

/** The parts of a key, or null for anything that is not one. Never logs or returns the secret elsewhere. */
export function parseKey(value: string | null | undefined): ParsedKey | null {
  const match = KEY_PATTERN.exec((value ?? "").trim());
  if (!match) return null;
  return { mode: match[1] as KeyMode, keyId: match[2], secret: match[3] };
}

/** What a screen may show of a key: its public part and the last four characters of the secret. */
export function keyHint(mode: KeyMode, keyId: string, last4: string): string {
  return `sel_${mode}_${keyId}_…${last4}`;
}

/** The bearer credential from an Authorization header, or null. Only the Bearer scheme is accepted. */
export function bearerFrom(header: string | null | undefined): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  return match ? match[1] : null;
}

// ── Scopes ───────────────────────────────────────────────────────────────────────────────────────

export const SCOPES = ["inquiries:write", "inquiries:read", "applications:write", "applications:read", "consent:write"] as const;
export type Scope = (typeof SCOPES)[number];

/** Which agent a scope's work belongs to. The company's plan must include it, whatever the key says. */
export const SCOPE_AGENT: Record<Scope, "sales" | "recruiter"> = {
  "inquiries:write": "sales",
  "inquiries:read": "sales",
  "applications:write": "recruiter",
  "applications:read": "recruiter",
  // Consent goes with the record it is submitted on; the record's own scope and plan decide.
  "consent:write": "sales",
};

export const SCOPE_INFO: Record<Scope, { owner: string; developer: string }> = {
  "inquiries:write": { owner: "Send new sales inquiries", developer: "Submit new sales inquiries (POST /v1/inquiries)." },
  "inquiries:read": { owner: "Check the status of inquiries it sent", developer: "Read the status of inquiries this connection submitted (GET /v1/inquiries)." },
  "applications:write": { owner: "Send new job applications", developer: "Submit new job applications and list open roles (POST /v1/applications, GET /v1/roles)." },
  "applications:read": { owner: "Check the status of applications it sent", developer: "Read the status of applications this connection submitted, and list open roles (GET /v1/applications, GET /v1/roles)." },
  "consent:write": { owner: "Pass on contact permission people gave on its forms", developer: "Attach consent evidence a person gave on your form to an inquiry or application (the consent field)." },
};

export function isScope(value: string): value is Scope {
  return (SCOPES as readonly string[]).includes(value);
}

// ── Statuses the API shows ───────────────────────────────────────────────────────────────────────

/** An inquiry's status, as the API shows it. Deliberately coarse: no prices, notes or messages. */
export const INQUIRY_STATUSES = ["received", "in_progress", "booked", "closed"] as const;
export type InquiryStatus = (typeof INQUIRY_STATUSES)[number];
export const INQUIRY_STATUS_INFO: Record<InquiryStatus, string> = {
  received: "Accepted, and waiting for the company's Sales work to start.",
  in_progress: "The company is working on it: qualifying, quoting or arranging a booking.",
  booked: "The inquiry became a booking.",
  closed: "No longer open, for any reason. The reason is not shared.",
};

/** An application's status, as the API shows it. No hiring decision is ever exposed. */
export const APPLICATION_STATUSES = ["received", "in_review", "closed"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const APPLICATION_STATUS_INFO: Record<ApplicationStatus, string> = {
  received: "Accepted, and waiting for the company's first step.",
  in_review: "The company's hiring process is under way.",
  closed: "No longer active, for any reason. The outcome is not shared.",
};

/** The Sales pipeline stage → what the API says. Anything unknown reads as in progress, never as booked. */
export function inquiryStatusOf(stage: string): InquiryStatus {
  if (stage === "new") return "received";
  if (stage === "won") return "booked";
  if (stage === "closed_lost") return "closed";
  return "in_progress";
}

/** The Recruiter stage → what the API says. Hired, declined and withdrawn all read as closed. */
export function applicationStatusOf(stage: string): ApplicationStatus {
  if (stage === "received" || stage === "contact_needed" || stage === "invitation_awaiting_approval") return "received";
  if (stage === "withdrawn" || stage === "closed" || stage === "accepted" || stage === "onboarding_handoff") return "closed";
  return "in_review";
}

// ── Webhook events ───────────────────────────────────────────────────────────────────────────────

export const EVENT_TYPES = ["inquiry.created", "inquiry.status_changed", "application.received", "application.status_changed"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
/** Sent only by "Send test event" in the app, to one endpoint. Never part of a subscription. */
export const TEST_EVENT_TYPE = "endpoint.test" as const;

export const EVENT_INFO: Record<EventType, { scope: Scope; owner: string; developer: string }> = {
  "inquiry.created": { scope: "inquiries:read", owner: "An inquiry it sent was accepted", developer: "An inquiry this connection submitted was accepted." },
  "inquiry.status_changed": { scope: "inquiries:read", owner: "An inquiry it sent changed status", developer: "The status of an inquiry this connection submitted changed." },
  "application.received": { scope: "applications:read", owner: "An application it sent was accepted", developer: "An application this connection submitted was accepted." },
  "application.status_changed": { scope: "applications:read", owner: "An application it sent changed status", developer: "The status of an application this connection submitted changed." },
};

export function isEventType(value: string): value is EventType {
  return (EVENT_TYPES as readonly string[]).includes(value);
}

/** The payload a webhook delivers. Only identifiers and statuses: never names, contact details, notes or messages. */
export type WebhookPayload = {
  id: string;
  type: EventType | typeof TEST_EVENT_TYPE;
  schema_version: typeof WEBHOOK_SCHEMA_VERSION;
  created_at: string;
  livemode: boolean;
  data: Record<string, string | null | boolean>;
};

/** Seconds a signature's timestamp may differ from the receiver's clock before it should be refused. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

// ── Errors ───────────────────────────────────────────────────────────────────────────────────────

export const ERROR_TYPES = ["invalid_request", "authentication", "permission", "not_found", "conflict", "rate_limited", "server_error"] as const;
export type ErrorType = (typeof ERROR_TYPES)[number];

export const ERRORS = {
  invalid_json: { status: 400, type: "invalid_request", message: "The request body is not valid JSON." },
  body_too_large: { status: 413, type: "invalid_request", message: "The request body is larger than 64 KB." },
  unsupported_media_type: { status: 415, type: "invalid_request", message: "Send the body as JSON with Content-Type: application/json." },
  missing_idempotency_key: { status: 400, type: "invalid_request", message: "Send an Idempotency-Key header with every POST request." },
  invalid_idempotency_key: { status: 400, type: "invalid_request", message: "The Idempotency-Key header must be 1 to 255 visible characters." },
  validation_failed: { status: 422, type: "invalid_request", message: "A field in the request is missing or not valid." },
  invalid_query: { status: 400, type: "invalid_request", message: "A query parameter is not valid." },
  missing_credentials: { status: 401, type: "authentication", message: "Send your API key in the Authorization header: Bearer sel_live_…" },
  invalid_credentials: { status: 401, type: "authentication", message: "The API key is not valid." },
  key_expired: { status: 401, type: "authentication", message: "This API key has expired. The company's Owner can make a new one in Settings › Developer access." },
  key_revoked: { status: 401, type: "authentication", message: "This API key was revoked." },
  connection_inactive: { status: 403, type: "permission", message: "This connection was revoked or suspended." },
  partner_suspended: { status: 403, type: "permission", message: "This integration partner's access is suspended. Contact Selestial." },
  access_not_granted: { status: 403, type: "permission", message: "Developer access is not active for this company." },
  company_unavailable: { status: 403, type: "permission", message: "This company's account is not available." },
  plan_inactive: { status: 403, type: "permission", message: "The company's Selestial plan is not active." },
  plan_not_included: { status: 403, type: "permission", message: "The company's Selestial plan does not include this." },
  insufficient_scope: { status: 403, type: "permission", message: "This API key's scopes do not allow this request." },
  not_found: { status: 404, type: "not_found", message: "No such record for this connection." },
  route_not_found: { status: 404, type: "not_found", message: "There is no such endpoint in version 1 of the API." },
  method_not_allowed: { status: 405, type: "invalid_request", message: "This endpoint does not accept that method." },
  idempotency_key_reused: { status: 409, type: "conflict", message: "This Idempotency-Key was already used with a different request." },
  duplicate_application: { status: 409, type: "conflict", message: "This applicant already has an open application for this role." },
  role_not_open: { status: 422, type: "invalid_request", message: "That role is not open for applications." },
  rate_limited: { status: 429, type: "rate_limited", message: "Too many requests. Wait for the time in the Retry-After header, then try again." },
  internal_error: { status: 500, type: "server_error", message: "Something went wrong on Selestial's side. Nothing was saved; try again with the same Idempotency-Key." },
  service_unavailable: { status: 503, type: "server_error", message: "The API is briefly unavailable. Try again shortly." },
} as const satisfies Record<string, { status: number; type: ErrorType; message: string }>;
export type ErrorCode = keyof typeof ERRORS;

export type ApiErrorBody = { error: { type: ErrorType; code: ErrorCode; message: string; param?: string; request_id: string } };

export function errorBody(code: ErrorCode, requestId: string, extra: { message?: string; param?: string } = {}): ApiErrorBody {
  const known = ERRORS[code];
  return { error: { type: known.type, code, message: extra.message ?? known.message, ...(extra.param ? { param: extra.param } : {}), request_id: requestId } };
}

// ── Limits (proposals, configurable per company by Selestial staff) ─────────────────────────────

/**
 * Conservative starting values for the invite-only pilot. They are proposals, not commitments: staff can
 * raise or lower a company's request limits (developerAccess.limits), and the owner sees the values that
 * apply in Settings › Developer access. They are counted separately from AI, email and text usage, and
 * cost nothing on their own.
 */
export const DEFAULT_LIMITS = {
  /** Every request with one key, per minute. */
  requestsPerMinute: 120,
  /** POST requests through one connection, per minute. */
  writesPerMinute: 30,
  /** Accepted live submissions per company, per day (UTC). */
  liveWritesPerDay: 500,
  /** Accepted test submissions per company, per day (UTC). */
  testWritesPerDay: 300,
  /** Active connections per company. */
  connections: 10,
  /** Active keys per connection (two during a rotation is the usual case). */
  keysPerConnection: 5,
  /** Webhook endpoints per connection. */
  endpointsPerConnection: 5,
  /** Manual re-deliveries per company, per hour. */
  replaysPerHour: 20,
  /** Test events per company, per hour. */
  testEventsPerHour: 20,
} as const;
export type Limits = { requestsPerMinute: number; writesPerMinute: number; liveWritesPerDay: number; testWritesPerDay: number };

/** When a failed delivery is tried again, in minutes after the previous attempt. Eight attempts over about 42 hours. */
export const RETRY_SCHEDULE_MINUTES = [1, 5, 30, 120, 300, 600, 1440] as const;
export const MAX_DELIVERY_ATTEMPTS = RETRY_SCHEDULE_MINUTES.length + 1;
/** An endpoint whose deliveries have all failed this many times in a row is turned off, and the owner is told. */
export const DISABLE_AFTER_FAILED_DELIVERIES = 5;
/** How long an answer is kept for its Idempotency-Key. */
export const IDEMPOTENCY_HOURS = 24;
/** How long the request log keeps a request. */
export const REQUEST_LOG_DAYS = 30;
/** Seconds a webhook receiver has to answer. */
export const DELIVERY_TIMEOUT_SECONDS = 10;

// ── Validation limits ────────────────────────────────────────────────────────────────────────────

export const MAX_BODY_BYTES = 64 * 1024;
export const FIELD_LIMITS = {
  externalId: 100,
  name: 120,
  email: 200,
  phone: 40,
  message: 4000,
  timing: 300,
  postalCode: 12,
  campaign: 100,
  medium: 100,
  url: 500,
  disclosure: 1000,
  disclosureMin: 20,
  pageSize: 100,
} as const;
/** Consent must have been given within this many days before it is submitted. */
export const CONSENT_MAX_AGE_DAYS = 30;

export const SERVICE_TYPES = ["residential", "commercial", "short_term_rental"] as const;
export type ServiceType = (typeof SERVICE_TYPES)[number];
export const CONSENT_CHANNELS = ["email", "sms"] as const;
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];

// ── Request bodies ───────────────────────────────────────────────────────────────────────────────

export type ConsentInput = { channel: ConsentChannel; disclosure_text: string; captured_at: number; page_url: string };

export type InquiryInput = {
  external_id?: string;
  service_type: ServiceType;
  contact: { name: string; email?: string; phone?: string };
  message: string;
  timing?: string;
  postal_code?: string;
  details?: { bedrooms?: number; bathrooms?: number };
  attribution?: { campaign?: string; medium?: string; referrer?: string };
  consent?: ConsentInput[];
};

export type ApplicationInput = {
  external_id?: string;
  role_id: string;
  applicant: { name: string; email: string; phone?: string };
  consent?: ConsentInput[];
};

/** The fields each request body accepts. The validators below and the OpenAPI document (openapi.ts) both use these. */
export const INQUIRY_FIELDS = ["external_id", "service_type", "contact", "message", "timing", "postal_code", "details", "attribution", "consent"] as const;
export const CONTACT_FIELDS = ["name", "email", "phone"] as const;
export const DETAIL_FIELDS = ["bedrooms", "bathrooms"] as const;
export const ATTRIBUTION_FIELDS = ["campaign", "medium", "referrer"] as const;
export const APPLICATION_FIELDS = ["external_id", "role_id", "applicant", "consent"] as const;
export const APPLICANT_FIELDS = ["name", "email", "phone"] as const;
export const CONSENT_FIELDS = ["channel", "disclosure_text", "captured_at", "page_url"] as const;
export const LIST_PARAMS = ["limit", "starting_after", "external_id"] as const;

export type Invalid = { ok: false; code: ErrorCode; param?: string; message: string };
export type Valid<T> = { ok: true; value: T };

const invalid = (param: string, message: string, code: ErrorCode = "validation_failed"): Invalid => ({ ok: false, code, param, message });
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EXTERNAL_ID = /^[A-Za-z0-9._:\-]+$/;
// Control characters, other than line breaks and tabs in long text, are never stored.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/** Keys that try to choose the company or claim consent without evidence get their own answer. */
const COMPANY_KEYS = ["company_id", "companyId", "company", "tenant_id", "account_id"];

function unknownKeys(value: Record<string, unknown>, allowed: readonly string[], prefix: string): Invalid | null {
  for (const key of Object.keys(value)) {
    if (allowed.includes(key)) continue;
    if (COMPANY_KEYS.includes(key)) return invalid(`${prefix}${key}`, "The company is set by your API key. It cannot be chosen in a request.");
    return invalid(`${prefix}${key}`, `${prefix}${key} is not a field of this request.`);
  }
  return null;
}

function str(value: unknown, param: string, max: number, opts: { required?: boolean; min?: number; multiline?: boolean } = {}): Valid<string | undefined> | Invalid {
  if (value === undefined || value === null) return opts.required ? invalid(param, `${param} is required.`) : { ok: true, value: undefined };
  if (typeof value !== "string") return invalid(param, `${param} must be a string.`);
  const trimmed = value.trim();
  if (!trimmed) return opts.required ? invalid(param, `${param} is required.`) : { ok: true, value: undefined };
  if (trimmed.length > max) return invalid(param, `${param} must be at most ${max} characters.`);
  if (opts.min && trimmed.length < opts.min) return invalid(param, `${param} must be at least ${opts.min} characters.`);
  if (CONTROL.test(trimmed) || (!opts.multiline && /[\r\n\t]/.test(trimmed))) return invalid(param, `${param} contains characters that are not allowed.`);
  return { ok: true, value: trimmed };
}

function emailOf(value: unknown, param: string, required: boolean): Valid<string | undefined> | Invalid {
  const found = str(value, param, FIELD_LIMITS.email, { required });
  if (!found.ok || found.value === undefined) return found;
  const lower = found.value.toLowerCase();
  return EMAIL.test(lower) ? { ok: true, value: lower } : invalid(param, `${param} is not a valid email address.`);
}

/** A phone number as people write it, with 7 to 15 digits. Kept as written; the app normalizes it. */
function phoneOf(value: unknown, param: string): Valid<string | undefined> | Invalid {
  const found = str(value, param, FIELD_LIMITS.phone);
  if (!found.ok || found.value === undefined) return found;
  if (!/^\+?[0-9 ().\-]+$/.test(found.value)) return invalid(param, `${param} may contain only digits, spaces, +, -, ( ) and dots.`);
  const digits = found.value.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15 ? found : invalid(param, `${param} must have 7 to 15 digits.`);
}

function httpsUrl(value: unknown, param: string, required: boolean): Valid<string | undefined> | Invalid {
  const found = str(value, param, FIELD_LIMITS.url, { required });
  if (!found.ok || found.value === undefined) return found;
  try {
    const url = new URL(found.value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return invalid(param, `${param} must be an http or https address.`);
    if (url.username || url.password) return invalid(param, `${param} must not contain a user name or password.`);
    return { ok: true, value: url.toString() };
  } catch {
    return invalid(param, `${param} is not a valid address.`);
  }
}

function numberIn(value: unknown, param: string, min: number, max: number, step: number): Valid<number | undefined> | Invalid {
  if (value === undefined || value === null) return { ok: true, value: undefined };
  if (typeof value !== "number" || !Number.isFinite(value)) return invalid(param, `${param} must be a number.`);
  if (value < min || value > max) return invalid(param, `${param} must be between ${min} and ${max}.`);
  if (Math.abs(value / step - Math.round(value / step)) > 1e-9) return invalid(param, step === 1 ? `${param} must be a whole number.` : `${param} must be a multiple of ${step}.`);
  return { ok: true, value };
}

function externalIdOf(value: unknown): Valid<string | undefined> | Invalid {
  const found = str(value, "external_id", FIELD_LIMITS.externalId);
  if (!found.ok || found.value === undefined) return found;
  return EXTERNAL_ID.test(found.value) ? found : invalid("external_id", "external_id may contain only letters, digits, and . _ : -");
}

/** An ISO 8601 time with a time zone, or null. */
export function parseTime(value: unknown): number | null {
  if (typeof value !== "string" || value.length > 40) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/**
 * Consent evidence: what a person agreed to on the integration's own form. A bare `true` is refused: each entry
 * names the channel, the exact words shown, when they agreed and the page they agreed on. It is recorded in the
 * company's consent record as given on a web form, through this connection; it never lifts an earlier
 * withdrawal or opt-out, and never covers marketing.
 */
function consentOf(value: unknown, now: number): Valid<ConsentInput[] | undefined> | Invalid {
  if (value === undefined || value === null) return { ok: true, value: undefined };
  if (!Array.isArray(value)) return invalid("consent", "consent must be a list of consent records, each with channel, disclosure_text, captured_at and page_url. A simple true or false is not accepted.");
  if (value.length > CONSENT_CHANNELS.length) return invalid("consent", "consent may have at most one record per channel.");
  const out: ConsentInput[] = [];
  for (const [index, entry] of value.entries()) {
    const at = `consent[${index}]`;
    if (!isObject(entry)) return invalid(at, `${at} must be an object with channel, disclosure_text, captured_at and page_url.`);
    const extra = unknownKeys(entry, CONSENT_FIELDS, `${at}.`);
    if (extra) return extra;
    if (!CONSENT_CHANNELS.includes(entry.channel as ConsentChannel)) return invalid(`${at}.channel`, `${at}.channel must be "email" or "sms".`);
    const channel = entry.channel as ConsentChannel;
    if (out.some((row) => row.channel === channel)) return invalid(`${at}.channel`, `${at}.channel repeats a channel already given.`);
    const disclosure = str(entry.disclosure_text, `${at}.disclosure_text`, FIELD_LIMITS.disclosure, { required: true, min: FIELD_LIMITS.disclosureMin, multiline: true });
    if (!disclosure.ok) return disclosure;
    const captured = parseTime(entry.captured_at);
    if (captured === null) return invalid(`${at}.captured_at`, `${at}.captured_at must be an ISO 8601 time with a time zone, such as 2026-12-01T15:04:05Z.`);
    if (captured > now + 5 * 60_000) return invalid(`${at}.captured_at`, `${at}.captured_at is in the future.`);
    if (captured < now - CONSENT_MAX_AGE_DAYS * 86_400_000) return invalid(`${at}.captured_at`, `${at}.captured_at is more than ${CONSENT_MAX_AGE_DAYS} days ago. Older consent must be confirmed with the person again.`);
    const page = httpsUrl(entry.page_url, `${at}.page_url`, true);
    if (!page.ok) return page;
    out.push({ channel, disclosure_text: disclosure.value!, captured_at: captured, page_url: page.value! });
  }
  return { ok: true, value: out.length ? out : undefined };
}

export function validateInquiry(body: unknown, now: number): Valid<InquiryInput> | Invalid {
  if (!isObject(body)) return invalid("body", "The request body must be a JSON object.");
  const extra = unknownKeys(body, INQUIRY_FIELDS, "");
  if (extra) return extra;
  const externalId = externalIdOf(body.external_id);
  if (!externalId.ok) return externalId;
  if (!SERVICE_TYPES.includes(body.service_type as ServiceType)) return invalid("service_type", `service_type must be one of ${SERVICE_TYPES.join(", ")}.`);
  if (!isObject(body.contact)) return invalid("contact", "contact is required: an object with name, and email or phone.");
  const contactExtra = unknownKeys(body.contact, CONTACT_FIELDS, "contact.");
  if (contactExtra) return contactExtra;
  const name = str(body.contact.name, "contact.name", FIELD_LIMITS.name, { required: true });
  if (!name.ok) return name;
  const mail = emailOf(body.contact.email, "contact.email", false);
  if (!mail.ok) return mail;
  const phone = phoneOf(body.contact.phone, "contact.phone");
  if (!phone.ok) return phone;
  if (!mail.value && !phone.value) return invalid("contact", "contact needs an email or a phone number.");
  const message = str(body.message, "message", FIELD_LIMITS.message, { required: true, multiline: true });
  if (!message.ok) return message;
  const timing = str(body.timing, "timing", FIELD_LIMITS.timing);
  if (!timing.ok) return timing;
  const postal = str(body.postal_code, "postal_code", FIELD_LIMITS.postalCode);
  if (!postal.ok) return postal;
  if (postal.value && !/^[A-Za-z0-9 \-]+$/.test(postal.value)) return invalid("postal_code", "postal_code may contain only letters, digits, spaces and -.");
  let details: InquiryInput["details"];
  if (body.details !== undefined && body.details !== null) {
    if (!isObject(body.details)) return invalid("details", "details must be an object.");
    const detailExtra = unknownKeys(body.details, DETAIL_FIELDS, "details.");
    if (detailExtra) return detailExtra;
    const bedrooms = numberIn(body.details.bedrooms, "details.bedrooms", 0, 50, 1);
    if (!bedrooms.ok) return bedrooms;
    const bathrooms = numberIn(body.details.bathrooms, "details.bathrooms", 0, 50, 0.5);
    if (!bathrooms.ok) return bathrooms;
    details = { ...(bedrooms.value !== undefined ? { bedrooms: bedrooms.value } : {}), ...(bathrooms.value !== undefined ? { bathrooms: bathrooms.value } : {}) };
  }
  let attribution: InquiryInput["attribution"];
  if (body.attribution !== undefined && body.attribution !== null) {
    if (!isObject(body.attribution)) return invalid("attribution", "attribution must be an object.");
    const attributionExtra = unknownKeys(body.attribution, ATTRIBUTION_FIELDS, "attribution.");
    if (attributionExtra) return attributionExtra;
    const campaign = str(body.attribution.campaign, "attribution.campaign", FIELD_LIMITS.campaign);
    if (!campaign.ok) return campaign;
    const medium = str(body.attribution.medium, "attribution.medium", FIELD_LIMITS.medium);
    if (!medium.ok) return medium;
    const referrer = httpsUrl(body.attribution.referrer, "attribution.referrer", false);
    if (!referrer.ok) return referrer;
    attribution = { ...(campaign.value ? { campaign: campaign.value } : {}), ...(medium.value ? { medium: medium.value } : {}), ...(referrer.value ? { referrer: referrer.value } : {}) };
  }
  const consent = consentOf(body.consent, now);
  if (!consent.ok) return consent;
  for (const entry of consent.value ?? []) {
    if (entry.channel === "email" && !mail.value) return invalid("consent", "Consent to email needs contact.email.");
    if (entry.channel === "sms" && !phone.value) return invalid("consent", "Consent to text needs contact.phone.");
  }
  return {
    ok: true,
    value: {
      ...(externalId.value ? { external_id: externalId.value } : {}),
      service_type: body.service_type as ServiceType,
      contact: { name: name.value!, ...(mail.value ? { email: mail.value } : {}), ...(phone.value ? { phone: phone.value } : {}) },
      message: message.value!,
      ...(timing.value ? { timing: timing.value } : {}),
      ...(postal.value ? { postal_code: postal.value } : {}),
      ...(details && Object.keys(details).length ? { details } : {}),
      ...(attribution && Object.keys(attribution).length ? { attribution } : {}),
      ...(consent.value ? { consent: consent.value } : {}),
    },
  };
}

export const ROLE_ID_PATTERN = /^role_[a-f0-9]{20}$/;

export function validateApplication(body: unknown, now: number): Valid<ApplicationInput> | Invalid {
  if (!isObject(body)) return invalid("body", "The request body must be a JSON object.");
  const extra = unknownKeys(body, APPLICATION_FIELDS, "");
  if (extra) return extra;
  const externalId = externalIdOf(body.external_id);
  if (!externalId.ok) return externalId;
  if (typeof body.role_id !== "string" || !ROLE_ID_PATTERN.test(body.role_id)) return invalid("role_id", "role_id is required: an id from GET /v1/roles, such as role_0f3a….");
  if (!isObject(body.applicant)) return invalid("applicant", "applicant is required: an object with name and email.");
  const applicantExtra = unknownKeys(body.applicant, APPLICANT_FIELDS, "applicant.");
  if (applicantExtra) return applicantExtra;
  const name = str(body.applicant.name, "applicant.name", FIELD_LIMITS.name, { required: true });
  if (!name.ok) return name;
  const mail = emailOf(body.applicant.email, "applicant.email", true);
  if (!mail.ok) return mail;
  const phone = phoneOf(body.applicant.phone, "applicant.phone");
  if (!phone.ok) return phone;
  const consent = consentOf(body.consent, now);
  if (!consent.ok) return consent;
  for (const entry of consent.value ?? []) {
    if (entry.channel === "email") return invalid("consent", "Applying already lets the company email the applicant about this application. Send consent only for texts (channel \"sms\").");
    if (entry.channel === "sms" && !phone.value) return invalid("consent", "Consent to text needs applicant.phone.");
  }
  return {
    ok: true,
    value: {
      ...(externalId.value ? { external_id: externalId.value } : {}),
      role_id: body.role_id,
      applicant: { name: name.value!, email: mail.value!, ...(phone.value ? { phone: phone.value } : {}) },
      ...(consent.value ? { consent: consent.value } : {}),
    },
  };
}

/** `limit` and `starting_after` for list endpoints, and the `external_id` filter. */
export type ListParams = { limit: number; startingAfter?: string; externalId?: string };

export function validateList(params: URLSearchParams, prefix: "inq" | "app"): Valid<ListParams> | Invalid {
  for (const key of params.keys()) if (!(LIST_PARAMS as readonly string[]).includes(key)) return invalid(key, `${key} is not a parameter of this endpoint.`, "invalid_query");
  const rawLimit = params.get("limit");
  let limit = 20;
  if (rawLimit !== null) {
    if (!/^\d{1,3}$/.test(rawLimit)) return invalid("limit", `limit must be a whole number from 1 to ${FIELD_LIMITS.pageSize}.`, "invalid_query");
    limit = Number(rawLimit);
    if (limit < 1 || limit > FIELD_LIMITS.pageSize) return invalid("limit", `limit must be a whole number from 1 to ${FIELD_LIMITS.pageSize}.`, "invalid_query");
  }
  const after = params.get("starting_after") ?? undefined;
  if (after !== undefined && !new RegExp(`^${prefix}_[a-z0-9]{20}$`).test(after)) return invalid("starting_after", `starting_after must be an id from a previous page, such as ${prefix}_….`, "invalid_query");
  const externalId = params.get("external_id") ?? undefined;
  if (externalId !== undefined && (!externalId || externalId.length > FIELD_LIMITS.externalId || !EXTERNAL_ID.test(externalId))) return invalid("external_id", "external_id is not valid.", "invalid_query");
  return { ok: true, value: { limit, ...(after ? { startingAfter: after } : {}), ...(externalId ? { externalId } : {}) } };
}

/** An Idempotency-Key header: 1 to 255 visible ASCII characters. */
export function validIdempotencyKey(value: string): boolean {
  return value.length >= 1 && value.length <= 255 && /^[\x21-\x7E]+$/.test(value);
}

// ── Routes ───────────────────────────────────────────────────────────────────────────────────────

export type Operation = "connection.get" | "inquiries.create" | "inquiries.list" | "inquiries.get" | "applications.create" | "applications.list" | "applications.get" | "roles.list";

export type Route = {
  operation: Operation;
  method: "GET" | "POST";
  /** With {id} for a record id. */
  path: string;
  /** Any of these scopes is enough. Empty: any active key. */
  scopes: readonly Scope[];
  write: boolean;
  summary: string;
};

export const ROUTES: readonly Route[] = [
  { operation: "connection.get", method: "GET", path: "/v1/connection", scopes: [], write: false, summary: "Describe the connection this key belongs to: its company, scopes, plan coverage and limits." },
  { operation: "inquiries.create", method: "POST", path: "/v1/inquiries", scopes: ["inquiries:write"], write: true, summary: "Submit a new sales inquiry." },
  { operation: "inquiries.list", method: "GET", path: "/v1/inquiries", scopes: ["inquiries:read"], write: false, summary: "List inquiries this connection submitted, newest first." },
  { operation: "inquiries.get", method: "GET", path: "/v1/inquiries/{id}", scopes: ["inquiries:read"], write: false, summary: "Read the status of one inquiry this connection submitted." },
  { operation: "applications.create", method: "POST", path: "/v1/applications", scopes: ["applications:write"], write: true, summary: "Submit a new job application for an open role." },
  { operation: "applications.list", method: "GET", path: "/v1/applications", scopes: ["applications:read"], write: false, summary: "List applications this connection submitted, newest first." },
  { operation: "applications.get", method: "GET", path: "/v1/applications/{id}", scopes: ["applications:read"], write: false, summary: "Read the status of one application this connection submitted." },
  { operation: "roles.list", method: "GET", path: "/v1/roles", scopes: ["applications:write", "applications:read"], write: false, summary: "List the company's roles that are open for applications." },
];

/** The route a request names, with its record id; or why none matches. */
export function matchRoute(method: string, pathname: string): { route: Route; id: string | null } | { error: "route_not_found" | "method_not_allowed" } {
  const path = pathname.replace(/\/+$/, "");
  let pathMatched = false;
  for (const route of ROUTES) {
    const pattern = new RegExp(`^${route.path.replace("{id}", "([A-Za-z0-9_]{1,64})")}$`);
    const match = pattern.exec(path);
    if (!match) continue;
    pathMatched = true;
    if (route.method === method) return { route, id: match[1] ?? null };
  }
  return { error: pathMatched ? "method_not_allowed" : "route_not_found" };
}

/** The agent an operation's records belong to, for the plan check. Connection details belong to none. */
export function agentOf(operation: Operation): "sales" | "recruiter" | null {
  if (operation.startsWith("inquiries.")) return "sales";
  if (operation.startsWith("applications.") || operation === "roles.list") return "recruiter";
  return null;
}

// ── Owner words ──────────────────────────────────────────────────────────────────────────────────

/** How the owner's screens describe what an operation did, in the request log. */
export const OPERATION_WORDS: Record<Operation, string> = {
  "connection.get": "Checked its connection",
  "inquiries.create": "Sent an inquiry",
  "inquiries.list": "Listed its inquiries",
  "inquiries.get": "Checked an inquiry",
  "applications.create": "Sent an application",
  "applications.list": "Listed its applications",
  "applications.get": "Checked an application",
  "roles.list": "Listed open roles",
};

/** The owner-facing outcome of a request. */
export function outcomeWords(status: number, code: string | undefined): string {
  if (status >= 200 && status < 300) return "Accepted";
  if (status === 429) return "Too many requests";
  if (status === 401) return "Key not accepted";
  if (status === 403) return code === "insufficient_scope" ? "Not allowed by its permissions" : code === "plan_not_included" ? "Not in the plan" : "Access not active";
  if (status === 404) return "Not found";
  if (status === 409) return code === "duplicate_application" ? "Already applied" : "Repeated request";
  if (status >= 500) return "Selestial error";
  return "Request not valid";
}
