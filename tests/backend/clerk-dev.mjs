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

let checked;
export function assertDevelopment() {
  checked ??= api("GET", "/instance").then((instance) => {
    if (instance.environment_type !== "development") throw new Error(`The sign-in instance is ${instance.environment_type}, not development. Refusing.`);
  });
  return checked;
}

const made = [];
const run = Date.now().toString(36);
let serial = 0;
/** A number no text is ever sent to (555-0100 to 555-0199), in an area code of this run's own so two runs don't meet. */
const testNumber = () => `+1${201 + (Number.parseInt(run, 36) % 700)}55501${String(serial++ % 100).padStart(2, "0")}`;

/**
 * Signs in at the instance's own sign-in address with the password, as the app's sign-in page does, and gives the session's id.
 * A session made with the secret key alone was never confirmed by anyone, and Clerk's tokens say so, so it can't do what needs a
 * recent sign-in (convex/lib/recentSignIn.ts).
 */
async function signIn(issuer, email, password) {
  let client = "";
  const send = async (path, fields) => {
    const response = await fetch(`${issuer}/v1/client/${path}?_is_native=1`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...(client ? { authorization: client } : {}) }, body: new URLSearchParams(fields) });
    client = response.headers.get("authorization") ?? client;
    const json = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`Signing in at ${path.replace(/sia_\w+/, "…")} answered ${response.status} ${(json?.errors ?? []).map((row) => row.code).join(",")}`);
    return json.response;
  };
  let attempt = await send("sign_ins", { strategy: "password", identifier: email, password });
  // A browser this person never used may be asked for the emailed code as well. A "+clerk_test" address always has this one.
  if (attempt.status === "needs_client_trust" || attempt.status === "needs_second_factor") {
    const factor = (attempt.supported_second_factors ?? []).find((row) => row.strategy === "email_code");
    await send(`sign_ins/${attempt.id}/prepare_second_factor`, { strategy: "email_code", ...(factor?.email_address_id ? { email_address_id: factor.email_address_id } : {}) });
    attempt = await send(`sign_ins/${attempt.id}/attempt_second_factor`, { strategy: "email_code", code: "424242" });
  }
  if (attempt.status !== "complete" || !attempt.created_session_id) throw new Error(`Signing in stopped at "${attempt.status}".`);
  return attempt.created_session_id;
}

/**
 * A test person with a confirmed email, and a session for them. Tokens last a minute, so ask per call. With `signsIn` the
 * session comes from a real sign-in a moment ago, for what asks for a recent one.
 */
export async function testPerson(label, { signsIn = false } = {}) {
  const email = `journey-${run}-${label}+clerk_test@example.com`;
  const password = `Journey-${crypto.randomUUID()}`;
  // Asked here, not left to each run to remember: a key for the live instance must never make a person.
  await assertDevelopment();
  const person = { email_address: [email], password, first_name: "Journey", last_name: label, skip_legal_checks: true };
  // An instance that requires a phone number (as the live one does) refuses a person without one; one that doesn't refuses the number.
  const user = await api("POST", "/users", person).catch((error) => {
    if (!/missing/.test(String(error.message))) throw error;
    return api("POST", "/users", { ...person, phone_number: [testNumber()] });
  });
  made.push(user.id);
  const plain = await api("POST", "/sessions", { user_id: user.id });
  let session = plain;
  if (signsIn) {
    const { iss } = claimsOf((await api("POST", `/sessions/${session.id}/tokens`)).jwt);
    session = { id: await signIn(iss.replace(/\/$/, ""), email, password) };
  }
  return {
    label,
    email,
    userId: user.id,
    /** The session token the app sends (src/lib/auth/record-token.ts). */
    token: async () => (await api("POST", `/sessions/${session.id}/tokens`)).jwt,
    /** The same person in a session that never confirmed a second step. */
    plainToken: async () => (await api("POST", `/sessions/${plain.id}/tokens`)).jwt,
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
