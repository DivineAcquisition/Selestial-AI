/**
 * Objectives in a real browser, without signing in: Today's section, the Recruiter home's section, the plan card,
 * the list and the detail page, bundled with Vite and driven with Playwright. "convex/react" answers from
 * tests/fixtures/objectivesScreens.json (written by convex/objectivesScreens.test.ts through the real backend) and
 * records every mutation instead of sending it; the chat records what would be put in its composer.
 *
 *   node tests/objectives/run.mjs [screenshot-directory]
 *
 * What it covers: a starter fills the request and Ask only opens it in the chat; Start sends the reviewed revision
 * and its hash, once; Adjust and Keep as draft send nothing; progress is announced to screen readers; a control
 * says what it will do before it's confirmed; Check now and follow-up; keyboard focus; no sideways scrolling on a
 * phone. What it cannot cover: anything the real backend, sign-in or Next.js routing decides (convex/objectives.test.ts).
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
const plan = fixture.draft["objectives:plan"];
writeFileSync(
  path.join(out, "index.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css"><script>
const sets = ${JSON.stringify({ draft: fixture.draft, started: fixture.started })};
window.__answers = sets[new URLSearchParams(location.search).get("answers") ?? "started"];
window.__objectiveId = ${JSON.stringify(fixture.objectiveId)}; window.__revision = ${JSON.stringify(plan.shown.revision)}; window.__calls = []; window.__asked = [];
</script></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div data-app-text class="flex min-h-screen flex-col">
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

async function check(name, run, { viewport = { width: 1280, height: 900 }, reducedMotion = "no-preference" } = {}) {
  const context = await browser.newContext({ viewport, reducedMotion });
  const page = await context.newPage();
  // The fixture's own "now", so "updated 1 hour ago" reads as it did on the backend.
  await page.clock.install({ time: fixture.now });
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
const open = async (page, screen, answers = "started") => {
  await page.goto(`${base}?screen=${screen}&answers=${answers}`);
  await page.locator("#root *").first().waitFor();
};
const calls = (page) => page.evaluate(() => window.__calls);
const asked = (page) => page.evaluate(() => window.__asked);
const noSidewaysScroll = async (page, what) => {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  truthy(wide <= 1, `${what} scrolls sideways by ${wide}px on a phone`);
};

await check("Today: a starter fills the request, and Ask only opens it in the chat", async (page) => {
  await open(page, "today");
  await page.getByRole("heading", { name: "What would you like your team to accomplish?" }).waitFor();
  const starter = fixture.started["objectives:today"].starters[0].text;
  await page.getByRole("button", { name: starter }).click();
  same(await page.getByLabel("Describe what you want accomplished").inputValue(), starter, "the request after a starter");
  await page.getByRole("button", { name: "Open in Selestial AI" }).click();
  same(await asked(page), [starter], "what went to the chat composer");
  same(await calls(page), [], "what was sent to the backend");
  const row = page.getByRole("link", { name: /Get 2 weekday cleaners ready/ });
  same(await row.getAttribute("href"), `/app/objectives/${fixture.objectiveId}`, "the active objective's link");
  truthy((await row.textContent()).includes("1 of 2"), "the row says how far it has come");
});

await check("Today: an empty request can't be sent, and Enter sends a typed one", async (page) => {
  await open(page, "today");
  truthy(await page.getByRole("button", { name: "Open in Selestial AI" }).isDisabled(), "Ask is disabled while the request is empty");
  const input = page.getByLabel("Describe what you want accomplished");
  await input.fill("I need three weekend cleaners ready by April 30");
  await input.press("Enter");
  same(await asked(page), ["I need three weekend cleaners ready by April 30"], "what went to the chat composer");
  same(await input.inputValue(), "", "the request after sending");
});

await check("Recruiter home: Recruiter's own question and objectives", async (page) => {
  await open(page, "agent-home");
  await page.getByRole("heading", { name: "What would you like Recruiter to accomplish?" }).waitFor();
  await page.getByRole("link", { name: /Get 2 weekday cleaners ready/ }).waitFor();
});

await check("Plan card: says what it will do and what stays with the owner, and Start sends the reviewed plan once", async (page) => {
  await open(page, "plan", "draft");
  await page.getByRole("heading", { name: "What stays with you" }).waitFor();
  for (const keep of plan.shown.ownerKeeps) await page.getByText(keep, { exact: true }).first().waitFor();
  await page.getByText(plan.shown.firstActions).waitFor();
  const start = page.getByRole("button", { name: "Start objective" });
  // Keyboard: Start can be reached and pressed without a mouse.
  await start.focus();
  await page.keyboard.press("Enter");
  same(
    (await calls(page)).map((call) => [call.name, call.args.revision, call.args.bindsTo]),
    [["objectives:activate", plan.shown.revision, plan.shown.bindsTo]],
    "what Start sent",
  );
});

await check("Plan card: Adjust opens the form and Keep as draft sends nothing", async (page) => {
  await open(page, "plan", "draft");
  await page.getByRole("button", { name: "Keep as draft" }).click();
  await page.getByRole("button", { name: "Saved as a draft" }).waitFor();
  const adjust = page.getByRole("button", { name: "Adjust" });
  await adjust.click();
  same(await adjust.getAttribute("aria-expanded"), "true", "Adjust's expanded state");
  await page.getByLabel("How many").waitFor();
  same(await calls(page), [], "what was sent");
});

await check("Detail: progress for screen readers, what's next, evidence and activity", async (page) => {
  await open(page, "detail");
  const bar = page.getByRole("progressbar").first();
  same([await bar.getAttribute("aria-valuenow"), await bar.getAttribute("aria-valuemax")], ["1", "2"], "the progress bar's values");
  await page.getByText("Maria is ready for assignments").first().waitFor();
  await page.getByText(/Checked against your records/).waitFor();
});

await check("Detail: a control says what happens before it's confirmed, then sends one control", async (page) => {
  await open(page, "detail");
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const confirm = page.getByRole("group", { name: "Confirm: Pause" });
  for (const line of fixture.started["objectives:controlEffects"]) await confirm.getByText(line).waitFor();
  same(await calls(page), [], "sent before confirming");
  await confirm.getByRole("button", { name: "Keep it as it is" }).click();
  truthy(!(await confirm.isVisible()), "the confirmation closes on Keep it as it is");
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "Pause it" }).click();
  same((await calls(page)).map((call) => [call.name, call.args.action]), [["objectives:control", "pause"]], "what Pause it sent");
});

await check("Detail: Check now asks for a fresh check, and a follow-up opens in the chat", async (page) => {
  await open(page, "detail");
  await page.getByRole("button", { name: "Check now" }).click();
  same((await calls(page)).map((call) => call.name), ["objectives:refresh"], "what Check now sent");
  await page.getByLabel("Ask about or change this objective").fill("Why are we behind?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const title = fixture.started["objectives:detail"].row.title;
  same(await asked(page), [`About my objective "${title}": Why are we behind?`], "what went to the chat composer");
});

await check("List: open objectives with a link to each", async (page) => {
  await open(page, "list");
  await page.getByRole("link", { name: /Get 2 weekday cleaners ready/ }).waitFor();
});

for (const [screen, answers] of [["today", "started"], ["plan", "draft"], ["detail", "started"], ["list", "started"]]) {
  await check(`Phone: ${screen} doesn't scroll sideways`, async (page) => {
    await open(page, screen, answers);
    await page.waitForTimeout(150);
    await noSidewaysScroll(page, screen);
  }, { viewport: PHONE });
}

await check("Reduced motion: the detail page renders without errors", async (page) => {
  await open(page, "detail");
  await page.getByRole("progressbar").first().waitFor();
}, { reducedMotion: "reduce" });

// Screenshots a person will look at: the device's real density.
if (shots) {
  for (const [screen, answers, viewport] of [
    ["today", "started", { width: 1280, height: 900 }],
    ["agent-home", "started", { width: 1280, height: 900 }],
    ["plan", "draft", { width: 1280, height: 900 }],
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
}

await browser.close();
server.close();
console.log(results.join("\n"));
if (failures.length) {
  console.error(`\n${failures.length} failed:\n\n${failures.join("\n\n")}`);
  process.exit(1);
}
console.log(`\nAll ${results.length} checks passed.`);
