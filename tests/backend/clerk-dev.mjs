/**
 * Sign-in for the backend journeys (tests/backend/journeys.mjs): real tokens from Clerk's DEVELOPMENT
 * instance, never a live one. Test people use "+clerk_test@example.com" addresses, which Clerk never emails.
 *
 * The key is CLERK_SECRET_KEY (a development key: "sk_test_…"). In a Claude cloud session where the agent
 * proxy injects the development key for api.clerk.com, set CLERK_E2E_PROXY=1 instead; the script then sends
 * a placeholder the proxy replaces, and still refuses unless Clerk itself says the instance is development.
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

/** A test person with a confirmed email, and a session for them. Tokens last a minute, so ask per call. */
export async function testPerson(label) {
  const email = `journey-${run}-${label}+clerk_test@example.com`;
  const user = await api("POST", "/users", { email_address: [email], password: `Journey-${crypto.randomUUID()}`, first_name: "Journey", last_name: label, skip_legal_checks: true });
  made.push(user.id);
  const session = await api("POST", "/sessions", { user_id: user.id });
  return {
    label,
    email,
    userId: user.id,
    /** The session token the app sends (src/lib/auth/record-token.ts). */
    token: async () => (await api("POST", `/sessions/${session.id}/tokens`)).jwt,
    /** The older "convex" template token, to show what it lacks. */
    templateToken: async () => (await api("POST", `/sessions/${session.id}/tokens/convex`)).jwt,
  };
}

export async function removeTestPeople() {
  for (const id of made.splice(0)) await api("DELETE", `/users/${id}`).catch(() => {});
}

export function claimsOf(jwt) {
  return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
}
