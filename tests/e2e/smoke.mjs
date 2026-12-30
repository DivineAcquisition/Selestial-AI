/**
 * The isolated smoke run: the built site, started with NO backend and NO sign-in keys, answering real
 * requests. It proves the build serves its public pages, says the true offer, and fails closed where a
 * backend or sign-in is needed. It can reach no company's records, so it is safe on every pull request.
 *
 *   npm run build && npx next start -p 3210 &
 *   SMOKE_BASE=http://localhost:3210 node tests/e2e/smoke.mjs
 *
 * What it does NOT prove: anything that needs sign-in, a backend or a provider. Those are the browser runs
 * beside this file (auth.mjs, cleaner-pages.mjs, applicant-pages.mjs, trust.mjs), which need a development
 * sign-in instance and the test backend (docs/launch/release-checks.md).
 */
const BASE = (process.env.SMOKE_BASE ?? "http://localhost:3210").replace(/\/+$/, "");

let failed = 0;
let checked = 0;
const check = (name, ok, detail = "") => {
  checked += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${detail}`}`);
};

async function get(path) {
  const response = await fetch(`${BASE}${path}`, { redirect: "manual" });
  return { status: response.status, location: response.headers.get("location") ?? "", body: response.status < 300 ? await response.text() : "" };
}

/** Text as a visitor reads it: tags and the framework's embedded data removed. */
const visible = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

// Public pages answer.
for (const path of ["/", "/pricing", "/waitlist/expand", "/waitlist/enterprise", "/agents", "/agents/sales", "/agents/dispatch", "/agents/recruiter", "/agents/retention", "/resources", "/resources/house-cleaning-price-calculator", "/resources/cleaning-checklists", "/resources/cleaner-call-out-plan", "/resources/commercial-cleaning-bid-calculator", "/resources/cleaner-interview-questions", "/resources/cleaning-quote-follow-up", "/resources/cleaning-service-agreement", "/integrations", "/messaging", "/privacy", "/terms", "/eula", "/security", "/security/subprocessors", "/cookies", "/book-a-call"]) {
  const page = await get(path);
  check(`GET ${path} answers`, page.status === 200, `status ${page.status}`);
}

// The offer on the public site is the one on sale (the Owner's line-up, December 13, 2026): Operate at $349, Expand
// and Enterprise only through their waitlists with no price, and no plan that is not released yet. With no backend the
// site shows the code defaults, so Essentials (internal testing until it is released) is not offered.
const home = visible((await get("/")).body);
const pricing = visible((await get("/pricing")).body);
for (const [where, page] of [["home", home], ["pricing", pricing]]) {
  check(`${where}: shows $349`, page.includes("$349"));
  check(`${where}: never shows Expand's price`, !page.includes("$499") && !page.includes("499"));
  check(`${where}: Expand only through its waitlist`, !/\bExpand\b/.test(page.replace(/\bExpand (into|your|the)\b/gi, "")) || (page.includes("Join the Expand Waitlist") && !/(Start|Buy|Get|Choose|Subscribe to|Upgrade to) Expand\b/i.test(page)));
  check(`${where}: Essentials is not offered before it is released`, !/\bEssentials\b/.test(page));
  // The Owner's decision of December 25, 2026: 7 days, on Launch and Operate, and no other length anywhere.
  check(`${where}: no trial but the 7-day one is promised`, !/\b(?!7\b)\d+[- ]days? (free|trial)|fourteen-day trial/i.test(page));
  // The early-user offer, if shown, is stated in full: who, how much, for how long, and the price after.
  check(`${where}: the early-user offer is stated in full`, !page.includes("$199") || (/\$199\s*\/month for your first 12 months, then \$349/.test(page) && /first 25 companies/i.test(page)));
  check(`${where}: the four working agents are named`, ["Sales", "Recruiter", "Dispatch", "Retention"].every((name) => page.includes(name)));
  check(`${where}: Team Coordinator is not sold`, !/Team Coordinator/.test(page));
}
// Enterprise is arranged with the team: never a price, and both of its ways in are there.
check("pricing: Enterprise has its consultation and its waitlist", pricing.includes("Discuss Your Requirements") && pricing.includes("Join the Enterprise Waitlist"));
// The waitlist pages never quote a plan's price: not Expand's, and no monthly price in the form (its revenue bands,
// "Under $25,000 a month", are the visitor's own figures, not prices).
for (const path of ["/waitlist/expand", "/waitlist/enterprise"]) {
  const page = visible((await get(path)).body);
  const form = page.slice(Math.max(0, page.indexOf("All plans")));
  check(`${path}: no plan price`, !page.includes("$499") && !/\$\d[\d,]*(\.\d{2})?\s*\/\s*month/.test(form));
}
check("an unknown waitlist is not found", (await get("/waitlist/premium")).status === 404);

// The operations assessment became Book a call: old links and ads land there, campaign tags intact.
const assessment = await get("/assessment?utm_source=ad");
check("the old assessment address leads to Book a call", assessment.status === 308 && /\/book-a-call\?utm_source=ad$/.test(assessment.location), `status ${assessment.status} to ${assessment.location}`);

// A retired route still answers (older links keep working).
const retired = await get("/agents/team-coordinator");
check("the retired Team Coordinator page still answers", retired.status === 200 || (retired.status >= 300 && retired.status < 400), `status ${retired.status}`);

// Without sign-in keys, the workspace and staff console never render: they say so or send the visitor away.
for (const path of ["/app", "/app/settings/billing", "/staff", "/staff/operations", "/sales", "/sales/contacts"]) {
  const page = await get(path);
  const text = visible(page.body);
  const closed = page.status === 404 || (page.status >= 300 && page.status < 400) || /sign-in is not set up|isn.t available|not available|Not found|be right back|Sign in|Log in/i.test(text);
  check(`GET ${path} fails closed without sign-in`, closed, `status ${page.status}`);
  check(`GET ${path} shows no workspace data`, !/Credits this cycle|Renews |Your plan|Open incidents|Support session/.test(text));
}

// Link pages with a made-up token show nothing about any job, customer or applicant.
for (const path of ["/c/offer/not-a-real-token", "/c/job/not-a-real-token", "/b/resume?token=not-a-real-token", "/n/unsubscribe?token=not-a-real-token"]) {
  const page = await get(path);
  const text = visible(page.body);
  check(`GET ${path} leaks nothing`, page.status !== 500 && !/\b\d{1,5} [A-Z][a-z]+ (St|Ave|Rd|Blvd|Dr)\b/.test(text), `status ${page.status}`);
}

// No provider secret is in anything the browser is sent.
const scripts = [...(await get("/")).body.matchAll(/\/_next\/static\/[^"']+\.js/g)].map((match) => match[0]);
let leaked = "";
for (const src of [...new Set(scripts)].slice(0, 80)) {
  const body = await (await fetch(`${BASE}${src}`)).text();
  const hit = /sk_(live|test)_[A-Za-z0-9]{10,}|rk_(live|test)_[A-Za-z0-9]{10,}|am_sk_[A-Za-z0-9_]{10,}|re_[A-Za-z0-9]{20,}|KEY[0-9A-F]{20,}_|whsec_[A-Za-z0-9]{10,}|-----BEGIN (RSA )?PRIVATE KEY-----/.exec(body);
  if (hit) leaked = `${src}: ${hit[0].slice(0, 8)}…`;
}
check("the browser bundle was read (a scan of nothing proves nothing)", scripts.length > 0, "no script found on /");
check("no provider secret in the browser bundle", scripts.length > 0 && !leaked, leaked);

// Expand's price is internal: not in any script a public pricing page loads (convex/lib/billing/publicCatalog.test.ts).
const priced = [];
for (const page of ["/", "/pricing", "/waitlist/expand", "/waitlist/enterprise"]) {
  const pageScripts = [...(await get(page)).body.matchAll(/\/_next\/static\/[^"']+\.js/g)].map((match) => match[0]);
  for (const src of [...new Set(pageScripts)].slice(0, 80)) {
    if (/\b49900\b|\b499_00\b/.test(await (await fetch(`${BASE}${src}`)).text())) priced.push(`${page} ${src}`);
  }
}
check("Expand's price is in no script a public pricing page loads", priced.length === 0, [...new Set(priced)].join(", "));

// Every check above ran: the public pages, the offer and waitlists, the closed workspace, the link pages and the bundles.
if (checked < 55) {
  failed += 1;
  console.log(`FAIL only ${checked} smoke checks ran; at least 55 are defined.`);
}
console.log(failed ? `\n${failed} check(s) failed.` : `\nAll ${checked} smoke checks passed.`);
process.exit(failed ? 1 : 0);
