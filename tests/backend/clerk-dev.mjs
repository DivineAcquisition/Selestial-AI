/**
 * Sign-in for the backend journeys (tests/backend/journeys.mjs): real tokens from Clerk's DEVELOPMENT
 * instance, never a live one. Test people use "+clerk_test@example.com" addresses, which Clerk never emails.
 *
 * The key is CLERK_SECRET_KEY (a development key: "sk_test_…"). In a Claude cloud session where the agent
 * proxy injects the development key for api.clerk.com, set CLERK_E2E_PROXY=1 instead; the script then sends
 * a placeholder the proxy replaces, and still refuses unless Clerk itself says the instance is development.
 *
 * A session created with the Backend API (`POST /sessions`) is accepted by Convex, but Clerk marks its first
 * factor as never freshly verified (`fva` `[99999, -1]`). Owner writes that need a sign-in from the last ten
 * minutes then refuse, even after the session confirms its factors. Each test person therefore signs in
 * through a one-time sign-in token, which records a real first-factor verification.
 */
const API = "https://api.clerk.com/v1";

function key() {
  const configured = process.env.CLERK_SECRET_KEY?.trim();
  if (configured) {
    if (!configured.startsWith("sk_test_")) throw new Error("CLERK_SECRET_KEY is not a development key (sk_test_…). Refusing.");
    return configured;
  }
  if (process.env.CLERK_E2E_PROXY === "1") return "sk_test_injected_by_proxy";
  throw new Error("Set CLERK_SECRET_KEY to the development instance's secret key (or CLERK_E2E_PROXY=1 in a proxied session).");
}

async function api(method, path, body) {
  const response = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${key()}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`Clerk ${method} ${path} answered ${response.status} ${(json?.errors ?? []).map((row) => row.code).join(",")}`);
  return json;
}

export async function assertDevelopment() {
  const instance = await api("GET", "/instance");
  if (instance.environment_type !== "development") throw new Error(`The sign-in instance is ${instance.environment_type}, not development. Refusing.`);
}

const made = [];
const run = Date.now().toString(36);
let frontend;

/** The development instance's Frontend API, where a sign-in token is redeemed. */
async function frontendApi() {
  if (frontend) return frontend;
  const listed = await api("GET", "/domains");
  const rows = Array.isArray(listed) ? listed : (listed?.data ?? []);
  const primary = rows.find((row) => row && row.is_satellite !== true) ?? rows[0];
  const raw = primary?.frontend_api_url?.trim() ?? "";
  if (!raw) throw new Error("Clerk did not say where its Frontend API is.");
  const url = (raw.startsWith("http") ? raw : `https://${raw}`).replace(/\/$/, "");
  frontend = { url, origin: primary.development_origin?.trim() || url };
  return frontend;
}

/**
 * Sign the user in with a one-time ticket. The Backend API can mint tokens for the resulting session;
 * those tokens carry the first-factor time this sign-in recorded.
 */
/** Development Frontend API calls need a dev-browser token before any other request. */
async function devBrowser(url, origin) {
  const response = await fetch(`${url}/v1/dev_browser`, { method: "POST", headers: { origin } });
  const json = await response.json().catch(() => null);
  const token = response.headers.get("clerk-db-jwt") || json?.id || json?.token || json?.jwt;
  if (!response.ok || typeof token !== "string" || !token) throw new Error(`Clerk dev browser answered ${response.status}`);
  return token;
}

async function signIn(userId) {
  const ticket = (await api("POST", "/sign_in_tokens", { user_id: userId, expires_in_seconds: 60 })).token;
  if (!ticket) throw new Error("Clerk did not issue a sign-in token.");
  const bypass = (await api("POST", "/testing_tokens")).token;
  if (!bypass) throw new Error("Clerk did not issue a testing token.");
  const { url, origin } = await frontendApi();
  const browser = await devBrowser(url, origin);
  const query = new URLSearchParams({ __clerk_testing_token: bypass, __clerk_db_jwt: browser });
  const response = await fetch(`${url}/v1/client/sign_ins?${query}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ strategy: "ticket", ticket }),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`Clerk sign-in answered ${response.status} ${(json?.errors ?? []).map((row) => row.code).join(",")}`);
  const sessionId = json?.response?.created_session_id ?? json?.client?.last_active_session_id ?? json?.client?.sessions?.[0]?.id;
  if (!sessionId) throw new Error(`Clerk sign-in did not create a session (${json?.response?.status ?? "no status"}).`);
  return sessionId;
}

/** A test person with a confirmed email, and a session for them. Tokens last a minute, so ask per call. */
export async function testPerson(label) {
  const email = `journey-${run}-${label}+clerk_test@example.com`;
  const password = `Journey-${crypto.randomUUID()}`;
  const user = await api("POST", "/users", { email_address: [email], password, first_name: "Journey", last_name: label, skip_legal_checks: true });
  made.push(user.id);
  const sessionId = await signIn(user.id);
  return {
    label,
    email,
    userId: user.id,
    /** The session token the app sends (src/lib/auth/record-token.ts). */
    token: async () => (await api("POST", `/sessions/${sessionId}/tokens`)).jwt,
    /** The older "convex" template token, to show what it lacks. */
    templateToken: async () => (await api("POST", `/sessions/${sessionId}/tokens/convex`)).jwt,
  };
}

export async function removeTestPeople() {
  for (const id of made.splice(0)) await api("DELETE", `/users/${id}`).catch(() => {});
}

export function claimsOf(jwt) {
  return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
}
