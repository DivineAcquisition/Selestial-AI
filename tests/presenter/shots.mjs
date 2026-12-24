/**
 * Screenshots of the presenter console, strip and start screen, rendered in a real browser from the real
 * components over the answers a real run on the test backend gave. First write the answers:
 *
 *   PRESENTER_SNAPSHOT_DIR=<dir> npx vitest run convex/presenterSnapshot.test.ts
 *   node tests/presenter/shots.mjs <dir> <screenshot-directory>
 *
 * "convex/react" answers from those answers (tests/interaction/mocks); nothing reaches a backend.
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

const [answersDir, shots] = process.argv.slice(2);
if (!answersDir || !shots) throw new Error("Usage: node tests/presenter/shots.mjs <answers-dir> <screenshot-dir>");
mkdirSync(shots, { recursive: true });
const out = mkdtempSync(path.join(tmpdir(), "presenter-shots-"));

await build({
  root: here,
  logLevel: "warn",
  configFile: false,
  define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env.NEXT_PUBLIC_PRESENTER_DEMO": JSON.stringify("on"), "process.env": "{}" },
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
const answers = JSON.parse(readFileSync(path.join(answersDir, "presenter.json"), "utf8"));
writeFileSync(
  path.join(out, "index.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css"><script>window.__answers = ${JSON.stringify(answers)}; window.__calls = [];</script></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div data-app-text data-operator><div id="root"></div></div>
<script type="module" src="/app.js"></script></body></html>`,
);
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" };
const server = createServer((request, response) => {
  const name = new URL(request.url ?? "/", "http://x").pathname;
  const file = name === "/" ? "index.html" : name.slice(1);
  try {
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    response.end(readFileSync(path.join(out, path.normalize(file))));
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}/`;
// The project pins its own Playwright; the machine's browser lives here (or set PLAYWRIGHT_CHROMIUM).
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM || existsSync("/opt/pw-browsers/chromium") ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM || "/opt/pw-browsers/chromium" } : {});
const errors = [];

async function shot(name, screen, act = async () => {}, viewport = { width: 1280, height: 860 }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${name}: ${error}`));
  await page.goto(`${base}?screen=${screen}`);
  await page.waitForTimeout(300);
  await act(page);
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
  await context.close();
}

await shot("01-console-scenarios", "console");
await shot("02-console-dispatch", "console", (page) => page.getByRole("button", { name: /^Dispatch:/ }).click());
await shot("03-console-outbox", "console", (page) => page.getByRole("button", { name: "outbox" }).click());
await shot("04-console-readiness", "console", (page) => page.getByRole("button", { name: "readiness" }).click());
await shot("05-console-reset", "console", async (page) => {
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.getByRole("button", { name: "Reset demo" }).click();
});
await shot("06-recording-mode", "console", (page) => page.getByRole("button", { name: "Recording mode" }).click());
await shot("07-start", "start");
await shot("08-link-page-strip", "link", async () => {}, { width: 390, height: 300 });
await shot("09-console-phone", "console", async () => {}, { width: 390, height: 844 });

await browser.close();
server.close();
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`Screenshots in ${shots}`);
