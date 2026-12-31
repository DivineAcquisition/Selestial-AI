/**
 * Helpers for the sign-in browser run (tests/e2e/auth.mjs).
 *
 * Runs against a DEVELOPMENT sign-in instance only. Test people use addresses ending "+clerk_test@example.com":
 * the sign-in service sends them no email and accepts the fixed code 424242. Nothing reaches a real inbox.
 * The service's secret key is read from CLERK_SECRET_KEY and is never printed.
 */
export const CODE = "424242";
export const BASE = process.env.AUTH_E2E_BASE ?? "http://localhost:3200";
const API = "https://api.clerk.com/v1";

function headers() {
  const key = process.env.CLERK_SECRET_KEY;
  if (!key) throw new Error("CLERK_SECRET_KEY is not set.");
  if (key.startsWith("sk_live_")) throw new Error("Refusing to run against a live sign-in instance.");
  return { authorization: `Bearer ${key}`, "content-type": "application/json" };
}

export async function api(method, path, body) {
  const response = await fetch(`${API}${path}`, { method, headers: headers(), body: body ? JSON.stringify(body) : undefined });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status} ${(json?.errors ?? []).map((row) => row.code).join(",")}`);
  return json;
}

/** Stops at once unless the instance is a development one. */
let checked;
export function assertDevelopment() {
  checked ??= api("GET", "/instance").then((instance) => {
    if (instance.environment_type !== "development") throw new Error("The sign-in instance is not a development instance.");
  });
  return checked;
}

let serial = 0;
/** A number no text is ever sent to (555-0100 to 555-0199), in an area code of this run's own so two runs don't meet. */
export function testNumber(run, count) {
  return `+1${201 + (Number.parseInt(run, 36) % 700)}55501${String(count % 100).padStart(2, "0")}`;
}
/** Makes a test person directly in the sign-in service, for flows that start with an existing account. */
export async function makePerson(run, label, password, name) {
  // Asked here, not left to each run to remember: a key for the live instance must never make a person.
  await assertDevelopment();
  serial += 1;
  const email = `sel-${label}-${run}+clerk_test@example.com`;
  const [first_name, ...rest] = name.split(" ");
  // Test people stand for someone who signed up, so they carry the agreement the sign-up form records.
  const base = { email_address: [email], password, first_name, last_name: rest.join(" "), skip_password_checks: false, legal_accepted_at: new Date().toISOString() };
  // Some instances also require a phone number (as the live one does), or a username too. An instance refuses an answer it
  // does not ask for, so each is added only when the last try came back as missing something. Test numbers receive no text.
  const phone = { phone_number: [testNumber(run, serial)] };
  const tries = [base, { ...base, ...phone }, { ...base, ...phone, username: `sel_${label}_${run}`.slice(0, 40) }];
  let user;
  for (const [index, body] of tries.entries()) {
    try {
      user = await api("POST", "/users", body);
      break;
    } catch (error) {
      if (index === tries.length - 1 || !/missing/.test(String(error.message))) throw error;
    }
  }
  return { id: user.id, email, password, name };
}

export async function removePerson(id) {
  await api("DELETE", `/users/${id}`).catch(() => undefined);
}

/**
 * Keeps the getting-started video from opening by itself over the first screens (the tutorial host's welcome), as if
 * this browser had already closed it: these runs are about what is underneath.
 */
export async function skipWelcomeVideo(context) {
  await context.addInitScript(() => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      return String(key).startsWith("selestial:welcome-tutorial:") ? "1" : read.call(this, key);
    };
  });
}

/**
 * The sign-in service checks that a browser is not a bot before it lets an account be made. A scripted
 * browser cannot pass that check, so the service issues a short-lived testing token for development
 * instances. Adding it to the browser's requests to the service is its supported way to test.
 */
export async function passBotCheck(context) {
  const { token } = await api("POST", "/testing_tokens");
  const domains = await api("GET", "/domains");
  const host = new URL(domains.data[0].frontend_api_url).host;
  await context.route(`https://${host}/v1/**`, async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("__clerk_testing_token", token);
    await route.continue({ url: url.toString() });
  });
}

export async function activeSessions(userId) {
  const rows = await api("GET", `/sessions?user_id=${userId}&status=active`);
  return Array.isArray(rows) ? rows : (rows?.data ?? []);
}

/** A list of checks with a printed result, so a run reads as a report. */
export function reporter(onFail) {
  const rows = [];
  return {
    async check(name, work) {
      const started = Date.now();
      try {
        await work();
        rows.push({ name, ok: true });
        console.log(`  ok    ${name} (${Date.now() - started} ms)`);
      } catch (error) {
        rows.push({ name, ok: false, error: String(error?.message ?? error).split("\n")[0].slice(0, 300) });
        console.log(`  FAIL  ${name}\n        ${rows[rows.length - 1].error}`);
        await onFail?.(rows.filter((row) => row.ok === false).length).catch(() => undefined);
      }
    },
    skip(name, why) {
      rows.push({ name, ok: null, error: why });
      console.log(`  skip  ${name}: ${why}`);
    },
    done() {
      const failed = rows.filter((row) => row.ok === false).length;
      const skipped = rows.filter((row) => row.ok === null).length;
      console.log(`\n${rows.filter((row) => row.ok).length} passed, ${failed} failed, ${skipped} skipped`);
      return failed;
    },
  };
}

export function expect(condition, message) {
  if (!condition) throw new Error(message);
}
