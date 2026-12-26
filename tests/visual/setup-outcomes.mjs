/**
 * Multi-agent setup screens at 320, 390, 768 and 1440px: the first screen on Operate and Launch, the Baltimore request
 * read into chips, the hiring questions with another outcome's group, and every chosen outcome after the build
 * (docs/setup/multi-agent-onboarding.md). Built like ./recruiter-activation.mjs, from ./setup-outcomes-entry.tsx.
 * Nothing signs in, nothing reaches Stripe or Convex.
 *
 *   node tests/visual/setup-outcomes.mjs <screenshot-directory>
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
if (!shots) throw new Error("Usage: node tests/visual/setup-outcomes.mjs <screenshot-directory>");
mkdirSync(shots, { recursive: true });
const out = mkdtempSync(path.join(tmpdir(), "setup-outcomes-"));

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
  build: { outDir: out, emptyOutDir: false, minify: false, sourcemap: false, rollupOptions: { input: path.join(here, "setup-outcomes-entry.tsx"), output: { entryFileNames: "app.js", format: "es" } } },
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

const ONLY = process.env.SCREENS ? process.env.SCREENS.split(",") : null;
const SCREENS = ["outcome-operate", "outcome-launch", "outcome-baltimore", "context-hiring", "context-pay", "preview", "result", "frame-outcome", "frame-website", "frame-website-reading", "frame-website-ready", "frame-website-none", "frame-website-failed", "frame-place", "frame-kinds", "frame-context", "frame-working", "frame-team", "frame-build", "frame-existing", "frame-member", "frame-recruiter", "frame-founding"].filter((name) => !ONLY || ONLY.includes(name));
const SIZES = [["320", { width: 320, height: 720 }], ["390", { width: 390, height: 844 }], ["768", { width: 768, height: 1024 }], ["1440", { width: 1440, height: 900 }]];
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const problems = [];
const THEMES = ["light", "dark"];
const queue = SCREENS.flatMap((screen) => SIZES.flatMap(([size, viewport]) => THEMES.map((theme) => ({ screen, size, viewport, theme }))));
const total = queue.length;
async function shoot({ screen, size, viewport, theme }) {
  const name = `${screen}${theme === "dark" ? "-dark" : ""}-${size}`;
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, timezoneId: "America/New_York" });
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`${name}: ${error.message}`));
  await page.goto(`${base}/app/setup?screen=${screen}&theme=${theme}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  // How much is asked as soon as they say how it's paid.
  if (screen === "context-pay") {
    await page.getByText("By the hour").click();
    await page.getByRole("textbox", { name: "How much?" }).fill("22.50");
  }
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (wide > 1) problems.push(`${name}: ${wide}px wider than the viewport`);
  await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: !screen.startsWith("frame-") });
  await context.close();
}
await Promise.all(
  [0, 1, 2].map(async () => {
    while (queue.length) await shoot(queue.shift());
  }),
);
await browser.close();
server.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Wrote ${total} screenshots to ${shots}`);
