/**
 * Meta Conversions API: Selestial's OWN advertising measurement (not a customer's). The rules come from Meta's
 * documentation, read on November 29, 2026 (developers.facebook.com/docs/marketing-api/conversions-api):
 *
 *   endpoint         POST https://graph.facebook.com/{version}/{dataset_id}/events. The token goes in the JSON
 *                    body (`access_token`), never in the address, so it can't end up in a log of URLs.
 *   version          v27.0 is the latest (Graph API changelog, introduced November 4, 2026). Override with
 *                    META_GRAPH_API_VERSION.
 *   event_time       seconds, the time the thing actually happened. Up to 7 days in the past; one event older
 *                    than that fails the WHOLE request, so an older event is settled as failed, never sent.
 *   event_id         with event_name, deduplicates the browser (Pixel `eventID`) and server copies received
 *                    within 48 hours of each other. Retries of a stored event reuse the same id.
 *   action_source    "website" needs event_source_url and client_user_agent.
 *   user_data        em: trimmed, lowercased, SHA-256. external_id: hashing recommended. fbc, fbp,
 *                    client_user_agent, client_ip_address: never hashed. fbc is fb.<index>.<ms>.<fbclid>;
 *                    generated on a server without saving an _fbc cookie, the index is 1.
 *   test_event_code  only for testing. Events sent with it are NOT dropped: they still flow into Events
 *                    Manager and count for targeting and measurement.
 *   "events_received" in the answer means Meta accepted the event. It does not mean Meta matched it to a
 *                    person or credited an ad.
 *
 * Settings on the Convex deployment (never NEXT_PUBLIC, never in the browser): META_PIXEL_ID,
 * META_CONVERSIONS_API_ACCESS_TOKEN, META_CONVERSIONS_API_ENABLED=1, and optionally META_GRAPH_API_VERSION and
 * META_TEST_EVENT_CODE. docs/marketing/meta-conversions.md lists them.
 */
import { environment } from "../environment";

export const DEFAULT_GRAPH_VERSION = "v27.0";
export const MAX_EVENT_AGE_MS = 7 * 24 * 3_600_000;
/** A little under Meta's limit, so an event isn't refused for being a few seconds too old by the time it lands. */
export const SEND_WINDOW_MS = MAX_EVENT_AGE_MS - 15 * 60_000;
const TIMEOUT_MS = 10_000;

export type MetaConfig = {
  pixelId: string | null;
  /** Never returned to a browser or written anywhere: health screens get `tokenSet` instead. */
  token: string | null;
  version: string;
  testEventCode: string | null;
  /** Someone switched delivery on (META_CONVERSIONS_API_ENABLED=1). */
  switchedOn: boolean;
  environment: ReturnType<typeof environment>;
};

export function metaConfig(env: Record<string, string | undefined> = process.env): MetaConfig {
  const pixel = env.META_PIXEL_ID?.trim() ?? "";
  const token = env.META_CONVERSIONS_API_ACCESS_TOKEN?.trim() ?? "";
  const version = env.META_GRAPH_API_VERSION?.trim() ?? "";
  const test = env.META_TEST_EVENT_CODE?.trim() ?? "";
  return {
    pixelId: /^[0-9]{10,20}$/.test(pixel) ? pixel : null,
    token: token.length >= 20 && !/\s/.test(token) ? token : null,
    version: /^v[0-9]{2}\.0$/.test(version) ? version : DEFAULT_GRAPH_VERSION,
    testEventCode: /^[A-Za-z0-9_-]{3,40}$/.test(test) ? test : null,
    switchedOn: env.META_CONVERSIONS_API_ENABLED?.trim() === "1",
    environment: environment(env),
  };
}

/**
 * Whether events may be sent from this backend now, and why not. A backend that is not production only ever
 * sends with a test code: test data never reaches the live dataset as ordinary events.
 */
export function deliveryState(config: MetaConfig): { ok: true; testEventCode: string | null } | { ok: false; reason: "not_configured" | "switched_off" | "needs_test_code" } {
  if (!config.pixelId || !config.token) return { ok: false, reason: "not_configured" };
  if (!config.switchedOn) return { ok: false, reason: "switched_off" };
  if (config.environment !== "production" && !config.testEventCode) return { ok: false, reason: "needs_test_code" };
  return { ok: true, testEventCode: config.testEventCode };
}

// ── Matching data ─────────────────────────────────────────────────────────────────────────────────

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Meta's email rule: trim, lowercase, then SHA-256. Null for anything that isn't an email address. */
export async function hashedEmail(email: string | null | undefined): Promise<string | null> {
  const normalized = email?.trim().toLowerCase() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 254) return null;
  return sha256Hex(normalized);
}

/** The company's id, hashed with a fixed prefix: stable for the company, meaningless outside Selestial. */
export function hashedExternalId(companyId: string): Promise<string> {
  return sha256Hex(`selestial:company:${companyId}`);
}

const FBC = /^fb\.[0-2]\.[0-9]{13}\.[A-Za-z0-9_-]{8,400}$/;
const FBP = /^fb\.[0-2]\.[0-9]{13}\.[0-9]{6,20}$/;
const FBCLID = /^[A-Za-z0-9_-]{8,400}$/;

export function validFbc(value: string | null | undefined): string | null {
  return value && FBC.test(value) ? value : null;
}
export function validFbp(value: string | null | undefined): string | null {
  return value && FBP.test(value) ? value : null;
}
export function validFbclid(value: string | null | undefined): string | null {
  return value && FBCLID.test(value) ? value : null;
}

/** fbc from a real fbclid seen at `seenAt`, in Meta's server-side format (index 1). Never invented without one. */
export function fbcFromClick(fbclid: string | null | undefined, seenAt: number): string | null {
  const click = validFbclid(fbclid);
  return click ? `fb.1.${Math.round(seenAt)}.${click}` : null;
}

/** A browser's user agent as Meta expects it: the plain string, printable characters only, bounded. */
export function cleanUserAgent(value: string | null | undefined): string | null {
  const text = value?.replace(/[^\x20-\x7e]/g, "").trim().slice(0, 400) ?? "";
  return text.length >= 8 ? text : null;
}

/**
 * The address an event says it happened on: the path on a Selestial host, nothing else. No query string or
 * fragment, so a token, a key or a campaign value never travels with it.
 */
export function eventSourceUrl(origin: string, path: string): string {
  const base = origin.replace(/\/+$/, "");
  const clean = (path.split(/[?#]/)[0] || "/").replace(/[^A-Za-z0-9/_.-]/g, "").slice(0, 200) || "/";
  return `${base}${clean.startsWith("/") ? clean : `/${clean}`}`;
}

// ── Sending ───────────────────────────────────────────────────────────────────────────────────────

export type ServerEvent = {
  event_name: string;
  event_time: number;
  event_id: string;
  action_source: "website" | "system_generated";
  event_source_url: string;
  user_data: { em?: string[]; external_id?: string[]; fbc?: string; fbp?: string; client_user_agent?: string };
  custom_data?: {
    value?: number;
    currency?: string;
    content_ids?: string[];
    content_type?: "product";
    content_name?: string;
    content_category?: string;
    contents?: Array<{ id: string; quantity: number; item_price?: number }>;
    num_items?: number;
    order_id?: string;
    status?: string;
    /** Selestial's own properties (Meta keeps custom keys as given): fixed words and numbers only. */
    plan?: string;
    trial_days?: number;
    offer?: string;
    booking_provider?: string;
  };
};

export type SendResult =
  | { kind: "accepted"; eventsReceived: number; traceId: string | null }
  | { kind: "retry"; status: number | null; message: string }
  | { kind: "rejected"; status: number | null; code: number | null; message: string };

let transport: typeof fetch | null = null;
/** Tests point this at a stand-in for Meta; nothing else changes it. */
export function setMetaTransportForTests(next: typeof fetch | null): void {
  transport = next;
}

/** Meta error codes that are about load, not about the event: worth asking again later. */
const TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 613, 80004]);

/** Words for a diagnostics screen: no token, no email, no long ids, bounded. */
export function sanitizeError(text: string, token: string | null): string {
  let out = text;
  if (token) out = out.split(token).join("[token]");
  return out
    .replace(/access_token=[^&\s"]+/gi, "access_token=[token]")
    .replace(/[^\s@"]+@[^\s@"]+\.[^\s@"]+/g, "[email]")
    .replace(/\b[a-f0-9]{64}\b/gi, "[hash]")
    .replace(/\bEA[A-Za-z0-9]{20,}\b/g, "[token]")
    .replace(/\s+/g, " ")
    .slice(0, 300);
}

export async function sendEvents(config: MetaConfig, events: ServerEvent[], testEventCode: string | null): Promise<SendResult> {
  if (!config.pixelId || !config.token) return { kind: "rejected", status: null, code: null, message: "Meta isn't configured." };
  const body = JSON.stringify({ data: events, access_token: config.token, ...(testEventCode ? { test_event_code: testEventCode } : {}) });
  let response: Response;
  try {
    response = await (transport ?? fetch)(`https://graph.facebook.com/${config.version}/${config.pixelId}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: "retry", status: null, message: "Meta could not be reached." };
  }
  let parsed: { events_received?: unknown; fbtrace_id?: unknown; error?: { message?: unknown; code?: unknown; is_transient?: unknown; fbtrace_id?: unknown } } = {};
  try {
    parsed = (await response.json()) as typeof parsed;
  } catch {
    // An answer that can't be read is treated by its status alone.
  }
  if (response.status >= 200 && response.status < 300 && typeof parsed.events_received === "number") {
    return { kind: "accepted", eventsReceived: parsed.events_received, traceId: typeof parsed.fbtrace_id === "string" ? parsed.fbtrace_id.slice(0, 60) : null };
  }
  const code = typeof parsed.error?.code === "number" ? parsed.error.code : null;
  const message = sanitizeError(typeof parsed.error?.message === "string" ? parsed.error.message : `Meta answered ${response.status}.`, config.token);
  if (response.status === 429 || response.status >= 500 || parsed.error?.is_transient === true || (code !== null && TRANSIENT_CODES.has(code))) {
    return { kind: "retry", status: response.status, message };
  }
  // A token without permission is a setting to fix, not a bad event: kept and tried again (then held for Staff).
  if (isPermissionError(code, message) && events.every((event) => event.event_name !== "SelestialConnectionCheck")) {
    return { kind: "retry", status: response.status, message: `Token not allowed: ${message}`.slice(0, 300) };
  }
  return { kind: "rejected", status: response.status, code, message };
}

export type DatasetCheck =
  | { ok: true; datasetId: string; name: string | null; readable: boolean; traceId: string | null }
  | { ok: false; message: string };

/** Meta's answers that mean the token may not act on the dataset (or isn't a valid token at all). */
export function isPermissionError(code: number | null, message: string): boolean {
  return code === 10 || code === 190 || (code !== null && code >= 200 && code < 300) || /permission/i.test(message);
}

/** What to do about a permission answer, in words for the Staff screen. */
export function permissionHint(datasetId: string): string {
  return (
    `The token isn't allowed to send to dataset ${datasetId}. In Meta Events Manager, open dataset ${datasetId}, then ` +
    "Settings > Conversions API > Generate access token, and store that token as META_CONVERSIONS_API_ACCESS_TOKEN. " +
    "A token made for another dataset, ad account or app is refused."
  );
}

/** Code the connection check's event carries when META_TEST_EVENT_CODE isn't set: it never counts as a conversion. */
export const CHECK_TEST_CODE = "SELESTIALCHECK";

/**
 * Asks Meta whether the server token can deliver to the configured dataset, the way delivery itself does:
 * it sends one test event, "SelestialConnectionCheck" (a custom event, never a conversion), with a test code, so it
 * appears only under Test Events. It also tries to read the dataset's name; a token made for the Conversions API
 * may send without being allowed to read, and that is fine. The token never goes in an address.
 */
export async function checkDataset(config: MetaConfig, now = Date.now()): Promise<DatasetCheck> {
  if (!config.pixelId) return { ok: false, message: "META_PIXEL_ID isn't set on this backend." };
  if (!config.token) return { ok: false, message: "META_CONVERSIONS_API_ACCESS_TOKEN isn't set on this backend." };
  let name: string | null = null;
  let readable = false;
  try {
    const response = await (transport ?? fetch)(`https://graph.facebook.com/${config.version}/${config.pixelId}?fields=id,name`, {
      method: "GET",
      headers: { Authorization: `Bearer ${config.token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const parsed = (await response.json().catch(() => ({}))) as { id?: unknown; name?: unknown };
    if (response.ok && parsed.id !== undefined && parsed.id !== config.pixelId) return { ok: false, message: "Meta answered for a different object than the configured dataset." };
    if (response.ok && parsed.id === config.pixelId) {
      readable = true;
      name = typeof parsed.name === "string" ? parsed.name.replace(/[^\x20-\x7e]/g, "").slice(0, 80) : null;
    }
  } catch {
    // Reading is only a nicety; the test event below decides.
  }
  const event: ServerEvent = {
    event_name: "SelestialConnectionCheck",
    event_time: Math.floor(now / 1000),
    event_id: `connection_check_${now}`,
    action_source: "system_generated",
    event_source_url: "https://www.selestial.io/",
    user_data: { external_id: [await sha256Hex("selestial:connection-check")] },
  };
  const sent = await sendEvents(config, [event], config.testEventCode ?? CHECK_TEST_CODE);
  if (sent.kind === "accepted") return { ok: true, datasetId: config.pixelId, name, readable, traceId: sent.traceId };
  if (sent.kind === "rejected" && isPermissionError(sent.code, sent.message)) return { ok: false, message: `${sent.message} ${permissionHint(config.pixelId)}`.slice(0, 300) };
  return { ok: false, message: sent.message };
}

/** Retry delays after each failed attempt (bounded): 1 min, 5 min, 30 min, 2 h, 6 h, then settled as failed. */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 6 * 3_600_000];
