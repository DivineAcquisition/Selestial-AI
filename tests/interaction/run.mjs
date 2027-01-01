/**
 * Interaction checks in a real browser, without signing in: the real Sales, Retention, Dispatch, Quality,
 * Care, Marketing and Recruiter Playbooks, pricing setup, service coverage, payments setup, Quality's
 * standards editor, the shared recovery components (save status, reconnecting, partly done work, a connection to fix, steps taken), an error shown far from its button, the reason dialog, preview dialog, Calendar's task form, Finance's payment and refund dialogs and the stored-number fields,
 * bundled with Vite and driven with Playwright. "convex/react" answers from the same
 * fixture the screen tests use (tests/fixtures/playbookScreens.json) and records every mutation instead
 * of sending it; "next/navigation" and "next/link" are plain History API stand-ins (./mocks).
 *
 *   node tests/interaction/run.mjs [screenshot-directory]
 *
 * What it covers: moving between Playbook sections with the keyboard, links and Back; opening a workflow
 * step; editing, saving (and what the save sends), a failed save and discarding; a dialog's focus trap,
 * Escape and where focus goes after; an empty reason refused; a retried create or payment reusing its key;
 * money and stored numbers as typed, cleared and kept; a radio choice by arrow keys; no sideways scrolling
 * on a phone; reduced motion. What it cannot cover: anything the real backend, sign-in or Next.js routing decides.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const require = createRequire(path.join(root, "package.json"));
const { chromium } = require("playwright");
const { build } = await import(require.resolve("vite"));
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const out = mkdtempSync(path.join(tmpdir(), "interaction-"));

// The bundle: the real components, with the server and the router replaced.
await build({
  root: here,
  logLevel: "warn",
  configFile: false,
  define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env": "{}" },
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${path.join(root, "src")}/` },
      { find: /^convex\/react$/, replacement: path.join(here, "mocks/convex-react.tsx") },
      { find: /^next\/navigation$/, replacement: path.join(here, "mocks/next-navigation.ts") },
      { find: /^next\/link$/, replacement: path.join(here, "mocks/next-link.tsx") },
      { find: /^next\/image$/, replacement: path.join(here, "mocks/next-image.tsx") },
    ],
  },
  build: { outDir: out, emptyOutDir: false, minify: false, sourcemap: false, rollupOptions: { input: path.join(here, "entry.tsx"), output: { entryFileNames: "app.js", format: "es" } } },
});

writeFileSync(path.join(out, "InterVariable.woff2"), readFileSync(path.join(root,"src/fonts/InterVariable.woff2")));
const css = path.join(root, "src/app/globals.css");
writeFileSync(path.join(out, "app.css"), (await postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css })).css);
const answers = JSON.parse(readFileSync(path.join(root, "tests/fixtures/playbookScreens.json"), "utf8"));
// The few answers the Finance dialogs ask for, shaped as finance.refundPreview returns them.
const quality = JSON.parse(readFileSync(path.join(root, "tests/fixtures/qualityScreens.json"), "utf8"));
const care = JSON.parse(readFileSync(path.join(root, "tests/fixtures/careScreens.json"), "utf8"));
// The Quality and Care Playbooks over the answers their own screen tests use (written by their Convex tests).
const agents = { "quality:playbook": quality.playbook, "qualityComms:associations": quality.associations, "clientCare:setup": care.setup };
// The sample company has no paid plan, so Marketing's Playbook answers read-only; the checks that save use it with
// a plan, and ?answers=no-plan gives the sample company's own answer.
const marketing = answers["marketing:setup"];
// ?answers=results: a workflow's Results panel over two revisions with enough finished starts to compare, shaped as
// workflowsResults.results returns it. Synthetic counts only.
const resultsSample = {
  ...answers["workflowsResults:results"],
  revisions: [
    { revision: 2, starts: 46, open: 4, finished: 30, stopped: 6, unresolved: 6, outcome: { count: 14, of: 36, rate: 14 / 36 }, replies: { count: 19, of: 42, rate: 19 / 42 }, messages: 58, costCents: 87, approval: { medianHours: 5.5, decisions: 52 } },
    { revision: 1, starts: 51, open: 0, finished: 33, stopped: 8, unresolved: 10, outcome: { count: 7, of: 43, rate: 7 / 43 }, replies: { count: 15, of: 51, rate: 15 / 51 }, messages: 61, costCents: 92, approval: { medianHours: 30, decisions: 55 } },
  ],
  comparison: { newer: 2, older: 1, differencePoints: 22.6, low: 3.2, high: 42, clear: true, words: "Came back: 22.6 points higher under revision 2 than under 1 (14 of 36 against 7 of 43). This is what happened while each ran, not proof that the change caused it." },
  thin: null,
};
// ?answers=tests-ready and ?answers=tests-running: the one-setting tests panel, shaped as workflowsTests.state returns
// it. Synthetic counts only.
const side = (starts, open, finished, unresolved, stopped, count, of) => ({ revision: 1, starts, open, finished, stopped, unresolved, outcome: { count, of, rate: of >= 20 ? count / of : null }, replies: null, messages: starts, costCents: starts, approval: null });
const testsBase = { ...answers["workflowsTests:state"], canOwn: true, canStop: true, liveRevision: 1, draftVersion: 3, blocked: null, candidate: null, running: null, past: [] };
const runningTest = {
  id: "test-1", revision: 1, label: "Follow-up", before: "One follow-up after 3 days with no answer", after: "One follow-up after 7 days with no answer", status: "running", startedAt: Date.UTC(2026, 11, 1, 15), startedBy: "Owner A", endedAt: null, endWords: null, guardWords: null, promotedAt: null, days: 60,
  results: { a: side(30, 4, 20, 4, 2, 5, 24), b: side(28, 3, 21, 2, 2, 9, 23), comparison: { newer: 1, older: 1, differencePoints: 18.3, low: -6.1, high: 42.7, clear: false, words: "Came back: no clear difference between the change and what is live yet (9 of 23 against 5 of 24)." }, guard: null, thin: null },
};
// ?answers=quickbooks-setup and quickbooks-on: copying to QuickBooks before it is on and once it is, shaped as quickbooks.status
// and quickbooksSync.status return them. Made-up names only.
const qbConnection = { "quickbooks:status": { available: true, environment: "production", canManage: true, connection: { status: "connected", companyName: "Elm Books", environment: "production", realmId: "9130", problem: null, connectedAt: Date.UTC(2026, 11, 1, 15), lastCheckedAt: Date.UTC(2026, 11, 31, 15), lastError: null } } };
const qbAccounts = [["1", "Services", "income"], ["5", "Services:Deep cleaning", "income"], ["2", "Undeposited Funds", "deposit"], ["6", "Checking 4410", "deposit"], ["3", "Sales Tax Payable", "tax"]].map(([id, name, kind]) => ({ id, name, kind }));
const qbView = { offered: true, canManage: true, accounts: qbAccounts, sync: null, waiting: 0, problems: [], problemCount: 0 };
const qbOn = { on: true, from: "2026-12-01", income: { id: "1", name: "Services" }, deposit: { id: "2", name: "Undeposited Funds" }, tax: null, lastRunAt: Date.UTC(2026, 11, 31, 15), running: false };
const variants = {
  "quickbooks-setup": { ...qbConnection, "quickbooksSync:status": qbView },
  "quickbooks-on": { ...qbConnection, "quickbooksSync:status": { ...qbView, sync: qbOn, waiting: 3, problemCount: 2, problems: [{ id: "a", kind: "invoice", label: "INV-1042 · Dana Whitfield", words: "It has sales tax. Choose the account sales tax goes to, then try again.", canRetry: true, at: 0 }, { id: "b", kind: "refund", label: "Refund on INV-1007", words: "$20.00 was refunded on Dec 12, 2026 and the customer still owes it. Record that in QuickBooks by hand.", canRetry: false, at: 0 }] } },
  "no-plan": { "marketing:setup": marketing },
  results: { "workflowsResults:results": resultsSample },
  "tests-ready": { "workflowsTests:state": { ...testsBase, candidate: { draftVersion: 3, liveRevision: 1, field: "followUpDays", label: "Follow-up", before: "One follow-up after 3 days with no answer", after: "One follow-up after 7 days with no answer" } } },
  "tests-running": { "workflowsTests:state": { ...testsBase, running: runningTest } },
};
// The built-in workflows (docs/workflows/10-all-workflows.md), shaped as workflowsActivity.overview returns it: synthetic records only.
const AT = Date.UTC(2027, 2, 4, 15);
const overview = {
  enabled: true,
  timezone: "America/Chicago",
  workflows: [
    { name: "callout_cover", title: "Callout cover", agent: "Dispatch", href: "/app/agents/dispatch/playbook#workflows", reaches: "Your cleaners, by text", liveRevision: 3, paused: false, draftVersion: null, inFlight: { count: 1, more: false, words: "1 visit is being covered under revision 3." }, running: [{ kind: "cover", id: "job-1", who: "Dana Lee", when: AT, revision: 3, withPerson: false, next: "Dispatch is finding cover for this visit." }] },
    { name: "quote_follow_up", title: "Quote follow-up", agent: "Sales", href: "/app/agents/sales/playbook#workflows", reaches: "Customers with an open quote, by text", liveRevision: 2, paused: true, draftVersion: 4, inFlight: { count: 1, more: false, words: "1 quote reminder is waiting under revision 2." }, running: [{ kind: "quote_reminder", id: "fu-1", record: "opp-1", who: "Sam Ortiz with a very long household name that wraps on a phone", when: AT + 86400000, revision: 2, withPerson: false, next: "Quote reminder 1 of 2.", canSkip: true, wording: { subject: "Your quote from {company}", body: "Hi {first_name}! Checking in on your {service} quote ({price}). It's open until {valid_until}: {link}", edited: false, editedBy: null } }] },
    { name: "application_reminders", title: "Application reminders", agent: "Recruiter", href: "/app/agents/recruiter/playbook#workflows", reaches: "Applicants, by text", liveRevision: 0, paused: false, draftVersion: 1, inFlight: { count: 0, more: false, words: "Nothing is running." }, running: [] },
    { name: "complaint_handling", title: "Handle a client's complaint", agent: "Customer Care", href: "/app/agents/customer-care/playbook#workflows", reaches: "Clients who complained, by text or email", liveRevision: 1, paused: false, draftVersion: null, inFlight: { count: 1, more: false, words: "1 complaint under review is running under a published revision and will finish on it." }, running: [{ kind: "complaint", id: "req-1", who: "Dana Test (fictional)", when: AT, revision: 1, withPerson: false, next: "1 of 3 check-ins sent; Quality and Retention are reviewing." }] },
    { name: "return_offers", title: "Invite former customers back", agent: "Retention", href: "/app/agents/retention/playbook#workflows", reaches: "Former customers, after you approve each message", liveRevision: 1, paused: false, draftVersion: null, inFlight: { count: 1, more: false, words: "1 return offer in progress is running under a published revision and will finish on it." }, running: [{ kind: "return_offer", id: "case-1", who: "Sam Rivers (fictional)", when: AT, revision: 1, withPerson: false, next: "Waiting for your approval in Approvals." }] },
  ],
  playbookOnly: [],
};
// ?answers=applicant-running: Recruiter's reminders published, with one invited applicant whose first of two reminders
// is prepared. Synthetic records only.
variants["applicant-running"] = {
  "workflowsActivity:overview": {
    ...overview,
    workflows: overview.workflows.map((row) =>
      row.name !== "application_reminders"
        ? row
        : { ...row, liveRevision: 1, draftVersion: null, inFlight: { count: 1, more: false, words: "1 applicant's reminders are running under a published revision and will finish on it." }, running: [{ kind: "applicant", id: "app-1", who: "Maria Test (fictional), House Cleaner", when: AT, revision: 1, withPerson: false, next: "0 of 2 reminders sent; the form isn't finished yet.", reminder: { findingId: "finding-1", attempt: 1, of: 2, dueAt: AT + 86400000, subject: "Reminder: your House Cleaner application", body: "Hi Maria,\n\nYour application is waiting:\n{link}", edited: false, canSkip: true } }] },
    ),
  },
};
// Staff › Operations › Testing Center, over answers its Convex test wrote (convex/testingCenter.test.ts).
const testing = JSON.parse(readFileSync(path.join(root, "tests/fixtures/testingCenter.json"), "utf8"));
const own = { ...agents, ...testing, "workflowsActivity:overview": overview, "marketing:setup": { ...marketing, access: { ok: true } }, "finance:refundPreview": { blocked: null, source: "stripe", bindsTo: "preview-1", lines: ["Stripe returns $180.00 to Dana Lee's Visa. It usually reaches them in 5 to 10 business days.", "The invoice is credited $180.00."] } };
writeFileSync(
  path.join(out, "index.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>@font-face{font-family:Inter;src:url("/InterVariable.woff2")}html{--font-sans:Inter,sans-serif}</style>
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css"><script>window.__answers = Object.assign(${JSON.stringify(answers)}, ${JSON.stringify(own)}, ${JSON.stringify(variants)}[new URLSearchParams(location.search).get("answers")]); window.__calls = [];</script></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div data-app-text data-operator class="flex min-h-screen flex-col">
<main class="@container/main mx-auto w-full max-w-(--app-width-wide) flex-1 px-app-gutter pt-6 pb-10"><div id="root"></div></main></div>
<script type="module" src="/app.js"></script></body></html>`,
);

const TYPES = { ".woff2":"font/woff2", ".webp":"image/webp", ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png" };
const server = createServer((request, response) => {
  const name = new URL(request.url ?? "/", "http://x").pathname;
  const file = name === "/" ? "index.html" : name.slice(1);
  try {
    // The bundle first, then the app's own public files (logos, icons).
    const built = path.join(out, path.normalize(file));
    const body = readFileSync(existsSync(built) ? built : path.join(root, "public", path.normalize(file)));
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}/`;

// The browser this machine has; PLAYWRIGHT_CHROMIUM names another.
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const results = [];
const failures = [];

async function check(name, run, { viewport = { width: 1280, height: 900 }, reducedMotion = "no-preference" } = {}) {
  // INTERACTION_ONLY=<pattern> runs only the checks whose names match: for working on one screen. Refused in CI below.
  if (process.env.INTERACTION_ONLY && !new RegExp(process.env.INTERACTION_ONLY, "i").test(name)) return;
  // Screenshots are for people to read, so they are taken at twice the pixel density.
  const context = await browser.newContext({ viewport, reducedMotion, deviceScaleFactor: shots ? 2 : 1 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  try {
    await run(page);
    if (errors.length) throw new Error(`The page reported errors:\n${errors.join("\n")}`);
    results.push(`ok   ${name}`);
  } catch (error) {
    results.push(`FAIL ${name}`);
    failures.push(`${name}\n${errors.join("\n")}\n  ${String(error?.message ?? error).split("\n").join("\n  ")}`);
    if (shots) await page.screenshot({ path: path.join(shots, `${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png`), fullPage: true }).catch(() => undefined);
  }
  await context.close();
}

/** Waits up to two seconds for a value: a section changes on the browser's hashchange, a moment after the click. */
async function settles(read, expected, what) {
  let actual;
  for (let i = 0; i < 40; i += 1) {
    actual = await read();
    if (JSON.stringify(actual) === JSON.stringify(expected)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
/** Tab as a person presses it. A dialog's focus guards hand focus back within a frame; a press faster than that is not a person's. */
async function tab(page, shift = false) {
  await page.keyboard.press(shift ? "Shift+Tab" : "Tab");
  await page.waitForTimeout(100);
}
function same(actual, expected, what) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function truthy(value, what) {
  if (!value) throw new Error(what);
}

const open = (page, screen, hash = "") => page.goto(`${base}?screen=${screen}${hash}`).then(() => page.getByRole("tablist").or(page.getByRole("button").first()).first().waitFor());
// A section's own name, without its badge or what its door says ("Voice & answers", not "Voice & answers 2").
const label = (node) => node?.querySelector("[data-door-title]")?.textContent ?? null;
// The first step with something behind it opens by itself: press a step only if it is closed.
const openStep = async (page, name) => {
  const step = page.getByRole("button", { name }).first();
  if ((await step.getAttribute("aria-expanded")) !== "true") await step.click();
  return step;
};
const selected = (page) => page.evaluate(`(${label})(document.querySelector('[role="tab"][aria-selected="true"]'))`);
const focused = (page) => page.evaluate(`document.activeElement?.getAttribute("role") === "tab" ? (${label})(document.activeElement) : document.activeElement?.tagName`);
const isSelected = (page, expected, what) => settles(() => selected(page), expected, what);
const hash = (page) => page.evaluate(() => window.location.hash);

// INTERACTION_PROBE=<screen> opens that screen, visits each section and lists the queries the fixture has no
// answer for, then stops: what a new screen's fixture needs.
if (process.env.INTERACTION_ONLY && process.env.CI) {
  console.error("INTERACTION_ONLY skips checks: it is refused in CI.");
  process.exit(1);
}
if (process.env.INTERACTION_PROBE && process.env.CI) {
  console.error("INTERACTION_PROBE lists a fixture's gaps and checks nothing: it is refused in CI.");
  process.exit(1);
}
if (process.env.INTERACTION_PROBE) {
  const page = await (await browser.newContext()).newPage();
  page.on("pageerror", (error) => console.error(String(error)));
  await page.goto(`${base}?screen=${process.env.INTERACTION_PROBE}`);
  await page.waitForTimeout(500);
  const tabs = page.getByRole("tab");
  for (let i = 0; i < (await tabs.count()); i += 1) await tabs.nth(i).click();
  console.log((await page.evaluate(() => window.__unanswered ?? [])).join("\n") || "Every query was answered.");
  await browser.close();
  server.close();
  process.exit(0);
}
const visiblePanels = (page) => page.locator('[role="tabpanel"]:not([hidden])').count();
const calls = (page) => page.evaluate(() => window.__calls);

// --- Playbook sections ------------------------------------------------------------------------------------

await check("sections: arrow keys, Home and End move between sections, focus follows, the address follows", async (page) => {
  await open(page, "sales");
  same(await selected(page), "Follow-ups", "first section");
  same(await visiblePanels(page), 1, "panels showing");
  await page.getByRole("tab", { name: "Follow-ups" }).focus();
  await page.keyboard.press("ArrowRight");
  same(await selected(page), "Voice & answers", "after ArrowRight");
  same(await focused(page), "Voice & answers", "focus after ArrowRight");
  same(await hash(page), "#voice", "address after ArrowRight");
  await page.keyboard.press("End");
  same(await selected(page), "Change history", "after End");
  same(await hash(page), "#history", "address after End");
  await page.keyboard.press("ArrowRight");
  same(await selected(page), "Follow-ups", "ArrowRight from the last wraps to the first");
  await page.keyboard.press("ArrowLeft");
  same(await selected(page), "Change history", "ArrowLeft from the first wraps to the last");
  await page.keyboard.press("Home");
  same(await selected(page), "Follow-ups", "after Home");
  same(await visiblePanels(page), 1, "panels showing at the end");
  // Only the selected tab is in the Tab order; Tab moves into its panel.
  same(await page.locator('[role="tab"][tabindex="0"]').count(), 1, "tabs in the Tab order");
  await page.keyboard.press("Tab");
  same(await page.evaluate(() => document.activeElement?.textContent?.startsWith("More settings")), true, "Tab from the tab list reaches More settings");
  await page.keyboard.press("Tab");
  same(await page.evaluate(() => document.activeElement?.getAttribute("role")), "tabpanel", "and then the open panel");
});

await check("sections: Back and Forward return to the sections visited, including the first one", async (page) => {
  await open(page, "sales");
  await page.getByRole("tab", { name: /^Pricing & booking/ }).click();
  await page.getByRole("button", { name: "More settings" }).click();
  await page.getByRole("tab", { name: /^Permissions/ }).click();
  await isSelected(page, "Permissions", "after two clicks");
  await page.goBack();
  await isSelected(page, "Pricing & booking", "after one Back");
  await page.goBack();
  await isSelected(page, "Follow-ups", "after a second Back, the section the page opened on");
  same(await hash(page), "", "the address after the second Back");
  await page.goForward();
  await isSelected(page, "Pricing & booking", "after Forward");
});

await check("sections: an address with a section opens it, and a link to a section opens it", async (page) => {
  await open(page, "sales", "#timing");
  await isSelected(page, "Timing & limits", "opened from the address");
  await page.reload();
  await isSelected(page, "Timing & limits", "after a reload");
  await page.getByRole("tab", { name: "Follow-ups" }).click();
  // Each reminder's "Who's involved" has a Change link to #permissions.
  await openStep(page, /Reminder 1/);
  await page.getByRole("link", { name: "Change" }).first().click();
  await isSelected(page, "Permissions", "after the Change link");
  // An address that names no section, such as a link inside a panel, leaves the open section alone.
  await page.evaluate(() => (window.location.hash = "#not-a-section"));
  await page.waitForTimeout(200);
  same(await selected(page), "Permissions", "after an address that names no section");
});

await check("sections: an edit in one section is kept while looking at another", async (page) => {
  await open(page, "sales");
  await page.getByRole("tab", { name: /^Voice & answers/ }).click();
  const signature = page.getByRole("tabpanel").filter({ visible: true }).getByRole("textbox").first();
  await signature.fill("— The Alpha team");
  await page.getByRole("tab", { name: /^Pricing & booking/ }).click();
  await page.getByRole("tab", { name: /^Voice & answers/ }).click();
  same(await signature.inputValue(), "— The Alpha team", "the edit after switching back");
  truthy(await page.getByText("You have unsaved changes.").isVisible(), "the save bar should say there are unsaved changes");
});

// --- Workflow steps and saving --------------------------------------------------------------------------

await check("workflow: a step opens and closes from the keyboard and says so to a screen reader", async (page) => {
  await open(page, "sales");
  const step = page.getByRole("button", { name: /Reminder 1/ }).first();
  same(await step.getAttribute("aria-expanded"), "false", "every step is closed at first");
  await step.focus();
  await page.keyboard.press("Enter");
  same(await step.getAttribute("aria-expanded"), "true", "after Enter");
  const panel = page.locator(`[id="${await step.getAttribute("aria-controls")}"]`);
  truthy(await panel.isVisible(), "the step's details should show");
  truthy((await panel.innerText()).includes("nothing is sent from here"), "the open step should say its preview sends nothing");
  await page.keyboard.press("Space");
  same(await step.getAttribute("aria-expanded"), "false", "after Space");
});

await check("workflow map: Dispatch's cover sequence opens as a map of the same steps; Tab walks them in order, Enter opens one", async (page) => {
  await open(page, "dispatch", "#coverage");
  const list = page.getByRole("list", { name: "Cover sequence" });
  await list.waitFor();
  const steps = await list.locator(":scope > li").count();
  truthy(steps >= 7, `the list should show the cover steps, showed ${steps}`);
  same(await page.getByRole("radio", { name: "List" }).getAttribute("aria-checked"), "true", "the list is the default view");

  await page.getByRole("radio", { name: "Map" }).click();
  const map = page.getByRole("region", { name: "Cover sequence, as a map" });
  const nodes = map.locator(".react-flow__node");
  await nodes.first().waitFor();
  same(await nodes.count(), steps, "steps on the map, against steps in the list");
  same(await list.isVisible(), false, "the list steps aside while the map shows");
  truthy(await map.getByText("Declined or no answer").isVisible(), "the loop back to the next cleaner should be labelled");
  truthy((await map.locator(".react-flow__edge").count()) >= steps, "every way forward should be drawn");
  // The map fits the box it is in: no step starts outside it.
  const box = await map.boundingBox();
  for (const node of await nodes.all()) {
    const at = await node.boundingBox();
    truthy(at && at.x >= box.x - 1 && at.y >= box.y - 1 && at.x + at.width <= box.x + box.width + 1 && at.y + at.height <= box.y + box.height + 1, `"${await node.getAttribute("aria-label")}" should be inside the map`);
  }

  // Keyboard: the first step, Enter opens it beside the map, Tab moves to the next step in reading order.
  await nodes.first().focus();
  same(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")?.split(".")[0]), "Starts when: A confirmed cleaner drops out", "focus on the first step");
  await page.keyboard.press("Enter");
  const details = page.getByRole("button", { name: "Close this step" });
  const aside = page.getByRole("complementary", { name: "Selected step" });
  await details.waitFor();
  truthy((await aside.innerText()).includes("One cover request per lost place"), "the open step should say what is fixed and why");
  await nodes.first().focus();
  await tab(page);
  same(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")?.split(".")[0]), "Selestial does: Find who can take it", "Tab moves to the next step");
  await page.keyboard.press("Enter");
  truthy((await aside.innerText()).includes("Nobody left to ask: Comes to you"), "the open step should say where each outcome goes");
  // The open step sits beside the map and covers none of it.
  const beside = await aside.boundingBox();
  truthy(beside.x >= box.x + box.width || beside.y >= box.y + box.height, "the open step should not sit over the map");
  if (shots) await map.locator("xpath=..").screenshot({ path: path.join(shots, "workflow-map-dispatch-cover.png") });
  await details.click();
  truthy((await aside.innerText()).startsWith("Select a step"), "closing the step returns the hint");

  await page.getByRole("radio", { name: "List" }).click();
  await list.waitFor();
  same(await map.count(), 0, "the map is gone after going back to the list");
  same((await calls(page)).length, 0, "nothing is sent from the map");
});

await check(
  "workflow map: a phone gets the list only",
  async (page) => {
    await open(page, "dispatch", "#coverage");
    await page.getByRole("list", { name: "Cover sequence" }).waitFor();
    same(await page.getByRole("radio", { name: "Map" }).isVisible(), false, "the Map choice on a phone");
  },
  { viewport: { width: 390, height: 844 } },
);

await check("workflow preview: walk Dispatch's cover sequence one path at a time on the map; Back and Start over; nothing is sent", async (page) => {
  await open(page, "dispatch", "#coverage");
  await page.getByRole("list", { name: "Cover sequence" }).waitFor();
  await page.getByRole("radio", { name: "Preview" }).click();
  await page.getByText("Nothing is sent, saved or changed.").waitFor();
  const map = page.getByRole("region", { name: "Cover sequence, preview" });
  await map.locator(".react-flow__node").first().waitFor();
  const panel = page.getByRole("region", { name: "Preview step" });
  same(await map.locator('[data-walked="here"]').count(), 1, "one step is where the walk is");
  truthy((await panel.innerText()).includes("A confirmed cleaner drops out"), "the walk starts at the start");
  await panel.getByRole("button", { name: "Next: Find who can take it" }).click();
  await panel.getByRole("button", { name: /^Someone can take it/ }).click();
  for (let i = 0; i < 6 && !(await panel.getByRole("button", { name: /^Accepted/ }).isVisible()); i++) {
    if (await panel.getByRole("button", { name: /^You approve/ }).isVisible()) await panel.getByRole("button", { name: /^You approve/ }).click();
    else await panel.getByRole("button", { name: /^Next:/ }).click();
  }
  // A loop is offered as a way forward, labelled with its outcome.
  truthy(await panel.getByRole("button", { name: /^Declined or no answer/ }).isVisible(), "the loop back is a choice");
  await panel.getByRole("button", { name: /^Accepted/ }).click();
  for (let i = 0; i < 3 && (await panel.getByRole("button", { name: /^Next:/ }).isVisible()); i++) await panel.getByRole("button", { name: /^Next:/ }).click();
  await panel.getByText("The workflow ends here on this path.").waitFor();
  const walked = panel.getByRole("list", { name: "The path so far" });
  const stops = await walked.locator(":scope > li").count();
  truthy(stops >= 5, `the path should list every stop, listed ${stops}`);
  truthy((await walked.innerText()).includes("Accepted →"), "the path says which way it went");
  same(await map.locator('[data-walked="passed"]').count(), stops - 1, "the map marks every step passed");
  if (shots) await map.locator("xpath=../..").screenshot({ path: path.join(shots, "workflow-preview-dispatch-cover.png") });
  await panel.getByRole("button", { name: "Back" }).click();
  // The last stop folds away (LiveRow), then leaves.
  await walked.locator(":scope > li").nth(stops - 1).waitFor({ state: "detached" });
  same(await walked.locator(":scope > li").count(), stops - 1, "Back takes one step off the path");
  await page.getByRole("button", { name: "Start over" }).click();
  await walked.locator(":scope > li").nth(1).waitFor({ state: "detached" });
  same(await walked.locator(":scope > li").count(), 1, "Start over returns to the start");
  same(await page.getByRole("button", { name: "Start over" }).isDisabled(), true, "nothing to start over at the start");
  same((await calls(page)).length, 0, "nothing is sent from a preview");
});

await check(
  "workflow preview: a phone walks the same path without the map",
  async (page) => {
    await open(page, "dispatch", "#coverage");
    await page.getByRole("list", { name: "Cover sequence" }).waitFor();
    await page.getByRole("radio", { name: "Preview" }).click();
    const panel = page.getByRole("region", { name: "Preview step" });
    await panel.getByRole("button", { name: "Next: Find who can take it" }).click();
    await panel.getByRole("button", { name: /^Nobody left to ask/ }).click();
    same(await page.locator(".react-flow__node:visible").count(), 0, "no map on a phone");
    truthy(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the preview fits the phone");
    await panel.getByText("Comes to you", { exact: true }).first().waitFor();
    await page.waitForTimeout(400);
    if (shots) await panel.screenshot({ path: path.join(shots, "workflow-preview-phone.png") });
    same((await calls(page)).length, 0, "nothing is sent from a preview");
  },
  { viewport: { width: 390, height: 844 } },
);

await check("save: a changed wait shows what changes, and Save sends exactly the edited Playbook once", async (page) => {
  await open(page, "sales");
  same(await page.getByRole("button", { name: "Save the Playbook" }).count(), 0, "a Save button before any edit");
  await openStep(page, /Reminder 1/);
  const wait = page.getByRole("textbox", { name: /reminder 1: wait/ }).first();
  const before = await wait.inputValue();
  await wait.fill(String(Number(before) + 1));
  await wait.blur();
  truthy(await page.getByText("Review your changes").isVisible(), "the change review should show");
  same(await page.getByRole("button", { name: "Save the Playbook" }).isDisabled(), false, "Save after the edit");
  await page.getByRole("button", { name: "Save the Playbook" }).click();
  await page.getByText("Saved. Sales uses it from its next step.").waitFor();
  const sent = await calls(page);
  same(sent.length, 1, "calls sent");
  same(sent[0].name, "salesInquiries:savePlaybook", "the function called");
  const stored = answers["salesInquiries:playbook"].settings;
  same(sent[0].args.expectedRevision, stored.revision, "the revision the edit started from");
  // Exactly one wait changed: the first reminder of the first sequence, by one of the units it is shown in.
  const changed = Object.keys(stored.followUp).flatMap((key) => stored.followUp[key].flatMap((hours, at) => (sent[0].args.settings.followUp[key][at] === hours ? [] : [{ key, at, from: hours, to: sent[0].args.settings.followUp[key][at] }])));
  same(changed.length, 1, "waits changed");
  same(changed[0].at, 0, "the reminder changed");
  same(changed[0].to - changed[0].from, changed[0].from / Number(before), "the wait grew by one unit (hours per unit shown)");
  for (const key of ["voice", "eligibility", "discounts", "booking", "escalation"]) same(sent[0].args.settings[key] !== undefined, true, `${key} sent`);
  same(await page.getByRole("button", { name: "Save the Playbook" }).count(), 0, "a Save button after saving");
});

await check("save: a failed save says so, keeps the edits, and a second press sends one more call, not two", async (page) => {
  await open(page, "sales");
  await page.evaluate(() => (window.__failNext = "salesInquiries:savePlaybook"));
  await page.getByRole("button", { name: "Add a reminder" }).first().click();
  await page.getByRole("button", { name: "Save the Playbook" }).click();
  await page.getByText("Your edits are still here.").waitFor();
  truthy(await page.getByText("Not saved. Your changes are still here.").isVisible(), "the status line should say nothing was saved");
  same((await calls(page)).length, 1, "calls after the failure");
  // Two presses on Save itself, in one task, so both arrive before React paints the disabled button: the case the
  // double-submit guard is for. A real double-click can land its second press elsewhere once the page has repainted
  // (the save in this harness answers at once), which made this check depend on the runner's speed.
  await page.getByRole("button", { name: "Save the Playbook" }).evaluate((button) => {
    button.click();
    button.click();
  });
  await page.getByText("Saved. Sales uses it from its next step.").waitFor();
  same((await calls(page)).length, 2, "calls after a double-click on Save");
});

await check("save: Discard returns every field to what is saved, and sends nothing", async (page) => {
  await open(page, "sales");
  await page.getByRole("button", { name: "Add a reminder" }).first().click();
  const count = await page.getByRole("button", { name: /^Message: Reminder \d/ }).count();
  await page.getByRole("button", { name: "Discard changes" }).click();
  same(await page.getByRole("button", { name: /^Message: Reminder \d/ }).count(), count - 1, "reminders after Discard");
  same((await calls(page)).length, 0, "calls");
});

await check("save: a manager sees the Playbook and cannot save it", async (page) => {
  await page.goto(`${base}?screen=retention&role=manager`);
  await page.getByRole("tablist").waitFor();
  await page.getByRole("button", { name: "More settings" }).click();
  await page.getByRole("tab", { name: /^Change history/ }).click();
  truthy(await page.getByText("Only the Owner sees who changed the Playbook.").isVisible(), "a manager is told who sees the history");
});

// --- Dialogs ----------------------------------------------------------------------------------------------

await check("reason dialog: focus starts in the reason, an empty reason is refused, Tab stays inside, Escape goes back", async (page) => {
  await page.goto(`${base}?screen=reason`);
  const opener = page.getByRole("button", { name: "Skip a visit" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Why is this visit skipped?" });
  await dialog.waitFor();
  const reason = dialog.getByRole("textbox", { name: /Reason/ });
  truthy(await reason.evaluate((node) => node === document.activeElement), "focus should start in the reason field");
  await page.getByRole("button", { name: "Skip the visit" }).click();
  truthy(await dialog.getByText("Give a reason first.").isVisible(), "an empty reason should be refused in words");
  same(await reason.getAttribute("aria-invalid"), "true", "the field is marked invalid");
  truthy((await reason.getAttribute("aria-describedby"))?.length, "the field should point at its message");
  same(await page.getByTestId("result").innerText(), "Nothing yet", "nothing resolved yet");
  for (let i = 0; i < 8; i += 1) {
    await tab(page, i >= 4);
    truthy(await dialog.evaluate((node) => node.contains(document.activeElement)), `Tab ${i + 1} left the dialog`);
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  same(await page.getByTestId("result").innerText(), "Went back", "after Escape");
  truthy(await opener.evaluate((node) => node === document.activeElement), "focus should return to the button that opened it");
});

await check("reason dialog: each opening starts empty, and Enter sends the trimmed reason", async (page) => {
  await page.goto(`${base}?screen=reason`);
  await page.getByRole("button", { name: "Skip a visit" }).click();
  const reason = page.getByRole("textbox", { name: /Reason/ });
  await reason.fill("draft");
  await page.getByRole("button", { name: "Go back" }).click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Skip a visit" }).click();
  same(await reason.inputValue(), "", "the field on a second opening");
  await reason.fill("  Customer is away  ");
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  same(await page.getByTestId("result").innerText(), "Reason: Customer is away", "the reason sent");
});

await check("preview dialog: named and described, Tab stays inside, the close button and Escape both close it", async (page) => {
  await page.goto(`${base}?screen=modal`);
  const opener = page.getByRole("button", { name: "See what the customer sees" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "What the customer sees" });
  await dialog.waitFor();
  const described = await dialog.evaluate((node) => document.getElementById(node.getAttribute("aria-describedby") ?? "")?.textContent);
  same(described, "Access notes and office notes are not shown to the customer.", "the dialog's description");
  for (let i = 0; i < 6; i += 1) {
    await tab(page, i >= 3);
    truthy(await dialog.evaluate((node) => node.contains(document.activeElement)), `Tab ${i + 1} left the dialog`);
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  truthy(await opener.evaluate((node) => node === document.activeElement), "focus should return after Escape");
  await opener.click();
  await dialog.getByRole("button", { name: /close/i }).click();
  await dialog.waitFor({ state: "hidden" });
  truthy(await opener.evaluate((node) => node === document.activeElement), "focus should return after the close button");
});

// --- Paid on the provider's own page --------------------------------------------------------------------

/** The provider's pages, answered here so nothing leaves the machine. Returns the addresses the browser went to. */
async function providerPages(page) {
  const visits = [];
  await page.route(/^https:\/\/(checkout\.useautumn\.com|checkout\.stripe\.com)\//, (route) => {
    visits.push(route.request().url());
    return route.fulfill({ contentType: "text/html", body: "<title>Provider page</title>" });
  });
  return visits;
}
const cardCalls = async (page) => (await calls(page)).filter((call) => call.name.startsWith("billingCardUpdate")).length;
/** Billing's answer to Continue: the purchase now has a page. */
const opensPage = (page, url, state = "page_open", stage = "payment_needed") => page.evaluate(([url, state, stage]) => {
  window.__afterCall = { ...window.__afterCall, "billing:confirmIntent": (answers) => { const row = answers["billing:intent"]; answers["billing:intent"] = { ...row, stage, url, checkout: { ...row.checkout, state } }; } };
}, [url, state, stage]);

await check("hosted upgrade: the review shows the amounts and the $1.00 check apart, no card form, and Continue goes to the page once", async (page) => {
  const visits = await providerPages(page);
  await page.goto(`${base}?screen=hosted-review`);
  const dialog = page.getByRole("dialog", { name: "Review upgrade to Operate" });
  await dialog.waitFor();
  const text = await dialog.innerText();
  for (const words of ["$133.33", "Then each month, from Jan 3, 2027", "$349.00", "you won't have two", "isn't part of the amount due"]) truthy(text.includes(words), `the review says ${words}`);
  same(await dialog.getByRole("button", { name: /Pay|Confirm/ }).count(), 0, "buttons that read as a charge");
  same(await cardCalls(page), 0, "card forms opened");
  same(await dialog.locator("iframe").count(), 0, "embedded frames");
  await opensPage(page, "https://checkout.useautumn.com/c/co_example");
  const sent = page.waitForURL(/checkout\.useautumn\.com/);
  await dialog.getByRole("button", { name: "Continue to secure checkout" }).dblclick();
  await sent;
  same(visits.length, 1, "visits to the page");
  // Back: the review is there again. Nothing was sent and the browser doesn't bounce to the page.
  await page.goBack();
  await page.getByRole("dialog").waitFor();
  await page.waitForTimeout(300);
  same(visits.length, 1, "visits after Back");
});

await check("hosted upgrade: a double click asks billing once, with the total that was shown", async (page) => {
  await page.goto(`${base}?screen=hosted-review`);
  await page.evaluate(() => (window.__holdNext = "billing:confirmIntent"));
  await page.getByRole("button", { name: "Continue to secure checkout" }).dblclick();
  await settles(async () => (await calls(page)).filter((call) => call.name === "billing:confirmIntent").map((call) => call.args.expectedTotalCents), [13333], "what Continue sends");
});

await check("free trial with no card: one Stripe page is promised, and coming back says the trial is starting, never a payment", async (page) => {
  const visits = await providerPages(page);
  await page.goto(`${base}?screen=hosted-review-trial`);
  const dialog = page.getByRole("dialog", { name: "Review Operate" });
  await dialog.waitFor();
  const text = await dialog.innerText();
  for (const words of ["$0.00", "First charge", "$1.00", "your free trial starts and you come back here"]) truthy(text.includes(words), `the review says ${words}`);
  same(/confirm the plan on a secure page/.test(text), false, "a second page promised");
  await opensPage(page, "https://checkout.stripe.com/c/setup/cs_test_example", "card_needed", "card_needed");
  const sent = page.waitForURL(/checkout\.stripe\.com/);
  await dialog.getByRole("button", { name: "Continue to Stripe" }).click();
  await sent;
  same(visits.length, 1, "visits to Stripe");
  await page.goto(`${base}?screen=hosted-back-trial-starting&billing=returned&purchase=intent0upgrade`);
  await page.getByText("Starting your Operate trial").waitFor();
  same(await page.getByText(/pay again|Checking your payment/).count(), 0, "payment words for a free trial");
});

await check("hosted checkout already open: a refresh shows how to resume it and never leaves by itself", async (page) => {
  const visits = await providerPages(page);
  await page.goto(`${base}?screen=hosted-page-open`);
  const link = page.getByRole("dialog").getByRole("button", { name: "Continue to secure checkout" }).or(page.getByRole("link", { name: "Continue to secure checkout" }));
  await link.waitFor();
  await page.reload();
  await link.waitFor();
  await page.waitForTimeout(300);
  same(visits.length, 0, "visits without a click");
  same((await calls(page)).filter((call) => call.name === "billing:confirmIntent").length, 0, "purchases sent");
  await link.click();
  await page.waitForURL(/checkout\.useautumn\.com/);
  same(visits.length, 1, "visits after the click");
});

await check("hosted return: nothing claims a payment until billing does, and a phone can resume or start over", async (page) => {
  await providerPages(page);
  await page.goto(`${base}?screen=hosted-back-open&billing=returned&purchase=intent0upgrade`);
  await page.getByText("We don't see a payment yet").waitFor();
  same(await page.getByText(/You're on Operate|Payment confirmed/).count(), 0, "success words before evidence");
  same(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no sideways scrolling");
  await page.getByRole("button", { name: "Start over" }).click();
  await settles(async () => (await calls(page)).filter((call) => call.name === "billingHosted:startOver").length, 1, "start over sent");
  await page.goto(`${base}?screen=hosted-back-paid&billing=returned&purchase=intent0upgrade`);
  await page.getByText("Payment received, updating your plan").waitFor();
  await page.goto(`${base}?screen=hosted-back-done&billing=returned&purchase=intent0upgrade`);
  await page.getByText("You're on Operate").waitFor();
}, { viewport: { width: 320, height: 640 }, reducedMotion: "reduce" });

await check("hosted credits: a pack is chosen, no card is asked for, and Continue sends the total", async (page) => {
  await page.goto(`${base}?screen=hosted-credits`);
  const dialog = page.getByRole("dialog", { name: "Buy AI credits" });
  await dialog.waitFor();
  same(await dialog.getByRole("region", { name: "Payment method" }).count(), 0, "payment method rows");
  await dialog.getByRole("button", { name: "Continue to secure checkout" }).click();
  await settles(async () => (await calls(page)).filter((call) => call.name === "billing:confirmIntent").map((call) => call.args.expectedTotalCents), [5000], "what Continue sends");
  same(await cardCalls(page), 0, "card forms opened");
});

await check("smaller plan: its card starts a move at renewal, the review says nothing is charged and what changes, and only the button sends it", async (page) => {
  await page.goto(`${base}?screen=plan-moves`);
  await page.evaluate(() => (window.__afterCall = { "billing:startPlanChange": () => "intent_downgrade" }));
  same(await page.getByRole("button", { name: /^Upgrade to|^Choose/ }).count(), 0, "purchase buttons on smaller plans");
  await page.getByRole("button", { name: "Move to Launch at renewal" }).click();
  await settles(async () => (await calls(page)).filter((call) => call.name === "billing:startPlanChange").map((call) => call.args.plan), ["essentials"], "the plan asked for");
  const dialog = page.getByRole("dialog", { name: "Move to Launch" });
  await dialog.waitFor();
  await settles(() => dialog.evaluate((node) => { const { top } = node.getBoundingClientRect(); return top >= 0 && top < innerHeight / 2; }), true, "the review is on screen");
  const text = await dialog.innerText();
  for (const words of ["You keep Operate until Jan 3, 2027", "$0.00", "$149.00", "What changes on Launch"]) truthy(text.includes(words), `the review says ${words}`);
  truthy(!/card|hold/i.test(text), "a move down says nothing about a card check");
  same((await calls(page)).filter((call) => call.name === "billing:confirmIntent").length, 0, "sent before the button");
  await dialog.getByRole("button", { name: "Move to Launch on Jan 3, 2027" }).click();
  await settles(async () => (await calls(page)).filter((call) => call.name === "billing:confirmIntent").map((call) => call.args.expectedTotalCents), [0], "what the button sends");
}, { viewport: { width: 320, height: 900 } });

// --- Buy AI credits ------------------------------------------------------------------------------------

await check("credit checkout: named, Tab stays inside, a new card becomes the default only after agreeing, Pay sends what was shown", async (page) => {
  await page.goto(`${base}?screen=credit-checkout`);
  const dialog = page.getByRole("dialog", { name: "Buy AI credits" });
  await dialog.waitFor();
  const described = await dialog.evaluate((node) => document.getElementById(node.getAttribute("aria-describedby") ?? "")?.textContent);
  same(described, "Alpha Cleaning · One-time purchase", "the dialog's description");
  for (let i = 0; i < 8; i += 1) {
    await tab(page, i >= 4);
    truthy(await dialog.evaluate((node) => node.contains(document.activeElement)), `Tab ${i + 1} left the dialog`);
  }
  // Exactly what billing charges, and the pack chosen.
  truthy(await dialog.getByText("Visa •••• 4242").isVisible(), "the method on file is shown");
  same(await dialog.getByRole("button", { pressed: true }).innerText(), "1,000 credits\n$50.00", "the selected pack");
  // Change asks first: nothing is opened or saved until the Owner agrees the card becomes the default.
  await dialog.getByRole("button", { name: /Change payment method/ }).click();
  truthy(await dialog.getByText(/becomes the default for renewals, messaging funds, texting fees, automatic reloads and future purchases/).isVisible(), "the consequence is said first");
  same((await calls(page)).filter((call) => call.name.startsWith("billingCardUpdate")).length, 0, "card calls before agreeing");
  await dialog.getByRole("button", { name: "Keep Visa •••• 4242" }).click();
  same((await calls(page)).filter((call) => call.name.startsWith("billingCardUpdate")).length, 0, "card calls after keeping the card");
  await dialog.getByRole("button", { name: /Change payment method/ }).click();
  await dialog.getByRole("button", { name: "Make a new card my default" }).click();
  await settles(async () => (await calls(page)).filter((call) => call.name === "billingCardUpdate:start").length, 1, "the card form opens once agreed");
  // Pay sends the total and method that were on screen, so a change since is refused with nothing charged.
  await dialog.getByRole("button", { name: "Pay $50.00" }).click();
  await settles(async () => (await calls(page)).filter((call) => call.name === "billing:confirmIntent").map((call) => [call.args.expectedTotalCents, call.args.expectedMethod]), [[5000, "visa:4242"]], "what Pay sends");
  await page.keyboard.press("Escape");
  await settles(() => page.evaluate(() => document.body.getAttribute("data-closed")), "1", "Escape closes the checkout");
});

await check("credit checkout: a phone gets the whole screen without sideways scrolling, and a pack is chosen by keyboard", async (page) => {
  await page.goto(`${base}?screen=credit-checkout`);
  const dialog = page.getByRole("dialog", { name: "Buy AI credits" });
  await dialog.waitFor();
  const box = await dialog.boundingBox();
  same([Math.round(box.width), Math.round(box.height)], [320, 640], "the sheet's size");
  same(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no sideways scrolling");
  await dialog.getByRole("button", { name: /480 credits/ }).focus();
  await page.keyboard.press("Enter");
  await settles(async () => (await calls(page)).filter((call) => call.name === "billing:switchTopUp").map((call) => call.args.credits), [480], "the pack switch sent");
}, { viewport: { width: 320, height: 640 }, reducedMotion: "reduce" });

await check("credit checkout with no card: Stripe's form is announced, saved as the default in words, and Continue asks for it once; a card can be saved first instead", async (page) => {
  await page.goto(`${base}?screen=credit-checkout-form`);
  const dialog = page.getByRole("dialog", { name: "Buy AI credits" });
  await dialog.waitFor();
  const method = dialog.getByRole("region", { name: "Payment method" });
  truthy((await method.innerText()).includes("Stripe’s secure payment form"), "where the card is entered is said");
  truthy((await method.innerText()).includes("saved as your default for renewals, messaging funds, texting fees, automatic reloads and future purchases"), "that it becomes the default is said");
  // Nothing is asked of billing until the Owner continues: no session, no card form.
  same((await calls(page)).filter((call) => call.name === "billing:confirmIntent" || call.name.startsWith("billingCardUpdate")).length, 0, "calls before Continue");
  await dialog.getByRole("button", { name: "Continue to payment" }).click();
  await settles(async () => (await calls(page)).filter((call) => call.name === "billing:confirmIntent").map((call) => [call.args.expectedTotalCents, call.args.expectedMethod, call.args.payInForm]), [[5000, "none", true]], "what Continue sends");
  // "Save a card first" keeps Selestial's card form (Stripe's Payment Element), which opens on its own with no card.
  await dialog.getByRole("button", { name: "Save a card first instead" }).click();
  await settles(async () => (await calls(page)).filter((call) => call.name === "billingCardUpdate:start").length, 1, "the card form opens");
  truthy(await dialog.getByRole("button", { name: "Pay $50.00" }).isDisabled(), "Pay waits for the card");
});

// --- Forms: retries, money, choices, stored numbers ---------------------------------------------------

await check("calendar task: an empty task sends nothing; a retry after a failure reuses its key; the next task gets a new one", async (page) => {
  await page.goto(`${base}?screen=task`);
  await page.getByRole("button", { name: "Add the task" }).click();
  same((await calls(page)).length, 0, "calls for an empty task");
  const fill = async () => {
    await page.getByRole("textbox", { name: /What it is/ }).fill("Restock vacuum bags");
    await page.getByRole("textbox", { name: /Next step/ }).fill("Order from the supplier");
  };
  await fill();
  await page.evaluate(() => (window.__failNext = "tasks:create"));
  await page.getByRole("button", { name: "Add the task" }).click();
  await page.getByText("We couldn't confirm the result. Check the latest activity before trying again.").waitFor();
  same(await page.getByTestId("added").innerText(), "0 added", "after the failure");
  await page.getByRole("button", { name: "Add the task" }).click();
  await settles(() => page.getByTestId("added").innerText(), "1 added", "after the retry");
  await fill();
  await page.getByRole("button", { name: "Add the task" }).click();
  await settles(() => page.getByTestId("added").innerText(), "2 added", "after the next task");
  const sent = await calls(page);
  same(sent.map((call) => call.name), ["tasks:create", "tasks:create", "tasks:create"], "calls");
  same(sent[1].args.clientKey, sent[0].args.clientKey, "the retry's key");
  truthy(sent[2].args.clientKey !== sent[0].args.clientKey, "the next task should get a new key");
  // 17:00 on 8 December 2026 in Chicago (UTC−6).
  same(sent[0].args.dueAt, Date.UTC(2026, 11, 8, 23, 0), "when it is due");
  same(sent[0].args.completionCondition, "Restock vacuum bags", "done when, left empty, is the title");
});

await check("record a payment: focus starts in the amount and returns to the button; too much is refused in words; a retry sends the same key", async (page) => {
  await page.goto(`${base}?screen=payment`);
  const opener = page.getByRole("button", { name: "Record a payment" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Record a payment" });
  await dialog.waitFor();
  const amount = dialog.getByRole("textbox", { name: /Amount received/ });
  truthy(await amount.evaluate((node) => node === document.activeElement), "focus should start in the amount");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  truthy(await opener.evaluate((node) => node === document.activeElement), "focus should return to the button after Escape");
  await opener.click();
  await amount.fill("200");
  truthy(await dialog.getByText("That's more than the $180.00 owed.").isVisible(), "an amount over what is owed should be refused in words");
  same(await amount.getAttribute("aria-invalid"), "true", "the amount is marked invalid");
  // The invoice of an online booking left at its payment: what the amount does to the booking is said before it is recorded.
  await amount.fill("40");
  truthy(await dialog.getByText("It is booked once $90.00 is recorded. With less, it waits for the rest.").isVisible(), "too little should say the booking waits");
  await amount.fill("120.50");
  truthy(await dialog.getByText("This books their visit on Mar 2, 9:00 AM, and sends them the confirmation.").isVisible(), "enough should say the visit is booked");
  const record = dialog.getByRole("button", { name: "Record $120.50" });
  same(await record.isDisabled(), true, "Record before confirming the money arrived");
  await dialog.getByRole("checkbox").click();
  same(await record.isDisabled(), false, "Record after confirming");
  await page.evaluate(() => (window.__failNext = "finance:recordPayment"));
  await record.click();
  await dialog.getByText("We couldn't confirm the result. Check the latest activity before trying again.").waitFor();
  await record.click();
  await dialog.waitFor({ state: "hidden" });
  const sent = await calls(page);
  same(sent.length, 2, "calls");
  same(sent[1].args.clientKey, sent[0].args.clientKey, "the retry's key");
  same([sent[1].args.amountCents, sent[1].args.method, sent[1].args.confirmedReceived], [12050, "check", true], "what was recorded");
  truthy(await opener.evaluate((node) => node === document.activeElement), "focus should return to the button after recording");
});

await check("refund: what the customer owes afterwards moves with the arrow keys, and the refund sends that choice", async (page) => {
  await page.goto(`${base}?screen=refund`);
  await page.getByRole("button", { name: "Refund" }).click();
  const dialog = page.getByRole("dialog", { name: "Refund a payment" });
  await dialog.waitFor();
  const credit = dialog.getByRole("radio", { name: /They no longer owe it/ });
  const owe = dialog.getByRole("radio", { name: /They still owe it/ });
  same(await credit.isChecked(), true, "the first choice at first");
  truthy(await dialog.getByRole("radiogroup", { name: "What the customer owes afterwards" }).isVisible(), "the choices should be named by their field");
  await credit.focus();
  await page.keyboard.press("ArrowDown");
  same(await owe.isChecked(), true, "after ArrowDown");
  truthy(await owe.evaluate((node) => node === document.activeElement || node.contains(document.activeElement)), "focus should follow the choice");
  truthy(await dialog.getByText("It usually reaches them in 5 to 10 business days.").isVisible(), "what happens should be listed before confirming");
  const refund = dialog.getByRole("button", { name: "Refund $180.00" });
  same(await refund.isDisabled(), true, "Refund before a reason");
  await dialog.getByRole("textbox", { name: /Reason/ }).fill("Oven wasn't cleaned");
  await refund.click();
  await dialog.waitFor({ state: "hidden" });
  const sent = await calls(page);
  same(sent.length, 1, "calls");
  same([sent[0].name, sent[0].args.amountCents, sent[0].args.alsoCredit, sent[0].args.reason, sent[0].args.bindsTo], ["finance:requestRefund", 18000, false, "Oven wasn't cleaned", "preview-1"], "what the refund sent");
});

await check("fields: a stored number clears to nothing, a deposit keeps cents, a phone number is tidied, a folded part opens from the keyboard", async (page) => {
  await page.goto(`${base}?screen=fields`);
  const minutes = page.getByRole("textbox", { name: "Hold a slot for" });
  await minutes.fill("");
  same(await page.getByTestId("minutes").innerText(), "null", "a cleared number is kept as nothing, not 0");
  await minutes.fill("45");
  same(await page.getByTestId("minutes").innerText(), "45", "the number typed");
  await minutes.blur();
  same(await minutes.inputValue(), "45", "the field after leaving it");
  const deposit = page.getByRole("textbox", { name: "Deposit" });
  await deposit.fill("12.5");
  same(await page.getByTestId("cents").innerText(), "1250", "the deposit in cents");
  await deposit.blur();
  same(await deposit.inputValue(), "12.50", "the deposit shown after leaving it");
  await deposit.fill("");
  same(await page.getByTestId("cents").innerText(), "null", "a cleared deposit");
  const phone = page.getByRole("textbox", { name: "Mobile" });
  await phone.fill("512.555.0100");
  await phone.blur();
  same(await page.getByTestId("phone").innerText(), "(512) 555-0100", "the phone number after leaving it");
  const fold = page.locator("summary", { hasText: "Time slots and holds" });
  truthy(await page.getByText("30-minute slots · held 15 minutes").isVisible(), "a folded part should say what it holds");
  same(await page.getByText("Slot length and hold time.").isVisible(), false, "folded at first");
  await fold.focus();
  await page.keyboard.press("Enter");
  truthy(await page.getByText("Slot length and hold time.").isVisible(), "open after Enter");
});

// --- Phone and reduced motion ---------------------------------------------------------------------------

// --- All workflows -------------------------------------------------------------------------------------

await check("workflows: each workflow says where it stands; Take over sends the visit's own control once and the row then offers Hand back", async (page) => {
  await page.addInitScript(() => {
    window.__afterCall = {
      "dispatch:takeOver": (answers) => {
        const next = structuredClone(answers["workflowsActivity:overview"]);
        next.workflows[0].running[0] = { ...next.workflows[0].running[0], withPerson: true, next: "You have this visit. Dispatch asks nobody until you hand it back." };
        answers["workflowsActivity:overview"] = next;
      },
    };
  });
  await page.goto(`${base}?screen=workflows&company=new&view=runs`);
  await page.getByRole("heading", { name: "Workflows", exact: true }).waitFor();
  await page.getByRole("tab", { name: /My workflows/ }).or(page.getByRole("button", { name: /My workflows/ })).first().click();
  const row = (name) => page.getByRole("table", { name: "Workflows" }).getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });
  truthy(await row("Callout cover").getByText("Live").isVisible(), "Dispatch's state");
  truthy(await row("Quote follow-up").getByText("Paused").isVisible(), "Sales' paused state");
  truthy(await row("Application reminders").getByText("Draft").isVisible(), "Recruiter's draft");
  same(await page.getByRole("link", { name: "Callout cover", exact: true }).getAttribute("href"), overview.workflows[0].href, "the link to the Playbook");
  await page.getByRole("tab", { name: /Run history/ }).or(page.getByRole("button", { name: /Run history/ })).first().click();
  const cover = page.getByRole("list", { name: "Running under “Callout cover”" });
  await cover.getByRole("button", { name: "Take over" }).click();
  await cover.getByRole("button", { name: "Hand back to Dispatch" }).waitFor();
  same(await calls(page), [{ name: "dispatch:takeOver", args: { companyId: "c", jobId: "job-1" } }], "calls after Take over");
  truthy(await cover.getByText("With you").isVisible(), "the row says it is with you");
  // A failed cancel says so on its own row.
  await page.evaluate(() => (window.__failNext = "salesFollowUps:cancel"));
  await page.getByRole("button", { name: "Cancel this reminder" }).click();
  await page.getByRole("list", { name: "Running under “Quote follow-up”" }).getByRole("alert").waitFor();
  same((await calls(page)).length, 2, "calls after the failed cancel");
  if (shots) await page.screenshot({ path: path.join(shots, "studio-built-in.png"), fullPage: true });
});

await check("workflows: a quote reminder's words are changed and saved once with Sales' own control, and Skip sends Sales' skip once", async (page) => {
  await page.goto(`${base}?screen=workflows&company=new&view=runs`);
  await page.getByRole("heading", { name: "Workflows", exact: true }).waitFor();
  await page.getByRole("tab", { name: /Run history/ }).or(page.getByRole("button", { name: /Run history/ })).first().click();
  const quote = page.getByRole("list", { name: "Running under “Quote follow-up”" });
  await quote.getByRole("button", { name: "Edit the message" }).click();
  const words = quote.getByRole("group", { name: "Change this reminder's words" });
  same(await words.getByLabel("Message").inputValue(), "Hi {first_name}! Checking in on your {service} quote ({price}). It's open until {valid_until}: {link}", "starts from the workflow's words");
  same(await words.getByRole("button", { name: "Use the workflow's words" }).count(), 0, "no reset before an edit");
  await words.getByLabel("Message").fill("Hi {first_name}, I held Tuesday for you: {link}");
  await words.getByRole("button", { name: "Save these words" }).click();
  await words.waitFor({ state: "detached" });
  same(await calls(page), [{ name: "salesFollowUps:editWording", args: { companyId: "c", followUpId: "fu-1", subject: "Your quote from {company}", body: "Hi {first_name}, I held Tuesday for you: {link}" } }], "calls after saving");
  // A refused edit keeps the editor open with the reason.
  await quote.getByRole("button", { name: "Edit the message" }).click();
  await page.evaluate(() => (window.__failNext = "salesFollowUps:editWording"));
  await quote.getByRole("button", { name: "Save these words" }).click();
  await quote.getByRole("group", { name: "Change this reminder's words" }).getByRole("alert").waitFor();
  await quote.getByRole("button", { name: "Close" }).click();
  await quote.getByRole("button", { name: "Skip this reminder" }).click();
  await page.waitForFunction(() => (window.__calls ?? []).some((call) => call.name === "salesFollowUps:skip"));
  same((await calls(page)).filter((call) => call.name === "salesFollowUps:skip"), [{ name: "salesFollowUps:skip", args: { companyId: "c", followUpId: "fu-1" } }], "one skip");
});

await check("workflows: an applicant's reminder is edited with Recruiter's own control and skipped by its number", async (page) => {
  await page.goto(`${base}?screen=workflows&company=new&view=runs&answers=applicant-running`);
  await page.getByRole("heading", { name: "Workflows", exact: true }).waitFor();
  await page.getByRole("tab", { name: /Run history/ }).or(page.getByRole("button", { name: /Run history/ })).first().click();
  const list = page.getByRole("list", { name: "Running under “Application reminders”" });
  await list.getByRole("button", { name: "Edit reminder 1" }).click();
  const words = list.getByRole("group", { name: "Change this reminder's words" });
  await words.getByLabel("Subject").fill("Your House Cleaner application");
  await words.getByRole("button", { name: "Save these words" }).click();
  await words.waitFor({ state: "detached" });
  await list.getByRole("button", { name: "Skip reminder 1" }).click();
  await page.waitForFunction(() => (window.__calls ?? []).length >= 2);
  same(await calls(page), [
    { name: "recruiterFindings:saveDraft", args: { companyId: "c", findingId: "finding-1", subject: "Your House Cleaner application", body: "Hi Maria,\n\nYour application is waiting:\n{link}" } },
    { name: "applications:skipReminder", args: { companyId: "c", applicationId: "app-1", attempt: 1 } },
  ], "calls");
  if (shots) await page.screenshot({ path: path.join(shots, "all-workflows-applicant.png"), fullPage: true });
});

await check("workflows: unsaved words for one applicant reminder never move to the next, and blank words can't be saved", async (page) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}?screen=workflows&company=new&view=runs&answers=applicant-running`);
  await page.getByRole("heading", { name: "Workflows", exact: true }).waitFor();
  await page.getByRole("tab", { name: /Run history/ }).or(page.getByRole("button", { name: /Run history/ })).first().click();
  const list = page.getByRole("list", { name: "Running under “Application reminders”" });
  await list.getByRole("button", { name: "Edit reminder 1" }).click();
  const words = list.getByRole("group", { name: "Change this reminder's words" });
  const save = words.getByRole("button", { name: "Save these words" });
  await words.getByLabel("Message").fill("  ");
  same(await save.isDisabled(), true, "a blank message can't be saved");
  await words.getByLabel("Message").fill("Only meant for reminder 1: {link}");
  same(await save.isDisabled(), false, "words can be saved");
  if (shots) await page.screenshot({ path: path.join(shots, "all-workflows-applicant-edit-phone.png"), fullPage: true });
  // Reminder 1 goes while the editor is open: Recruiter prepares reminder 2 in its place.
  await page.evaluate(() => {
    const old = window.__answers["workflowsActivity:overview"];
    const next = (one) => ({ ...one, reminder: { ...one.reminder, findingId: "finding-2", attempt: 2, canSkip: false, body: "Hi Maria, reminder 2: {link}" } });
    window.__answers["workflowsActivity:overview"] = { ...old, workflows: old.workflows.map((row) => (row.name === "application_reminders" ? { ...row, running: row.running.map(next) } : row)) };
    window.__notify();
  });
  await list.getByRole("button", { name: "Edit reminder 2" }).waitFor();
  same(await words.getByLabel("Message").inputValue(), "Hi Maria, reminder 2: {link}", "the editor shows reminder 2's own words");
  same(await calls(page), [], "nothing was saved");
});

await check("workflows: a phone gets every row without sideways scrolling", async (page) => {
  await page.goto(`${base}?screen=workflows&company=new&view=runs`);
  await page.getByRole("heading", { name: "Workflows", exact: true }).waitFor();
  same(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "fits the phone's width");
  truthy(await page.getByRole("button", { name: "Cancel this reminder" }).isVisible(), "the reminder's control on a phone");
  if (shots) await page.screenshot({ path: path.join(shots, "studio-built-in-phone.png"), fullPage: true });
}, { viewport: { width: 375, height: 812 } });

await check("workflows: Office is told who sees it, and nothing is asked of the server", async (page) => {
  await page.goto(`${base}?screen=workflows&company=new&role=office`);
  await page.getByText("You don’t have access to Workflows. Your Owner decides who does, in Settings, Team.").waitFor();
  same(await page.evaluate(() => window.__unanswered ?? []), [], "queries asked");
});

// --- The workflow builder's canvas ----------------------------------------------------------------------

/** The step on the canvas with this title. */
const onCanvas = (page, title) => page.getByTestId("builder-canvas").locator(".react-flow__node").filter({ has: page.getByText(title, { exact: true }) });

/** Where a locator is once it has stopped moving: the canvas fits the workflow to the view a few frames after the steps
 * first paint, and a step's box read before that can sit below the canvas (CI on main, December 18, 2026). */
async function settledBox(locator) {
  let last = await locator.boundingBox();
  for (let i = 0; i < 40; i++) {
    await locator.page().waitForTimeout(50);
    const now = await locator.boundingBox();
    if (now && last && ["x", "y", "width", "height"].every((k) => Math.abs(now[k] - last[k]) < 0.5)) return now;
    last = now;
  }
  throw new Error("the step kept moving on the canvas");
}

/** Drags a palette item onto the canvas, just under a step (or into open space with `at`). */
async function dropUnder(page, item, under) {
  const canvas = page.getByTestId("builder-canvas");
  // Both ends of the drag on screen before it starts, as a person needs: the page can't scroll in the middle of one.
  await canvas.evaluate((node) => node.scrollIntoView({ block: "center" }));
  const target = await settledBox(onCanvas(page, under));
  const box = await canvas.boundingBox();
  if (target.y + target.height + 24 > box.y + box.height) throw new Error(`“${under}” ends too low on the canvas to drop under it`);
  await page.getByRole("button", { name: `Add ${item}` }).dragTo(canvas, { targetPosition: { x: target.x - box.x + target.width / 2, y: target.y - box.y + target.height + 24 } });
}

await check("builder canvas: a Wait and a reminder dragged under the last reminder become a third reminder, and the draft sends it", async (page) => {
  await page.addInitScript(() => {
    window.__afterCall = { "workflowsSales:saveDraft": () => ({ version: 1 }) };
  });
  await open(page, "sales", "#workflows");
  const panel = page.locator('[role="tabpanel"]:not([hidden])');
  await onCanvas(page, "Send reminder 2").waitFor();
  await dropUnder(page, "Wait", "Send reminder 2");
  await onCanvas(page, "Wait before reminder 3").waitFor();
  // A wait with nothing after it but the ending is something Sales can't run, and the builder says so.
  const problems = panel.getByRole("list", { name: "What the agent can’t run yet" });
  truthy(await problems.getByText("A Wait has to be followed by a reminder. Sales only waits before sending one.").isVisible(), "a lone wait is refused in words");
  same(await panel.getByRole("button", { name: "Start a draft" }).isDisabled(), true, "a drawing Sales can't run can't be saved");
  await dropUnder(page, "Send a quote reminder", "Wait before reminder 3");
  await onCanvas(page, "Send reminder 3").waitFor();
  same(await problems.count(), 0, "nothing is left that Sales can't run");
  // The new wait is selected beside the canvas, where its time is set.
  await onCanvas(page, "Wait before reminder 3").click();
  const selected = page.getByRole("complementary", { name: "Selected step" });
  await selected.getByRole("textbox", { name: "Wait before reminder 3" }).fill("4");
  await panel.getByRole("button", { name: "Start a draft" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["workflowsSales:saveDraft"], "calls after saving");
  const sent = (await calls(page))[0].args.settings.steps;
  same(sent.length, 3, "reminders in the draft");
  same(sent[2], { wait: 4, unit: "days" }, "the third reminder's wait");
  if (shots) await page.getByRole("region", { name: "Quote follow-up builder" }).screenshot({ path: path.join(shots, "builder-canvas-sales.png") });
});

await check("builder canvas: Add puts a step where it usually goes, Delete takes a selected step off, and Always here steps stay", async (page) => {
  await open(page, "dispatch", "#workflows");
  const panel = page.locator('[role="tabpanel"]:not([hidden])');
  await onCanvas(page, "Offer the visit to cleaners").waitFor();
  same(await onCanvas(page, "Care drafts a customer update").count(), 0, "Care's update before it is added");
  // Choosing a palette item adds it without dragging: Care's update goes on the "Someone accepts" way.
  await page.getByRole("button", { name: "Add Care drafts a customer update" }).click();
  await onCanvas(page, "Care drafts a customer update").waitFor();
  same(await panel.getByRole("list", { name: "What the agent can’t run yet" }).count(), 0, "Care's update where it belongs");
  truthy(await panel.getByText(/You have unsaved edits/).isVisible(), "adding Care's update is an edit");
  same(await page.getByRole("button", { name: "Add Care drafts a customer update" }).getAttribute("aria-disabled"), "true", "a second Care update");
  // Selected and deleted from the keyboard, it comes off and the offer joins straight to Covered again.
  await onCanvas(page, "Care drafts a customer update").click();
  await page.keyboard.press("Delete");
  await settles(() => onCanvas(page, "Care drafts a customer update").count(), 0, "Care's update after Delete");
  same(await panel.getByText(/You have unsaved edits/).count(), 0, "back to what is live");
  // The offer is always here: Delete leaves it.
  await onCanvas(page, "Offer the visit to cleaners").click();
  await page.keyboard.press("Delete");
  await page.waitForTimeout(200);
  same(await onCanvas(page, "Offer the visit to cleaners").count(), 1, "the offer after Delete");
});

await check("builder canvas: a phone gets the Outline, with every step's settings and no sideways scrolling", async (page) => {
  await open(page, "sales", "#workflows");
  const panel = page.locator('[role="tabpanel"]:not([hidden])');
  await panel.getByRole("list", { name: "The builder’s steps" }).waitFor();
  // The canvas may still load inside its hidden column (the column is display: none below @3xl), so what is checked is
  // that none is shown, not that none was mounted: counting nodes raced the lazily loaded canvas.
  await page.waitForTimeout(300);
  same(await page.getByTestId("builder-canvas").filter({ visible: true }).count(), 0, "no canvas on a phone");
  truthy(await panel.getByRole("textbox", { name: "Wait before reminder 1" }).isVisible(), "a wait's time in the Outline");
  truthy(await page.getByRole("button", { name: "Add Wait" }).isVisible(), "the palette on a phone");
  same(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "fits the phone's width");
}, { viewport: { width: 375, height: 812 } });

// --- Selestial Workflows: Dispatch's callout cover ------------------------------------------------------

await check("dispatch Workflows: an edit marks the steps it changes, the draft is sent once, the test runs on the saved draft, and Publish waits for the switch", async (page) => {
  await page.addInitScript(() => {
    const draftOf = (view, settings, version) => ({
      ...view,
      draft: { settings, version, origin: "edit", restoredFrom: null, updatedAt: Date.UTC(2026, 11, 12, 15), updatedBy: "Owner A", stale: false, fingerprint: "draft", changes: [{ field: "offerMinutes", label: "Time each cleaner has to answer", before: "20 minutes", after: `${settings.offerMinutes} minutes`, steps: ["offer"] }] },
    });
    window.__afterCall = {
      "workflows:saveDraft": (answers, args) => {
        answers["workflows:callout"] = draftOf(answers["workflows:callout"], args.settings, (answers["workflows:callout"].draft?.version ?? 0) + 1);
        return { version: answers["workflows:callout"].draft.version };
      },
      "workflows:testRun": () => ({
        runId: "run-1",
        passed: true,
        fingerprint: "draft",
        runs: [
          {
            scenario: "oak_street",
            title: "Oak Street: Jo cancels the afternoon before",
            trace: [
              { at: Date.UTC(2027, 2, 3, 22), step: "offer", title: "Offered to Priya", message: { to: "Priya", channel: "sms", body: "Oak Street Cleaning: can you take a visit Thu 9:00 AM? Answer by 4:05 PM: [secure link]", segments: 1 }, tone: "neutral" },
              { at: Date.UTC(2027, 2, 3, 22, 8), step: "covered", title: "Mia accepted", tone: "good" },
            ],
            outcome: { kind: "covered", words: "Mia covers it, three minutes after her offer." },
            broken: [],
            passed: true,
            texts: 3,
            segments: 3,
            costCents: 3,
          },
        ],
      }),
    };
  });
  await open(page, "dispatch", "#workflows");
  const panel = page.locator('[role="tabpanel"]:not([hidden])');
  await panel.getByText("Not switched on yet").waitFor();
  // The Outline: the builder's steps as a list, each with its own settings.
  await panel.getByRole("radio", { name: "Outline" }).click();
  const list = panel.getByRole("list", { name: "Callout cover" });
  same(await list.getByText("Changed", { exact: true }).count(), 0, "steps marked Changed before any edit");

  await panel.getByRole("textbox", { name: "Time each cleaner has to answer" }).fill("5");
  await settles(() => list.getByText("Changed", { exact: true }).count(), 1, "steps marked Changed after the answer time is edited");
  truthy(await panel.getByText(/You have unsaved edits/).isVisible(), "the edit should be called unsaved");
  same(await panel.getByRole("button", { name: "Test what is live" }).isDisabled(), true, "the test waits for the edit to be saved");
  same((await calls(page)).length, 0, "nothing is sent while editing");

  await panel.getByRole("button", { name: "Start a draft" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["workflows:saveDraft"], "calls after starting the draft");
  same((await calls(page))[0].args.settings, { offerMinutes: 5, withinHours: null, maxAttempts: null, careUpdate: false }, "the draft sent");
  same((await calls(page))[0].args.expectedVersion, null, "a first draft names no earlier version");
  await panel.getByText("Draft · version 1").waitFor();
  // The form starts again from the saved draft, and the map still marks the step the draft changes.
  same(await list.getByText("Changed", { exact: true }).count(), 1, "steps marked Changed on the saved draft");

  const review = page.getByRole("region", { name: "What publishing changes" });
  await review.waitFor();
  const publish = page.getByRole("button", { name: "Publish" });
  same(await publish.isDisabled(), true, "Publish before the test");
  truthy(await page.getByText("Run the test on this draft first.").isVisible(), "Publish should say it needs a test");

  await panel.getByRole("button", { name: "Test this draft" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["workflows:saveDraft", "workflows:testRun"], "calls after testing");
  same((await calls(page))[1].args.draftVersion, 1, "the test names the saved draft version");
  await panel.getByText("Every case passed").waitFor();
  await panel.getByText("Oak Street: Jo cancels the afternoon before").click();
  truthy(await panel.getByText("Offered to Priya").isVisible(), "an opened case shows each step it took");
  truthy(await panel.getByText(/nothing is sent from here/).first().isVisible(), "the text it would send is a preview");
  same(await panel.getByText(/selestial\.io\/c\//).count(), 0, "no real link is shown");

  // Tested, but Workflows aren't switched on for the company: Publish stays off and says why.
  same(await publish.isDisabled(), true, "Publish before Workflows are switched on");
  truthy(await page.getByText(/Workflows aren’t switched on for your company yet/).first().isVisible(), "Publish should say it waits for the switch");
  same((await calls(page)).length, 2, "nothing else was sent");
  if (shots) await page.screenshot({ path: path.join(shots, "dispatch-workflows.png"), fullPage: true });
});

// --- Selestial Workflows: Sales' quote follow-up -------------------------------------------------------

await check("sales Workflows: homes only, the next business day then 3 days later; the draft is sent once, the test previews the reminder, and Publish waits for the switch", async (page) => {
  await page.addInitScript(() => {
    const draftOf = (view, settings, version) => ({
      ...view,
      draft: {
        settings,
        version,
        origin: "edit",
        restoredFrom: null,
        updatedAt: Date.UTC(2026, 11, 12, 15),
        updatedBy: "Owner A",
        stale: false,
        fingerprint: "draft",
        changes: [
          { field: "kinds", label: "Which quotes", before: "Every quote", after: "Homes", steps: ["quote", "playbook"] },
          { field: "steps", label: "Reminders", before: "48 hours later, then 120 hours later", after: "The next business day, then 3 days later", steps: ["wait", "remind", "you"] },
        ],
      },
    });
    window.__afterCall = {
      "workflowsSales:saveDraft": (answers, args) => {
        const key = "workflowsSales:quoteFollowUp";
        answers[key] = draftOf(answers[key], args.settings, (answers[key].draft?.version ?? 0) + 1);
        return { version: answers[key].draft.version };
      },
      "workflowsSales:testRun": () => ({
        runId: "run-1",
        passed: true,
        fingerprint: "draft",
        runs: [
          {
            scenario: "dana_no_reply",
            title: "Dana never answers",
            trace: [
              { at: Date.UTC(2027, 2, 5, 22), step: "quote", title: "Quote sent to Dana", tone: "neutral" },
              { at: Date.UTC(2027, 2, 8, 15), step: "remind", title: "Reminder 1 sent", message: { to: "Dana", channel: "sms", body: "Hi Dana, just checking in on your quote for the clean on Mar 12: [secure link]", segments: 1 }, tone: "neutral" },
              { at: Date.UTC(2027, 2, 11, 15), step: "you", title: "No answer after 2 reminders", tone: "warn" },
            ],
            outcome: { kind: "with_person", words: "Two reminders, then it comes to you." },
            broken: [],
            passed: true,
            texts: 2,
            segments: 2,
            costCents: 2,
          },
        ],
      }),
    };
  });
  await open(page, "sales", "#workflows");
  const panel = page.locator('[role="tabpanel"]:not([hidden])');
  await panel.getByText("Not switched on yet").waitFor();
  // The Outline: the builder's steps as a list, each with its own settings.
  await panel.getByRole("radio", { name: "Outline" }).click();
  const list = panel.getByRole("list", { name: "Quote follow-up" });
  same(await list.getByText("Changed", { exact: true }).count(), 0, "steps marked Changed before any edit");

  // Homes only.
  await panel.getByRole("checkbox", { name: "Short-term rentals" }).click();
  await panel.getByRole("checkbox", { name: "Commercial spaces" }).click();
  // The first reminder the next business day, the second 3 days after it.
  await panel.getByRole("textbox", { name: "Wait before reminder 1" }).fill("1");
  await panel.getByRole("combobox", { name: "Unit for reminder 1" }).click();
  await page.getByRole("option", { name: "business days" }).click();
  await panel.getByRole("textbox", { name: "Wait before reminder 2" }).fill("3");
  await panel.getByRole("combobox", { name: "Unit for reminder 2" }).click();
  await page.getByRole("option", { name: "days", exact: true }).click();
  // Which quotes marks the start and the Playbook branch; the reminders mark the wait, the reminder and the hand-off.
  await settles(() => list.getByText("Changed", { exact: true }).count(), 5, "steps marked Changed after the edit");
  truthy(await list.getByText("The next business day, then 3 days later").isVisible(), "the wait should say when each reminder goes");
  truthy(await panel.getByText(/You have unsaved edits/).isVisible(), "the edit should be called unsaved");
  same(await panel.getByRole("button", { name: "Test what is live" }).isDisabled(), true, "the test waits for the edit to be saved");

  // The wording: a typed price is refused (the quote's own price goes in through {price}), and the text and email
  // previews both show. Then back to Sales' standard words.
  const wording = panel.getByRole("group", { name: "The quote reminder’s wording" });
  await wording.getByRole("radio", { name: /Use my exact words/ }).click();
  const message = wording.getByRole("textbox", { name: "Message" });
  truthy((await message.inputValue()).includes("{price}"), "the owner starts from Sales' words, the price as a field");
  await message.fill("Hi {first_name}, your quote is $150: {link}");
  truthy(await wording.getByText("Use {price} instead of typing a price, so it always matches the quote.").isVisible(), "a typed price is refused");
  same(await panel.getByRole("button", { name: "Start a draft" }).isDisabled(), true, "a draft with a typed price can't be saved");
  truthy(await wording.getByText("Used when the conversation is by email.").isVisible(), "the subject says it is for email");
  await wording.getByRole("radio", { name: /Standard wording/ }).click();
  same(await wording.getByRole("textbox", { name: "Message" }).count(), 0, "standard words have no editor");
  same((await calls(page)).length, 0, "nothing is sent while editing");

  await panel.getByRole("button", { name: "Start a draft" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["workflowsSales:saveDraft"], "calls after starting the draft");
  same(
    (await calls(page))[0].args.settings,
    { kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }, { wait: 3, unit: "days" }], message: { mode: "standard" } },
    "the draft sent",
  );
  same((await calls(page))[0].args.expectedVersion, null, "a first draft names no earlier version");
  await panel.getByText("Draft · version 1").waitFor();

  const publish = page.getByRole("button", { name: "Publish" });
  await page.getByRole("region", { name: "What publishing changes" }).waitFor();
  same(await publish.isDisabled(), true, "Publish before the test");
  truthy(await page.getByText("Run the test on this draft first.").isVisible(), "Publish should say it needs a test");

  await panel.getByRole("button", { name: "Test this draft" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["workflowsSales:saveDraft", "workflowsSales:testRun"], "calls after testing");
  same((await calls(page))[1].args.draftVersion, 1, "the test names the saved draft version");
  await panel.getByText("Every case passed").waitFor();
  await panel.getByText("Dana never answers").click();
  truthy(await panel.getByText("Reminder 1 sent").isVisible(), "an opened case shows each step it took");
  truthy(await panel.getByText(/nothing is sent from here/).first().isVisible(), "the reminder it would send is a preview");
  same(await panel.getByText(/selestial\.io\/q\//).count(), 0, "no real quote link is shown");

  same(await publish.isDisabled(), true, "Publish before Workflows are switched on");
  truthy(await page.getByText(/Workflows aren’t switched on for your company yet/).first().isVisible(), "Publish should say it waits for the switch");
  same((await calls(page)).length, 2, "nothing else was sent");
  if (shots) await page.screenshot({ path: path.join(shots, "sales-workflows.png"), fullPage: true });
});

await check("sales Workflows, running: the Playbook, Hold and Stop each say what happens to work already started; Resume and Delete follow", async (page) => {
  await page.addInitScript(() => {
    // A published, running revision 3: set on the answers as the page's own script hands them over.
    let held;
    Object.defineProperty(window, "__answers", {
      configurable: true,
      get: () => held,
      set: (answers) => {
        const key = "workflowsSales:quoteFollowUp";
        answers[key] = { ...answers[key], enabled: true, paused: null, inFlight: { count: 2, more: false, what: "2 quote reminders", words: "2 quote reminders are running under a published revision and will finish on it." }, live: { ...answers[key].live, revision: 3 } };
        held = answers;
      },
    });
    window.__afterCall = {
      "workflowsSales:pause": (answers) => {
        const key = "workflowsSales:quoteFollowUp";
        answers[key] = { ...answers[key], paused: { revision: 3, at: Date.UTC(2026, 11, 13, 15), by: "Owner A", held: false, stopped: null } };
        return { revision: 3 };
      },
      "workflowsSales:hold": (answers) => {
        const key = "workflowsSales:quoteFollowUp";
        answers[key] = { ...answers[key], inFlight: { count: 2, more: false, what: "2 quote reminders", words: "2 quote reminders are on hold." }, paused: { ...answers[key].paused, held: true } };
        return { revision: 3 };
      },
      "workflowsSales:stop": (answers) => {
        const key = "workflowsSales:quoteFollowUp";
        answers[key] = { ...answers[key], inFlight: { count: 0, more: false, what: "No quote reminders", words: "No quote reminders are running under a published revision now." }, paused: { ...answers[key].paused, held: false, stopped: { ended: 2 } } };
        return { revision: 3 };
      },
      "workflowsSales:remove": (answers) => {
        const key = "workflowsSales:quoteFollowUp";
        answers[key] = { ...answers[key], paused: null, live: { ...answers[key].live, revision: 0 } };
        return { revision: 3 };
      },
    };
  });
  await open(page, "sales", "#workflows");
  const running = page.getByRole("region", { name: "Running" });
  await running.getByText(/Revision 3 is running/).waitFor();
  await running.getByRole("button", { name: "Use Playbook for new work" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["workflowsSales:pause"], "calls after the Playbook takes new work");
  same((await calls(page))[0].args.expectedRevision, 3, "it names the revision on screen");
  await running.getByText(/^Paused by Owner A.*work already started finishes/).waitFor();
  truthy(await page.getByText("Paused · revision 3").first().isVisible(), "the header says it is paused");
  truthy(await running.getByRole("button", { name: "Resume revision 3" }).isVisible(), "a paused workflow offers Resume");

  // Hold and Stop say how much is under way before anything changes, and keeping it sends nothing.
  const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await running.getByRole("button", { name: "Hold everything" }).click();
  await dialog.getByText(/2 quote reminders would wait where they are/).waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, "workflow-hold.png") });
  await dialog.getByRole("button", { name: "Keep it running" }).click();
  same((await calls(page)).length, 1, "keeping it running sends nothing");
  await running.getByRole("button", { name: "Hold everything" }).click();
  await dialog.getByRole("button", { name: "Hold everything" }).click();
  await running.getByText(/^On hold by Owner A.*nothing it prepared goes/).waitFor();
  truthy(await page.getByText("On hold · revision 3").first().isVisible(), "the header says it is on hold");
  same(await running.getByRole("button", { name: "Delete…" }).count(), 0, "work on hold is resumed or stopped before the workflow is deleted");
  await running.getByRole("button", { name: "Stop and end active work" }).click();
  await dialog.getByText(/2 quote reminders would end now and won't start again/).waitFor();
  await dialog.getByRole("button", { name: "Stop and end active work" }).click();
  await running.getByText(/^Stopped by Owner A.*was ended \(2\)/).waitFor();

  // Delete asks once more too.
  await running.getByRole("button", { name: "Delete…" }).click();
  await dialog.getByText(/Every revision stays in the history/).waitFor();
  await dialog.getByRole("button", { name: "Delete workflow" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["workflowsSales:pause", "workflowsSales:hold", "workflowsSales:stop", "workflowsSales:remove"], "every control sent once");
  await running.waitFor({ state: "detached" });
});

await check("recruiter Workflows: one reminder a day after the link in the owner's own words; the draft is sent once, the test shows a held reminder not sent after Maria finishes, and Publish waits for the switch", async (page) => {
  await page.addInitScript(() => {
    const at = (day, hour, minute = 0) => Date.UTC(2027, 2, day, hour + 6, minute);
    window.__afterCall = {
      "workflowsRecruiter:saveDraft": (answers, args) => {
        const key = "workflowsRecruiter:applicationReminders";
        const version = (answers[key].draft?.version ?? 0) + 1;
        answers[key] = {
          ...answers[key],
          draft: {
            settings: args.settings,
            version,
            origin: "edit",
            restoredFrom: null,
            updatedAt: Date.UTC(2026, 11, 12, 15),
            updatedBy: "Owner A",
            stale: false,
            fingerprint: "draft",
            changes: [
              { field: "hours", label: "Reminders", before: "2 days and 5 days after the link", after: "1 day after the link", steps: ["wait", "remind", "you"] },
              { field: "message", label: "Reminder wording", before: "Recruiter’s standard words", after: "Your exact words", steps: ["remind", "send_reminder"] },
            ],
          },
        };
        return { version };
      },
      "workflowsRecruiter:testRun": () => ({
        runId: "run-1",
        passed: true,
        fingerprint: "draft",
        runs: [
          {
            scenario: "maria_never_finishes",
            title: "Maria applies on Monday morning and never finishes",
            trace: [
              { at: at(1, 10), step: "arrives", title: "Maria Test (fictional) applies for House Cleaner (sample role)", tone: "neutral" },
              { at: at(1, 10, 30), step: "link", title: "Application link emailed to Maria", tone: "neutral" },
              { at: at(2, 10, 30), step: "remind", title: "Reminder 1 sent", message: { to: "maria.test@example.test", channel: "email", subject: "Reminder: your House Cleaner (sample role) application at Alpha Cleaning", body: "Hi Maria, your application isn't finished yet. You can pick up where you left off: [secure link]", segments: 1 }, tone: "neutral" },
              { at: at(4, 10, 30), step: "you", title: "Maria didn't finish after the reminder", tone: "warn" },
            ],
            outcome: { kind: "with_person", words: "Maria didn't finish after 1 reminder. It comes to you; silence is never treated as a no." },
            broken: [],
            passed: true,
            texts: 0,
            emails: 2,
            segments: 0,
            costCents: 1,
          },
          {
            scenario: "maria_finishes_on_sunday",
            title: "Maria finishes on Sunday while Saturday's reminder waits for Monday",
            trace: [
              { at: at(5, 10), step: "link", title: "Application link emailed to Maria", tone: "neutral" },
              { at: at(6, 10), step: "wait", title: "Reminder 1 planned, held for your sending hours", tone: "neutral" },
              { at: at(8, 9), step: "finished", title: "Reminder 1 not sent", detail: "Checked again just before it went: the application was already submitted.", tone: "good" },
            ],
            outcome: { kind: "finished", words: "Maria finished on Sunday. Reminder 1 was not sent, and you decide who advances." },
            broken: [],
            passed: true,
            texts: 0,
            emails: 1,
            segments: 0,
            costCents: 1,
          },
        ],
      }),
    };
  });
  await open(page, "recruiter", "#workflows");
  const panel = page.locator('[role="tabpanel"]:not([hidden])');
  await panel.getByText("Not switched on yet").waitFor();
  // The Outline: the builder's steps as a list, each with its own settings.
  await panel.getByRole("radio", { name: "Outline" }).click();
  const list = panel.getByRole("list", { name: "Application reminders" });
  same(await list.getByText("Changed", { exact: true }).count(), 0, "steps marked Changed before any edit");
  // The Playbook's 48 and 120 hours after the link read as 2 days, then 3 days more.
  same(await panel.getByRole("textbox", { name: "Wait before reminder 2" }).inputValue(), "3", "the second wait in days, from the first reminder");

  // One reminder, a day after the link: the second reminder and its wait come off.
  await panel.getByRole("button", { name: "Take “Send reminder 2” off" }).click();
  await panel.getByRole("button", { name: "Take “Wait before reminder 2” off" }).click();
  await panel.getByRole("textbox", { name: "Wait before reminder 1" }).fill("1");
  // The reminders mark the wait, the reminder and the hand-off.
  await settles(() => list.getByText("Changed", { exact: true }).count(), 3, "steps marked Changed after the edit");
  truthy(await list.getByText("1 day after the link").isVisible(), "the wait should say when the reminder goes");
  truthy(await panel.getByText(/You have unsaved edits/).isVisible(), "the edit should be called unsaved");
  same(await panel.getByRole("button", { name: "Test what is live" }).isDisabled(), true, "the test waits for the edit to be saved");

  // The wording: Recruiter's standard words, previewed with a fictional applicant, then the owner's own.
  const wording = panel.getByRole("group", { name: "The reminder’s wording" });
  truthy(await wording.getByText("Preview with a fictional applicant").isVisible(), "the wording has a fictional preview");
  same(await wording.getByRole("textbox", { name: "Message" }).count(), 0, "the standard words have no editor");
  await wording.getByRole("button", { name: "Start from these words" }).click();
  const message = wording.getByRole("textbox", { name: "Message" });
  truthy((await message.inputValue()).includes("{link}"), "the owner starts from the standard words, link included");
  await message.fill("Hi {first_name}, thanks for applying to be our {role}. Your form takes about ten minutes: {link}");
  await message.press("End");
  await wording.getByRole("button", { name: "Insert Company name" }).click();
  truthy((await message.inputValue()).endsWith("{company}"), "a detail goes in where the cursor is");
  await message.fill("Hi {first_name}, thanks for applying to be our {role}. Your form takes about ten minutes.");
  truthy(await wording.getByText("The message must include {link}, the application link.").isVisible(), "a message without its link says so");
  await message.fill("Hi {first_name}, thanks for applying to be our {role}. Your form takes about ten minutes: {link}");
  same(await wording.getByText("The message must include {link}, the application link.").count(), 0, "the problem clears once the link is back");
  truthy(await wording.getByText("secure link").first().isVisible(), "the preview shows the link as a chip, not a real link");
  same(await wording.getByText(/\/c\/apply\//).count(), 0, "no real application link is shown");
  same(await wording.getByText(/AI writes one sentence/).count(), 0, "exact words say nothing of AI");
  // AI's personal line can't run without an approved price; the screen says what goes instead.
  await wording.getByRole("radio", { name: /Personalize this template/ }).click();
  truthy(await wording.getByText(/AI writing isn't set up for this agent yet\. Until it can, the message goes without the personal line\./).isVisible(), "AI that can't run says what goes instead");
  await wording.getByRole("radio", { name: /Use my exact words/ }).click();
  same((await calls(page)).length, 0, "nothing is sent while editing");

  await panel.getByRole("button", { name: "Start a draft" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["workflowsRecruiter:saveDraft"], "calls after starting the draft");
  same(
    (await calls(page))[0].args.settings,
    { hours: [24], message: { mode: "exact", subject: "Reminder: your {role} application at {company}", body: "Hi {first_name}, thanks for applying to be our {role}. Your form takes about ten minutes: {link}" } },
    "the draft sent",
  );
  same((await calls(page))[0].args.expectedVersion, null, "a first draft names no earlier version");
  await panel.getByText("Draft · version 1").waitFor();

  const publish = page.getByRole("button", { name: "Publish" });
  await page.getByRole("region", { name: "What publishing changes" }).waitFor();
  same(await publish.isDisabled(), true, "Publish before the test");
  truthy(await page.getByText("Run the test on this draft first.").isVisible(), "Publish should say it needs a test");

  await panel.getByRole("button", { name: "Test this draft" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["workflowsRecruiter:saveDraft", "workflowsRecruiter:testRun"], "calls after testing");
  same((await calls(page))[1].args.draftVersion, 1, "the test names the saved draft version");
  await panel.getByText("Every case passed").waitFor();
  truthy(await panel.getByText(/3 emails in all, none sent/).isVisible(), "the run counts emails, not texts");
  await panel.getByText("Maria applies on Monday morning and never finishes").click();
  truthy(await panel.getByText("Subject: Reminder: your House Cleaner (sample role) application at Alpha Cleaning").isVisible(), "an opened case shows the reminder email with its subject");
  same(await panel.getByText(/\/c\/apply\//).count(), 0, "no real application link is shown");
  await panel.getByText("Maria finishes on Sunday while Saturday's reminder waits for Monday").click();
  truthy(await panel.getByText("Checked again just before it went: the application was already submitted.").isVisible(), "the held reminder is not sent once she finishes");

  same(await publish.isDisabled(), true, "Publish before Workflows are switched on");
  truthy(await page.getByText(/Workflows aren’t switched on for your company yet/).first().isVisible(), "Publish should say it waits for the switch");
  truthy(await page.getByText("Each reminder still waits for you to send it, because Remind applicants is set to ask you first.").isVisible(), "the review says publishing approves no send");
  truthy(await page.getByText("Saving this sends nothing to applicants.").isVisible(), "the review says publishing contacts no applicant");
  same((await calls(page)).length, 2, "nothing else was sent");
  if (shots) await page.screenshot({ path: path.join(shots, "recruiter-workflows.png"), fullPage: true });
});

await check("care Workflows: Care's Playbook timing on the Outline; one check-in fewer and a later first update are sent as the draft, once, and Publish waits for the switch", async (page) => {
  await page.addInitScript(() => {
    window.__afterCall = {
      "workflowsCare:saveDraft": (answers, args) => {
        const key = "workflowsCare:complaintHandling";
        const version = (answers[key].draft?.version ?? 0) + 1;
        answers[key] = {
          ...answers[key],
          draft: { settings: args.settings, version, origin: "edit", restoredFrom: null, updatedAt: Date.UTC(2026, 11, 14, 15), updatedBy: "Owner A", stale: false, fingerprint: "draft", changes: [{ field: "waits", label: "Updates to the client", before: "First update in 1 day, then 3 check-ins 1 day apart", after: "First update in 2 days, then 2 check-ins 1 day apart", steps: ["wait", "check_in", "you"] }] },
        };
        return { version };
      },
    };
  });
  await open(page, "care", "#workflows");
  const panel = page.locator('[role="tabpanel"]:not([hidden])');
  await panel.getByText("Not switched on yet").waitFor();
  await panel.getByRole("radio", { name: "Outline" }).click();
  const list = panel.getByRole("list", { name: "Complaint handling" });
  same(await list.getByText("Changed", { exact: true }).count(), 0, "steps marked Changed before any edit");
  same(await panel.getByRole("textbox", { name: "Wait for the first update" }).inputValue(), "1", "Care's Playbook interval as the first wait, in days");
  same(await panel.getByRole("textbox", { name: "Hours for the Owner’s check" }).inputValue(), "4", "the Owner's check on a serious concern");
  // The Owner's steps are always here: they have no Take off.
  same(await panel.getByRole("button", { name: "Take “Straight to the Owner” off" }).count(), 0, "the Owner's step can't be taken off");

  // One check-in fewer, and the first update two days after the acknowledgment.
  await panel.getByRole("button", { name: "Take “Send check-in 3” off" }).click();
  truthy(await panel.getByText("After each Wait comes a check-in or the ending. Join two waits into one.").isVisible(), "two waits in a row are refused in words");
  same(await panel.getByRole("button", { name: "Start a draft" }).isDisabled(), true, "a drawing Care can't run can't be saved");
  await panel.getByRole("button", { name: "Take “Wait before update 4” off" }).click();
  await panel.getByRole("textbox", { name: "Wait for the first update" }).fill("2");
  await settles(() => list.getByText("Changed", { exact: true }).count(), 3, "steps marked Changed after the edit");
  truthy(await list.getByText("First update in 2 days, then 2 check-ins 1 day apart").isVisible(), "the wait says the new schedule");
  same((await calls(page)).length, 0, "nothing is sent while editing");

  await panel.getByRole("button", { name: "Start a draft" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["workflowsCare:saveDraft"], "calls after starting the draft");
  same((await calls(page))[0].args.settings, { waits: [48, 24, 24], seriousHours: 4 }, "the draft sent");
  same((await calls(page))[0].args.expectedVersion, null, "a first draft names no earlier version");
  await panel.getByText("Draft · version 1").waitFor();
  const publish = page.getByRole("button", { name: "Publish" });
  same(await publish.isDisabled(), true, "Publish before the test and the switch");
  truthy(await page.getByText("Run the test on this draft first.").isVisible(), "Publish should say it needs a test");
  truthy(await page.getByText("Saving this sends nothing to customers.").isVisible(), "the review says publishing contacts no client");
  same((await calls(page)).length, 1, "nothing else was sent");
  if (shots) await page.screenshot({ path: path.join(shots, "care-workflows.png"), fullPage: true });
});

await check("care Workflows canvas: a check-in added from the palette needs its Wait, and Delete leaves the Owner's steps", async (page) => {
  await open(page, "care", "#workflows");
  const panel = page.locator('[role="tabpanel"]:not([hidden])');
  await onCanvas(page, "Send check-in 3").waitFor();
  if (shots) await page.getByRole("region", { name: "Complaint handling builder" }).screenshot({ path: path.join(shots, "builder-canvas-care-opening.png") });
  same(await page.getByRole("button", { name: "Add Straight to the Owner" }).getAttribute("aria-disabled"), "true", "a second Owner step");
  await page.getByRole("button", { name: "Add Send a check-in" }).click();
  await onCanvas(page, "Send check-in 4").waitFor();
  const problems = panel.getByRole("list", { name: "What the agent can’t run yet" });
  truthy(await problems.getByText("After the last check-in, add a Wait: how long Care waits before it comes to you.").isVisible(), "a check-in with no wait after it says so");
  await page.getByRole("button", { name: "Add Wait" }).click();
  await onCanvas(page, "Wait before update 5").waitFor();
  same(await problems.count(), 0, "nothing is left that Care can't run");
  // The view followed the new Wait down the canvas, so the Owner's step is reached from the keyboard, which brings it
  // back into view.
  await onCanvas(page, "Straight to the Owner").focus();
  await page.keyboard.press("Enter");
  truthy(await page.getByRole("complementary", { name: "Selected step" }).getByText("Straight to the Owner").isVisible(), "the Owner's step is selected");
  await page.keyboard.press("Delete");
  await page.waitForTimeout(200);
  same(await onCanvas(page, "Straight to the Owner").count(), 1, "the Owner's step after Delete");
  if (shots) await page.getByRole("region", { name: "Complaint handling builder" }).screenshot({ path: path.join(shots, "builder-canvas-care.png") });
});

await check("workflows: a complaint under review offers Take over, sent as Care's own control", async (page) => {
  await page.goto(`${base}?screen=workflows&company=new&view=runs`);
  await page.getByRole("heading", { name: "Workflows", exact: true }).waitFor();
  const complaints = page.getByRole("list", { name: "Running under “Handle a client's complaint”" });
  truthy(await complaints.getByText("1 of 3 check-ins sent; Quality and Retention are reviewing.").isVisible(), "where the complaint stands");
  same(await complaints.getByRole("link", { name: "Dana Test (fictional)" }).getAttribute("href"), "/app/agents/customer-care/requests?open=req-1", "the link to the request");
  await complaints.getByRole("button", { name: "Take over" }).click();
  await settles(async () => await calls(page), [{ name: "clientCare:takeOver", args: { companyId: "c", requestId: "req-1" } }], "calls after Take over");
});

await check("retention Workflows: the starting rule on the Outline; a later invitation and a follow-up are sent as the draft, once, and Publish waits for the test and the switch", async (page) => {
  await page.addInitScript(() => {
    window.__afterCall = {
      "workflowsRetention:saveDraft": (answers, args) => {
        const key = "workflowsRetention:returnOffers";
        const version = (answers[key].draft?.version ?? 0) + 1;
        answers[key] = {
          ...answers[key],
          draft: { settings: args.settings, version, origin: "edit", restoredFrom: null, updatedAt: Date.UTC(2026, 11, 15, 15), updatedBy: "Owner A", stale: false, fingerprint: "draft", changes: [{ field: "followUpDays", label: "Follow-up", before: "No follow-up", after: "One follow-up after 7 days with no answer", steps: ["wait", "follow_up"] }] },
        };
        return { version };
      },
    };
  });
  await open(page, "retention", "#workflows");
  const panel = page.locator('[role="tabpanel"]:not([hidden])');
  await panel.getByText("Not switched on yet").waitFor();
  await panel.getByRole("radio", { name: "Outline" }).click();
  same(await panel.getByRole("textbox", { name: "Days after their last service" }).inputValue(), "60", "the starting rule's wait since the last service");
  same(await panel.getByRole("textbox", { name: "Offers a week" }).inputValue(), "5", "the starting rule's weekly limit");
  same(await panel.getByRole("button", { name: "Take “You approve it” off" }).count(), 0, "the approval can't be taken off");
  const list = panel.getByRole("list", { name: "Return offers" });
  same(await list.getByText("Changed", { exact: true }).count(), 0, "steps marked Changed before any edit");

  await panel.getByRole("textbox", { name: "Days after their last service" }).fill("10");
  truthy(await panel.getByText("Time since their last service: from 30 to 365 days, in whole days.").isVisible(), "Retention's limit in words");
  same(await panel.getByRole("button", { name: "Start a draft" }).isDisabled(), true, "a rule Retention can't run can't be saved");
  await panel.getByRole("textbox", { name: "Days after their last service" }).fill("90");
  await panel.getByRole("radio", { name: "Canvas" }).click();
  await page.getByRole("button", { name: "Add Send one follow-up" }).click();
  truthy(await panel.getByText("Add a Wait before the follow-up: how many days with no answer before it is due.").isVisible(), "a follow-up with no wait says so");
  await page.getByRole("button", { name: "Add Wait" }).click();
  await panel.getByRole("radio", { name: "Outline" }).click();
  await settles(() => list.getByText("Changed", { exact: true }).count(), 3, "steps marked Changed after the edit");
  same((await calls(page)).length, 0, "nothing is sent while editing");

  await panel.getByRole("button", { name: "Start a draft" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["workflowsRetention:saveDraft"], "calls after starting the draft");
  same((await calls(page))[0].args.settings, { afterDays: 90, perWeek: 5, followUpDays: 7 }, "the draft sent");
  await panel.getByText("Draft · version 1").waitFor();
  same(await page.getByRole("button", { name: "Publish" }).isDisabled(), true, "Publish before the test and the switch");
  truthy(await page.getByText("Run the test on this draft first.").isVisible(), "Publish should say it needs a test");
  truthy(await page.getByText(/Every return offer, and the follow-up, waits for your approval in Approvals/).first().isVisible(), "the review says publishing approves no message");
  same((await calls(page)).length, 1, "nothing else was sent");
  if (shots) await page.screenshot({ path: path.join(shots, "retention-workflows.png"), fullPage: true });
});

await check("retention Workflows canvas: one follow-up at most, and Delete leaves the approval", async (page) => {
  await open(page, "retention", "#workflows");
  await onCanvas(page, "You approve it").waitFor();
  await page.getByRole("button", { name: "Add Send one follow-up" }).click();
  await onCanvas(page, "Send one follow-up").waitFor();
  same(await page.getByRole("button", { name: "Add Send one follow-up" }).getAttribute("aria-disabled"), "true", "a second follow-up");
  await page.getByRole("button", { name: "Add Wait" }).click();
  await onCanvas(page, "Wait for an answer").waitFor();
  same(await page.locator('[role="tabpanel"]:not([hidden])').getByRole("list", { name: "What the agent can’t run yet" }).count(), 0, "nothing is left that Retention can't run");
  await onCanvas(page, "You approve it").focus();
  await page.keyboard.press("Enter");
  truthy(await page.getByRole("complementary", { name: "Selected step" }).getByText("You approve it").isVisible(), "the approval is selected");
  await page.keyboard.press("Delete");
  await page.waitForTimeout(200);
  same(await onCanvas(page, "You approve it").count(), 1, "the approval after Delete");
  // Tidy up lays the added Wait and follow-up out under the approval's “No answer” way.
  await page.getByRole("button", { name: "Tidy up" }).click();
  await page.waitForTimeout(300);
  if (shots) await page.getByRole("region", { name: "Return offers builder" }).screenshot({ path: path.join(shots, "builder-canvas-retention.png") });
});

await check("workflow Results: counts by revision, a rate only past the sample size, and a comparison that claims no cause", async (page) => {
  await open(page, "retention", "#workflows");
  const panel = page.getByRole("region", { name: "Results" }).or(page.locator("section", { has: page.getByRole("heading", { name: "Results", exact: true }) })).first();
  truthy(await panel.getByText("Nothing has started under a published revision in this window yet.").isVisible(), "an empty workflow says nothing has started");
  same(await panel.getByRole("list", { name: "Results by revision" }).count(), 0, "no revision rows before anything started");

  await page.goto(`${base}?screen=retention&answers=results#workflows`);
  const rows = page.getByRole("list", { name: "Results by revision" });
  await rows.waitFor();
  same(await rows.getByRole("listitem").count(), 2, "one row per revision");
  truthy(await rows.getByRole("listitem").first().getByText("39% (14 of 36)").isVisible(), "the newer revision's rate with its counts");
  truthy(await rows.getByRole("listitem").first().getByText("6 hours, the middle of 52 decisions").isVisible(), "the time to approve");
  const verdict = page.getByRole("status").filter({ hasText: "Revision 2 against 1" });
  truthy(await verdict.getByText("Clear difference").isVisible(), "the comparison says it is clear");
  truthy(await verdict.getByText(/not proof that the change caused it/).isVisible(), "the comparison claims no cause");
  truthy(await verdict.getByText("The difference could be anywhere from 3.2 to 42 points (95% interval).").isVisible(), "the uncertainty is shown");
  same((await calls(page)).length, 0, "reading results sends nothing");
  if (shots) await page.locator("section", { has: page.getByRole("heading", { name: "Results", exact: true }) }).screenshot({ path: path.join(shots, "workflow-results.png") });
});

await check("workflow tests: the Owner starts a one-setting test from the tested draft only after saying what it does, once", async (page) => {
  await open(page, "retention", "#workflows");
  const panel = page.locator("section", { has: page.getByRole("heading", { name: "Test one change", exact: true }) });
  truthy(await panel.getByText("Workflows aren’t switched on for your company yet, so nothing can be tested on real work.").isVisible(), "why nothing can be tested");

  await page.goto(`${base}?screen=retention&answers=tests-ready#workflows`);
  await panel.getByText("Ready to test: Follow-up").waitFor();
  await panel.getByRole("button", { name: "Test it on half of new former customers" }).click();
  const confirm = panel.getByRole("group", { name: "Start this test" });
  truthy(await confirm.getByText(/Starting the test approves no message/).isVisible(), "starting says it approves no message");
  same((await calls(page)).length, 0, "nothing is sent before the Owner confirms");
  await confirm.getByRole("button", { name: "Start the test" }).click();
  await settles(async () => await calls(page), [{ name: "workflowsTests:start", args: { companyId: "c", workflow: "return_offers", draftVersion: 3, expectedRevision: 1 } }], "calls after starting the test");
});

await check("workflow tests: a running test shows both sides, claims nothing unclear, and Stop and Make the draft are sent as asked", async (page) => {
  await page.goto(`${base}?screen=retention&answers=tests-running#workflows`);
  const test = page.getByRole("group", { name: "Test of Follow-up" });
  await test.waitFor();
  truthy(await test.getByRole("row", { name: /Came back 21% \(5 of 24\) 39% \(9 of 23\)/ }).isVisible(), "the outcome per side");
  truthy(await test.getByText(/no clear difference between the change and what is live yet/).isVisible(), "an unclear difference is called unclear");
  await test.getByRole("button", { name: "Stop the test" }).click();
  await settles(async () => await calls(page), [{ name: "workflowsTests:stop", args: { companyId: "c", workflow: "return_offers", testId: "test-1" } }], "calls after Stop");
  await test.getByRole("button", { name: "Make the change the draft" }).click();
  const confirm = page.getByRole("group", { name: "Make the change the draft" });
  truthy(await confirm.getByText(/Nothing goes live until you test and publish that draft/).isVisible(), "promoting says nothing goes live");
  await confirm.getByRole("button", { name: "Make it the draft" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["workflowsTests:stop", "workflowsTests:promote"], "calls after Make it the draft");
  same((await calls(page))[1].args, { companyId: "c", workflow: "return_offers", testId: "test-1", expectedDraftVersion: 3 }, "the promotion sent");
  if (shots) await page.locator("section", { has: page.getByRole("heading", { name: "Test one change", exact: true }) }).screenshot({ path: path.join(shots, "workflow-tests.png") });
});

await check("workflows: a return offer offers Take over, sent as Retention's own control", async (page) => {
  await page.goto(`${base}?screen=workflows&company=new&view=runs`);
  await page.getByRole("heading", { name: "Workflows", exact: true }).waitFor();
  const offers = page.getByRole("list", { name: "Running under “Invite former customers back”" });
  truthy(await offers.getByText("Waiting for your approval in Approvals.").isVisible(), "where the offer stands");
  same(await offers.getByRole("link", { name: "Sam Rivers (fictional)" }).getAttribute("href"), "/app/agents/retention/re-engagement?case=case-1", "the link to the case");
  await offers.getByRole("button", { name: "Take over" }).click();
  await settles(async () => await calls(page), [{ name: "retentionAgent:takeOver", args: { companyId: "c", caseId: "case-1" } }], "calls after Take over");
});

// Each Playbook's own save, driven from the first switch or checkbox in a section that is the Playbook's own
// (not Permissions, which saves each change at once, nor history or connections). Dispatch's rules are read back
// from the server after a save, which the harness does not do, so its "Saved." is not looked for here.
const SAVES = { retention: "retentionAgent:saveSettings", dispatch: "dispatchOps:setRules", quality: "quality:saveSettings", care: "clientCare:saveSetup" };
for (const [screen, mutation] of Object.entries(SAVES)) {
  await check(`${screen} Playbook: a changed setting says it is unsaved, is sent once through the Playbook's own save, and then says saved`, async (page) => {
    await open(page, screen);
    const everyday = await page.evaluate(() => {
      const list = document.querySelector('[role="tablist"]');
      const out = [];
      for (const node of list.querySelectorAll('[role="tab"]')) {
        if (!/Step by step|Permissions|Change history|Connections|Conversations|sources/i.test(node.textContent ?? "")) out.push(node.id);
      }
      return out;
    });
    let toggled = null;
    for (const id of everyday) {
      if (!(await page.locator(`[id="${id}"]`).isVisible())) await page.getByRole("button", { name: "More settings" }).click();
      await page.locator(`[id="${id}"]`).click();
      const control = page.locator('[role="tabpanel"]:not([hidden])').locator('[role="switch"]:not([disabled]):not([aria-disabled="true"]), [role="checkbox"]:not([disabled]):not([aria-disabled="true"]), input[type="checkbox"]:not([disabled])').first();
      if (await control.count()) {
        toggled = await page.locator(`[id="${id}"]`).innerText();
        await control.click();
        break;
      }
    }
    truthy(toggled, "a Playbook section should have a switch or checkbox to change");
    same((await calls(page)).length, 0, `calls before saving (changed in ${toggled})`);
    await page.getByText("You have unsaved changes.").waitFor();
    await page.getByRole("button", { name: /^Save/ }).last().click();
    await settles(async () => (await calls(page)).length, 1, "calls after saving");
    const sent = await calls(page);
    same(sent[0].name, mutation, "the function called");
    if (screen !== "dispatch") await settles(async () => (await page.getByRole("status").filter({ hasText: /^Saved/ }).count()) > 0, true, "the save area should say it was saved");
  });
}

await check("quality rules: Save is off until something changes, and Saved. goes away at the next edit", async (page) => {
  await open(page, "quality", "#rules");
  const save = page.getByRole("button", { name: "Save rules" });
  same(await save.isDisabled(), true, "Save before any edit");
  const days = page.getByRole("textbox", { name: "A request link stays open for" });
  await days.fill(String(Number(await days.inputValue()) + 1));
  same(await save.isDisabled(), false, "Save after an edit");
  await save.click();
  await settles(() => page.getByRole("status").filter({ hasText: /^Saved\.$/ }).count(), 1, "Saved. after saving");
  same(await save.isDisabled(), true, "Save right after saving");
  await days.fill(String(Number(await days.inputValue()) + 1));
  same(await page.getByRole("status").filter({ hasText: /^Saved\.$/ }).count(), 0, "Saved. after another edit");
  truthy(await page.getByText("You have unsaved changes.").isVisible(), "the next edit should be called unsaved");
  same((await calls(page)).length, 1, "calls");
});

await check("marketing Playbook: a chosen goal says it is unsaved, Confirm sends it once, and saved stays said after the new revision arrives", async (page) => {
  await page.addInitScript(() => {
    window.__afterCall = {
      "marketing:saveSetup": (answers, args) => {
        const view = answers["marketing:setup"];
        const cents = (key) => args[key] ?? null;
        answers["marketing:setup"] = { ...view, setup: { goals: args.goals, serviceKinds: args.serviceKinds, focusServiceKeys: args.focusServiceKeys, postalCodes: args.postalCodes, cities: args.cities, channels: args.channels, monthlyBudgetCents: cents("monthlyBudgetCents"), voice: args.voice, avoid: args.avoid, claims: [], maxDollarOffCents: cents("maxDollarOffCents"), maxPercentOff: cents("maxPercentOff"), speedToLeadMinutes: cents("speedToLeadMinutes"), targetCostPerBookedCents: cents("targetCostPerBookedCents"), targetCostPerQualifiedCents: cents("targetCostPerQualifiedCents"), website: args.website ?? "", prefilled: args.prefilled, confirmedAt: Date.UTC(2026, 11, 6, 15), confirmedBy: "Owner A", revision: (view.setup?.revision ?? 0) + 1 } };
      },
    };
  });
  await open(page, "marketing");
  const confirm = page.getByRole("button", { name: "Confirm Playbook" });
  // A first setup is confirmed even unchanged, but not without a goal.
  same(await confirm.isDisabled(), true, "Confirm before a goal is chosen");
  await page.getByRole("tab", { name: /^Goals & focus.*Needs a goal/ }).click();
  await page.getByRole("group", { name: "Goals" }).getByRole("checkbox").first().click();
  await page.getByText("You have unsaved changes.").waitFor();
  await confirm.click();
  await settles(async () => (await calls(page)).length, 1, "calls after confirming");
  const [sent] = await calls(page);
  same(sent.name, "marketing:saveSetup", "the function called");
  same(sent.args.goals.length, 1, "goals sent");
  await settles(() => page.getByRole("status").filter({ hasText: /^Saved\.$/ }).count(), 1, "Saved. once the new revision is in");
  same(await page.getByRole("group", { name: "Goals" }).getByRole("checkbox", { checked: true }).count(), 1, "goals chosen after saving");
  // Who confirmed it, and when, stands on the Playbook's first page.
  await page.getByRole("button", { name: "Back to the Playbook" }).click();
  await page.getByText("Confirmed").first().waitFor();
});

await check("marketing Playbook without a plan: every section still opens to read, and its answers are locked", async (page) => {
  await page.goto(`${base}?screen=marketing&answers=no-plan`);
  await page.getByRole("tablist").waitFor();
  await page.getByText("Marketing needs an active plan.").waitFor();
  await page.getByRole("tab", { name: /^Goals & focus/ }).click();
  same(await page.getByRole("group", { name: "Goals" }).getByRole("checkbox").first().isDisabled(), true, "a goal choice");
  for (const name of [/^Voice & claims/, /^Research/, /^Limits & targets/, /^Change history/]) {
    if (!(await page.getByRole("tab", { name }).count())) await page.getByRole("button", { name: "More settings" }).click();
    await page.getByRole("tab", { name }).click();
    await isSelected(page, (await page.getByRole("tab", { name }).evaluate((node) => node.querySelector("[data-door-title]")?.textContent)) ?? "", `after clicking ${name}`);
  }
  await page.getByRole("tab", { name: /^Research/ }).click();
  await page.locator('[role="tabpanel"]:not([hidden])').getByText("Research Marketing can use").waitFor();
  same(await page.getByRole("button", { name: /Confirm Playbook|Save changes/ }).count(), 0, "save buttons");
});

await check("recruiter hiring answers: Save is off until they change, an edit says it is unsaved, and a save says saved", async (page) => {
  await page.addInitScript(() => {
    window.__afterCall = {
      "recruiter:updatePlaybook": (answers, args) => {
        const playbook = answers["recruiter:playbook"];
        answers["recruiter:playbook"] = { ...playbook, settings: { ...playbook.settings, ...args.settings } };
      },
    };
  });
  await open(page, "recruiter", "#faq");
  const answers = page.getByRole("textbox", { name: "Answers Recruiter may give applicants" });
  const save = page.locator('[role="tabpanel"]:not([hidden])').getByRole("button", { name: "Save" });
  same(await save.isDisabled(), true, "Save before any edit");
  await answers.fill("Supplies: we provide all supplies.");
  same(await save.isDisabled(), false, "Save after an edit");
  await page.getByText("You have unsaved changes.").waitFor();
  await save.click();
  await settles(() => page.getByRole("status").filter({ hasText: /^Saved\.$/ }).count(), 1, "Saved. after saving");
  const sent = await calls(page);
  same(sent.map((c) => c.name), ["recruiter:updatePlaybook"], "calls");
  same(sent[0].args.settings, { hiringFaq: "Supplies: we provide all supplies." }, "what was sent");
  same(await answers.inputValue(), "Supplies: we provide all supplies.", "the answers after saving");
  await answers.fill("Supplies: we provide all supplies. Hours: weekdays.");
  same(await page.getByRole("status").filter({ hasText: /^Saved\.$/ }).count(), 0, "Saved. after another edit");
});

await check("your costs: nothing is saved until the questions are finished, then an answer saves itself once and saved stays said after the new revision arrives", async (page) => {
  await page.addInitScript(() => {
    window.__afterCall = {
      "services:saveProfile": (answers, args) => {
        const profile = answers["services:profile"];
        answers["services:profile"] = { ...profile, exists: true, revision: profile.revision + 1, setupCompletedAt: 1, context: args.context, costs: args.costs, strategy: args.strategy, positioning: args.positioning, researchDuringSetup: args.researchDuringSetup };
        return { revision: profile.revision + 1, research: null };
      },
    };
  });
  await page.goto(`${base}?screen=pricing`);
  await page.getByLabel("What do you pay a cleaner?").fill("20");
  for (const press of ["Next", ...Array(5).fill("I’m not sure")]) await page.getByRole("button", { name: press, exact: true }).click();
  await page.getByRole("heading", { level: 1, name: "That’s all of them." }).waitFor();
  same((await calls(page)).length, 0, "calls before Finish");
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await settles(async () => (await calls(page)).length, 1, "calls after Finish");
  await page.getByRole("heading", { level: 1, name: "What a job costs you." }).waitFor();
  await page.getByRole("button", { name: /^About your business/ }).click();
  const sells = page.getByRole("textbox", { name: "What you sell today" });
  await sells.fill("Standard clean from $150");
  await settles(async () => (await calls(page)).length, 2, "calls after an answer");
  const sent = await calls(page);
  same(sent.map((call) => call.name), ["services:saveProfile", "services:saveProfile"], "the functions called");
  same(sent.map((call) => call.args.expectedRevision), [0, 1], "the revision each save started from");
  same(sent[1].args.context.currentServices, "Standard clean from $150", "what was sent");
  await page.getByText("Saved", { exact: true }).first().waitFor({ state: "attached" });
  same(await sells.inputValue(), "Standard clean from $150", "the answer after saving");
  await sells.fill("Standard clean from $160");
  await settles(async () => (await calls(page)).at(-1).args.expectedRevision, 2, "the next save's revision");
  same((await calls(page)).length, 3, "calls after another answer");
});

// --- Beyond the Playbooks: settings and editors with their own Save -------------------------------------

/** An in-app link, as the sidebar has, to see what leaving with unsaved edits does. */
async function leaveByLink(page) {
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "/app/elsewhere";
    link.textContent = "Somewhere else";
    document.body.prepend(link);
  });
  await page.getByRole("link", { name: "Somewhere else" }).click();
}

await check("coverage: added ZIP codes say they are unsaved, leaving asks first, and Save sends them once", async (page) => {
  await page.addInitScript(() => {
    window.__afterCall = {
      "coverage:save": (answers, args) => {
        const view = answers["coverage:view"];
        answers["coverage:view"] = { ...view, revision: view.revision + 1, serviceAreas: args.serviceAreas, excludedAreas: args.excludedAreas, radii: args.radii };
        return { changed: true };
      },
    };
  });
  await page.goto(`${base}?screen=coverage`);
  await page.getByRole("textbox", { name: /ZIP codes/ }).first().fill("78701, 78702");
  await page.getByRole("button", { name: /^Review/ }).click();
  await page.getByRole("button", { name: "Add 2 ZIP codes" }).click();
  await page.getByText("You have unsaved changes.").waitFor();
  await leaveByLink(page);
  await page.getByRole("alertdialog", { name: "Leave without saving?" }).waitFor();
  await page.getByRole("button", { name: "Keep editing" }).click();
  same(await page.evaluate(() => window.location.pathname), "/", "the address after keeping the edits");
  await page.getByRole("button", { name: "Save coverage" }).click();
  await page.getByText(/^Coverage saved\./).waitFor();
  const sent = await calls(page);
  same(sent.map((c) => c.name), ["coverage:save"], "calls");
  same(sent[0].args.serviceAreas, ["78701", "78702"], "the ZIP codes sent");
  same(await page.getByText("You have unsaved changes.").count(), 0, "unsaved words after saving");
});

await check("payments setup: a save button is off until its form changes, and says unsaved, then saved", async (page) => {
  await page.goto(`${base}?screen=payments-setup`);
  const save = page.getByRole("button", { name: "Save invoice settings" });
  await save.waitFor();
  same(await save.isDisabled(), true, "Save before any edit");
  await page.getByRole("textbox", { name: "Note on every invoice" }).fill("Checks to Alpha Cleaning.");
  same(await save.isDisabled(), false, "Save after an edit");
  await page.getByText("You have unsaved changes.").waitFor();
  await save.click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["finance:saveSettings"], "calls");
  await settles(() => page.getByRole("status").filter({ hasText: /^Saved\.$/ }).count(), 1, "Saved. after saving");
  same(await save.isDisabled(), true, "Save right after saving");
});

await check("payments setup: asking for the rest when a visit is closed has a switch of its own, on until it is turned off", async (page) => {
  await page.goto(`${base}?screen=payments-setup`);
  const rest = page.getByRole("checkbox", { name: /^Ask for the rest when a visit is closed/ });
  await rest.waitFor();
  same(await rest.isChecked(), true, "the switch before anybody touched it");
  if (shots) await page.locator("form").filter({ has: rest }).screenshot({ path: path.join(shots, "ask-for-the-rest.png") });
  await rest.click();
  await page.locator("form").filter({ has: rest }).getByRole("button", { name: "Save" }).click();
  await settles(async () => (await calls(page)).map((c) => [c.name, c.args.requestBalance, c.args.remindersOn]), [["financeMessages:saveReminders", false, true]], "what Save sends");
});

// Signing in with the Stripe account a company already has (docs/finance/stripe-sign-in.md). What the backend decides is in
// convex/stripeSignIn.test.ts; here, what an Owner reads and presses.
const STRIPE_NOW = { state: "not_connected", testMode: false, canPayByCard: false, businessName: null, payoutsEnabled: false, requirementsDue: 0, problem: null, canSignIn: true, openedHere: null, paysTeam: false, checkedAt: null, onboarding: null };
const SIGNED_IN = { businessName: "Alpha Cleaning Co.", ending: "4Kq7", testMode: false, refused: null, same: false, moving: null, held: 0, cannotPay: false };
const stripeSetup = async (page, { stripe = {}, pending, at = "" } = {}) => {
  await page.addInitScript(([now, waiting]) => {
    let kept;
    Object.defineProperty(window, "__answers", { configurable: true, get: () => kept, set: (all) => { kept = { ...all, "finance:settings": { ...all["finance:settings"], stripe: now }, ...(waiting === undefined ? {} : { "stripeSignIn:pendingSignIn": waiting }) }; } });
    window.__afterCall = { "stripeSignIn:start": () => ({ url: "https://connect.stripe.com/oauth/authorize?state=x" }), "stripeSignIn:confirm": () => ({ result: "connected" }) };
  }, [{ ...STRIPE_NOW, ...stripe }, pending]);
  await page.goto(`${base}?screen=payments-setup${at}`);
  await page.getByText("Through your own Stripe account").waitFor();
};
const stripeCard = (page) => page.locator("#stripe");

await check("payments setup: a company chooses between its own Stripe account and a new one, and its own is signed in to at Stripe", async (page) => {
  await page.route("https://connect.stripe.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<h1>Stripe</h1>" }));
  await stripeSetup(page);
  same(await stripeCard(page).getByRole("button").allInnerTexts(), ["Use my Stripe account", "Open a new Stripe account"], "the choices");
  if (shots) await stripeCard(page).screenshot({ path: path.join(shots, "stripe-choose.png") });
  await page.evaluate(() => { const go = window.__calls; addEventListener("pagehide", () => sessionStorage.setItem("sent", JSON.stringify(go))); });
  await stripeCard(page).getByRole("button", { name: "Use my Stripe account" }).click();
  await page.waitForURL("https://connect.stripe.com/**");
  await page.goBack();
  same(await page.evaluate(() => JSON.parse(sessionStorage.getItem("sent")).map((c) => [c.name, c.args.returnTo])), [["stripeSignIn:start", new URL(base).origin]], "what was sent");
});

await check("payments setup: without Selestial's Stripe client ID, connecting is what it was", async (page) => {
  await stripeSetup(page, { stripe: { canSignIn: false } });
  same(await stripeCard(page).getByRole("button").allInnerTexts(), ["Connect Stripe"], "the one button");
  await stripeSetup(page, { stripe: { canSignIn: false, state: "active", businessName: "Alpha Cleaning Co.", canPayByCard: true } });
  same(await stripeCard(page).getByRole("button").count(), 0, "buttons once it takes payments");
});

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  await check(`payments setup: back from Stripe, the Owner reads what changes and says yes (${viewport.width})`, async (page) => {
    const now = { state: "active", canPayByCard: true, payoutsEnabled: true, businessName: "Alpha Cleaning", openedHere: true };
    await stripeSetup(page, { stripe: now, pending: { ...SIGNED_IN, moving: { from: "Alpha Cleaning", savedCards: 3 } }, at: "&own=confirm&s=token-1" });
    const dialog = page.getByRole("dialog", { name: "Is this your business?" });
    await dialog.waitFor();
    same(await dialog.getByRole("listitem").allInnerTexts(), [
      "New customer payments go to this account.",
      "Payments already made stay in Alpha Cleaning. You can still refund them here.",
      "3 customers have a card saved in Alpha Cleaning. A saved card can’t move, so they pay by link until they save one again.",
    ], "what changes");
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    same(wide <= 1, true, "no sideways scrolling");
    if (shots) await page.screenshot({ path: path.join(shots, `stripe-confirm-${viewport.width}.png`) });
    same(await calls(page), [], "sent before the Owner says yes");
    await dialog.getByRole("button", { name: "Yes, use this account" }).click();
    await dialog.getByText("Stripe is connected").waitFor();
    same((await calls(page)).map((c) => [c.name, c.args.token]), [["stripeSignIn:confirm", "token-1"]], "what was sent");
    await dialog.getByRole("button", { name: "Done" }).click();
    await dialog.waitFor({ state: "detached" });
    same(new URL(page.url()).searchParams.get("s"), null, "the one-time part left in the address");
  }, { viewport });
}

await check("payments setup: an account that can't be used says why, and can't be said yes to", async (page) => {
  for (const [refused, words] of [["taken", "Another company on Selestial uses this account"], ["paid_into", "Someone is paid into this account on Selestial"], ["not_ready", "This account can’t take payments yet"], ["expired", "This sign-in expired"], ["country", "This account isn’t in the United States"], ["selestial", "This isn’t your company’s account"]]) {
    await stripeSetup(page, { pending: { ...SIGNED_IN, refused }, at: "&own=confirm&s=t" });
    await page.getByRole("alert").getByText(words).waitFor();
    same(await page.getByRole("button", { name: "Yes, use this account" }).isDisabled(), true, `yes while ${refused}`);
  }
  await stripeSetup(page, { stripe: { state: "active", openedHere: true }, pending: { ...SIGNED_IN, held: 2, moving: { from: "Alpha", savedCards: 0 } }, at: "&own=confirm&s=t" });
  await page.getByText("2 customers’ cards have money on hold in your current account.").waitFor();
  same(await page.getByRole("button", { name: "Yes, use this account" }).isDisabled(), true, "yes while money is held");
  if (shots) await page.screenshot({ path: path.join(shots, "stripe-held.png") });
  await page.getByRole("button", { name: "Not this one" }).click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["stripeSignIn:cancel"], "what Not this one sends");
});

await check("payments setup: a company on the account Selestial opened can change to its own, and its own is finished at Stripe", async (page) => {
  await stripeSetup(page, { stripe: { state: "active", canPayByCard: true, businessName: "Alpha Cleaning", openedHere: true, payoutsEnabled: true }, at: "&own=declined" });
  await page.getByText("You chose not to allow Selestial in Stripe. Nothing changed.").waitFor();
  same(await stripeCard(page).getByRole("button").allInnerTexts(), ["Use my own Stripe account"], "the way to change");
  if (shots) await stripeCard(page).screenshot({ path: path.join(shots, "stripe-opened-here.png") });
  // Contractor pay is only spoken of to a company that has it.
  await stripeCard(page).getByText("Selestial opened this account. You can use one your company already has instead.").waitFor();
  await stripeSetup(page, { stripe: { state: "active", openedHere: true, paysTeam: true } });
  await stripeCard(page).getByText("Selestial opened this account, and Stripe doesn’t let it pay contractors. One your company opened itself can do both.").waitFor();
  await stripeSetup(page, { stripe: { state: "restricted", businessName: "Alpha Cleaning Co.", openedHere: false, problem: "Stripe needs more information before payments can continue." } });
  same(await stripeCard(page).getByRole("link", { name: /Finish in Stripe/ }).getAttribute("href"), "https://dashboard.stripe.com", "where it is finished");
  same(await stripeCard(page).getByRole("button", { name: "Continue in Stripe" }).count(), 0, "Selestial's own set-up pages for it");
});

await check("expense categories: a new category saved twice is kept as one, and typing during a save is kept", async (page) => {
  await page.addInitScript(() => {
    window.__afterCall = {
      "expenses:saveCategories": (answers, args) => {
        const settings = answers["finance:settings"];
        answers["finance:settings"] = { ...settings, settings: { ...settings.settings, expenseCategories: args.categories } };
      },
    };
  });
  await page.goto(`${base}?screen=payments-setup`);
  await page.locator("summary").filter({ hasText: "More options" }).click();
  const save = page.getByRole("button", { name: "Save categories" });
  same(await save.isDisabled(), true, "Save before any edit");
  await page.getByRole("button", { name: "Add a category" }).click();
  const names = page.getByRole("textbox", { name: "Category name" });
  await names.last().fill("Gas");
  // The first save is held, and the name changes while it runs.
  await page.evaluate(() => (window.__holdNext = "expenses:saveCategories"));
  await save.click();
  await settles(async () => (await calls(page)).length, 1, "calls after the first save");
  await names.last().fill("Gas and tolls");
  await page.evaluate(() => window.__release());
  await page.getByText("You have unsaved changes.").waitFor();
  same(await names.last().inputValue(), "Gas and tolls", "the name typed during the save");
  same(await save.isDisabled(), false, "Save after typing during the save");
  await save.click();
  await settles(async () => (await calls(page)).length, 2, "calls after the second save");
  await settles(() => page.getByRole("status").filter({ hasText: /^Saved\.$/ }).count(), 1, "Saved. after the second save");
  const [first, second] = (await calls(page)).map((c) => c.args.categories.filter((c) => /^Gas/.test(c.name)));
  same(first.length, 1, "new categories in the first save");
  same(second.map((c) => c.name), ["Gas and tolls"], "new categories in the second save");
  same(second[0].id, first[0].id, "the new category's id on the second save");
  same(/^cat-[a-z0-9-]{2,36}$/.test(first[0].id), true, `the id is in the server's form (${first[0].id})`);
});

await check("quality standards: a draft's Save is off until it changes, says unsaved then saved, and Discard asks first", async (page) => {
  await page.addInitScript(() => {
    window.__afterCall = {
      "quality:saveDraft": (answers, args) => {
        answers["quality:standard"] = { ...answers["quality:standard"], name: args.name, requirements: args.requirements };
      },
    };
  });
  await page.goto(`${base}?screen=standards`);
  await page.getByRole("button", { name: /^Edit draft v1/ }).click();
  const save = page.getByRole("button", { name: "Save draft" });
  same(await save.isDisabled(), true, "Save draft before any edit");
  await page.getByRole("textbox", { name: "Requirement" }).first().fill("Every checklist item done");
  await page.getByText("You have unsaved changes.").waitFor();
  await save.click();
  await settles(async () => (await calls(page)).map((c) => c.name), ["quality:saveDraft"], "calls");
  await page.getByText("Draft saved. Publish it to use it on visits.").waitFor();
  same(await save.isDisabled(), true, "Save draft right after saving");
  await page.getByRole("button", { name: "Discard draft" }).click();
  await page.getByRole("alertdialog", { name: "Discard this draft?" }).waitFor();
  await page.getByRole("button", { name: "Keep the draft" }).click();
  same((await calls(page)).length, 1, "calls after keeping the draft");
});

const PLAYBOOKS = ["sales", "retention", "dispatch", "quality", "care", "marketing", "recruiter"];
for (const screen of PLAYBOOKS) {
  await check(`${screen} Playbook: every section opens in a browser without an error, and Back returns to the first`, async (page) => {
    await open(page, screen);
    const tabs = page.getByRole("tab");
    const count = await tabs.count();
    truthy(count > 1, "the Playbook should have sections");
    const first = await selected(page);
    same(await visiblePanels(page), 1, "panels showing on the first section");
    for (let i = 1; i < count; i += 1) {
      await tabs.nth(i).click();
      same(await visiblePanels(page), 1, `panels showing on section ${i + 1}`);
    }
    await page.goBack();
    await isSelected(page, await page.evaluate(`(${label})(document.querySelectorAll('[role="tab"]')[${count - 2}])`), "after one Back, the section before the last");
    // Down to the address the page opened on, which names no section.
    for (let i = 0; i < count - 2; i += 1) await page.goBack();
    same(await hash(page), "", "the address after going all the way back");
    await isSelected(page, first, "after going all the way back");
  });
}

for (const screen of PLAYBOOKS) {
  await check(
    `phone: the ${screen} Playbook never scrolls sideways, and every section can be reached`,
    async (page) => {
      await open(page, screen);
      const tabs = page.getByRole("tab");
      const count = await tabs.count();
      for (let i = 0; i < count; i += 1) {
        // The first section is already open.
        if (i > 0) await tabs.nth(i).click();
        const wider = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (wider > 0) throw new Error(`"${await tabs.nth(i).innerText()}" is ${wider}px wider than the screen`);
      }
      if (shots) await page.screenshot({ path: path.join(shots, `phone-${screen}.png`), fullPage: true });
    },
    { viewport: { width: 390, height: 844 } },
  );
}

await check(
  "reduced motion: section tabs and workflow steps do not animate",
  async (page) => {
    await open(page, "sales");
    const tab = await page.getByRole("tab").first().evaluate((node) => getComputedStyle(node).transitionProperty);
    same(tab, "none", "a tab's transition");
    const step = await page.getByRole("button", { name: /Reminder 1/ }).first().evaluate((node) => getComputedStyle(node.firstElementChild).transitionProperty);
    same(step, "none", "a step's transition");
  },
  { reducedMotion: "reduce" },
);

// --- Recovery components (section 26) ---------------------------------------------------------------------

const indicator = (page) => page.locator('[role="status"][aria-live="polite"]').first().innerText().then((text) => text.trim());

await check("recovery: offline, unsaved and saving changes say they wait for the connection; back online they say what they are", async (page) => {
  await open(page, "recovery");
  await page.getByRole("button", { name: "Show unsaved" }).click();
  await settles(() => indicator(page), "Unsaved changes", "unsaved, online");
  await page.context().setOffline(true);
  await settles(() => indicator(page), "Waiting for connection", "unsaved, offline");
  await page.getByRole("button", { name: "Show saving" }).click();
  await settles(() => indicator(page), "Waiting for connection", "saving, offline");
  // A save that finished, or one that needs a person, says so even offline: only waiting work waits.
  await page.getByRole("button", { name: "Show attention" }).click();
  truthy((await indicator(page)).startsWith("Changes need attention"), "attention offline keeps its own words");
  await page.getByRole("button", { name: "Show saving" }).click();
  await page.context().setOffline(false);
  await settles(() => indicator(page), "Saving…", "saving, back online");
});

await check("recovery: the reconnecting notice waits three seconds, warns against submitting twice, and leaves once back online", async (page) => {
  await open(page, "recovery");
  await page.evaluate(() => (window.__inflight = true));
  await page.context().setOffline(true);
  await page.waitForTimeout(1500);
  same(await page.getByText("Reconnecting to Selestial").count(), 0, "a short interruption shows nothing");
  await page.getByText("Reconnecting to Selestial").waitFor({ timeout: 4000 });
  truthy(await page.getByText("A request is still on its way").isVisible(), "the pending request is mentioned");
  await page.context().setOffline(false);
  await settles(() => page.getByText("Reconnecting to Selestial").count(), 0, "the notice once back online");
});

await check("recovery: partly done work names what finished, leaves cancelled work out, and links to what blocks the rest", async (page) => {
  await open(page, "recovery");
  const card = page.getByRole("region", { name: "Partly complete" });
  const text = await card.innerText();
  truthy(text.includes("2 of 3 tasks completed"), `counts the tasks that will run: ${text}`);
  truthy(text.includes("Sales and Care finished their tasks."), `names who finished: ${text}`);
  const link = card.getByRole("link", { name: /Reconnect Gmail/ });
  same(await link.getAttribute("href"), "/app/integrations#gmail", "the blocker's link");
  await link.focus();
  same(await page.evaluate(() => document.activeElement?.tagName), "A", "the link takes keyboard focus");
});

await check("recovery: a connection that needs fixing says what is paused, and its action works from the keyboard", async (page) => {
  await open(page, "recovery");
  const card = page.getByRole("region", { name: "Gmail: Gmail needs reconnecting" });
  truthy((await card.innerText()).includes("Paused: Inbox monitoring"), "what waits is named");
  const button = card.getByRole("button", { name: "Reconnect Gmail" });
  await button.focus();
  await page.keyboard.press("Enter");
  same(await page.evaluate(() => window.__reconnect), 1, "Enter on the action runs it once");
});

await check("QuickBooks: nothing can be turned on until the accounts are chosen, and turning it on sends exactly those", async (page) => {
  await open(page, "quickbooks&answers=quickbooks-setup");
  const on = page.getByRole("button", { name: "Turn on copying" });
  same(await on.isDisabled(), true, "no accounts chosen yet");
  for (const [label, name] of [["Sales go to", "Services"], ["Money received goes to", "Undeposited Funds"]]) {
    await page.getByLabel(label).click();
    await page.getByRole("option", { name, exact: true }).click();
  }
  await page.getByLabel("Copy invoices issued from").fill("2026-12-01");
  if (shots) await page.screenshot({ path: path.join(shots, "quickbooks-setup.png"), fullPage: true });
  await on.click();
  const sent = await page.evaluate(() => window.__calls.find((call) => call.name === "quickbooksSync:turnOn").args);
  same([sent.incomeId, sent.depositId, sent.taxId, sent.from], ["1", "2", null, "2026-12-01"], "what turning on sends");
});

for (const [name, viewport] of [["a desk", { width: 1280, height: 900 }], ["a phone", { width: 390, height: 844 }]])
  await check(`QuickBooks: what wasn't copied says why and what to do, on ${name}`, async (page) => {
    await open(page, "quickbooks&answers=quickbooks-on");
    const list = page.getByRole("region", { name: "Not copied" });
    await list.getByText("Choose the account sales tax goes to").waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, `quickbooks-on-${viewport.width}.png`), fullPage: true });
    await list.getByRole("button", { name: "Try them again" }).click();
    same(await page.evaluate(() => window.__calls.some((call) => call.name === "quickbooksSync:tryAgain")), true, "asks again");
    same(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "fits the width");
  }, { viewport });

await check("recovery: an error far below the button that caused it is brought into view, and one in view moves nothing", async (page) => {
  await open(page, "recovery");
  const press = page.getByRole("button", { name: "Choose a number" });
  const error = page.getByText("Quo didn't accept that number");
  await press.click();
  await page.waitForFunction(() => [...document.querySelectorAll('[role="alert"]')].some((node) => { const box = node.getBoundingClientRect(); return /Quo didn't accept/.test(node.textContent) && box.top >= 0 && box.bottom <= innerHeight; }), null, { timeout: 5000 });
  // Cleared and shown again while in view: the page stays where it is.
  const at = await page.evaluate(() => scrollY);
  await press.evaluate((node) => node.click());
  await error.waitFor({ state: "detached" });
  await press.evaluate((node) => node.click());
  await error.waitFor();
  await page.waitForTimeout(300);
  same(Math.abs((await page.evaluate(() => scrollY)) - at) < 60, true, "an error already in view moves nothing");
});

await check("recovery: steps taken are read aloud by what happened, never as a percentage", async (page) => {
  await open(page, "recovery");
  const list = page.getByRole("list", { name: "Actions taken" });
  const spoken = await list.locator("li").evaluateAll((items) => items.map((item) => item.textContent.replace(/\s+/g, " ").trim()));
  same(spoken, ["Done: Read 12 new emails · 15:00", "Failed: Gmail stopped answering · 15:01", "Waiting: Waiting for Gmail to be reconnected · 15:02"], "the steps as a screen reader hears them");
  same(await page.locator("body").innerText().then((text) => /\d+\s?%/.test(text)), false, "no percentage anywhere");
});

await check(
  "recovery: on a phone, nothing scrolls sideways, offline or not",
  async (page) => {
    await open(page, "recovery");
    await page.context().setOffline(true);
    await page.getByText("Reconnecting to Selestial").waitFor({ timeout: 4500 });
    same(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "fits the width");
  },
  { viewport: { width: 375, height: 740 } },
);

// --- Leaving unsaved edits ---------------------------------------------------------------------------------

const openLeave = (page) => page.goto(`${base}?screen=leave`).then(() => page.getByRole("textbox", { name: "Greeting" }).waitFor());

await check("leaving: a link away from unsaved edits asks first; Keep editing keeps them, Leave goes", async (page) => {
  await openLeave(page);
  const box = page.getByRole("textbox", { name: "Greeting" });
  await box.fill("Hello from Alpha");
  await page.getByRole("link", { name: "Another page" }).click();
  const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await dialog.getByText("Leave without saving?").waitFor();
  truthy((await dialog.innerText()).includes("Your changes to the greeting have not been saved"), "names what would be lost");
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await settles(() => dialog.count(), 0, "dialog after Keep editing");
  same(await box.inputValue(), "Hello from Alpha", "the edits after Keep editing");
  same(new URL(page.url()).pathname, "/", "still on the page");
  // A link within the same page never asks.
  await page.getByRole("link", { name: "Further down this page" }).click();
  same(await dialog.count(), 0, "a link within the page");
  await page.getByRole("link", { name: "Another page" }).click();
  await dialog.getByRole("button", { name: "Leave without saving" }).click();
  await settles(() => new URL(page.url()).pathname, "/app/other", "where Leave goes");
});

await check("leaving: closing the tab with unsaved edits asks the browser to confirm; with none it closes freely", async (page) => {
  await openLeave(page);
  const asked = [];
  page.on("dialog", async (dialog) => {
    asked.push(dialog.type());
    await dialog.dismiss();
  });
  // A clean form: closing doesn't ask.
  await page.getByRole("textbox", { name: "Greeting" }).fill("x");
  await page.getByRole("textbox", { name: "Greeting" }).fill("");
  await page.close({ runBeforeUnload: true });
  await new Promise((resolve) => setTimeout(resolve, 300));
  same(asked, [], "a clean form closes without asking");
  const second = await page.context().newPage();
  const seen = [];
  second.on("dialog", async (dialog) => {
    seen.push(dialog.type());
    await dialog.dismiss();
  });
  await openLeave(second);
  await second.getByRole("textbox", { name: "Greeting" }).fill("Unsaved words");
  // The page tells the browser it now has something to confirm a moment after the edit. A close sent in the same instant,
  // faster than a person can be, sometimes overtook that on a busy machine and closed without asking.
  await second.waitForTimeout(100);
  await second.close({ runBeforeUnload: true });
  await settles(() => seen, ["beforeunload"], "the browser's own confirmation");
});

// Every setup and playbook screen this harness can draw opens without a page error at a desk and a phone width; with a
// screenshots folder, each is saved, so a layout review can see all of them, not only the ones a check walks through.
await check("setup and playbook screens open at desk and phone widths", async (page) => {
  for (const screen of ["sales", "retention", "dispatch", "quality", "care", "marketing", "recruiter", "pricing", "coverage", "payments-setup", "standards"]) {
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
      await open(page, screen);
      await page.waitForTimeout(150);
      if (shots) await page.screenshot({ path: path.join(shots, `gallery-${screen}-${width}.png`), fullPage: true });
    }
  }
});

const { checkWorkspaces } = await import("./check-workspaces.mjs");
await checkWorkspaces({check,base,shots});
const { checkStudio } = await import("./check-studio.mjs");
await checkStudio({ check, base, shots });
const { checkSidebar } = await import("./check-sidebar.mjs");
await checkSidebar({ check, base, shots });
const { checkTestingCenter } = await import("./check-testing-center.mjs");
await checkTestingCenter({ check, base, shots });
const { checkSupport } = await import("./check-support.mjs");
await checkSupport({ check, base, shots });
const { checkSupportEmail } = await import("./check-support-email.mjs");
await checkSupportEmail({ check, base, shots });
const { checkReleases } = await import("./check-releases.mjs");
await checkReleases({ check, base, shots });
await browser.close();
server.close();
console.log(results.join("\n"));
// Every place this file calls check() ran at least once: a run that silently checked less proves less.
const defined = (readFileSync(fileURLToPath(import.meta.url), "utf8").match(/^\s*await check\(/gm) ?? []).length;
if (results.length < defined && !process.env.INTERACTION_ONLY) {
  console.error(`\nOnly ${results.length} checks ran; this file defines at least ${defined}. A run that checked less does not pass.`);
  process.exit(1);
}
if (failures.length) {
  console.error(`\n${failures.length} of ${results.length} failed:\n\n${failures.join("\n\n")}`);
  process.exit(1);
}
console.log(`\nAll ${results.length} checks passed.`);
