/**
 * The operator application's visual check: screenshots of the real frame (AppShell and Sidebar) around real screens
 * (Home, Approvals, Clients and a page of shared controls), in both themes, at the sizes operators use. Nothing signs
 * in: the screens are bundled with Vite over the interaction harness's stand-ins for "convex/react" and "next/*"
 * (tests/interaction/mocks) and a stand-in for "@clerk/nextjs" (./mocks/clerk.tsx), answered from the made-up records
 * in ./app-fixture.ts, with the app's own stylesheet. The browser's clock is the fixture's.
 *
 *   node tests/visual/app.mjs <screenshot-directory> [screen ...]
 *
 * It fails on a page error, a screen wider than its viewport, or a shared control row whose controls differ in
 * height. It also writes metrics.json beside the screenshots: computed text sizes, weights and colours of named
 * elements, so a change to the type scale can be checked by number as well as by eye.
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
if (!shots) throw new Error("Usage: node tests/visual/app.mjs <screenshot-directory> [screen ...]");
mkdirSync(shots, { recursive: true });
const only = process.argv.slice(3);
const out = mkdtempSync(path.join(tmpdir(), "app-visual-"));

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
    ],
  },
  build: { outDir: out, emptyOutDir: false, minify: false, sourcemap: false, rollupOptions: { input: path.join(here, "app-entry.tsx"), output: { entryFileNames: "app.js", format: "es" } } },
});
const css = path.join(root, "src/app/globals.css");
const motion = path.join(root, "src/components/motion/preferences.css");
writeFileSync(path.join(out, "app.css"), (await postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css })).css + readFileSync(motion, "utf8"));

// The page as the app serves it: next/font's Inter Variable as --font-sans (src/lib/fonts.ts), Geist Mono stood in by the system mono.
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css">
<style>@font-face { font-family: "Inter Variable"; src: url("/font.woff2") format("woff2"); font-weight: 100 900; font-display: block; }
:root { --font-sans: "Inter Variable"; --font-mono: ui-monospace, monospace; }</style></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div id="root"></div>
<script type="module" src="/app.js"></script></body></html>`;

const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2" };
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

const SCREENS = [
  ["home", "/app", "home"],
  ["approvals", "/app/approvals", "approvals"],
  ["clients", "/app/clients", "clients"],
  ["controls", "/app/settings", "controls"],
  ["controls-dialog", "/app/settings", "controls", "dialog=1"],
  ["home-office", "/app", "home", "role=office"],
  ["playbook-sales", "/app/agents/sales", "playbook-sales"],
  ["playbook-dispatch", "/app/agents/dispatch", "playbook-dispatch"],
  ["playbook-quality", "/app/agents/quality", "playbook-quality"],
  ["locked-upgrade", "/app/agents/retention", "locked-upgrade"],
  ["locked-upgrade-office", "/app/agents/retention", "locked-upgrade", "role=office"],
  ["locked-waitlist", "/app/agents/quality", "locked-waitlist"],
  ["locked-coming-soon", "/app/agents/prospector", "locked-coming-soon"],
  ["locked-needs-plan", "/app/agents/sales", "locked-needs-plan"],
  ["upgrade-dialog", "/app", "upgrade-dialog"],
  ["read-only", "/app/agents/quality/playbook", "read-only"],
  ["staff-access", "/staff/finance", "staff-access"],
].filter(([name]) => !only.length || only.some((pick) => name.startsWith(pick)));
const SIZES = [
  ["1440", { width: 1440, height: 900 }],
  ["1366", { width: 1366, height: 768 }],
  ["1024", { width: 1024, height: 768 }],
  ["390", { width: 390, height: 844 }],
  ["320", { width: 320, height: 640 }],
];
const THEMES = ["light", "dark"];

/** Text and edge measurements of the elements that set the impression of a page. */
const MEASURE = {
  pageTitle: "main h1",
  sectionHeading: "main h2",
  navItem: "nav[aria-label='Main'] a",
  navActive: "nav[aria-label='Main'] [aria-current='page']",
  body: "main p",
  small: "main .text-xs",
  input: "[data-slot='input-control']",
  button: "main [data-slot='button']",
};

const executablePath = process.env.PLAYWRIGHT_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const { NOW } = { NOW: Date.UTC(2026, 11, 14, 15, 0) };
const failures = [];
const metrics = {};
for (const [name, address, screen, extra] of SCREENS) {
  for (const theme of THEMES) {
    for (const [size, viewport] of SIZES) {
      if (theme === "dark" && (size === "1024" || size === "320")) continue;
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
      await context.clock.install({ time: NOW });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      page.on("console", (message) => {
        if (message.type() === "error" && !/Failed to load resource/.test(message.text())) errors.push(message.text());
      });
      const url = new URL(`${base}${address}`);
      url.searchParams.set("screen", screen);
      if (theme === "dark") url.searchParams.set("theme", "dark");
      for (const pair of (extra ?? "").split("&").filter(Boolean)) url.searchParams.set(...pair.split("="));
      await page.goto(url.href, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(250);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (wide > 1) errors.push(`${wide}px wider than the screen`);
      if (screen === "read-only") {
        // Earlier records of a locked agent: every control inside the read-only view is disabled, so nothing can start work.
        const live = await page.evaluate(() => {
          const view = document.querySelector("[data-read-only-records]");
          if (!view) return ["no read-only view"];
          return [...view.querySelectorAll("button, input, select, textarea, [role='combobox'], [role='switch'], [role='checkbox']")]
            .filter((element) => !element.matches(":disabled, [role='checkbox'], [role='switch']") && element.getAttribute("aria-disabled") !== "true" && !element.hasAttribute("data-disabled"))
            .map((element) => element.outerHTML.slice(0, 200));
        });
        if (live.length) errors.push(`read-only view has ${live.length} live control(s): ${live.slice(0, 5).join(", ")}`);
        // Controls drawn as ARIA widgets aren't disabled by the fieldset: a click on one must change nothing.
        const widget = page.locator("[data-read-only-records] [role='checkbox'], [data-read-only-records] [role='switch']").first();
        if (await widget.count()) {
          const before = await widget.getAttribute("aria-checked");
          await widget.evaluate((element) => element.click());
          if ((await widget.getAttribute("aria-checked")) !== before) errors.push("a checkbox in the read-only view changed when clicked");
        }
      }
      if (screen === "controls" && !extra) {
        const rows = await page.evaluate(() =>
          [...document.querySelectorAll("[data-row]")].map((row) => ({
            row: row.getAttribute("data-row"),
            heights: [...row.children].map((child) => Math.round(child.getBoundingClientRect().height)).filter((height) => height > 4),
          })),
        );
        for (const { row, heights } of rows) if (new Set(heights).size > 1) errors.push(`${row} control row heights differ: ${heights.join(", ")}`);
        metrics[`${name}-${theme}-${size}-rows`] = rows;
      }
      if (size === "1440" || size === "390") {
        metrics[`${name}-${theme}-${size}`] = await page.evaluate((measure) => {
          const result = {};
          for (const [key, selector] of Object.entries(measure)) {
            const element = document.querySelector(selector);
            if (!element) continue;
            const style = getComputedStyle(element);
            result[key] = { size: style.fontSize, line: style.lineHeight, weight: style.fontWeight, color: style.color, tracking: style.letterSpacing, border: style.borderTopColor, height: Math.round(element.getBoundingClientRect().height) };
          }
          return result;
        }, MEASURE);
      }
      const file = `${name}-${theme}-${size}.png`;
      await page.screenshot({ path: path.join(shots, file), fullPage: size !== "1366" });
      if (size === "1366") await page.screenshot({ path: path.join(shots, `${name}-${theme}-${size}-full.png`), fullPage: true });
      if (errors.length) failures.push(`${name} (${theme}, ${size}):\n  ${errors.join("\n  ")}`);
      else console.log(`ok   ${name} (${theme}, ${size})`);
      await context.close();
    }
  }
}
writeFileSync(path.join(shots, "metrics.json"), JSON.stringify(metrics, null, 2));
await browser.close();
server.close();
if (failures.length) {
  console.error(`\n${failures.length} screen(s) failed:\n${failures.join("\n")}`);
  process.exitCode = 1;
}
