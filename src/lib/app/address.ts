/**
 * Address search with Google Places (the New Places API), US addresses only (the owner's decision of
 * November 16, 2026). Every address field uses it through src/components/app/address-field.tsx.
 *
 * The browser calls Google directly with a browser key restricted to Selestial's own sites and to the
 * Places API (New) (NEXT_PUBLIC_GOOGLE_MAPS_API_KEY, inlined at build time). Without the key there is no
 * search and the fields are plain inputs. A typed address is always accepted: a suggestion helps, it is
 * never required, and it never says whether the company serves the address (that is coverage,
 * convex/lib/coverage.ts).
 *
 * Why every request names its own referrer policy: a key restricted to websites is checked against the
 * request's Referer header. The link pages (/b, /c) are served with `Referrer-Policy: no-referrer` so a
 * token in their address never leaves the site, and a fetch from them carried no Referer at all, which
 * Google refuses as "referer <empty>". Sending the origin only ("origin") satisfies the key restriction
 * and still never sends a path, so no token can leak.
 *
 * Google's refusals are classified (`AddressSearchError.cause`), so a person sees what to do and the
 * integrations card can say exactly what is wrong with the key instead of "Built in".
 */

export type PickedAddress = {
  line1: string;
  line2?: string;
  city: string;
  region: string;
  postalCode: string;
  /** ISO country code from Google. Always "US" today; kept so a non-US pick can be refused clearly. */
  country?: string;
  /** Google's id for the place, so the same place can be looked up again. */
  placeId: string;
  lat?: number;
  lng?: number;
};

export type Suggestion = { placeId: string; main: string; secondary: string };

type Component = { longText?: string; shortText?: string; types?: string[] };

const API = "https://places.googleapis.com/v1";
/** Only the origin is ever sent to Google: never a path, so never a link's token. */
const REFERRER: RequestInit["referrerPolicy"] = "origin";

export type AddressSearchCause =
  /** No key in this build. */
  | "not_configured"
  /** The key's website restriction does not list this site (or no Referer reached Google). */
  | "referrer_blocked"
  /** Places API (New) is not enabled on the key's project, or the key's API restriction excludes it. */
  | "api_disabled"
  /** The key is wrong, deleted or expired. */
  | "key_invalid"
  /** Billing is off on the Google Cloud project. */
  | "billing"
  /** Quota or rate limit reached. */
  | "quota"
  /** The request never reached Google (offline, blocked by an extension, timed out). */
  | "network"
  | "unknown";

export class AddressSearchError extends Error {
  constructor(
    readonly cause: AddressSearchCause,
    readonly status: number | null,
    readonly reason: string | null,
  ) {
    super(`Address search failed: ${cause}${reason ? ` (${reason})` : ""}`);
    this.name = "AddressSearchError";
  }
}

/** What a person filling in a form is told. Never blames them, always leaves typing open. */
export const CAUSE_WORDS: Record<AddressSearchCause, string> = {
  not_configured: "Address suggestions are not set up. Type the address in full.",
  referrer_blocked: "Address suggestions are blocked for this site. Type the address in full; it is saved the same way.",
  api_disabled: "Address suggestions are switched off. Type the address in full; it is saved the same way.",
  key_invalid: "Address suggestions are unavailable. Type the address in full; it is saved the same way.",
  billing: "Address suggestions are unavailable. Type the address in full; it is saved the same way.",
  quota: "Address suggestions are busy right now. Keep typing, or enter the address in full.",
  network: "Address suggestions could not be reached. Check your connection, or type the address in full.",
  unknown: "Address suggestions are unavailable right now. Type the address in full.",
};

/** What the person who manages the Google key is told: the setting to change. */
export const CAUSE_FIX: Record<AddressSearchCause, string> = {
  not_configured: "Set NEXT_PUBLIC_GOOGLE_MAPS_API_KEY for this environment and redeploy (it is read at build time).",
  referrer_blocked: "In Google Cloud › Credentials, add this site to the key's Website restrictions (for example https://app.selestial.io/* and the link host).",
  api_disabled: "Enable “Places API (New)” on the key's Google Cloud project, and allow it in the key's API restrictions. The legacy “Places API” is a different API.",
  key_invalid: "The key is not valid. Create a new browser key and update NEXT_PUBLIC_GOOGLE_MAPS_API_KEY, then redeploy.",
  billing: "Turn on billing for the key's Google Cloud project.",
  quota: "The project's Places quota or rate limit was reached. Raise it in Google Cloud › Quotas.",
  network: "The browser could not reach places.googleapis.com. Check a content blocker, firewall or Content-Security-Policy.",
  unknown: "Google refused the request for a reason Selestial does not recognize. Check the browser console for the reason.",
};

export function mapsKey(): string | null {
  return process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim() || null;
}

/** The words for a failure, naming Google's own reason when Selestial doesn't recognize it. */
export function failureWords(error: unknown): string {
  if (!(error instanceof AddressSearchError)) {
    const name = (error as { name?: unknown } | null)?.name;
    return typeof name === "string" && /^[A-Za-z]{1,40}$/.test(name) ? `Address suggestions are unavailable right now (code: ${name}). Type the address in full.` : CAUSE_WORDS.unknown;
  }
  // An unrecognised refusal always carries a code, so a screenshot of the message says what to fix.
  if (error.cause === "unknown") {
    const code = error.reason ?? (error.status ? `HTTP ${error.status}` : null);
    if (code) return `Address suggestions are unavailable right now (code: ${code}). Type the address in full.`;
  }
  return CAUSE_WORDS[error.cause];
}

type GoogleError = { error?: { code?: number; status?: string; message?: string; details?: { reason?: string; "@type"?: string }[] } };

/** Turns Google's error body into a cause. Pure, so it is tested against Google's real shapes. */
export function classify(status: number, body: unknown): AddressSearchError {
  const error = (body as GoogleError | null)?.error;
  const reason = error?.details?.find((detail) => typeof detail?.reason === "string")?.reason ?? null;
  const message = (error?.message ?? "").toLowerCase();
  const word = error?.status ?? "";
  const cause: AddressSearchCause =
    reason === "API_KEY_HTTP_REFERRER_BLOCKED" || message.includes("referer")
      ? "referrer_blocked"
      : reason === "SERVICE_DISABLED" || reason === "API_KEY_SERVICE_BLOCKED" || message.includes("has not been used in project") || message.includes("is disabled")
        ? "api_disabled"
        : reason === "API_KEY_INVALID" || reason === "API_KEY_EXPIRED" || message.includes("api key not valid") || message.includes("api key expired")
          ? "key_invalid"
          : reason === "BILLING_DISABLED" || message.includes("billing")
            ? "billing"
            : status === 429 || word === "RESOURCE_EXHAUSTED" || reason === "RATE_LIMIT_EXCEEDED"
              ? "quota"
              : "unknown";
  return new AddressSearchError(cause, status, reason ?? (word || null));
}

/** How a request reaches Google: from the browser (the page's origin is the Referer) or from Selestial's server. */
export type GoogleWay = { key: string; server?: { referer?: string } };

async function call(url: string, init: RequestInit, way: GoogleWay): Promise<unknown> {
  let response: Response;
  const headers = { ...(init.headers as Record<string, string>), "X-Goog-Api-Key": way.key, ...(way.server?.referer ? { Referer: way.server.referer } : {}) };
  try {
    response = await fetch(url, way.server ? { ...init, headers, cache: "no-store" } : { ...init, headers, referrerPolicy: REFERRER, credentials: "omit", cache: "no-store" });
  } catch (caught) {
    if ((caught as { name?: string })?.name === "AbortError") throw caught;
    throw new AddressSearchError("network", null, null);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = classify(response.status, body);
    // One line for whoever opens the console. The URL is Google's, never the page's, so no token is logged.
    if (typeof console !== "undefined") console.warn(`[address search] Google answered ${response.status}: ${failure.cause}${failure.reason ? ` (${failure.reason})` : ""}. ${CAUSE_FIX[failure.cause]}`);
    throw failure;
  }
  return body;
}

/** Selestial's address fields from Google's address parts. Pure, so it can be tested without Google. */
export function addressFrom(components: Component[], placeId: string, location?: { latitude?: number; longitude?: number }): PickedAddress {
  const part = (type: string, form: "longText" | "shortText" = "longText") => components.find((component) => component.types?.includes(type))?.[form]?.trim() ?? "";
  const street = [part("street_number"), part("route")].filter(Boolean).join(" ");
  const unit = part("subpremise");
  const city = part("locality") || part("postal_town") || part("sublocality_level_1") || part("sublocality") || part("administrative_area_level_3");
  const zip = part("postal_code");
  const suffix = part("postal_code_suffix");
  const country = part("country", "shortText");
  const lat = location?.latitude;
  const lng = location?.longitude;
  return {
    line1: street || part("premise") || part("establishment"),
    ...(unit ? { line2: unit.startsWith("#") || /^(apt|unit|suite|ste|fl|floor|bldg|building|rm|room)\b/i.test(unit) ? unit : `Unit ${unit}` } : {}),
    city,
    region: part("administrative_area_level_1", "shortText"),
    postalCode: zip && suffix ? `${zip}-${suffix}` : zip,
    ...(country ? { country } : {}),
    placeId,
    ...(typeof lat === "number" && Number.isFinite(lat) && typeof lng === "number" && Number.isFinite(lng) ? { lat, lng } : {}),
  };
}

/** A fresh token for one search: Google bills the typing and the pick together as one session. */
export function newSession(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type Autocomplete = { suggestions?: { placePrediction?: { placeId?: string; text?: { text?: string }; structuredFormat?: { mainText?: { text?: string }; secondaryText?: { text?: string } } } }[] } | null;

/** Address types: Table B types, which Autocomplete (New) takes in includedPrimaryTypes (up to five). */
const ADDRESS_TYPES = ["street_address", "premise", "subpremise", "route"];

/** Google refused the request itself (not the key, the API or billing): worth one try without the type filter. */
const requestRefused = (error: unknown) => error instanceof AddressSearchError && error.cause === "unknown" && error.status === 400;

/** Google's suggestions, by whichever way is given. US only. */
export async function googleSuggest(way: GoogleWay, input: string, session: string, signal?: AbortSignal): Promise<Suggestion[]> {
  const ask = (types: boolean) =>
    call(`${API}/places:autocomplete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ input, sessionToken: session, includedRegionCodes: ["us"], ...(types ? { includedPrimaryTypes: ADDRESS_TYPES } : {}) }), signal }, way) as Promise<Autocomplete>;
  let json: Autocomplete;
  try {
    json = await ask(true);
  } catch (error) {
    if (!requestRefused(error)) throw error;
    json = await ask(false);
  }
  return (json?.suggestions ?? []).flatMap((row) => {
    const prediction = row.placePrediction;
    if (!prediction?.placeId) return [];
    const main = prediction.structuredFormat?.mainText?.text ?? prediction.text?.text ?? "";
    return [{ placeId: prediction.placeId, main, secondary: prediction.structuredFormat?.secondaryText?.text ?? "" }];
  });
}

/** The full address of a place, by whichever way is given. Ends the search session. */
export async function googleDetails(way: GoogleWay, placeId: string, session: string): Promise<PickedAddress> {
  const json = (await call(`${API}/places/${encodeURIComponent(placeId)}?sessionToken=${encodeURIComponent(session)}`, { headers: { "X-Goog-FieldMask": "id,addressComponents,location" } }, way)) as { id?: string; addressComponents?: Component[]; location?: { latitude?: number; longitude?: number } } | null;
  return addressFrom(json?.addressComponents ?? [], json?.id ?? placeId, json?.location);
}

/** Selestial's own address search route (src/app/api/address/route.ts), which asks Google with the server's key. */
export const ADDRESS_ROUTE = "/api/address";
/** Set once the server says it has no key of its own, so the browser key is used from then on. */
let serverless = false;

type RouteAnswer = { suggestions?: Suggestion[]; address?: PickedAddress; error?: { cause: AddressSearchCause; reason: string | null } };

/** Asks Selestial's server. Undefined means the server has no key, so the browser asks Google itself. */
async function viaServer(body: Record<string, unknown>, signal?: AbortSignal): Promise<RouteAnswer | undefined> {
  if (serverless || typeof window === "undefined") return undefined;
  let response: Response;
  try {
    response = await fetch(ADDRESS_ROUTE, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal, credentials: "same-origin", cache: "no-store" });
  } catch (caught) {
    if ((caught as { name?: string })?.name === "AbortError") throw caught;
    // Selestial's server could not be reached: the browser asks Google itself, when it has a key.
    if (mapsKey()) return undefined;
    throw new AddressSearchError("network", null, null);
  }
  const answer = (await response.json().catch(() => null)) as RouteAnswer | null;
  if (answer?.error?.cause === "not_configured") {
    serverless = true;
    return undefined;
  }
  // Google's own refusals come back as 502 with Google's cause, and a busy visitor as 429. Anything else is
  // the server itself (a page in the way, a refusal of the request): the browser asks Google directly instead.
  if ((!response.ok || !answer || answer.error) && response.status !== 502 && response.status !== 429 && mapsKey()) {
    if (typeof console !== "undefined") console.warn(`[address search] Selestial's address search answered ${response.status}${answer?.error?.reason ? ` (${answer.error.reason})` : ""}; asking Google from the browser instead.`);
    return undefined;
  }
  if (!response.ok || !answer || answer.error) {
    const error = answer?.error ?? { cause: response.status === 429 ? ("quota" as const) : ("unknown" as const), reason: null };
    if (typeof console !== "undefined") console.warn(`[address search] Selestial's address search answered ${response.status}: ${error.cause}${error.reason ? ` (${error.reason})` : ""}. ${CAUSE_FIX[error.cause]}`);
    throw new AddressSearchError(error.cause, response.status, error.reason);
  }
  return answer;
}

/** The browser's own way to Google, with the public key. */
function browserWay(): GoogleWay {
  const key = mapsKey();
  if (!key) throw new AddressSearchError("not_configured", null, null);
  return { key };
}

/** Suggestions for what has been typed so far. US addresses only. Selestial's server asks first; the browser key is the fallback. */
export async function suggest(input: string, session: string, signal?: AbortSignal): Promise<Suggestion[]> {
  if (input.trim().length < 3) return [];
  const answer = await viaServer({ kind: "suggest", input, session }, signal);
  if (answer) return answer.suggestions ?? [];
  return googleSuggest(browserWay(), input, session, signal);
}

/** The full address of a picked suggestion. Ends the search session. */
export async function details(placeId: string, session: string): Promise<PickedAddress> {
  const answer = await viaServer({ kind: "details", placeId, session });
  if (answer?.address) return answer.address;
  return googleDetails(browserWay(), placeId, session);
}

export type SearchHealth = { state: "working" } | { state: "failing"; cause: AddressSearchCause; reason: string | null };

/**
 * One real suggestion request from this browser, on this site, to show whether address search works
 * here: the integrations card uses it instead of trusting that a key exists. It is billed as one
 * autocomplete request.
 */
export async function checkSearch(): Promise<SearchHealth> {
  try {
    await suggest("1600 Pennsylvania Ave", newSession());
    return { state: "working" };
  } catch (caught) {
    if (caught instanceof AddressSearchError) return { state: "failing", cause: caught.cause, reason: caught.reason };
    return { state: "failing", cause: "unknown", reason: null };
  }
}
