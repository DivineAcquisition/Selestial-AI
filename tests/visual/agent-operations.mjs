/**
 * Agent operations visual check: screenshots of agent operations pages rendered from test fixtures
 * (src/components/app/agent-operations/agent-operations.test.tsx with VISUAL_OUT set), drawn with the app's own
 * compiled stylesheet, at phone to desktop widths, light and dark, and at 200% text. Nothing reaches a backend.
 *
 *   mkdir -p /tmp/agent-ops
 *   VISUAL_OUT=/tmp/agent-ops npx vitest run src/components/app/agent-operations
 *   node tests/visual/agent-operations.mjs /tmp/agent-ops docs/screenshots/agent-operations [name ...]
 *
 * It fails when a page is wider than the screen (horizontal scroll) or has more than one h1.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "package.json"));
const { chromium } = require("playwright");
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");

const [snap, out, ...only] = process.argv.slice(2);
if (!snap || !out) throw new Error("Usage: node tests/visual/agent-operations.mjs <snapshot-directory> <screenshot-directory> [name ...]");
mkdirSync(out, { recursive: true });
const names = only.length ? only : readdirSync(snap).filter((f) => f.endsWith(".html") && !f.endsWith(".page.html")).map((f) => f.slice(0, -5));

const css = path.join(root, "src/app/globals.css");
writeFileSync(path.join(snap, "app.css"), (await postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css })).css);
const font = `file://${path.join(root, "src/fonts/InterVariable.woff2")}`;
const page = (body, dark, big) => `<!doctype html><html lang="en" class="${dark ? "dark" : ""}" style="${big ? "font-size:200%" : ""}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="app.css">
<style>
@font-face { font-family: "Inter Display"; src: url("${font}") format("woff2"); font-weight: 100 900; }
:root { --font-sans: "Inter Display"; --font-mono: ui-monospace, monospace; }
</style></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div data-app-text data-operator class="glass-canvas flex min-h-screen flex-col">
<main class="@container/main mx-auto w-full max-w-(--app-width-wide) flex-1 px-app-gutter pt-5 pb-10 sm:pt-6">${body}</main></div></body></html>`;

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const problems = [];
const widths = (process.env.WIDTHS ?? "320,390,768,1024,1440").split(",").map(Number);
const variants = (process.env.VARIANTS ?? "light,dark").split(",");
for (const width of widths) {
  for (const variant of variants) {
    const dark = variant === "dark";
    const big = variant === "big";
    const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: Number(process.env.SCALE ?? 1) });
    const tab = await context.newPage();
    tab.on("pageerror", (error) => problems.push(`${width} ${variant}: ${error}`));
    for (const name of names) {
      const html = readFileSync(path.join(snap, `${name}.html`), "utf8").replace(/\/_next\/image\?url=([^&"]+)[^" ,]*/g, (_, url) => `file://${path.join(root, "public", decodeURIComponent(url))}`);
      const file = path.join(snap, `${name}.${width}.${variant}.page.html`);
      writeFileSync(file, page(html, dark, big));
      await tab.goto(`file://${path.resolve(file)}`);
      await tab.evaluate(() => document.fonts.ready);
      const wider = await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wider > 0) problems.push(`${name} ${width} ${variant}: ${wider}px wider than the screen`);
      const h1 = await tab.evaluate(() => document.querySelectorAll("h1").length);
      if (h1 > 1) problems.push(`${name} ${width} ${variant}: ${h1} h1 elements`);
      const height = await tab.evaluate(() => document.documentElement.scrollHeight);
      await tab.setViewportSize({ width, height: Math.min(6000, Math.max(900, height)) });
      await tab.screenshot({ path: path.join(out, `${name}-${width}-${variant}.png`) });
      await tab.setViewportSize({ width, height: 900 });
    }
    await context.close();
  }
}
await browser.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Wrote ${names.length * widths.length * variants.length} screenshots to ${out}`);
