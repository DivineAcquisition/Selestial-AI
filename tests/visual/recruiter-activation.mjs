/**
 * Recruiter activation screens at a phone (390px) and a desktop (1440px) width: the Free start card, the confirmation
 * with its card-check disclosure, the bank's approval step, each question of the guided setup, and the finished setup
 * (docs/recruiter/14-activation-repairs.md). Built like ./app.mjs: Vite over the interaction harness's stand-ins, the
 * app's own stylesheet, made-up records from ./recruiter-activation-entry.tsx. Nothing signs in, nothing reaches
 * Stripe or Convex.
 *
 *   node tests/visual/recruiter-activation.mjs <screenshot-directory>
 *
 * It fails on a page error or a screen wider than its viewport.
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
if (!shots) throw new Error("Usage: node tests/visual/recruiter-activation.mjs <screenshot-directory>");
mkdirSync(shots, { recursive: true });
const out = mkdtempSync(path.join(tmpdir(), "recruiter-activation-"));

await build({
  root: here,
  logLevel: "warn",
  configFile: false,
  define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env": "{}" },
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${path.join(root, "src")}/` },
      { find: /^convex\/react$/, replacement: path.join(here, "mocks/convex-react.tsx") },
      { find: /^next\/navigation$/, replacement: path.join(mocks, "next-navigation.ts") },
      { find: /^next\/link$/, replacement: path.join(mocks, "next-link.tsx") },
      { find: /^next\/image$/, replacement: path.join(mocks, "next-image.tsx") },
      { find: /^@clerk\/nextjs$/, replacement: path.join(here, "mocks/clerk.tsx") },
      { find: /^@stripe\/stripe-js$/, replacement: path.join(here, "mocks/stripe-js.ts") },
      { find: /^@stripe\/react-stripe-js$/, replacement: path.join(here, "mocks/react-stripe-js.tsx") },
    ],
  },
  build: { outDir: out, emptyOutDir: false, minify: false, sourcemap: false, rollupOptions: { input: path.join(here, "recruiter-activation-entry.tsx"), output: { entryFileNames: "app.js", format: "es" } } },
});
const css = path.join(root, "src/app/globals.css");
writeFileSync(path.join(out, "app.css"), (await postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css })).css);

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css">
<style>@font-face { font-family: "Inter Variable"; src: url("/font.woff2") format("woff2"); font-weight: 100 900; font-display: block; }
:root { --font-sans: "Inter Variable"; --font-mono: ui-monospace, monospace; }</style></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div id="root"></div>
<script type="module" src="/app.js"></script></body></html>`;

const TYPES = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2" };
const server = createServer((request, response) => {
  const name = new URL(request.url ?? "/", "http://x").pathname;
  if (name === "/font.woff2") {
    response.writeHead(200, { "content-type": "font/woff2" });
    response.end(readFileSync(path.join(root, "src/fonts/InterVariable.woff2")));
    return;
  }
  const file = name.slice(1);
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

// A screen name with "@dark" is drawn in the dark theme.
const ONLY = process.env.SCREENS ? process.env.SCREENS.split(",") : null;
// free-start: no card on file, Stripe's form open. free-start-card: a card on file. free-start-consent: Change on it.
const SCREENS = ["free-start", "free-start-card", "free-start-consent", "free-start@dark", "confirm", "bank-approval", ...["website", "place", "kind", "people", "terms", "days", "duties", "pay", "inbox", "link", "review"].map((at) => `ask-${at}`), "ask-terms@dark", "ask-days@dark", "ask-pay@dark", "ask-review@dark", "completed", "completed@dark"].filter((name) => !ONLY || ONLY.includes(name));
const SIZES = [["320", { width: 320, height: 720 }], ["390", { width: 390, height: 844 }], ["1440", { width: 1440, height: 900 }]];
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const problems = [];
const todo = SCREENS.flatMap((screen) => SIZES.map(([size, viewport]) => ({ screen, size, viewport })));
async function draw() {
  for (let next = todo.shift(); next; next = todo.shift()) {
    const { screen, size, viewport } = next;
    const [name, theme] = screen.split("@");
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, timezoneId: "America/New_York", colorScheme: theme === "dark" ? "dark" : "light" });
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(`${screen}@${size}: ${error.message}`));
    await page.goto(`${base}/app/recruiter-start?screen=${name}${theme ? `&theme=${theme}` : ""}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(400);
    if (name === "free-start-consent") {
      await page.getByRole("button", { name: /^Change payment method/ }).click();
      await page.waitForTimeout(200);
    }
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${screen}@${size}: ${wide}px wider than the viewport`);
    await page.screenshot({ path: path.join(shots, `${name}${theme ? `-${theme}` : ""}-${size}.png`), fullPage: true });
    if (screen === "bank-approval") problems.push(...(await page.evaluate(() => (window.__calls ?? []).filter((c) => c.name === "billingCardCheck:authenticated").length === 1 ? [] : ["bank-approval: the server wasn't asked to read the bank's answer"])).map((p) => `${p}@${size}`));
    await context.close();
  }
}
await Promise.all(Array.from({ length: 4 }, draw));
await browser.close();
server.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Wrote ${SCREENS.length * SIZES.length} screenshots to ${shots}`);
