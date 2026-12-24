/**
 * Marketing's visual check: desktop and phone screenshots of the real Marketing screens, rendered from test
 * fixtures and from what the test backend answered (fake providers; nothing reaches Google, Meta or a website).
 *
 *   mkdir -p /tmp/marketing-snap
 *   MARKETING_SNAPSHOT_DIR=/tmp/marketing-snap npx vitest run convex/marketing.test.ts convex/marketingLearning.test.ts
 *   MARKETING_SNAPSHOT_DIR=/tmp/marketing-snap npx vitest run src/components/app/marketing/marketing.test.tsx
 *   node tests/visual/marketing.mjs /tmp/marketing-snap docs/screenshots/marketing
 *
 * The screens are drawn with the app's own compiled stylesheet and font, outside the signed-in shell (no sidebar,
 * no top bar). It fails when a screen is wider than the phone's screen.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "package.json"));
const { chromium } = require("playwright");
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");

const [snap, out] = process.argv.slice(2);
if (!snap || !out) throw new Error("Usage: node tests/visual/marketing.mjs <snapshot-directory> <screenshot-directory>");
mkdirSync(out, { recursive: true });

const SHOTS = [
  ["01-overview-empty", "overview-empty"],
  ["02-campaigns", "campaigns"],
  ["03-campaign-drafted-goal", "campaign-drafted-goal"],
  ["04-campaign-drafted-creative", "campaign-drafted-creative"],
  ["05-campaign-launch-package", "campaign-launch"],
  ["06-campaign-results-and-review", "campaign-results"],
  ["07-results", "results"],
  ["08-results-connections", "results-connections"],
  ["09-setup-and-research", "setup-research"],
  ["10-content-plan", "content-plan"],
];

const css = path.join(root, "src/app/globals.css");
writeFileSync(path.join(snap, "app.css"), (await postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css })).css);
const font = `file://${path.join(root, "src/fonts/InterVariable.woff2")}`;
const page = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="app.css">
<style>
@font-face { font-family: "Inter Display"; src: url("${font}") format("woff2"); font-weight: 100 900; font-variation-settings: "opsz" 32; }
:root { --font-sans: "Inter Display"; --font-mono: ui-monospace, monospace; }
</style></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div data-app-text data-operator class="flex min-h-screen flex-col">
<main class="@container/main mx-auto w-full max-w-(--app-width-wide) flex-1 px-app-gutter pt-6 pb-10">${body}</main></div></body></html>`;

// The browser this machine has; PLAYWRIGHT_CHROMIUM names another.
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const problems = [];
for (const [kind, viewport] of [
  ["desktop", { width: 1280, height: 900 }],
  ["mobile", { width: 390, height: 844 }],
]) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const tab = await context.newPage();
  tab.on("pageerror", (error) => problems.push(`${kind}: ${error}`));
  tab.on("requestfailed", (request) => problems.push(`${kind}: couldn't load ${request.url()}`));
  for (const [name, source] of SHOTS) {
    const html = readFileSync(path.join(snap, `${source}.html`), "utf8")
      // next/image addresses, pointed at the files in public/ (there is no image server here).
      .replace(/\/_next\/image\?url=([^&"]+)[^" ,]*/g, (_, url) => `file://${path.join(root, "public", decodeURIComponent(url))}`);
    const file = path.join(snap, `${source}.page.html`);
    writeFileSync(file, page(html));
    await tab.goto(`file://${path.resolve(file)}`);
    await tab.evaluate(() => document.fonts.ready);
    const wider = await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wider > 0) problems.push(`${kind} ${name}: ${wider}px wider than the screen`);
    // The whole page in one viewport, so a bar that sticks to the bottom of the screen sits at the bottom.
    const height = await tab.evaluate(() => document.documentElement.scrollHeight);
    await tab.setViewportSize({ width: viewport.width, height: Math.max(viewport.height, height) });
    await tab.screenshot({ path: path.join(out, `${name}-${kind}.png`) });
    await tab.setViewportSize(viewport);
  }
  await context.close();
}
await browser.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`${SHOTS.length * 2} screenshots in ${out}`);
