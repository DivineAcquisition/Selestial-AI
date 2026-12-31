/**
 * Sign-in for the backend journeys (tests/backend/journeys.mjs): real tokens from Clerk's DEVELOPMENT
 * instance, never a live one. Test people use "+clerk_test@example.com" addresses, which Clerk never emails.
 *
 * The key is CLERK_SECRET_KEY (a development key: "sk_test_…"). In a Claude cloud session where the agent
 * proxy injects the development key for api.clerk.com, set CLERK_E2E_PROXY=1 instead; the script then sends
 * a placeholder the proxy replaces, and still refuses unless Clerk itself says the instance is development.
 *
 * Sessions are opened the way a person signs in: an emailed code, on the Frontend API. A session made with the
 * Backend API (`POST /sessions`) reports `fva` as [99999, -1], so anything that needs a sign-in from the last ten
 * minutes (inviting a Manager) is refused. A password is not used, because Clerk then asks a new device for a
 * second step. "+clerk_test" addresses are sent no email and accept one fixed code.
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
let testingToken;

async function frontendApi() {
  if (frontend) return frontend;
  const domains = await api("GET", "/domains");
  const url = domains?.data?.[0]?.frontend_api_url;
  if (!url) throw new Error("Clerk did not name a Frontend API URL for this development instance.");
  frontend = url.replace(/\/$/, "");
  return frontend;
}

async function botCheck() {
  if (testingToken) return testingToken;
  testingToken = (await api("POST", "/testing_tokens")).token;
  if (!testingToken) throw new Error("Clerk did not issue a testing token for the development instance.");
  return testingToken;
}

function cookieJar() {
  const jar = new Map();
  return {
    take(response) {
      const lines = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
      for (const line of lines) {
        const pair = line.split(";")[0];
        const eq = pair.indexOf("=");
        if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1));
      }
    },
    header() {
      return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
    },
  };
}

async function fapi(path, { method = "POST", body, jar, dbJwt } = {}) {
  const host = await frontendApi();
  const url = new URL(`${host}${path}`);
  url.searchParams.set("__clerk_testing_token", await botCheck());
  // Development instances refuse a Frontend API call that does not carry the browser token Clerk issued.
  if (dbJwt) url.searchParams.set("__clerk_db_jwt", dbJwt);
  const headers = { origin: host, "content-type": "application/x-www-form-urlencoded" };
  const cookie = jar?.header();
  if (cookie) headers.cookie = cookie;
  const response = await fetch(url, { method, headers, body });
  jar?.take(response);
  const json = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`Clerk Frontend API ${method} ${path} answered ${response.status} ${(json?.errors ?? []).map((row) => row.code).join(",")}`);
  const refreshed = response.headers.get("clerk-db-jwt");
  return { json, dbJwt: refreshed || dbJwt };
}

/** The code every "+clerk_test" address accepts on a development instance. */
const CODE = "424242";

/** Opens a session the way a person does, so Clerk records a fresh first factor and no second one. */
async function signIn(email, emailAddressId) {
  const jar = cookieJar();
  const opened = await fapi("/v1/dev_browser", { jar });
  let dbJwt = opened.json?.token ?? opened.dbJwt;
  if (!dbJwt) throw new Error("Clerk did not issue a development browser token.");
  const step = async (path, fields) => {
    const answer = await fapi(path, { jar, dbJwt, body: new URLSearchParams(fields).toString() });
    dbJwt = answer.dbJwt;
    return answer.json?.response;
  };
  const started = await step("/v1/client/sign_ins", { identifier: email });
  if (!started?.id) throw new Error("Clerk did not start a sign-in.");
  await step(`/v1/client/sign_ins/${started.id}/prepare_first_factor`, { strategy: "email_code", email_address_id: emailAddressId });
  const done = await step(`/v1/client/sign_ins/${started.id}/attempt_first_factor`, { strategy: "email_code", code: CODE });
  if (done?.status !== "complete" || !done.created_session_id) throw new Error(`Clerk sign-in did not open a session (status ${done?.status ?? "unknown"}).`);
  return done.created_session_id;
}

/** A test person with a confirmed email, and a session for them. Tokens last a minute, so ask per call. */
export async function testPerson(label) {
  const email = `journey-${run}-${label}+clerk_test@example.com`;
  const user = await api("POST", "/users", { email_address: [email], password: `Journey-${crypto.randomUUID()}`, first_name: "Journey", last_name: label, skip_legal_checks: true });
  made.push(user.id);
  const sessionId = await signIn(email, user.email_addresses[0].id);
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
