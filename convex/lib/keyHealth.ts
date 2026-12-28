/**
 * Key health: whether each provider key set on this deployment actually works (docs/foundation/08-configuration.md).
 *
 * Every check is one harmless request that only reads, or that the provider refuses without acting:
 *  - a "list" or "who am I" read (Anthropic, OpenAI, Gemini, OpenRouter, Resend, Telnyx, Stripe, HighLevel, iClosed, Meta);
 *  - an OAuth refresh with a made-up refresh token. A provider answers "invalid_grant" when the app's client id and
 *    secret are right and "invalid_client" when they are wrong; no token is ever issued (Google, QuickBooks, Jobber,
 *    HighLevel's app, Square);
 *  - a request missing its required fields, which a provider refuses before it does (or bills) anything, but only
 *    after checking the key (Google Routes, Autumn's lookup of a customer that doesn't exist).
 * Nothing is sent, bought, charged or changed. A key that can only be proven by a provider calling in (webhook
 * signing secrets) gets a format check and says so.
 *
 * Results carry a verdict and short words only: never a key, a response body or anything a provider returned
 * beyond its status and error code.
 */
import { environment } from "./environment";
import { accountInStripeKey } from "./finance/stripe";

export type KeyState = "passed" | "failed" | "warning" | "not_set" | "untestable";
export type KeyResult = { key: string; label: string; group: KeyGroup; names: string[]; state: KeyState; detail: string };
export type KeyGroup = "ai" | "email_texting" | "money" | "google" | "crm" | "platform" | "webhooks";
type Env = Record<string, string | undefined>;
type Fetcher = typeof fetch;
type Check = { key: string; label: string; group: KeyGroup; names: string[]; run: (env: Env, fetcher: Fetcher) => Promise<Omit<KeyResult, "key" | "label" | "group" | "names">> };

const TIMEOUT_MS = 10_000;
const val = (env: Env, name: string) => env[name]?.trim() || "";
const pass = (detail: string) => ({ state: "passed" as const, detail });
const fail = (detail: string) => ({ state: "failed" as const, detail });
const warn = (detail: string) => ({ state: "warning" as const, detail });
const untestable = (detail: string) => ({ state: "untestable" as const, detail });
const missing = (names: string[]) => ({ state: "not_set" as const, detail: `${names.join(" and ")} ${names.length > 1 ? "aren't" : "isn't"} set.` });

/** Only a short error code from a provider's answer, letters, digits and underscores, never its text. */
async function errorCode(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as Record<string, unknown> | null;
    const raw = [body?.error, (body?.error as Record<string, unknown> | undefined)?.type, (body?.error as Record<string, unknown> | undefined)?.code, body?.name, body?.code, body?.type, (body?.errors as Record<string, unknown>[] | undefined)?.[0]?.code]
      .find((candidate) => typeof candidate === "string");
    return typeof raw === "string" && /^[A-Za-z0-9_.-]{1,60}$/.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

async function request(fetcher: Fetcher, url: string, init: RequestInit = {}): Promise<Response | null> {
  try {
    return await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return null;
  }
}

/** A read that answers 2xx when the key works. */
async function read(fetcher: Fetcher, provider: string, url: string, headers: Record<string, string>, init: RequestInit = {}) {
  const response = await request(fetcher, url, { method: "GET", ...init, headers: { Accept: "application/json", ...headers } });
  if (!response) return warn(`${provider} didn't answer. Try again shortly.`);
  if (response.ok) return pass(`${provider} accepted the key (read only).`);
  if (response.status === 401 || response.status === 403) return fail(`${provider} refused the key (${response.status}). Replace it with a current key from ${provider}.`);
  if (response.status === 429 || response.status >= 500) return warn(`${provider} is busy or down (${response.status}). Try again shortly.`);
  const code = await errorCode(response);
  return warn(`${provider} answered ${response.status}${code ? ` (${code})` : ""}, so the key couldn't be confirmed.`);
}

/** An OAuth app's id and secret, proven by a refresh with a made-up token: "invalid_grant" means the app itself was accepted. */
async function oauthApp(fetcher: Fetcher, provider: string, url: string, init: RequestInit) {
  const response = await request(fetcher, url, { method: "POST", ...init });
  if (!response) return warn(`${provider} didn't answer. Try again shortly.`);
  const code = (await errorCode(response))?.toLowerCase() ?? "";
  if (code === "invalid_grant" || code === "invalid_refresh_token") return pass(`${provider} accepted the app's client id and secret (no token was issued).`);
  // Only an explicit verdict on the client counts: some providers answer 401 for a bad refresh token alone.
  if (code === "invalid_client" || code === "unauthorized_client") return fail(`${provider} refused the app's client id or secret${code ? ` (${code})` : ""}. Copy them again from ${provider}'s developer settings.`);
  if (response.status === 429 || response.status >= 500) return warn(`${provider} is busy or down (${response.status}). Try again shortly.`);
  // A bare 401 is the same answer for a wrong app and for the made-up token this check sends, so it proves neither.
  if (response.status === 401) return warn(`${provider} answered 401${code ? ` (${code})` : ""} without saying whether it refused the app or only this check's made-up token. A company connecting, or an existing connection refreshing, is what proves the app.`);
  return warn(`${provider} answered ${response.status}${code ? ` (${code})` : ""}; the client id and secret couldn't be confirmed this way.`);
}

const form = (fields: Record<string, string>) => ({ headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: new URLSearchParams(fields).toString() });
const PROBE_TOKEN = "selestial-key-health-probe";

/** A webhook signing secret can only be proven when the provider calls in; this checks it looks like one. */
function signingSecret(key: string, label: string, group: KeyGroup, name: string, shape: RegExp, where: string): Check {
  return {
    key,
    label,
    group,
    names: [name],
    run: async (env) => {
      const value = val(env, name);
      if (!value) return missing([name]);
      return shape.test(value) ? untestable(`Set, and shaped like ${where}'s signing secret. Proven only when ${where} calls in: a webhook that fails to verify shows up as an error.`) : fail(`${name} doesn't look like ${where}'s signing secret. Copy it again from the webhook's page at ${where}.`);
    },
  };
}

export const KEY_CHECKS: readonly Check[] = [
  // ── AI ─────────────────────────────────────────────────────────────────────────────────────────────────────
  { key: "anthropic", label: "Claude (Anthropic)", group: "ai", names: ["ANTHROPIC_API_KEY"], run: async (env, f) => (val(env, "ANTHROPIC_API_KEY") ? read(f, "Anthropic", "https://api.anthropic.com/v1/models?limit=1", { "x-api-key": val(env, "ANTHROPIC_API_KEY"), "anthropic-version": "2023-06-01" }) : missing(["ANTHROPIC_API_KEY"])) },
  { key: "openai", label: "OpenAI", group: "ai", names: ["OPENAI_API_KEY"], run: async (env, f) => (val(env, "OPENAI_API_KEY") ? read(f, "OpenAI", "https://api.openai.com/v1/models", { Authorization: `Bearer ${val(env, "OPENAI_API_KEY")}` }) : missing(["OPENAI_API_KEY"])) },
  { key: "gemini", label: "Gemini (Google AI)", group: "ai", names: ["GEMINI_API_KEY"], run: async (env, f) => (val(env, "GEMINI_API_KEY") ? read(f, "Google AI", "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { "x-goog-api-key": val(env, "GEMINI_API_KEY") }) : missing(["GEMINI_API_KEY"])) },
  { key: "openrouter", label: "OpenRouter", group: "ai", names: ["OPENROUTER_API_KEY"], run: async (env, f) => (val(env, "OPENROUTER_API_KEY") ? read(f, "OpenRouter", "https://openrouter.ai/api/v1/key", { Authorization: `Bearer ${val(env, "OPENROUTER_API_KEY")}` }) : missing(["OPENROUTER_API_KEY"])) },

  // ── Email and texting ──────────────────────────────────────────────────────────────────────────────────────
  {
    key: "resend",
    label: "Email (Resend)",
    group: "email_texting",
    names: ["RESEND_API_KEY"],
    run: async (env, f) => {
      const apiKey = val(env, "RESEND_API_KEY");
      if (!apiKey) return missing(["RESEND_API_KEY"]);
      const response = await request(f, "https://api.resend.com/domains", { headers: { Authorization: `Bearer ${apiKey}` } });
      if (!response) return warn("Resend didn't answer. Try again shortly.");
      if (response.ok) return pass("Resend accepted the key (read only).");
      // A sending-only key is refused for reads with this code: the key itself is real.
      if ((await errorCode(response)) === "restricted_api_key") return pass("Resend accepted the key. It is a sending-only key, which is all email needs.");
      return response.status === 401 || response.status === 403 ? fail(`Resend refused the key (${response.status}). Create a new key in Resend › API Keys.`) : warn(`Resend answered ${response.status}; the key couldn't be confirmed.`);
    },
  },
  { key: "telnyx", label: "Texting (Telnyx)", group: "email_texting", names: ["TELNYX_API_KEY"], run: async (env, f) => (val(env, "TELNYX_API_KEY") ? read(f, "Telnyx", "https://api.telnyx.com/v2/balance", { Authorization: `Bearer ${val(env, "TELNYX_API_KEY")}` }) : missing(["TELNYX_API_KEY"])) },

  // ── Money ──────────────────────────────────────────────────────────────────────────────────────────────────
  {
    key: "stripe",
    label: "Payments (Stripe)",
    group: "money",
    names: ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY"],
    run: async (env, f) => {
      const secret = val(env, "STRIPE_SECRET_KEY");
      if (!secret) return missing(["STRIPE_SECRET_KEY"]);
      const live = /^(sk|rk)_live_/.test(secret);
      // A backend that isn't production ignores live keys (convex/lib/environment.ts), so it doesn't use one even to read.
      if (live && environment(env) === "non_production") return warn("A live key is set on a backend that isn't production. It is ignored here; use an sk_test_ key.");
      const publishable = val(env, "STRIPE_PUBLISHABLE_KEY");
      const mismatch = publishable && /^pk_live_/.test(publishable) !== live;
      const result = await read(f, "Stripe", "https://api.stripe.com/v1/balance", { Authorization: `Bearer ${secret}` });
      if (result.state !== "passed") return result;
      if (!publishable) return warn(`Stripe accepted the ${live ? "live" : "test"} secret key, but STRIPE_PUBLISHABLE_KEY isn't set, so the pay page can't take cards.`);
      if (mismatch) return fail(`Stripe accepted the secret key, but STRIPE_PUBLISHABLE_KEY is a ${live ? "test" : "live"} key while the secret is ${live ? "live" : "test"}. Both must be the same mode.`);
      const [secretAccount, publicAccount] = [accountInStripeKey(secret), accountInStripeKey(publishable)];
      if (secretAccount && publicAccount && secretAccount !== publicAccount) return fail("STRIPE_PUBLISHABLE_KEY and STRIPE_SECRET_KEY are from two different Stripe accounts, so card forms can't load. Copy both from the same account in Stripe, under Developers, API keys.");
      // Autumn charges through this same Stripe account: its sandbox goes with Stripe's test mode, its live key with live.
      // In-app card forms stay off while they differ (lib/billing/card.ts cardReadable), so say why.
      const autumn = val(env, "AUTUMN_SECRET_KEY");
      const autumnLive = autumn ? /^am_sk_live_/.test(autumn) : null;
      if (autumnLive !== null && /^am_sk_(live|test)_/.test(autumn!) && autumnLive !== live) return warn(`Stripe's keys are ${live ? "live" : "test"} keys, but AUTUMN_SECRET_KEY is Autumn's ${autumnLive ? "live" : "sandbox"} key. In-app card forms stay off until both are the same mode.`);
      return pass(`Stripe accepted the ${live ? "live" : "test"} secret key (read only), and the publishable key is the same mode.`);
    },
  },
  {
    key: "autumn",
    label: "Plans and credits (Autumn)",
    group: "money",
    names: ["AUTUMN_SECRET_KEY"],
    run: async (env, f) => {
      const secret = val(env, "AUTUMN_SECRET_KEY");
      if (!secret) return missing(["AUTUMN_SECRET_KEY"]);
      if (/^am_sk_live_/.test(secret) && environment(env) === "non_production") return warn("A live key is set on a backend that isn't production. It is ignored here; use an am_sk_test_ key.");
      // Looking up a customer that doesn't exist: Autumn checks the key first, and creates nothing.
      const response = await request(f, "https://api.useautumn.com/v1/customers.get", { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", "x-api-version": "2.6.0" }, body: JSON.stringify({ customer_id: PROBE_TOKEN }) });
      if (!response) return warn("Autumn didn't answer. Try again shortly.");
      if (response.ok || response.status === 404) return pass(`Autumn accepted the ${/^am_sk_live_/.test(secret) ? "live" : "sandbox"} key (read only).`);
      return response.status === 401 || response.status === 403 ? fail(`Autumn refused the key (${response.status}).`) : warn(`Autumn answered ${response.status}; the key couldn't be confirmed.`);
    },
  },
  {
    key: "square",
    label: "Square app",
    group: "money",
    names: ["SQUARE_APPLICATION_ID", "SQUARE_APPLICATION_SECRET"],
    run: async (env, f) => {
      const [id, secret] = [val(env, "SQUARE_APPLICATION_ID"), val(env, "SQUARE_APPLICATION_SECRET")];
      if (!id || !secret) return missing(["SQUARE_APPLICATION_ID", "SQUARE_APPLICATION_SECRET"].filter((name) => !val(env, name)));
      const host = id.startsWith("sandbox-") ? "https://connect.squareupsandbox.com" : "https://connect.squareup.com";
      return oauthApp(f, "Square", `${host}/oauth2/token`, { headers: { "Content-Type": "application/json", Accept: "application/json", "Square-Version": "2025-01-23" }, body: JSON.stringify({ client_id: id, client_secret: secret, grant_type: "refresh_token", refresh_token: PROBE_TOKEN }) });
    },
  },
  {
    key: "quickbooks",
    label: "QuickBooks app",
    group: "money",
    names: ["QUICKBOOKS_CLIENT_ID", "QUICKBOOKS_CLIENT_SECRET"],
    run: async (env, f) => {
      const [id, secret] = [val(env, "QUICKBOOKS_CLIENT_ID"), val(env, "QUICKBOOKS_CLIENT_SECRET")];
      if (!id || !secret) return missing(["QUICKBOOKS_CLIENT_ID", "QUICKBOOKS_CLIENT_SECRET"].filter((name) => !val(env, name)));
      const refresh = form({ grant_type: "refresh_token", refresh_token: PROBE_TOKEN });
      return oauthApp(f, "Intuit", "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer", { ...refresh, headers: { ...refresh.headers, Authorization: `Basic ${btoa(`${id}:${secret}`)}` } });
    },
  },

  // ── Google ─────────────────────────────────────────────────────────────────────────────────────────────────
  {
    key: "google_oauth",
    label: "Google sign-in app (Gmail, Calendar, Drive, Ads)",
    group: "google",
    names: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
    run: async (env, f) => {
      const [id, secret] = [val(env, "GOOGLE_CLIENT_ID"), val(env, "GOOGLE_CLIENT_SECRET")];
      if (!id || !secret) return missing(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"].filter((name) => !val(env, name)));
      return oauthApp(f, "Google", "https://oauth2.googleapis.com/token", form({ client_id: id, client_secret: secret, grant_type: "refresh_token", refresh_token: PROBE_TOKEN }));
    },
  },
  {
    key: "google_routes",
    label: "Drive times (Google Routes)",
    group: "google",
    names: ["GOOGLE_MAPS_SERVER_KEY"],
    run: async (env, f) => {
      const apiKey = val(env, "GOOGLE_MAPS_SERVER_KEY");
      if (!apiKey) return missing(["GOOGLE_MAPS_SERVER_KEY"]);
      // A request with no origin or destination: Google checks the key, then refuses it as invalid, which is never billed.
      const response = await request(f, "https://routes.googleapis.com/directions/v2:computeRoutes", { method: "POST", headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "routes.duration" }, body: "{}" });
      if (!response) return warn("Google didn't answer. Try again shortly.");
      const text = await response.text();
      if (/API_KEY_INVALID|API key not valid/i.test(text)) return fail("Google says the key isn't valid.");
      if (response.status === 403) return fail("Google refused the key (403): the Routes API isn't enabled for it, or its restrictions don't allow this backend.");
      return response.status === 400 ? pass("Google accepted the key for the Routes API (an empty request, refused before anything was billed).") : warn(`Google answered ${response.status}; the key couldn't be confirmed.`);
    },
  },
  { key: "google_ads", label: "Google Ads developer token", group: "google", names: ["GOOGLE_ADS_DEVELOPER_TOKEN"], run: async (env) => (val(env, "GOOGLE_ADS_DEVELOPER_TOKEN") ? untestable("Set, so Google Ads is on. Google retired the token in September 2026 and ignores the value. Access is the Google Cloud project's own level, proven the first time a company links Ads.") : missing(["GOOGLE_ADS_DEVELOPER_TOKEN"])) },

  // ── CRM, scheduling and ads ────────────────────────────────────────────────────────────────────────────────
  {
    key: "highlevel_app",
    label: "HighLevel marketplace app",
    group: "crm",
    names: ["HIGHLEVEL_CLIENT_ID", "HIGHLEVEL_CLIENT_SECRET"],
    run: async (env, f) => {
      const [id, secret] = [val(env, "HIGHLEVEL_CLIENT_ID"), val(env, "HIGHLEVEL_CLIENT_SECRET")];
      if (!id || !secret) return missing(["HIGHLEVEL_CLIENT_ID", "HIGHLEVEL_CLIENT_SECRET"].filter((name) => !val(env, name)));
      return oauthApp(f, "HighLevel", "https://services.leadconnectorhq.com/oauth/token", form({ client_id: id, client_secret: secret, grant_type: "refresh_token", refresh_token: PROBE_TOKEN }));
    },
  },
  {
    key: "highlevel_tracking",
    label: "Selestial's own HighLevel (trial funnel tracking)",
    group: "crm",
    names: ["GHL_TRACKING_TOKEN", "GHL_TRACKING_LOCATION_ID"],
    run: async (env, f) => {
      const [token, location] = [val(env, "GHL_TRACKING_TOKEN"), val(env, "GHL_TRACKING_LOCATION_ID")];
      if (!token || !location) return missing(["GHL_TRACKING_TOKEN", "GHL_TRACKING_LOCATION_ID"].filter((name) => !val(env, name)));
      return read(f, "HighLevel", `https://services.leadconnectorhq.com/locations/${encodeURIComponent(location)}`, { Authorization: `Bearer ${token}`, Version: "2021-07-28" });
    },
  },
  {
    key: "highlevel_own",
    label: "Selestial's own HighLevel (prospects)",
    group: "crm",
    names: ["GHL_PRIVATE_INTEGRATION_TOKEN", "GHL_LOCATION_ID"],
    run: async (env, f) => {
      const [token, location] = [val(env, "GHL_PRIVATE_INTEGRATION_TOKEN"), val(env, "GHL_LOCATION_ID")];
      if (!token || !location) return missing(["GHL_PRIVATE_INTEGRATION_TOKEN", "GHL_LOCATION_ID"].filter((name) => !val(env, name)));
      return read(f, "HighLevel", `https://services.leadconnectorhq.com/locations/${encodeURIComponent(location)}`, { Authorization: `Bearer ${token}`, Version: "2021-07-28" });
    },
  },
  {
    key: "jobber",
    label: "Jobber app",
    group: "crm",
    names: ["JOBBER_CLIENT_ID", "JOBBER_CLIENT_SECRET"],
    run: async (env, f) => {
      const [id, secret] = [val(env, "JOBBER_CLIENT_ID"), val(env, "JOBBER_CLIENT_SECRET")];
      if (!id || !secret) return missing(["JOBBER_CLIENT_ID", "JOBBER_CLIENT_SECRET"].filter((name) => !val(env, name)));
      return oauthApp(f, "Jobber", "https://api.getjobber.com/api/oauth/token", form({ client_id: id, client_secret: secret, grant_type: "refresh_token", refresh_token: PROBE_TOKEN }));
    },
  },
  {
    key: "hunter",
    label: "Prospector's data source (Hunter)",
    group: "crm",
    names: ["HUNTER_API_KEY"],
    run: async (env, f) => {
      const apiKey = val(env, "HUNTER_API_KEY");
      if (!apiKey) return missing(["HUNTER_API_KEY"]);
      // Hunter's account endpoint is free and reads only Selestial's own plan.
      const response = await request(f, "https://api.hunter.io/v2/account", { headers: { "X-API-KEY": apiKey, Accept: "application/json" } });
      if (!response) return warn("Hunter didn't answer. Try again shortly.");
      if (response.status === 401 || response.status === 403) return fail(`Hunter refused the key (${response.status}). Copy a current key from Hunter › API.`);
      if (!response.ok) return warn(`Hunter answered ${response.status}; the key couldn't be confirmed.`);
      let data: Record<string, unknown> = {};
      try {
        data = (((await response.json()) as Record<string, unknown>).data ?? {}) as Record<string, unknown>;
      } catch {
        data = {};
      }
      const plan = typeof data.plan_name === "string" ? data.plan_name.slice(0, 40) : "unknown";
      const requests = (data.requests ?? {}) as Record<string, Record<string, unknown> | undefined>;
      const credits = requests.credits ?? requests.searches;
      const remaining = typeof credits?.remaining === "number" ? credits.remaining : typeof credits?.available === "number" && typeof credits.used === "number" ? Math.max(0, credits.available - credits.used) : null;
      const reset = typeof data.reset_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.reset_date) ? ` They renew on ${data.reset_date}.` : "";
      const left = remaining === null ? "" : ` ${remaining} credit${remaining === 1 ? "" : "s"} left.${reset}`;
      // Prospector makes no paid call until the Owner records Hunter's written OK for platform use.
      if (val(env, "HUNTER_PLATFORM_USE") !== "approved") return warn(`Hunter accepted the key (plan: ${plan}).${left} HUNTER_PLATFORM_USE isn't "approved", so Prospector makes no paid Hunter call yet.`);
      if (remaining === 0) return warn(`Hunter accepted the key (plan: ${plan}), but no credits are left, so Prospector's lookups wait.${reset}`);
      return pass(`Hunter accepted the key (plan: ${plan}, read only).${left}`);
    },
  },
  { key: "iclosed", label: "Selestial's call bookings (iClosed)", group: "crm", names: ["ICLOSED_API_KEY"], run: async (env, f) => (val(env, "ICLOSED_API_KEY") ? read(f, "iClosed", "https://public.api.iclosed.io/v1/eventCalls?page=1&limit=1", { Authorization: `Bearer ${val(env, "ICLOSED_API_KEY")}` }) : missing(["ICLOSED_API_KEY"])) },
  {
    key: "meta",
    label: "Meta Conversions API",
    group: "crm",
    names: ["META_PIXEL_ID", "META_CONVERSIONS_API_ACCESS_TOKEN"],
    run: async (env, f) => {
      const [pixel, token] = [val(env, "META_PIXEL_ID"), val(env, "META_CONVERSIONS_API_ACCESS_TOKEN")];
      if (!pixel || !token) return missing(["META_PIXEL_ID", "META_CONVERSIONS_API_ACCESS_TOKEN"].filter((name) => !val(env, name)));
      const version = val(env, "META_GRAPH_API_VERSION") || "v27.0";
      const response = await request(f, `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(pixel)}?fields=id`, { method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${token}` } });
      if (!response) return warn("Meta didn't answer. Try again shortly.");
      if (response.ok) return pass("Meta accepted the token and it may read the dataset. Whether events are accepted shows on Tracking.");
      if (response.status === 429 || response.status >= 500) return warn(`Meta is busy or down (${response.status}). Try again shortly.`);
      // Meta answers 190 when the token itself is invalid or expired. Anything else can be a send-only token refused a read.
      let code: unknown = null;
      try {
        code = ((await response.json()) as { error?: { code?: unknown } } | null)?.error?.code;
      } catch {
        code = null;
      }
      if (code === 190) return fail("Meta says the token is invalid or has expired. Make a new Conversions API token in Events Manager.");
      return untestable(`Set. Meta didn't let this token read the dataset (${response.status}${typeof code === "number" ? `, code ${code}` : ""}), which a token made only for sending events isn't allowed to do. Sending is proven by accepted events, on Tracking; don't widen the token for this check.`);
    },
  },

  // ── Platform: sign-in and the keys that seal stored secrets ────────────────────────────────────────────────
  {
    key: "clerk",
    label: "Sign-in (Clerk issuer)",
    group: "platform",
    names: ["CLERK_JWT_ISSUER_DOMAIN"],
    run: async (env, f) => {
      const issuer = val(env, "CLERK_JWT_ISSUER_DOMAIN").split(",")[0]?.trim().replace(/\/+$/, "");
      if (!issuer) return missing(["CLERK_JWT_ISSUER_DOMAIN"]);
      // Never repeat the value: a key pasted here by mistake would otherwise be shown.
      if (!/^https:\/\/[a-z0-9.-]+$/i.test(issuer)) return fail("CLERK_JWT_ISSUER_DOMAIN isn't an https address. Copy the issuer (Frontend API URL) from Clerk › API keys.");
      const response = await request(f, `${issuer}/.well-known/jwks.json`);
      return response?.ok ? pass("Clerk publishes its signing keys at this issuer, so sign-ins can be checked.") : fail(`The issuer doesn't publish Clerk signing keys (${response ? response.status : "no answer"}). Copy the issuer from Clerk › API keys.`);
    },
  },
  {
    key: "sealing",
    label: "Sealing key for company credentials",
    group: "platform",
    names: ["MAILBOX_TOKEN_KEY"],
    run: async (env) => {
      const raw = val(env, "MAILBOX_TOKEN_KEY");
      if (!raw) return missing(["MAILBOX_TOKEN_KEY"]);
      try {
        const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
        if (bytes.length !== 32) return fail("MAILBOX_TOKEN_KEY isn't 32 bytes of base64, so no connection can be saved.");
        const key = await crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode("probe"));
        const opened = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, sealed));
        return opened === "probe" ? pass("Seals and opens a test value. (Changing this key disconnects every company's connections.)") : fail("The key didn't open what it sealed.");
      } catch {
        return fail("MAILBOX_TOKEN_KEY isn't valid base64.");
      }
    },
  },
  { key: "tax_key", label: "Sealing key for taxpayer numbers", group: "platform", names: ["TAX_ID_KEY"], run: async (env) => { const raw = val(env, "TAX_ID_KEY"); if (!raw) return missing(["TAX_ID_KEY"]); try { return atob(raw).length === 32 ? pass("Set, 32 bytes.") : fail("TAX_ID_KEY isn't 32 bytes of base64."); } catch { return fail("TAX_ID_KEY isn't valid base64."); } } },
  { key: "link_secret", label: "Link signing secret", group: "platform", names: ["ACTION_LINK_SECRET"], run: async (env) => { const raw = val(env, "ACTION_LINK_SECRET"); return !raw ? missing(["ACTION_LINK_SECRET"]) : raw.length >= 32 ? pass("Set, long enough to sign links.") : fail("ACTION_LINK_SECRET is shorter than 32 characters."); } },
  { key: "form_secret", label: "Form signing secret (shared with the website)", group: "platform", names: ["PUBLIC_FORM_SECRET"], run: async (env) => (val(env, "PUBLIC_FORM_SECRET") ? untestable("Set. It must match the website's copy in Vercel: if they differ, public forms say requests aren't open.") : missing(["PUBLIC_FORM_SECRET"])) },

  // ── Webhook signing secrets: proven only when the provider calls in ────────────────────────────────────────
  signingSecret("wh_stripe_connect", "Stripe Connect webhook", "webhooks", "STRIPE_CONNECT_WEBHOOK_SECRET", /^whsec_/, "Stripe"),
  signingSecret("wh_stripe_billing", "Stripe billing webhook", "webhooks", "STRIPE_BILLING_WEBHOOK_SECRET", /^whsec_/, "Stripe"),
  signingSecret("wh_autumn", "Autumn webhook", "webhooks", "AUTUMN_WEBHOOK_SECRET", /^whsec_/, "Autumn"),
  signingSecret("wh_resend", "Resend webhook", "webhooks", "RESEND_WEBHOOK_SECRET", /^whsec_/, "Resend"),
  signingSecret("wh_clerk", "Clerk webhook", "webhooks", "CLERK_WEBHOOK_SECRET", /^whsec_/, "Clerk"),
  signingSecret("wh_telnyx", "Telnyx webhook public key", "webhooks", "TELNYX_PUBLIC_KEY", /^[A-Za-z0-9+/=]{40,}$/, "Telnyx"),
  signingSecret("wh_square", "Square webhook", "webhooks", "SQUARE_WEBHOOK_SIGNATURE_KEY", /^\S{16,}$/, "Square"),
  signingSecret("wh_cal", "Cal.com webhook (Selestial's own call bookings)", "webhooks", "CAL_WEBHOOK_SECRET", /^\S{8,}$/, "Cal.com"),
  signingSecret("wh_iclosed", "iClosed webhook", "webhooks", "ICLOSED_WEBHOOK_SECRET", /^\S{16,}$/, "iClosed"),
];

/** Runs every check. One failing check never stops the others. */
export async function runKeyChecks(env: Env = process.env, fetcher: Fetcher = fetch): Promise<KeyResult[]> {
  return Promise.all(
    KEY_CHECKS.map(async (check) => {
      let outcome: Omit<KeyResult, "key" | "label" | "group" | "names">;
      try {
        outcome = await check.run(env, fetcher);
      } catch {
        outcome = warn("The check itself failed. Try again.");
      }
      return { key: check.key, label: check.label, group: check.group, names: check.names, ...outcome };
    }),
  );
}
