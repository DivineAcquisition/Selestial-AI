/**
 * Objectives in a real browser, without signing in: Today's section, the Recruiter home's section, the plan card,
 * the list and the detail page, bundled with Vite and driven with Playwright. "convex/react" answers from
 * tests/fixtures/objectivesScreens.json (written by convex/objectivesScreens.test.ts through the real backend) and
 * records every mutation instead of sending it; the chat records what would be put in its composer.
 *
 *   node tests/objectives/run.mjs [screenshot-directory]
 *
 * What it covers: a starter fills the request, and a request only opens in a chat (Selestial AI's composer, or
 * Recruiter's own chat on the Recruiter plan), never sent; Start sends the reviewed revision once; Adjust sends
 * nothing; Stop and the Owner's stop ask first and say what they leave alone; Office sees nothing and a Manager gets
 * no Owner's stop; keyboard; no sideways scrolling on a phone; on a Care request, a person logs a call only once
 * they say how it went. What it cannot cover: anything the real backend, sign-in or Next.js routing decides (convex/objectives.test.ts).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const mocks = path.resolve(here, "../interaction/mocks");
const require = createRequire(path.join(root, "package.json"));
const { chromium } = require("playwright");
const { build } = await import(require.resolve("vite"));
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const out = mkdtempSync(path.join(tmpdir(), "objectives-"));

await build({
  root: here,
  logLevel: "warn",
  configFile: false,
  define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env": "{}" },
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${path.join(root, "src")}/` },
      { find: /^convex\/react$/, replacement: path.join(mocks, "convex-react.tsx") },
      { find: /^next\/navigation$/, replacement: path.join(mocks, "next-navigation.ts") },
      { find: /^next\/link$/, replacement: path.join(mocks, "next-link.tsx") },
      { find: /^next\/image$/, replacement: path.join(mocks, "next-image.tsx") },
    ],
  },
  build: { outDir: out, emptyOutDir: false, minify: false, sourcemap: false, rollupOptions: { input: path.join(here, "entry.tsx"), output: { entryFileNames: "app.js", format: "es" } } },
});

const css = path.join(root, "src/app/globals.css");
writeFileSync(path.join(out, "app.css"), (await postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css })).css);
const fixture = JSON.parse(readFileSync(path.join(root, "tests/fixtures/objectivesScreens.json"), "utf8"));
const care = JSON.parse(readFileSync(path.join(root, "tests/fixtures/careScreens.json"), "utf8"));
writeFileSync(
  path.join(out, "index.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css"><script>
const sets = ${JSON.stringify({
  draft: fixture.draft,
  started: fixture.started,
  // A plan with Company Chat sends requests to the Selestial AI composer.
  chat: { ...fixture.started, "objectives:starters": { ...fixture.started["objectives:starters"], via: "chat" } },
  // status answers canStop only for the Owner.
  manager: { ...fixture.started, "objectives:status": { ...fixture.started["objectives:status"], canStop: false } },
  // A Care complaint a person already called about (convex/careScreens.test.ts).
  care: { "clientCare:detail": care.details.complaint },
})};
window.__answers = sets[new URLSearchParams(location.search).get("answers") ?? "started"];
window.__objectiveId = ${JSON.stringify(fixture.objectiveId)}; window.__calls = []; window.__asked = [];
</script></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div data-app-text data-operator class="flex min-h-screen flex-col">
<main class="@container/main mx-auto w-full max-w-(--app-width-wide) flex-1 px-app-gutter pt-6 pb-10"><div id="root"></div></main></div>
<script type="module" src="/app.js"></script></body></html>`,
);

const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg" };
const server = createServer((request, response) => {
  const name = new URL(request.url ?? "/", "http://x").pathname;
  const file = name === "/" ? "index.html" : name.slice(1);
  try {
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

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const results = [];
const failures = [];
const PHONE = { width: 390, height: 844 };

async function check(name, run, { viewport = { width: 1280, height: 900 }, reducedMotion = "no-preference", now = fixture.now } = {}) {
  const context = await browser.newContext({ viewport, reducedMotion });
  const page = await context.newPage();
  // The fixture's own "now", so "updated 1 hour ago" reads as it did on the backend.
  await page.clock.install({ time: now });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  try {
    await run(page);
    if (errors.length) throw new Error(`The page reported errors:\n${errors.join("\n")}`);
    const unanswered = await page.evaluate(() => window.__unanswered ?? []);
    if (unanswered.length) throw new Error(`Queries without an answer in the fixture: ${unanswered.join(", ")}`);
    results.push(`ok   ${name}`);
  } catch (error) {
    results.push(`FAIL ${name}`);
    failures.push(`${name}\n  ${String(error?.message ?? error).split("\n").join("\n  ")}`);
    if (shots) await page.screenshot({ path: path.join(shots, `fail-${slug(name)}.png`), fullPage: true }).catch(() => undefined);
  }
  await context.close();
}

const slug = (text) => text.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
function same(actual, expected, what) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function truthy(value, what) {
  if (!value) throw new Error(what);
}
const open = async (page, screen, answers = "started", role = answers === "manager" ? "manager" : "owner") => {
  await page.goto(`${base}?screen=${screen}&answers=${answers}&role=${role}`);
  await page.locator("#root *").first().waitFor();
};
const calls = (page) => page.evaluate(() => window.__calls);
const asked = (page) => page.evaluate(() => window.__asked);
const noSidewaysScroll = async (page, what) => {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  truthy(wide <= 1, `${what} scrolls sideways by ${wide}px on a phone`);
};

const starters = fixture.started["objectives:starters"];
const detail = fixture.started["objectives:detail"];

await check("Today: a starter fills the request, and the request opens in Recruiter's chat without being sent", async (page) => {
  await open(page, "today");
  await page.getByRole("heading", { name: "What would you like your team to accomplish?" }).waitFor();
  const starter = starters.starters[0];
  await page.getByRole("button", { name: starter.label }).click();
  same(await page.getByLabel("Describe what you want accomplished").inputValue(), starter.text, "the request after a starter");
  // On the Recruiter plan Company Chat isn't included, so the request opens in Recruiter's own chat as a draft.
  same(starters.via, "recruiter", "where the fixture's requests go");
  await page.getByRole("button", { name: "Plan it with Recruiter" }).click();
  // Words for the message box, addressed to Recruiter. They are never in an address.
  same(await asked(page), [{ to: "recruiter", text: starter.text, about: [] }], "where the request went");
  same(await calls(page), [], "what was sent to the backend");
});

await check("Today: an empty request can't be sent, and the active objective links to its page", async (page) => {
  await open(page, "today");
  truthy(await page.getByRole("button", { name: "Plan it with Recruiter" }).isDisabled(), "the button is disabled while the request is empty");
  const row = page.getByRole("link", { name: new RegExp(detail.title) });
  same(await row.getAttribute("href"), detail.href, "the active objective's link");
});

await check("Today on Company Chat: Enter puts the request in the Selestial AI composer, and nothing is sent", async (page) => {
  await open(page, "today", "chat");
  await page.getByRole("button", { name: "Plan it with Selestial AI" }).waitFor();
  const input = page.getByLabel("Describe what you want accomplished");
  await input.fill("I need three weekend cleaners ready by April 30");
  await input.press("Enter");
  same(await asked(page), [{ text: "I need three weekend cleaners ready by April 30", about: [] }], "what went to the chat composer");
  same(await input.inputValue(), "", "the request after sending");
  same(await calls(page), [], "what was sent to the backend");
});

await check("Recruiter page: Recruiter's own question", async (page) => {
  await open(page, "agent-home");
  await page.getByRole("heading", { name: "What should Recruiter accomplish?" }).waitFor();
});

await check("Office staff see no objectives section", async (page) => {
  await page.goto(`${base}?screen=today&answers=started&role=office`);
  await page.waitForTimeout(200);
  same(await page.getByRole("heading", { name: /accomplish/ }).count(), 0, "objective headings for Office");
});

await check("Plan card: says what stays with the owner, and Start sends the reviewed revision once", async (page) => {
  await open(page, "plan", "draft");
  await page.getByRole("heading", { name: /What stays with you/i }).waitFor();
  await page.getByText(/nothing runs and nothing is sent until you press Start objective/i).waitFor();
  const start = page.getByRole("button", { name: "Start objective" });
  await start.focus();
  await page.keyboard.press("Enter");
  same((await calls(page)).map((call) => [call.name, call.args.revision]), [["objectives:start", fixture.draft["objectives:plan"].revision]], "what Start sent");
});

await check("Plan card: Adjust goes to the objective's page, and nothing is sent until a button is pressed", async (page) => {
  await open(page, "plan", "draft");
  same(await page.getByRole("link", { name: "Adjust" }).getAttribute("href"), detail.href, "where Adjust goes");
  await page.getByRole("button", { name: "Discard" }).waitFor();
  same(await calls(page), [], "what was sent");
});

await check("Detail: progress, evidence and activity read from the records", async (page) => {
  await open(page, "detail");
  await page.getByRole("heading", { name: detail.title }).waitFor();
  await page.getByText(detail.evidence[0].words).first().waitFor();
  for (const row of detail.activity.slice(0, 3)) await page.getByText(row.words).first().waitFor();
});

await check("Detail: Stop asks first and says what it leaves alone; Pause sends one pause", async (page) => {
  await open(page, "detail");
  await page.getByRole("button", { name: "Stop objective" }).click();
  await page.getByText(/Stopping ends the objective only/).waitFor();
  same(await calls(page), [], "sent before confirming");
  await page.getByRole("button", { name: "Keep it" }).click();
  await page.getByRole("button", { name: "Pause" }).click();
  same((await calls(page)).map((call) => call.name), ["objectives:pause"], "what Pause sent");
});

await check("List: the open objective, and the Owner's stop asks first", async (page) => {
  await open(page, "list");
  await page.getByRole("link", { name: new RegExp(detail.title) }).waitFor();
  await page.getByRole("button", { name: "Stop all objective work" }).click();
  const confirm = page.getByRole("group", { name: "Confirm: stop all objective work" });
  await confirm.getByText(/other work carries on/).waitFor();
  same(await calls(page), [], "sent before confirming");
  await confirm.getByRole("button", { name: "Stop objective work" }).click();
  same((await calls(page)).map((call) => [call.name, call.args.stopped]), [["objectives:setStopped", true]], "what the stop sent");
});

await check("List: a Manager doesn't get the Owner's stop", async (page) => {
  await open(page, "list", "manager");
  await page.getByRole("link", { name: new RegExp(detail.title) }).waitFor();
  same(await page.getByRole("button", { name: "Stop all objective work" }).count(), 0, "the Owner's stop for a Manager");
});

await check("Care request: a logged call is shown as a person's step, and Log a call sends nothing until they say how it went", async (page) => {
  await open(page, "care-request", "care");
  await page.getByText("Permission: Logged by a person").waitFor();
  await page.getByRole("button", { name: "Log a call" }).click();
  await page.getByRole("button", { name: "Log the call" }).click();
  await page.getByText("Choose how the call went.").waitFor();
  same(await calls(page), [], "sent before choosing how the call went");
  await page.getByRole("radio", { name: "Spoke with the client" }).click();
  await page.getByLabel("When was the call?").click();
  await page.getByRole("option", { name: "30 minutes ago" }).click();
  await page.getByLabel(/What was said/).fill("Confirmed Thursday works.");
  await page.getByRole("button", { name: "Log the call" }).click();
  same((await calls(page)).map((call) => [call.name, call.args.outcome, call.args.minutesAgo, call.args.note]), [["clientCare:logCall", "reached", 30, "Confirmed Thursday works."]], "what Log the call sent");
  same(await page.getByRole("button", { name: "Log the call" }).count(), 0, "the form after logging");
}, { now: care.now });

await check("Phone: the Care request with Log a call open doesn't scroll sideways", async (page) => {
  await open(page, "care-request", "care");
  await page.getByRole("button", { name: "Log a call" }).click();
  await page.getByRole("button", { name: "Log the call" }).waitFor();
  await noSidewaysScroll(page, "care-request");
}, { viewport: PHONE, now: care.now });

for (const [screen, answers] of [["today", "started"], ["plan", "draft"], ["detail", "started"], ["list", "started"]]) {
  await check(`Phone: ${screen} doesn't scroll sideways`, async (page) => {
    await open(page, screen, answers);
    await page.waitForTimeout(150);
    await noSidewaysScroll(page, screen);
  }, { viewport: PHONE });
}

await check("Reduced motion: the detail page renders without errors", async (page) => {
  await open(page, "detail");
  await page.getByRole("heading", { name: detail.title }).waitFor();
}, { reducedMotion: "reduce" });

// Screenshots a person will look at: the device's real density.
if (shots) {
  for (const [screen, answers, viewport] of [
    ["today", "started", { width: 1280, height: 900 }],
    ["agent-home", "started", { width: 1280, height: 900 }],
    ["plan", "draft", { width: 1280, height: 900 }],
    ["plan-compact", "draft", { width: 1280, height: 900 }],
    ["detail", "started", { width: 1280, height: 900 }],
    ["list", "started", { width: 1280, height: 900 }],
    ["detail", "started", PHONE],
    ["plan", "draft", PHONE],
  ]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await page.clock.install({ time: fixture.now });
    await open(page, screen, answers);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(shots, `${screen}-${viewport.width}.png`), fullPage: true });
    await context.close();
  }
  for (const viewport of [{ width: 1280, height: 900 }, PHONE]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await page.clock.install({ time: care.now });
    await open(page, "care-request", "care");
    await page.getByRole("button", { name: "Log a call" }).click();
    await page.getByRole("radio", { name: "Spoke with the client" }).click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(shots, `care-log-call-${viewport.width}.png`), fullPage: true });
    await context.close();
  }
}

await browser.close();
server.close();
console.log(results.join("\n"));
if (failures.length) {
  console.error(`\n${failures.length} failed:\n\n${failures.join("\n\n")}`);
  process.exit(1);
}
console.log(`\nAll ${results.length} checks passed.`);
