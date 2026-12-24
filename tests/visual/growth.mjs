/**
 * Growth's visual check: phone and desktop screenshots of the real Staff › Growth screens, drawn from what the test
 * backend answered (convex/growthScreens.test.ts: mock providers, example.com and 555 test recipients; nothing
 * reaches a real prospect or provider).
 *
 *   GROWTH_SCREENS_OUT=tests/fixtures/growthScreens.json npx vitest run convex/growthScreens.test.ts
 *   node tests/visual/growth.mjs docs/screenshots/growth
 *
 * The screens are bundled with Vite over the interaction harness's stand-ins for "convex/react" and "next/*"
 * (tests/interaction/mocks), with the app's own stylesheet, inside the Growth frame but outside the signed-in staff
 * shell (no sidebar). The browser's clock is the fixture's. It fails on a page error, a query the fixture has no
 * answer for, or a screen wider than the phone.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const mocks = path.join(root, "tests/interaction/mocks");
const require = createRequire(path.join(root, "package.json"));
const { chromium } = require("playwright");
const { build } = await import(require.resolve("vite"));
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");

const shots = process.argv[2];
if (!shots) throw new Error("Usage: node tests/visual/growth.mjs <screenshot-directory>");
mkdirSync(shots, { recursive: true });
const out = mkdtempSync(path.join(tmpdir(), "growth-visual-"));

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
  build: { outDir: out, emptyOutDir: false, minify: false, sourcemap: false, rollupOptions: { input: path.join(here, "growth-entry.tsx"), output: { entryFileNames: "app.js", format: "es" } } },
});
const css = path.join(root, "src/app/globals.css");
writeFileSync(path.join(out, "app.css"), (await postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css })).css);

const fixture = JSON.parse(readFileSync(path.join(root, "tests/fixtures/growthScreens.json"), "utf8"));
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css">
<style>@font-face { font-family: "Inter Display"; src: url("/font.woff2") format("woff2"); font-weight: 100 900; font-variation-settings: "opsz" 32; }
:root { --font-sans: "Inter Display"; --font-mono: ui-monospace, monospace; }</style><script>
window.__ids = ${JSON.stringify(fixture.ids)};
window.__answers = Object.assign(${JSON.stringify(fixture.answers)}, ${JSON.stringify(fixture.variants)}[new URLSearchParams(location.search).get("answers")]);
window.__calls = [];</script></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div data-app-text data-operator class="flex min-h-screen flex-col">
<main class="@container/main mx-auto w-full max-w-(--app-width-wide) flex-1 px-app-gutter pt-6 pb-10"><div id="root"></div></main></div>
<script type="module" src="/app.js"></script></body></html>`;

const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const server = createServer((request, response) => {
  const name = new URL(request.url ?? "/", "http://x").pathname;
  if (name === "/font.woff2") {
    response.writeHead(200, { "content-type": "font/woff2" });
    response.end(readFileSync(path.join(root, "src/fonts/InterVariable.woff2")));
    return;
  }
  const file = name.slice(1);
  // Built files and public files by name; every other address is the page (the screens read their own address).
  const built = path.join(out, path.normalize(file));
  const pub = path.join(root, "public", path.normalize(file));
  const found = file && existsSync(built) ? built : file && existsSync(pub) && path.extname(file) ? pub : null;
  if (found) {
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    response.end(readFileSync(found));
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  response.end(html);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const ana = fixture.answers["growthInbox:threads"].find((row) => row.prospectId === fixture.ids.ana);
const SCREENS = [
  ["01-overview", "/staff/growth", "overview"],
  ["02-contacts", "/staff/growth/contacts", "contacts"],
  ["03-contact", `/staff/growth/contacts/${fixture.ids.lena}`, "contact", "lena"],
  ["04-contact-checkout", `/staff/growth/contacts/${fixture.ids.kai}`, "contact-kai", "kai"],
  ["05-scope", `/staff/growth/contacts/${fixture.ids.kai}/scope`, "scope"],
  ["06-pipeline-sales", "/staff/growth/pipeline", "pipeline"],
  ["07-pipeline-implementation", "/staff/growth/pipeline?view=implementation", "pipeline", "implementation"],
  ["08-inbox", `/staff/growth/inbox?thread=${ana.id}`, "inbox"],
  ["09-journeys", "/staff/growth/journeys", "journeys"],
  ["10-journey", `/staff/growth/journeys/${fixture.ids.journey}`, "journey"],
  ["11-import-review", `/staff/growth/contacts/import?id=${fixture.ids.importId}`, "import"],
  ["12-campaigns", "/staff/growth/campaigns", "campaigns"],
  ["13-revenue", "/staff/growth/revenue", "revenue"],
  ["14-settings", "/staff/growth/settings", "settings"],
  ["15-bookings", "/staff/growth/settings/booking", "booking"],
];
const SIZES = [
  ["desktop", { width: 1440, height: 1000 }, 2],
  ["phone", { width: 390, height: 844 }, 2],
];

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const failures = [];
for (const [name, address, screen, answers] of SCREENS) {
  for (const [size, viewport, deviceScaleFactor] of SIZES) {
    const context = await browser.newContext({ viewport, deviceScaleFactor });
    await context.clock.install({ time: fixture.now });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const url = new URL(`${base}${address}`);
    url.searchParams.set("screen", screen);
    if (answers) url.searchParams.set("answers", answers);
    await page.goto(url.href, { waitUntil: "networkidle" });
    await page.locator("h1").first().waitFor({ timeout: 10_000 }).catch(() => errors.push("No heading appeared"));
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const unanswered = await page.evaluate(() => window.__unanswered ?? []);
    if (unanswered.length) errors.push(`No fixture answer for: ${unanswered.join(", ")}`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) errors.push(`${wide}px wider than the screen`);
    await page.screenshot({ path: path.join(shots, `${name}-${size}.png`), fullPage: true });
    if (errors.length) failures.push(`${name} (${size}):\n  ${errors.join("\n  ")}`);
    else console.log(`ok   ${name} (${size})`);
    await context.close();
  }
}
await browser.close();
server.close();
if (failures.length) {
  console.error(`\n${failures.length} screen(s) failed:\n${failures.join("\n")}`);
  process.exitCode = 1;
}
