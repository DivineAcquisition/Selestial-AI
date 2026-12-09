/**
 * Load test of what anyone on the internet can reach without signing in (tests/load/README.md).
 *
 *   k6 run tests/load/public.k6.js                       # smoke: one visitor per scenario, 30 seconds
 *   PROFILE=load k6 run tests/load/public.k6.js          # ramps to normal launch traffic and holds it
 *   PROFILE=stress k6 run tests/load/public.k6.js        # well past it, to find where it bends
 *
 * Settings (environment variables, passed with -e NAME=value or exported):
 *   BASE_URL         the site, e.g. a Vercel preview: https://selestial-ai-git-branch.vercel.app (required)
 *   CONVEX_URL       the backend's client address, https://<name>.convex.cloud (for "counters")
 *   CONVEX_SITE_URL  the backend's HTTP address, https://<name>.convex.site (for "webhooks")
 *   FORM_SECRET      that backend's PUBLIC_FORM_SECRET (for "counters")
 *   SCENARIOS        comma-separated subset of: pages, webhooks, counters, address (default: all that are configured, without address)
 *   PROFILE          smoke (default), load or stress
 *
 * Never production: the script stops before sending anything when an address is the live site or backend.
 * What each scenario does to the backend it is pointed at:
 *   pages     reads public pages; writes nothing
 *   webhooks  sends unsigned webhook requests, which must be refused; writes nothing
 *   counters  asks the address-search limiter (convex/rateLimits.ts) with a fresh visitor each time: many
 *             requests at once on the shared "address:all" ceiling, the hot spot the sharded counter fixes.
 *             Writes only rate-limit counters, which the cleanup job deletes after a week
 *   address   real address searches through /api/address. Each allowed one is a paid Google Places request,
 *             so it is off unless named in SCENARIOS
 */
import { check, sleep } from "k6";
import http from "k6/http";
import { Counter } from "k6/metrics";

const BASE_URL = (__ENV.BASE_URL || "").replace(/\/$/, "");
const CONVEX_URL = (__ENV.CONVEX_URL || "").replace(/\/$/, "");
const CONVEX_SITE_URL = (__ENV.CONVEX_SITE_URL || "").replace(/\/$/, "");
const FORM_SECRET = __ENV.FORM_SECRET || "";
const PROFILE = __ENV.PROFILE || "smoke";

/** The live site and backend (convex/lib/environment.ts PRODUCTION_DEPLOYMENTS and DEPLOYMENT_DOMAINS). */
const PRODUCTION = [/(^|\.)selestial\.io$/i, /^stoic-gazelle-731\.convex\.(cloud|site)$/i];

function host(url) {
  const match = /^https?:\/\/([^/:]+)/i.exec(url);
  return match ? match[1] : "";
}

for (const url of [BASE_URL, CONVEX_URL, CONVEX_SITE_URL].filter(Boolean)) {
  if (PRODUCTION.some((pattern) => pattern.test(host(url)))) throw new Error(`${url} is production. Load-test a preview and a development backend instead.`);
}
if (!BASE_URL && !CONVEX_URL && !CONVEX_SITE_URL) throw new Error("Set BASE_URL (and CONVEX_URL, CONVEX_SITE_URL, FORM_SECRET for the backend scenarios).");

const configured = {
  pages: Boolean(BASE_URL),
  webhooks: Boolean(CONVEX_SITE_URL),
  counters: Boolean(CONVEX_URL && FORM_SECRET),
  address: Boolean(BASE_URL),
};
const wanted = __ENV.SCENARIOS ? __ENV.SCENARIOS.split(",").map((name) => name.trim()) : ["pages", "webhooks", "counters"];
for (const name of wanted) {
  if (!(name in configured)) throw new Error(`Unknown scenario "${name}".`);
  if (!configured[name]) throw new Error(`Scenario "${name}" is missing its settings; see the top of this file.`);
}

/** Virtual users over time, per scenario: [smoke, load, stress]. */
const SHAPES = {
  smoke: () => ({ executor: "constant-vus", vus: 1, duration: "30s" }),
  load: (peak) => ({
    executor: "ramping-vus",
    startVUs: 0,
    stages: [
      { duration: "1m", target: peak },
      { duration: "5m", target: peak },
      { duration: "30s", target: 0 },
    ],
  }),
  stress: (peak) => ({
    executor: "ramping-vus",
    startVUs: 0,
    stages: [
      { duration: "1m", target: peak },
      { duration: "2m", target: peak * 2 },
      { duration: "2m", target: peak * 4 },
      { duration: "30s", target: 0 },
    ],
  }),
};
if (!(PROFILE in SHAPES)) throw new Error(`PROFILE must be smoke, load or stress, not "${PROFILE}".`);
const PEAKS = { pages: 50, webhooks: 20, counters: 50, address: 5 };

export const options = {
  scenarios: Object.fromEntries(wanted.map((name) => [name, { ...SHAPES[PROFILE](PEAKS[name]), exec: name, tags: { scenario: name } }])),
  thresholds: {
    // Errors are answers outside what each request expects (a refusal is expected where one is right).
    http_req_failed: ["rate<0.01"],
    "http_req_duration{scenario:pages}": ["p(95)<1500"],
    "http_req_duration{scenario:webhooks}": ["p(95)<800"],
    "http_req_duration{scenario:counters}": ["p(95)<800"],
    "http_req_duration{scenario:address}": ["p(95)<2000"],
    checks: ["rate>0.99"],
  },
};

const refusedByLimit = new Counter("refused_by_limit");
const think = () => Math.random() * 2;

export function pages() {
  for (const path of ["/", "/security", "/privacy", "/sign-in"]) {
    const res = http.get(`${BASE_URL}${path}`, { tags: { name: `GET ${path}` }, responseCallback: http.expectedStatuses(200, 404) });
    check(res, { [`${path} answers`]: (r) => r.status === 200 || r.status === 404 });
  }
  sleep(think());
}

/** Unsigned requests must be turned away quickly and never reach the work behind the webhook. */
export function webhooks() {
  const refused = http.expectedStatuses({ min: 400, max: 499 });
  for (const path of ["/webhooks/stripe", "/webhooks/clerk", "/webhooks/telnyx", "/webhooks/ghl", "/webhooks/google/leads"]) {
    const res = http.post(`${CONVEX_SITE_URL}${path}`, JSON.stringify({ type: "load.test", id: `evt_${__VU}_${__ITER}` }), {
      headers: { "content-type": "application/json" },
      tags: { name: `POST ${path}` },
      responseCallback: refused,
    });
    check(res, { [`${path} refuses an unsigned request`]: (r) => r.status >= 400 && r.status < 500 });
  }
  // 503 is an answer too: a development backend often has no staff alerts set up, which /health reports.
  const health = http.get(`${CONVEX_SITE_URL}/health`, { tags: { name: "GET /health" }, responseCallback: http.expectedStatuses(200, 503) });
  check(health, { "health answers": (r) => r.status === 200 || r.status === 503 });
  sleep(think());
}

/** Many visitors at once on the shared daily ceiling: refusals are fine, errors and slow answers are not. */
export function counters() {
  const visitorKey = `load-${__VU}-${__ITER}-${Math.random().toString(36).slice(2, 10)}`;
  const res = http.post(`${CONVEX_URL}/api/mutation`, JSON.stringify({ path: "rateLimits:allowAddressSearch", args: { secret: FORM_SECRET, visitorKey }, format: "json" }), {
    headers: { "content-type": "application/json" },
    tags: { name: "mutation rateLimits:allowAddressSearch" },
  });
  const body = parse(res);
  const ok = check(res, { "limiter answers": () => res.status === 200 && body && body.status === "success" && typeof body.value?.ok === "boolean" });
  if (ok && body.value.ok === false) refusedByLimit.add(1);
  sleep(Math.random() * 0.2);
}

/** A person typing an address: a suggestion every few keystrokes, then the pick. */
export function address() {
  const session = `load-${__VU}-${__ITER}-session`.slice(0, 64);
  const ask = (body, name) =>
    http.post(`${BASE_URL}/api/address`, JSON.stringify({ session, ...body }), {
      headers: { "content-type": "application/json", origin: BASE_URL, "sec-fetch-site": "same-origin" },
      tags: { name },
      responseCallback: http.expectedStatuses(200, 429, 503),
    });
  for (const input of ["500 E", "500 E 4th", "500 E 4th St Aus"]) {
    const res = ask({ kind: "suggest", input }, "address suggest");
    if (res.status === 429) refusedByLimit.add(1);
    check(res, { "address search answers or is limited": (r) => [200, 429, 503].includes(r.status) });
    sleep(0.4);
  }
  sleep(think() + 2);
}

function parse(res) {
  try {
    return res.json();
  } catch {
    return null;
  }
}
