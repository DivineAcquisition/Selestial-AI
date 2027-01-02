/**
 * HighLevel (GoHighLevel / LeadConnector) API v2, used through Selestial's Marketplace app on a cleaning company's own
 * sub-account (convex/highlevel.ts). Selestial never fetches a call recording: the recording endpoint is not called.
 *
 * Checked against HighLevel's OpenAPI specs (github.com/GoHighLevel/highlevel-api-docs) and the live docs
 * (marketplace.gohighlevel.com/docs) on December 3, 2026:
 * - Authorize: marketplace.gohighlevel.com/v2/oauth/chooselocation (scope space-separated, with our one-time state).
 *   Token: POST /oauth/token, application/x-www-form-urlencoded. Access tokens last about 24 hours; a refresh token
 *   is invalid once used and the response carries its replacement (no grace window is documented).
 * - `Version` header per API family: 2021-04-15 for conversations and calendars, 2021-07-28 for the rest.
 * - Messages: GET /conversations/messages/export (location-wide, cursor; all non-email channels unless one is
 *   named), GET /conversations/{id}/messages ({messages[], lastMessageId, nextPage}), transcription per message.
 *   A message names its `source` (workflow, bulk_actions, campaign, api, app) and, when a person sent it, `userId`.
 * - Webhooks: X-GHL-Signature, Ed25519 over the body, by the key X-GHL-Signature-Kid names. Retries up to 12 times; deliveries carry `webhookId`.
 * - 100 requests per 10 seconds and 200,000 per day per location. A 429 has no Retry-After; the X-RateLimit headers
 *   say which window is spent.
 * NOT yet seen on a live account: the transcription response's top-level shape, and whether a workflow message
 * always carries `source: "workflow"`.
 */
export const HL_BASE = "https://services.leadconnectorhq.com";
/**
 * What the app asks for. Reading: conversations, messages, contacts, the location. Writing, each governed by its
 * permission level in Selestial: sending (conversations/message.write), notes and tags (contacts.write),
 * opportunities and appointments (optional in setup; unused unless the Owner chooses them).
 */
export const HL_SCOPES = [
  "conversations.readonly",
  "conversations/message.readonly",
  "conversations/message.write",
  "contacts.readonly",
  "contacts.write",
  "locations.readonly",
  "opportunities.readonly",
  "opportunities.write",
  "calendars.readonly",
  "calendars/events.readonly",
  "calendars/events.write",
  // An agency (Company) install: open the one sub-account this company chose with a token for that location only,
  // and list the agency's sub-accounts where the app is installed so the Owner can pick one by name.
  "oauth.readonly",
  "oauth.write",
] as const;

/** HighLevel versions its API per family; one value per path. */
export function versionFor(path: string): string {
  return /^\/(conversations|calendars)\b/.test(path) ? "2021-04-15" : "2021-07-28";
}

/**
 * HighLevel's published Ed25519 key for `X-GHL-Signature` (webhook integration guide, read December 30, 2026): the only
 * one it signs with since December 21, 2026, 07:30 UTC. A later key is found by its id (`keyById`), with no change here.
 */
export const HL_WEBHOOK_PUBLIC_KEY = "MCowBQYDK2VwAyEAzhX2Zu2n99HuGVhwjXS13e9gkypdaI/p6YN8XLpFLOY=";

export type HighLevelApp = { clientId: string; clientSecret: string; installUrl: string; version: string | null };

/** The Marketplace app's settings on this deployment, or null when it has not been registered and configured. */
export function highLevelApp(): HighLevelApp | null {
  const clientId = process.env.HIGHLEVEL_CLIENT_ID?.trim();
  const clientSecret = process.env.HIGHLEVEL_CLIENT_SECRET?.trim();
  const installUrl = process.env.HIGHLEVEL_INSTALL_URL?.trim();
  if (!clientId || !clientSecret || !installUrl || !/^https:\/\/[^\s]+$/.test(installUrl)) return null;
  return { clientId, clientSecret, installUrl, version: process.env.HIGHLEVEL_API_VERSION?.trim() || null };
}

/**
 * Where HighLevel sends the installer back. HighLevel's Marketplace refuses a redirect URL that contains "highlevel"
 * (and asks for one on a domain the developer has verified), so the address is /oauth/crm/callback. Set
 * HIGHLEVEL_REDIRECT_URI to the address registered on the app, on Selestial's own domain
 * (https://app.selestial.io/oauth/crm/callback, passed straight through to this backend by next.config.ts); without it
 * the deployment's own site address is used. It must match the app's registered redirect URL exactly: the code
 * exchange and every refresh send it.
 */
export const HL_CALLBACK_PATH = "/oauth/crm/callback";
/** The address HighLevel's events are sent to, without "highlevel" in it for the same reason. */
export const HL_WEBHOOK_PATH = "/webhooks/crm";
/** The first address, kept so an install already pointed at it still lands. */
export const HL_LEGACY_CALLBACK_PATH = "/oauth/highlevel/callback";

export function highLevelRedirect(env: Record<string, string | undefined> = process.env): string | null {
  const set = env.HIGHLEVEL_REDIRECT_URI?.trim();
  if (set && /^https:\/\/[a-z0-9.-]+(:\d+)?\/oauth\/(crm|highlevel)\/callback$/i.test(set)) return set;
  const site = env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "");
  return site && /^https?:\/\//.test(site) ? `${site}${HL_CALLBACK_PATH}` : null;
}

/** The app's own install link (from its settings) with this attempt's one-time state and our callback. */
export function installUrlFor(app: HighLevelApp, redirect: string, state: string): string {
  const url = new URL(app.installUrl);
  url.searchParams.set("state", state);
  if (!url.searchParams.has("redirect_uri")) url.searchParams.set("redirect_uri", redirect);
  if (!url.searchParams.has("client_id")) url.searchParams.set("client_id", app.clientId);
  if (!url.searchParams.has("response_type")) url.searchParams.set("response_type", "code");
  if (!url.searchParams.has("scope")) url.searchParams.set("scope", HL_SCOPES.join(" "));
  return url.toString();
}

/**
 * HighLevel's own words for a refused request (its `message`, a string or a list), shortened, for the Owner and the
 * logs. Error answers name the field or rule at fault, not message content.
 */
export async function answerWords(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { message?: unknown; error?: unknown };
    const raw = Array.isArray(data.message) ? data.message.filter((m) => typeof m === "string").join("; ") : typeof data.message === "string" ? data.message : typeof data.error === "string" ? data.error : "";
    return raw.replace(/[\u0000-\u001f]+/g, " ").replace(/Bearer\s+\S+/gi, "Bearer …").trim().slice(0, 160);
  } catch {
    return "";
  }
}

/**
 * HighLevel answers 401 both to a token it no longer accepts and to a good token whose install wasn't granted what one
 * request needs ("The token is not authorized for this scope."). Only the first means the access ended: taking the
 * second for it disconnected working installs.
 */
const missingPermission = (words: string) => /\bscopes?\b/i.test(words);

export class HighLevelError extends Error {
  constructor(
    /** not_permitted: the access works, but this install wasn't granted what the request needs. Never a reason to reconnect by itself. */
    public kind: "unauthorized" | "not_permitted" | "not_found" | "rate_limited" | "unavailable" | "invalid",
    message: string,
  ) {
    super(message);
  }
}

export type HighLevelTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  locationId: string | null;
  companyId: string | null;
  userType: string;
  scope: string[];
  /** A Company (agency) token: the sub-accounts the app was installed on, when HighLevel lists them. */
  approvedLocations?: string[];
};

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * How long any request to HighLevel may take, answer read in full. Well inside the 30-second hold on a token refresh
 * (convex/highlevel.ts REFRESH_LEASE): a refresh still waiting past its hold let a second worker spend the same refresh
 * token, and HighLevel refusing the spent one ended the connection.
 */
export const HIGHLEVEL_TIMEOUT_MS = 15_000;

/**
 * One request, given up after HIGHLEVEL_TIMEOUT_MS (headers and body). Giving up throws HighLevelError "unavailable":
 * a failure that is tried again, never a refusal. A timer rather than AbortSignal.timeout, so it also stops a fetcher
 * that ignores the signal, and runs on the same clock as everything else.
 */
async function timed(fetcher: Fetch, url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new HighLevelError("unavailable", "HighLevel didn't answer in time. Selestial tries again shortly."));
    }, HIGHLEVEL_TIMEOUT_MS);
  });
  late.catch(() => undefined);
  const read = (async () => {
    const response = await fetcher(url, { ...init, signal: controller.signal });
    const text = await response.text();
    return new Response(text === "" ? null : text, { status: response.status, headers: response.headers });
  })();
  read.catch(() => undefined);
  try {
    return await Promise.race([read, late]);
  } catch (error) {
    if (controller.signal.aborted && !(error instanceof HighLevelError)) throw new HighLevelError("unavailable", "HighLevel didn't answer in time. Selestial tries again shortly.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function tokensFrom(raw: Record<string, unknown>, now: number): HighLevelTokens {
  const access = typeof raw.access_token === "string" ? raw.access_token : null;
  const refresh = typeof raw.refresh_token === "string" ? raw.refresh_token : null;
  if (!access || !refresh) throw new HighLevelError("invalid", "HighLevel did not return the tokens Selestial needs.");
  const expires = typeof raw.expires_in === "number" ? raw.expires_in : Number(raw.expires_in) || 86_000;
  return {
    accessToken: access,
    refreshToken: refresh,
    expiresAt: now + Math.max(60, expires - 120) * 1000,
    locationId: typeof raw.locationId === "string" ? raw.locationId : null,
    companyId: typeof raw.companyId === "string" ? raw.companyId : null,
    userType: typeof raw.userType === "string" ? raw.userType : "Location",
    scope: typeof raw.scope === "string" ? raw.scope.split(/\s+/).filter(Boolean) : [],
    ...(Array.isArray(raw.approvedLocations) ? { approvedLocations: raw.approvedLocations.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 100).slice(0, 500) } : {}),
  };
}

async function tokenRequest(fetcher: Fetch, fields: Record<string, string>): Promise<HighLevelTokens> {
  const response = await timed(fetcher, `${HL_BASE}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: new URLSearchParams(fields).toString() });
  if (response.status === 400 || response.status === 401 || response.status === 403) throw new HighLevelError("unauthorized", "HighLevel refused the authorization. Install the app again.");
  if (!response.ok) throw new HighLevelError("unavailable", `HighLevel answered ${response.status}. Try again in a few minutes.`);
  return tokensFrom((await response.json()) as Record<string, unknown>, Date.now());
}

export type TokenGrant = "authorization_code" | "refresh_token" | "location_token";
export type UserType = "Location" | "Company";

export const mockHighLevel: {
  api: HighLevelApi | null;
  /** For "location_token", value is the location id and the answer's refresh token is unused. */
  tokens: ((grant: TokenGrant, value: string, userType: UserType) => HighLevelTokens) | null;
  /** The agency's sub-accounts where the app is installed (GET /oauth/installedLocations). */
  installed: ((agencyId: string) => { id: string; name?: string }[]) | null;
} = { api: null, tokens: null, installed: null };

/**
 * The install's code for tokens. A sub-account install answers with a Location token. An install made by an agency
 * (on its sub-accounts, or in bulk) can only be exchanged for a Company token: HighLevel refuses the Location request,
 * and the same code is then asked for as Company, whose answer names the sub-accounts (`agencyInstall`). A refused
 * exchange does not spend the code.
 */
export async function exchangeCode(app: HighLevelApp, code: string, redirect: string, fetcher: Fetch = fetch): Promise<HighLevelTokens> {
  const ask = (userType: UserType) => (mockHighLevel.tokens ? Promise.resolve(mockHighLevel.tokens("authorization_code", code, userType)) : tokenRequest(fetcher, { client_id: app.clientId, client_secret: app.clientSecret, grant_type: "authorization_code", code, user_type: userType, redirect_uri: redirect }));
  try {
    return await ask("Location");
  } catch (error) {
    if (!(error instanceof HighLevelError) || error.kind !== "unauthorized") throw error;
    return ask("Company");
  }
}

/**
 * Refresh tokens rotate: the caller must store the new one before using the access token. An agency's token is
 * refreshed as a Company token, a sub-account's as a Location token.
 */
export async function refreshTokens(app: HighLevelApp, refreshToken: string, redirect: string, userType: UserType = "Location", fetcher: Fetch = fetch): Promise<HighLevelTokens> {
  if (mockHighLevel.tokens) return mockHighLevel.tokens("refresh_token", refreshToken, userType);
  return tokenRequest(fetcher, { client_id: app.clientId, client_secret: app.clientSecret, grant_type: "refresh_token", refresh_token: refreshToken, user_type: userType, redirect_uri: redirect });
}

/**
 * A token for one sub-account, made from the agency's token (POST /oauth/locationToken, scope oauth.write). Used for
 * that sub-account only, exactly as a sub-account install's token is; a new one is made when it expires.
 */
export async function locationTokenFrom(agencyAccess: string, agencyId: string, locationId: string, fetcher: Fetch = fetch): Promise<{ accessToken: string; expiresAt: number }> {
  if (mockHighLevel.tokens) {
    const minted = mockHighLevel.tokens("location_token", locationId, "Company");
    return { accessToken: minted.accessToken, expiresAt: minted.expiresAt };
  }
  const response = await timed(fetcher, `${HL_BASE}/oauth/locationToken`, { method: "POST", headers: { Authorization: `Bearer ${agencyAccess}`, Version: "2021-07-28", "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: new URLSearchParams({ companyId: agencyId, locationId }).toString() });
  if (response.status === 400 || response.status === 401 || response.status === 403 || response.status === 404) throw new HighLevelError("unauthorized", "HighLevel no longer lets Selestial open this sub-account. Install the app on it again.");
  if (!response.ok) {
    const words = await answerWords(response);
    throw new HighLevelError("unavailable", `HighLevel answered ${response.status} when asked for the sub-account's token${words ? `: ${words}` : ""}.`);
  }
  const raw = (await response.json()) as Record<string, unknown>;
  const access = typeof raw.access_token === "string" ? raw.access_token : null;
  if (!access) throw new HighLevelError("invalid", "HighLevel did not return a token for the sub-account.");
  const expires = typeof raw.expires_in === "number" ? raw.expires_in : Number(raw.expires_in) || 86_000;
  return { accessToken: access, expiresAt: Date.now() + Math.max(60, expires - 120) * 1000 };
}

/** The app's id in HighLevel: HIGHLEVEL_APP_ID, else the part of the client id before its first hyphen. */
export function highLevelAppId(app: HighLevelApp): string {
  return process.env.HIGHLEVEL_APP_ID?.trim() || app.clientId.split("-")[0];
}

/**
 * The agency's sub-accounts where the app is installed, with their names (GET /oauth/installedLocations, scope
 * oauth.readonly). Only for showing names to the Owner: an empty list when HighLevel doesn't answer.
 */
export async function installedLocations(app: HighLevelApp, agencyAccess: string, agencyId: string, fetcher: Fetch = fetch): Promise<{ id: string; name?: string }[]> {
  if (mockHighLevel.installed) return mockHighLevel.installed(agencyId);
  if (mockHighLevel.tokens) return [];
  try {
    const query = new URLSearchParams({ companyId: agencyId, appId: highLevelAppId(app), isInstalled: "true", limit: "500" });
    const response = await timed(fetcher, `${HL_BASE}/oauth/installedLocations?${query}`, { headers: { Authorization: `Bearer ${agencyAccess}`, Version: "2021-07-28", Accept: "application/json" } });
    if (!response.ok) return [];
    const raw = (await response.json()) as { locations?: unknown };
    if (!Array.isArray(raw.locations)) return [];
    return raw.locations
      .map((row) => row as Record<string, unknown>)
      .map((row) => ({ id: typeof row._id === "string" ? row._id : typeof row.id === "string" ? row.id : "", name: typeof row.name === "string" ? row.name.trim().slice(0, 120) : undefined }))
      .filter((row) => row.id.length > 0 && row.id.length <= 100)
      .slice(0, 500);
  } catch {
    return [];
  }
}

// ── Messages ─────────────────────────────────────────────────────────────────────────────────────

export type HighLevelMessage = {
  id: string;
  kind: "call" | "sms" | "email" | "voicemail" | "other";
  direction: "incoming" | "outgoing";
  body: string;
  subject?: string;
  contactId?: string;
  conversationId?: string;
  locationId?: string;
  occurredAt: number;
  callDuration?: number;
  callStatus?: string;
  from?: string;
  to?: string;
  /** HighLevel's own word for where it came from: workflow, bulk_actions, campaign, api, app. Kept as given. */
  source?: string;
  /** The HighLevel user who sent it, when a person did. */
  userId?: string;
};

/** HighLevel's own name for a message's type ("TYPE_RCS", "SMS"), for the logs: never what the message says. */
export function highLevelType(raw: unknown): string {
  const m = (raw ?? {}) as Record<string, unknown>;
  return String(m.messageTypeString ?? m.messageType ?? "none").replace(/[^A-Za-z_]/g, "").slice(0, 60) || "none";
}

function kindOf(raw: Record<string, unknown>): HighLevelMessage["kind"] {
  const t = String(raw.messageTypeString ?? raw.messageType ?? "").toUpperCase();
  if (t.includes("VOICEMAIL")) return "voicemail";
  if (t.includes("CALL")) return "call";
  // RCS is a text between the same two phone numbers, only sent over data: newer phones use it without saying so.
  if (t.includes("SMS") || t.includes("RCS")) return "sms";
  if (t.includes("EMAIL")) return "email";
  return "other";
}

const plain = (html: string) => html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/[ \t]+/g, " ").trim();

/** A time HighLevel gives with its zone, or as milliseconds. Nothing when it can't be read. */
const moment = (value: unknown): { at?: number } => {
  const at = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? { at } : {};
};
const filled = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined);
/** The bare address in "Pat Lee <pat@example.com>", and the first of a list. */
const mailAddress = (value: unknown): string | undefined => {
  const first = filled(Array.isArray(value) ? value[0] : value);
  return first && (/<([^<>]+)>/.exec(first)?.[1] ?? first).trim();
};
/** A call's own `status` counts only where it says how the call ended; "delivered" and the like say nothing. */
const CALL_STATUSES = ["pending", "completed", "answered", "busy", "no-answer", "failed", "canceled", "voicemail"];

/**
 * A message from the API or a webhook. Email HTML is reduced to its text; the quoted history is removed later.
 * The two differ in where they put things (HighLevel's spec, December 30, 2026): a webhook has callDuration, callStatus
 * and an email's from, to and subject at the top; the API has them in meta.call and meta.email.
 */
export function parseHighLevelMessage(raw: unknown): HighLevelMessage | null {
  const m = raw as Record<string, unknown>;
  const id = typeof m?.messageId === "string" ? m.messageId : typeof m?.id === "string" ? m.id : null;
  if (!id) return null;
  const kind = kindOf(m);
  const meta = (m.meta ?? {}) as Record<string, unknown>;
  const call = (meta.call ?? {}) as Record<string, unknown>;
  const mail = (kind === "email" ? (meta.email ?? {}) : {}) as Record<string, unknown>;
  const isCall = kind === "call" || kind === "voicemail";
  const duration = Number(m.callDuration ?? meta.callDuration ?? call.duration);
  const callStatus = filled(m.callStatus) ?? filled(meta.callStatus) ?? filled(call.status) ?? (isCall && CALL_STATUSES.includes(String(m.status)) ? String(m.status) : undefined);
  const subject = filled(m.subject) ?? filled(mail.subject);
  const from = kind === "email" ? mailAddress(m.from ?? mail.from) : filled(m.from);
  const to = kind === "email" ? mailAddress(m.to ?? mail.to) : filled(m.to);
  const body = typeof m.plainText === "string" ? m.plainText : typeof m.body === "string" ? (kind === "email" ? plain(m.body) : m.body) : "";
  const at = typeof m.dateAdded === "string" ? Date.parse(m.dateAdded) : typeof m.dateAdded === "number" ? m.dateAdded : NaN;
  return {
    id,
    kind,
    direction: m.direction === "outbound" || m.direction === "outgoing" ? "outgoing" : "incoming",
    body: body.slice(0, 20_000),
    ...(subject ? { subject: subject.slice(0, 300) } : {}),
    ...(typeof m.contactId === "string" ? { contactId: m.contactId } : {}),
    ...(typeof m.conversationId === "string" ? { conversationId: m.conversationId } : {}),
    ...(typeof m.locationId === "string" ? { locationId: m.locationId } : {}),
    occurredAt: Number.isFinite(at) ? at : Date.now(),
    ...(Number.isFinite(duration) && duration > 0 ? { callDuration: duration } : {}),
    ...(callStatus ? { callStatus } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(typeof m.source === "string" && m.source.length <= 40 ? { source: m.source } : {}),
    ...(typeof m.userId === "string" && m.userId.length <= 80 ? { userId: m.userId } : {}),
  };
}

export type HighLevelSentence = { channel: number | null; start: number; end: number; text: string };

/** A call's transcription. HighLevel names no speaker, only a media channel; Selestial does not guess who spoke. */
export function parseTranscription(raw: unknown): HighLevelSentence[] {
  const r = raw as Record<string, unknown> | unknown[];
  const list = Array.isArray(r) ? r : Array.isArray((r as Record<string, unknown>)?.sentences) ? ((r as Record<string, unknown>).sentences as unknown[]) : Array.isArray((r as Record<string, unknown>)?.transcription) ? ((r as Record<string, unknown>).transcription as unknown[]) : [];
  return list
    .map((x) => x as Record<string, unknown>)
    .filter((x) => typeof x?.transcript === "string" && (x.transcript as string).trim())
    .sort((a, b) => Number(a.sentenceIndex ?? 0) - Number(b.sentenceIndex ?? 0))
    .map((x) => ({ channel: typeof x.mediaChannel === "number" ? x.mediaChannel : null, start: Number(x.startTime ?? 0) / 1000, end: Number(x.endTime ?? 0) / 1000, text: String(x.transcript).slice(0, 2000) }));
}

export interface HighLevelApi {
  /** Conversations with activity since `since`, newest first, at most `limit`. */
  conversations(locationId: string, since: number, limit: number): Promise<{ id: string; contactId?: string; lastMessageAt?: number }[]>;
  /**
   * One page of the location's messages between two times, oldest first. `channel` "email" reads emails; otherwise
   * every non-email channel. `next` continues it.
   */
  exportMessages(locationId: string, options: { channel?: "email"; from: number; to: number; cursor?: string }): Promise<{ messages: HighLevelMessage[]; next: string | null }>;
  /** One page of a conversation's messages; `next` continues it. */
  messages(conversationId: string, after?: string): Promise<{ messages: HighLevelMessage[]; next: string | null }>;
  /** The call's transcription, or [] when there is none (yet). */
  transcription(locationId: string, messageId: string): Promise<HighLevelSentence[]>;
  /** A contact's phone numbers and email addresses, to match a customer on evidence. */
  contact(contactId: string): Promise<{ phones: string[]; emails: string[]; name?: string; tags?: string[] } | null>;
  // ── A client's other records, read as context (convex/highlevelRecords.ts) ──
  /** GET /contacts/{id}/notes, newest first. */
  notes(contactId: string): Promise<HighLevelNote[]>;
  /** GET /opportunities/search by contact, across every pipeline, most recently changed first. */
  opportunitiesOf(locationId: string, contactId: string): Promise<HighLevelDeal[]>;
  /** GET /contacts/{id}/appointments. `at` is the moment when HighLevel names one, else `local` is its wall-clock time in the sub-account's zone. */
  appointmentsOf(contactId: string): Promise<HighLevelBooking[]>;
  /** The sub-account itself: confirms the token really opens this location, and gives the Owner its name. */
  location(locationId: string): Promise<{ id: string; name: string; timezone?: string; phone?: string } | null>;
  /**
   * Sends one text to a contact from the sub-account's own phone system (POST /conversations/messages, type SMS).
   * HighLevel has no idempotency key, so this is called once per send; an answer that never came is "uncertain"
   * and is reconciled against the conversation, never resent (convex/highlevelSend.ts). `toNumber` is the number
   * Selestial checked consent, STOP and quiet hours for; without it HighLevel picks one of the contact's numbers.
   */
  sendText(contactId: string, body: string, toNumber?: string, fromNumber?: string): Promise<HighLevelSend>;
  /** The contact with this phone number, or null (GET /contacts/search/duplicate). */
  findContact(locationId: string, phone: string): Promise<string | null>;
  /**
   * Adds a contact so a first text can go to them (POST /contacts/upsert: one already there with the number is used, so
   * asking twice adds nobody twice). Null when HighLevel gives no id.
   */
  addContact(locationId: string, contact: { phone: string; name?: string }): Promise<string | null>;
  /** The sub-account's active numbers that can send texts (GET /phone-system/numbers/location/{id}, scope phonenumbers.read). */
  phoneNumbers(locationId: string): Promise<HighLevelNumber[]>;
  /**
   * POST /conversations/messages with type "Email": through the sub-account's own email, in the thread of the email
   * it answers (replyMessageId). Sent once, like a text.
   */
  sendEmail(contactId: string, email: HighLevelEmail): Promise<HighLevelSend>;

  // ── Writing records, only what the Owner turned on in setup (convex/highlevelMirror.ts) ──
  /** The location's pipelines and their stages (GET /opportunities/pipelines). Stages are read defensively: the spec leaves them untyped. */
  pipelines(locationId: string): Promise<HighLevelPipeline[]>;
  /** The location's calendars (GET /calendars/). */
  calendars(locationId: string): Promise<{ id: string; name: string }[]>;
  /** POST /contacts/{id}/notes. The body is at most 5,000 characters. */
  addNote(contactId: string, body: string): Promise<HighLevelWrite>;
  /** POST /contacts/{id}/tags. Adding a tag that is already there changes nothing. */
  addTags(contactId: string, tags: string[]): Promise<HighLevelWrite>;
  /** GET /opportunities/search by contact and pipeline: finds an earlier copy before one is created. */
  findOpportunities(locationId: string, contactId: string, pipelineId: string): Promise<{ id: string; name: string }[]>;
  createOpportunity(fields: HighLevelOpportunity & { locationId: string; contactId: string }): Promise<HighLevelWrite>;
  updateOpportunity(id: string, fields: HighLevelOpportunity): Promise<HighLevelWrite>;
  /** GET /calendars/events in one calendar between two times (epoch ms): finds an earlier copy before one is created. */
  findAppointments(locationId: string, calendarId: string, from: number, to: number): Promise<{ id: string; contactId?: string; description?: string }[]>;
  /** POST /calendars/events/appointments, always with toNotify false: HighLevel's automations don't run for it. */
  createAppointment(fields: HighLevelAppointment & { locationId: string; contactId: string }): Promise<HighLevelWrite>;
  /** PUT /calendars/events/appointments/{id}. A cancelled visit is marked cancelled there, never deleted. */
  updateAppointment(id: string, fields: HighLevelAppointment): Promise<HighLevelWrite>;
}

export type HighLevelNote = { id: string; body: string; at?: number };
export type HighLevelDeal = { id: string; name: string; status?: string; pipelineId?: string; stageId?: string; value?: number; at?: number };
export type HighLevelBooking = { id: string; title: string; status?: string; calendarId?: string; at?: number; local?: string };
export type HighLevelEmail = { subject: string; html: string; text: string; emailTo: string; replyMessageId?: string };
export type HighLevelNumber = { number: string; name?: string; main: boolean };
export type HighLevelPipeline = { id: string; name: string; stages: { id: string; name: string }[] };
export type HighLevelOpportunity = { pipelineId: string; pipelineStageId?: string; name: string; status: "open" | "won" | "lost"; monetaryValue?: number };
export type HighLevelAppointment = { calendarId: string; title: string; description: string; startTime: string; endTime: string; appointmentStatus: "confirmed" | "cancelled" };

/**
 * A write's answer. `uncertain`: no clear answer, so it may have happened; the next run looks for it before writing
 * again. `refused`: HighLevel turned it down; not retried until what Selestial would write changes.
 */
export type HighLevelWrite = { ok: true; id: string | null } | { ok: false; kind: "unauthorized" | "rate_limited" | "refused" | "uncertain" | "not_found"; words: string };

export type HighLevelSend =
  | { ok: true; messageId: string; conversationId: string | null }
  /** refused: HighLevel turned the text down (no phone number, DND, a bad contact); not retried. */
  | { ok: false; kind: "unauthorized" | "rate_limited" | "refused" | "uncertain"; words: string };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** `version` overrides HighLevel's per-family value only when HIGHLEVEL_API_VERSION is set. */
export function highLevelClient(accessToken: string, version: string | null, fetcher: Fetch = fetch): HighLevelApi {
  if (mockHighLevel.api) return mockHighLevel.api;
  let last = 0;
  async function spaced() {
    // 100 requests per 10 seconds per location: never closer than 110ms apart.
    const wait = last + 110 - Date.now();
    if (wait > 0) await pause(wait);
    last = Date.now();
  }
  // Sent once. A 429 means HighLevel did not take it, so it can be tried later; anything without a clear answer
  // (no response, a server error) may have gone, and is reconciled instead of resent.
  async function post(payload: Record<string, unknown>, noun: "text" | "email"): Promise<HighLevelSend> {
    await spaced();
    let response: Response;
    try {
      response = await timed(fetcher, `${HL_BASE}/conversations/messages`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, Version: version ?? versionFor("/conversations/messages"), Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    } catch {
      return { ok: false, kind: "uncertain", words: `HighLevel didn't answer, so it isn't known whether the ${noun} went.` };
    }
    if (response.status === 401 || response.status === 403) {
      if (missingPermission(await answerWords(response))) return { ok: false, kind: "refused", words: `This HighLevel install doesn't allow Selestial to send, so the ${noun} wasn't sent. The Owner has to install the app again and allow it.` };
      return { ok: false, kind: "unauthorized", words: "HighLevel refused Selestial's access. The Owner has to reconnect HighLevel." };
    }
    if (response.status === 429) return { ok: false, kind: "rate_limited", words: `HighLevel is limiting requests right now, so the ${noun} waits and is tried again.` };
    if (response.status >= 500) return { ok: false, kind: "uncertain", words: `HighLevel had a problem answering (${response.status}), so it isn't known whether the ${noun} went.` };
    if (!response.ok) return { ok: false, kind: "refused", words: noun === "text" ? `HighLevel didn't accept the text (${response.status}). Check the contact's phone number and Do Not Disturb setting in HighLevel.` : `HighLevel didn't accept the email (${response.status}). Check the contact's email address, Do Not Disturb setting and the sub-account's email setup in HighLevel.` };
    let data: Record<string, unknown> = {};
    try {
      data = (await response.json()) as Record<string, unknown>;
    } catch {
      return { ok: false, kind: "uncertain", words: `HighLevel's answer couldn't be read, so it isn't known whether the ${noun} went.` };
    }
    if (typeof data.messageId !== "string") return { ok: false, kind: "uncertain", words: `HighLevel answered without a message id, so it isn't known whether the ${noun} went.` };
    return { ok: true, messageId: data.messageId, conversationId: typeof data.conversationId === "string" ? data.conversationId : null };
  }

  async function get(path: string): Promise<unknown> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await spaced();
      const response = await timed(fetcher, `${HL_BASE}${path}`, { headers: { Authorization: `Bearer ${accessToken}`, Version: version ?? versionFor(path), Accept: "application/json" } });
      if (response.status === 429) {
        // No Retry-After. A spent daily window is not waited out here: the next sync picks up.
        if (response.headers.get("X-RateLimit-Daily-Remaining") === "0") break;
        await pause(10_000);
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        const words = await answerWords(response);
        if (missingPermission(words)) throw new HighLevelError("not_permitted", `This HighLevel install doesn't allow Selestial to use ${path.split("?")[0].split("/")[1]}: ${words}`);
        throw new HighLevelError("unauthorized", `HighLevel refused Selestial's access. Install the app again.${words ? ` HighLevel said: ${words}` : ""}`);
      }
      if (response.status === 404) throw new HighLevelError("not_found", "HighLevel has no such record.");
      if (!response.ok) {
        const words = await answerWords(response);
        throw new HighLevelError("unavailable", `HighLevel answered ${response.status} to ${path.split("?")[0]}${words ? `: ${words}` : ""}.`);
      }
      return response.json();
    }
    throw new HighLevelError("rate_limited", "HighLevel is limiting requests right now. Reading resumes on the next sync.");
  }
  return {
    async conversations(locationId, since, limit) {
      // Oldest first from `since`: `startAfterDate` is the sort value of the last document read, so newest first it
      // listed conversations whose last message came before `since` (platform review P2-083).
      const data = (await get(`/conversations/search?locationId=${encodeURIComponent(locationId)}&sort=asc&sortBy=last_message_date&limit=${Math.min(100, limit)}&startAfterDate=${Math.floor(since)}`)) as { conversations?: Record<string, unknown>[] };
      return (data.conversations ?? [])
        .filter((c) => typeof c.id === "string")
        .map((c) => {
          const raw = c.lastMessageDate;
          // Milliseconds as a number or a string of digits, or a date written out.
          const at = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? (/^\d+$/.test(raw.trim()) ? Number(raw.trim()) : Date.parse(raw)) : NaN;
          return { id: String(c.id), ...(typeof c.contactId === "string" ? { contactId: c.contactId } : {}), ...(Number.isFinite(at) ? { lastMessageAt: at } : {}) };
        })
        .filter((c) => c.lastMessageAt === undefined || c.lastMessageAt >= since)
        .sort((a, b) => (a.lastMessageAt ?? 0) - (b.lastMessageAt ?? 0));
    },
    async messages(conversationId, after) {
      type Page = { messages?: unknown[] | Page; lastMessageId?: string; nextPage?: boolean };
      const data = (await get(`/conversations/${encodeURIComponent(conversationId)}/messages?limit=50&type=TYPE_SMS,TYPE_CALL,TYPE_EMAIL${after ? `&lastMessageId=${encodeURIComponent(after)}` : ""}`)) as Page;
      // The spec returns the page at the top level; older responses nested it under `messages`.
      const page: { messages?: unknown[]; lastMessageId?: string; nextPage?: boolean } = Array.isArray(data.messages) ? (data as { messages: unknown[] }) : ((data.messages as Page | undefined) ?? {}) as { messages?: unknown[] };
      return { messages: (page.messages ?? []).map(parseHighLevelMessage).filter((m): m is HighLevelMessage => m !== null), next: page.nextPage && page.lastMessageId ? page.lastMessageId : null };
    },
    async exportMessages(locationId, options) {
      // Dates in ISO 8601 (YYYY-MM-DDTHH:mm:ss.sssZ): HighLevel answers 400 to milliseconds (seen live, December 7, 2026).
      const q = new URLSearchParams({ locationId, limit: "100", sortBy: "createdAt", sortOrder: "asc", startDate: new Date(options.from).toISOString(), endDate: new Date(options.to).toISOString() });
      if (options.channel === "email") q.set("channel", "Email");
      if (options.cursor) q.set("cursor", options.cursor);
      const data = (await get(`/conversations/messages/export?${q.toString()}`)) as { messages?: unknown[]; nextCursor?: string | null };
      const messages = (data.messages ?? []).map(parseHighLevelMessage).filter((m): m is HighLevelMessage => m !== null);
      // A kind Selestial doesn't read is named in the logs, so a message missing from the agents' work can be explained.
      const unread = new Set((data.messages ?? []).filter((m) => (parseHighLevelMessage(m)?.kind ?? "other") === "other").map(highLevelType));
      if (unread.size) console.warn(`highlevel messages not read, by type: ${[...unread].sort().join(", ")}`);
      return { messages, next: messages.length && typeof data.nextCursor === "string" && data.nextCursor ? data.nextCursor : null };
    },
    async transcription(locationId, messageId) {
      try {
        return parseTranscription(await get(`/conversations/locations/${encodeURIComponent(locationId)}/messages/${encodeURIComponent(messageId)}/transcription`));
      } catch (error) {
        if (error instanceof HighLevelError && error.kind === "not_found") return [];
        throw error;
      }
    },
    async contact(contactId) {
      try {
        const data = (await get(`/contacts/${encodeURIComponent(contactId)}`)) as { contact?: Record<string, unknown> };
        const c = data.contact ?? {};
        const phones = [c.phone, ...(Array.isArray(c.additionalPhones) ? c.additionalPhones.map((p) => (p as Record<string, unknown>)?.phone ?? p) : [])].filter((p): p is string => typeof p === "string" && p.length > 0);
        const emails = [c.email, ...(Array.isArray(c.additionalEmails) ? c.additionalEmails.map((e) => (e as Record<string, unknown>)?.email ?? e) : [])].filter((e): e is string => typeof e === "string" && e.includes("@"));
        return { phones, emails, ...(typeof c.name === "string" ? { name: c.name } : {}), tags: (Array.isArray(c.tags) ? c.tags : []).filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0).slice(0, 50) };
      } catch (error) {
        if (error instanceof HighLevelError && error.kind === "not_found") return null;
        throw error;
      }
    },
    async notes(contactId) {
      const data = (await get(`/contacts/${encodeURIComponent(contactId)}/notes`)) as { notes?: Record<string, unknown>[] };
      return (Array.isArray(data.notes) ? data.notes : [])
        .filter((n) => typeof n?.id === "string" && typeof (n.bodyText ?? n.body) === "string")
        .map((n) => ({ id: String(n.id), body: (typeof n.bodyText === "string" && n.bodyText.trim() ? n.bodyText : plain(String(n.body))).trim().slice(0, 5000), ...moment(n.dateAdded) }))
        .filter((n) => n.body)
        .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    },
    async opportunitiesOf(locationId, contactId) {
      const data = (await get(`/opportunities/search?location_id=${encodeURIComponent(locationId)}&contact_id=${encodeURIComponent(contactId)}&limit=20`)) as { opportunities?: Record<string, unknown>[] };
      return (data.opportunities ?? [])
        .filter((o) => typeof o.id === "string")
        .map((o) => ({
          id: String(o.id),
          name: typeof o.name === "string" ? o.name.slice(0, 200) : "Opportunity",
          ...(typeof o.status === "string" ? { status: o.status.slice(0, 40) } : {}),
          ...(typeof o.pipelineId === "string" ? { pipelineId: o.pipelineId } : {}),
          ...(typeof o.pipelineStageId === "string" ? { stageId: o.pipelineStageId } : {}),
          ...(typeof o.monetaryValue === "number" && o.monetaryValue > 0 ? { value: o.monetaryValue } : {}),
          ...moment(o.updatedAt ?? o.createdAt),
        }));
    },
    async appointmentsOf(contactId) {
      const data = (await get(`/contacts/${encodeURIComponent(contactId)}/appointments`)) as { events?: Record<string, unknown>[] };
      return (data.events ?? [])
        .filter((e) => typeof e.id === "string")
        .map((e) => {
          const status = filled(e.appointmentStatus) ?? filled(e.status);
          const start = filled(e.startTime);
          // "2021-07-16 11:00:00" names no zone: it is the sub-account's own clock, never read as UTC.
          const local = start ? /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::\d{2})?$/.exec(start) : null;
          return { id: String(e.id), title: (filled(e.title) ?? "Appointment").slice(0, 200), ...(status ? { status: status.slice(0, 40) } : {}), ...(typeof e.calendarId === "string" ? { calendarId: e.calendarId } : {}), ...(local ? { local: `${local[1]}T${local[2]}` } : moment(start)) };
        });
    },
    async location(locationId) {
      try {
        const data = (await get(`/locations/${encodeURIComponent(locationId)}`)) as { location?: Record<string, unknown> };
        const l = data.location ?? {};
        if (typeof l.id !== "string" || l.id !== locationId) return null;
        return { id: l.id, name: typeof l.name === "string" && l.name.trim() ? l.name.trim().slice(0, 120) : "Your HighLevel sub-account", ...(typeof l.timezone === "string" ? { timezone: l.timezone } : {}), ...(typeof l.phone === "string" && l.phone.length <= 30 ? { phone: l.phone } : {}) };
      } catch (error) {
        if (error instanceof HighLevelError && error.kind === "not_found") return null;
        throw error;
      }
    },
    async sendText(contactId, body, toNumber, fromNumber) {
      // HighLevel documents toNumber as the recipient's number; live behaviour is unverified until the Marketplace app's keys are available.
      return post({ type: "SMS", contactId, message: body, ...(toNumber ? { toNumber } : {}), ...(fromNumber ? { fromNumber } : {}) }, "text");
    },
    async findContact(locationId, phone) {
      const data = (await get(`/contacts/search/duplicate?locationId=${encodeURIComponent(locationId)}&number=${encodeURIComponent(phone)}`)) as { contact?: { id?: unknown } | null };
      return typeof data.contact?.id === "string" ? data.contact.id : null;
    },
    async addContact(locationId, contact) {
      const added = await write("POST", "/contacts/upsert", { locationId, phone: contact.phone, ...(contact.name ? { name: contact.name } : {}), source: "Selestial" }, (d) => (d.contact as Record<string, unknown> | undefined)?.id);
      if (added.ok) return added.id;
      throw new HighLevelError(added.kind === "unauthorized" ? "unauthorized" : added.kind === "refused" || added.kind === "not_found" ? "invalid" : added.kind === "rate_limited" ? "rate_limited" : "unavailable", added.words);
    },
    async phoneNumbers(locationId) {
      const raw = (await get(`/phone-system/numbers/location/${encodeURIComponent(locationId)}`)) as { numbers?: unknown; data?: { numbers?: unknown } };
      const list = Array.isArray(raw.data?.numbers) ? raw.data.numbers : Array.isArray(raw.numbers) ? raw.numbers : [];
      return (list as Record<string, unknown>[])
        .filter((n) => typeof n?.phoneNumber === "string" && (n.capabilities as Record<string, unknown> | undefined)?.sms !== false)
        .slice(0, 100)
        .map((n) => ({ number: String(n.phoneNumber), ...(typeof n.friendlyName === "string" && n.friendlyName.trim() ? { name: n.friendlyName.trim().slice(0, 80) } : {}), main: n.isDefaultNumber === true }));
    },
    async sendEmail(contactId, email) {
      return post({ type: "Email", contactId, subject: email.subject, html: email.html, message: email.text, emailTo: email.emailTo, ...(email.replyMessageId ? { replyMessageId: email.replyMessageId } : {}) }, "email");
    },
    async pipelines(locationId) {
      const data = (await get(`/opportunities/pipelines?locationId=${encodeURIComponent(locationId)}`)) as { pipelines?: Record<string, unknown>[] };
      return (data.pipelines ?? [])
        .filter((p) => typeof p.id === "string")
        .slice(0, 50)
        .map((p) => ({
          id: String(p.id),
          name: typeof p.name === "string" ? p.name.slice(0, 120) : "Pipeline",
          stages: (Array.isArray(p.stages) ? (p.stages as Record<string, unknown>[]) : []).filter((st) => st && typeof st.id === "string").slice(0, 50).map((st) => ({ id: String(st.id), name: typeof st.name === "string" ? st.name.slice(0, 120) : "Stage" })),
        }));
    },
    async calendars(locationId) {
      const data = (await get(`/calendars/?locationId=${encodeURIComponent(locationId)}`)) as { calendars?: Record<string, unknown>[] };
      return (data.calendars ?? []).filter((c) => typeof c.id === "string").slice(0, 100).map((c) => ({ id: String(c.id), name: typeof c.name === "string" ? c.name.slice(0, 120) : "Calendar" }));
    },
    async addNote(contactId, body) {
      return write("POST", `/contacts/${encodeURIComponent(contactId)}/notes`, { body: body.slice(0, 5000) }, (d) => (d.note as Record<string, unknown> | undefined)?.id);
    },
    async addTags(contactId, tags) {
      return write("POST", `/contacts/${encodeURIComponent(contactId)}/tags`, { tags }, () => null);
    },
    async findOpportunities(locationId, contactId, pipelineId) {
      const data = (await get(`/opportunities/search?location_id=${encodeURIComponent(locationId)}&contact_id=${encodeURIComponent(contactId)}&pipeline_id=${encodeURIComponent(pipelineId)}&limit=100`)) as { opportunities?: Record<string, unknown>[] };
      return (data.opportunities ?? []).filter((o) => typeof o.id === "string").map((o) => ({ id: String(o.id), name: typeof o.name === "string" ? o.name : "" }));
    },
    async createOpportunity(fields) {
      return write("POST", "/opportunities/", fields, (d) => (d.opportunity as Record<string, unknown> | undefined)?.id);
    },
    async updateOpportunity(id, fields) {
      return write("PUT", `/opportunities/${encodeURIComponent(id)}`, fields, () => id);
    },
    async findAppointments(locationId, calendarId, from, to) {
      const data = (await get(`/calendars/events?locationId=${encodeURIComponent(locationId)}&calendarId=${encodeURIComponent(calendarId)}&startTime=${from}&endTime=${to}`)) as { events?: Record<string, unknown>[] };
      return (data.events ?? []).filter((e) => typeof e.id === "string").map((e) => ({ id: String(e.id), ...(typeof e.contactId === "string" ? { contactId: e.contactId } : {}), ...(typeof e.description === "string" ? { description: e.description } : {}) }));
    },
    async createAppointment(fields) {
      return write("POST", "/calendars/events/appointments", { ...fields, toNotify: false, ignoreFreeSlotValidation: true, ignoreDateRange: true }, (d) => d.id);
    },
    async updateAppointment(id, fields) {
      return write("PUT", `/calendars/events/appointments/${encodeURIComponent(id)}`, { ...fields, toNotify: false, ignoreFreeSlotValidation: true, ignoreDateRange: true }, () => id);
    },
  };

  /** One write, made once: no answer means it may have happened, and is looked for before it is written again. */
  async function write(method: "POST" | "PUT", path: string, body: unknown, idOf: (data: Record<string, unknown>) => unknown): Promise<HighLevelWrite> {
    await spaced();
    let response: Response;
    try {
      response = await timed(fetcher, `${HL_BASE}${path}`, { method, headers: { Authorization: `Bearer ${accessToken}`, Version: version ?? versionFor(path), Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch {
      return { ok: false, kind: "uncertain", words: "HighLevel didn't answer, so it isn't known whether the change was made." };
    }
    if (response.status === 401 || response.status === 403) {
      if (missingPermission(await answerWords(response))) return { ok: false, kind: "refused", words: "This HighLevel install doesn't allow Selestial to make this change. The Owner has to install the app again and allow it." };
      return { ok: false, kind: "unauthorized", words: "HighLevel refused Selestial's access. The Owner has to reconnect HighLevel." };
    }
    if (response.status === 404) return { ok: false, kind: "not_found", words: "HighLevel no longer has that record." };
    if (response.status === 429) return { ok: false, kind: "rate_limited", words: "HighLevel is limiting requests right now. Selestial tries again on the next run." };
    if (response.status >= 500) return { ok: false, kind: "uncertain", words: `HighLevel had a problem answering (${response.status}), so it isn't known whether the change was made.` };
    if (!response.ok) return { ok: false, kind: "refused", words: `HighLevel didn't accept the change (${response.status}).` };
    let data: Record<string, unknown> = {};
    try {
      data = (await response.json()) as Record<string, unknown>;
    } catch {
      // A write that succeeded but whose answer can't be read: found by looking, like an uncertain one.
      return method === "PUT" ? { ok: true, id: null } : { ok: false, kind: "uncertain", words: "HighLevel's answer couldn't be read." };
    }
    const id = idOf(data);
    return { ok: true, id: typeof id === "string" ? id : null };
  }
}

// ── Webhook signatures ───────────────────────────────────────────────────────────────────────────

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** For tests only: a key pair's public half can stand in for HighLevel's. */
export const highLevelKeyOverride: { spkiBase64: string | null } = { spkiBase64: null };

async function signedWith(spki: string, body: string, signature: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("spki", fromBase64(spki), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, fromBase64(signature), new TextEncoder().encode(body));
  } catch {
    return false;
  }
}

/** Keys already fetched, by id. HighLevel never changes a key once issued, so one is kept as long as the process runs. */
const keysById = new Map<string, string>();

/**
 * The key HighLevel names in `X-GHL-Signature-Kid`, from HighLevel itself (its verification-key API), or null. This is how
 * a new signing key is taken up without a release: on December 21, 2026 HighLevel changed keys, and every event was refused.
 */
async function keyById(kid: string | null, fetcher: Fetch): Promise<string | null> {
  if (!kid || !/^[A-Za-z0-9_-]{16}$/.test(kid)) return null;
  const known = keysById.get(kid);
  if (known) return known;
  try {
    const response = await timed(fetcher, `${HL_BASE}/marketplace/webhook/verification-key/${kid}`, { headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    const { algorithm, publicKey } = (await response.json()) as { algorithm?: unknown; publicKey?: unknown };
    if (algorithm !== "Ed25519" || typeof publicKey !== "string") return null;
    const spki = publicKey.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
    keysById.set(kid, spki);
    return spki;
  } catch {
    return null;
  }
}

/**
 * Whether a delivery carries HighLevel's Ed25519 signature over its exact body, by the published key or, when that one
 * doesn't match, the key HighLevel says it used. Fails closed: a missing or malformed signature, a key id HighLevel
 * doesn't know, or a runtime that cannot verify Ed25519, accepts nothing. The older RSA header (`X-WH-Signature`) was
 * retired by HighLevel on September 1, 2026 and is not accepted.
 */
export async function verifyHighLevel(body: string, signature: string | null, kid: string | null = null, fetcher: Fetch = fetch): Promise<boolean> {
  if (!signature || signature.length > 200) return false;
  if (await signedWith(highLevelKeyOverride.spkiBase64 ?? HL_WEBHOOK_PUBLIC_KEY, body, signature)) return true;
  const named = await keyById(kid, fetcher);
  if (named !== null && (await signedWith(named, body, signature))) return true;
  // Which key was asked for, never the event: enough to tell a changed key from a forged request.
  console.warn(`highlevel webhook refused: ${named === null ? "no key found for" : "the signature doesn't match"} key id ${kid && /^[A-Za-z0-9_-]{16}$/.test(kid) ? kid : "(none)"}`);
  return false;
}
