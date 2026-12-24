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
      { find: /^@stripe\/react-stripe-js\/checkout$/, replacement: path.join(here, "mocks/stripe-checkout.tsx") },
      { find: /^@stripe\/stripe-js\/pure$/, replacement: path.join(here, "mocks/stripe-pure.ts") },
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
  // The greeting with everything in it at once, and the frame's floating parts.
  ["home-crowded", "/app", "home", "name=Maximiliana-Konstantina&connection=down"],
  ["home-dock", "/app", "home", "dock=1&companies=2"],
  ["approvals", "/app/approvals", "approvals"],
  ["schedule-board", "/app/departments/operations", "schedule-board"],
  ["integrations", "/app/settings/integrations", "integrations"],
  ["chat", "/app/chat", "chat"],
  ["pipeline", "/app/agents/sales/pipeline", "pipeline"],
  ["dispatch-board", "/app/agents/dispatch/dispatch-board", "dispatch-board"],
  ["recruiter-applicants", "/app/agents/recruiter/applicants", "recruiter-applicants"],
  ["sales-quotes", "/app/agents/sales/quotes-proposals", "sales-quotes"],
  ["cleaners", "/app/cleaners", "cleaners"],
  ["calendar", "/app/calendar", "calendar"],
  ["finance", "/app/finance", "finance"],
  ["recruiter-interviews", "/app/agents/recruiter/interviews", "recruiter-interviews"],
  ["settings-notifications", "/app/settings/notifications", "settings-notifications"],
  ["settings-activity", "/app/settings/activity", "settings-activity"],
  // Quality and Care from the test backend's own answers (tests/fixtures/qualityScreens.json, careScreens.json).
  ["quality-reviews", "/app/agents/quality/reviews", "quality-reviews"],
  ["quality-cases", "/app/agents/quality/cases", "quality-cases"],
  ["quality-corrections", "/app/agents/quality/corrections", "quality-corrections"],
  ["quality-standards", "/app/agents/quality/standards", "quality-standards"],
  ["quality-insights", "/app/agents/quality/insights", "quality-insights"],
  ["care-requests", "/app/agents/customer-care/requests", "care-requests"],
  ["care-follow-ups", "/app/agents/customer-care/follow-ups", "care-follow-ups"],
  ["clients", "/app/clients", "clients"],
  ["controls", "/app/settings", "controls"],
  ["controls-dialog", "/app/settings", "controls", "dialog=1"],
  ["home-office", "/app", "home", "role=office"],
  ["site-buttons", "/", "site-buttons"],
  ["run", "/app/agents/runs/run_1", "run"],
  ["playbook-sales", "/app/agents/sales", "playbook-sales"],
  ["playbook-dispatch", "/app/agents/dispatch", "playbook-dispatch"],
  ["playbook-quality", "/app/agents/quality", "playbook-quality"],
  ["locked-upgrade", "/app/agents/retention", "locked-upgrade"],
  ["locked-upgrade-office", "/app/agents/retention", "locked-upgrade", "role=office"],
  ["locked-waitlist", "/app/agents/quality", "locked-waitlist"],
  ["locked-coming-soon", "/app/agents/prospector", "locked-coming-soon"],
  ["locked-needs-plan", "/app/agents/sales", "locked-needs-plan"],
  ["upgrade-dialog", "/app", "upgrade-dialog"],
  ["home-launch", "/app", "home-launch"],
  ["agent-art", "/app/settings/agents", "agent-art"],
  ["spots", "/app", "spots"],
  ["plan-compare", "/app/settings/billing", "plan-compare"],
  ["spot-places", "/app", "spot-places"],
  ["recovery", "/app/clients", "recovery"],
  ["recovery-missing", "/app/clients/x", "recovery-missing"],
  ["waitlist-joined", "/app/agents/quality", "waitlist-joined"],
  ["plan-moments", "/app/settings/billing", "plan-moments"],
  ["limit-popup", "/app/cleaners", "limit-popup"],
  ["notices-empty", "/app/clients", "notices-empty"],
  ["notices-office", "/app/clients", "notices-empty", "role=office"],
  ["notices-low", "/app/agents/recruiter", "notices-low"],
  ["read-only", "/app/agents/quality/playbook", "read-only"],
  ["staff-access", "/staff/finance", "staff-access"],
  ["plan-team", "/app/settings/billing", "plan-team"],
  ["plan-upgrade", "/app/settings/billing", "plan-upgrade"],
  ["plan-downgrade", "/app/settings/billing", "plan-downgrade"],
  ["plan-topup", "/app/settings/billing", "plan-topup"],
  // Buy AI credits, in place from Usage, at each point a purchase can be in.
  ...["plan-moves", "plan-moves-blocked", "plan-move-scheduled", "plan-move-early"].map((name) => [name, "/app/settings/billing", name, "tab=plan"]),
  ...["hosted-review", "hosted-review-no-card", "hosted-card-needed", "hosted-checking-card", "hosted-page-open", "hosted-funds-review"].map((name) => [name, "/app/settings/billing", name, "tab=plan"]),
  ...["hosted-back-open", "hosted-back-paid", "hosted-back-support", "hosted-back-done", "hosted-back-trial", "hosted-back-closed", "hosted-back-declined"].map((name) => [name, "/app/settings/billing", name, "billing=returned&purchase=intent0upgrade"]),
  ...["hosted-credits", "hosted-credits-open"].map((name) => [name, "/app/settings/billing", name, "tab=usage"]),
  ["checkout-ready", "/app/settings/billing", "checkout-ready", "tab=usage"],
  ["checkout-preparing", "/app/settings/billing", "checkout-preparing", "tab=usage"],
  ["checkout-no-card", "/app/settings/billing", "checkout-no-card", "tab=usage"],
  ["checkout-processing", "/app/settings/billing", "checkout-processing", "tab=usage"],
  ["checkout-bank", "/app/settings/billing", "checkout-bank", "tab=usage"],
  ["checkout-checking", "/app/settings/billing", "checkout-checking", "tab=usage"],
  ["checkout-paid", "/app/settings/billing", "checkout-paid", "tab=usage"],
  ["checkout-done", "/app/settings/billing", "checkout-done", "tab=usage"],
  ["checkout-failed", "/app/settings/billing", "checkout-failed", "tab=usage"],
  ["checkout-form-choice", "/app/settings/billing", "checkout-form-choice", "tab=usage"],
  ["checkout-form", "/app/settings/billing", "checkout-form", "tab=usage"],
  // The Inbox (made-up records in ./inbox-fixture.ts): the list on its own, a text conversation with a draft to OK,
  // one with a failed send, an unknown number, a blocked provider, and business email.
  ["inbox-list", "/app/inbox", "inbox"],
  ["inbox-thread", "/app/inbox", "inbox", "c=conv_hannah"],
  ["inbox-failed", "/app/inbox", "inbox", "c=conv_rosa"],
  ["inbox-unknown", "/app/inbox", "inbox", "c=conv_unknown&view=all"],
  ["inbox-blocked", "/app/inbox", "inbox", "c=conv_long&view=all"],
  ["inbox-email", "/app/inbox", "inbox", "tab=email&thread=email_kim"],
  ["inbox-email-list", "/app/inbox", "inbox", "tab=email"],
  // Performance (tests/fixtures/performanceScreens.json, the Convex test backend's answers for the reference fixture):
  // November 1–30, 2026 against October 2–31, on the fixture's clock, December 18, 2026, 8:05 AM in New York.
  ["performance", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period"],
  ["performance-conversion", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period&metric=inquiry_conversion"],
  ["performance-retention", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period&metric=client_retention"],
  ["performance-capacity", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period&metric=capacity_committed"],
  ["performance-records", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period&records=inquiry_conversion"],
  ["performance-setup", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&variant=setup"],
  ["performance-manager", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&role=manager"],
  ["performance-revenue", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=revenue"],
  ["performance-sales", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=sales"],
  ["performance-tab-retention", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=retention"],
  ["performance-operations", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=operations"],
  ["performance-team", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=team"],
  ["performance-marketing", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=marketing"],
  ["performance-quality", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=quality"],
  ["performance-agents", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=agents"],
  // Prospector campaigns (tests/fixtures/prospectorScreens.json, the test backend's answers at each stage).
  ["prospector-first", "/app/agents/prospector", "prospector-first"],
  ["prospector-example", "/app/agents/prospector/example", "prospector-example"],
  ["prospector-guide", "/app/agents/prospector/guide", "prospector-guide"],
  ["prospector-hours", "/app/agents/prospector/walkthroughs", "prospector-hours"],
  ["prospector-which", "/app/agents/prospector/campaigns/c", "prospector-which", "step=which"],
  ["prospector-ask", "/app/agents/prospector/campaigns/c", "prospector-review", "step=ask"],
  ["prospector-review", "/app/agents/prospector/campaigns/c", "prospector-review", "step=when"],
  ["prospector-running", "/app/agents/prospector/campaigns/c", "prospector-running"],
  ["prospector-results", "/app/agents/prospector", "prospector-results"],
  ["prospector-overview", "/app/agents/prospector", "prospector-overview"],
  ["prospector-visit", "/c/visit/visual", "prospector-visit"],
  ["prospector-manage", "/c/visit/manage/visual", "prospector-manage"],
].filter(([name]) => !only.length || only.some((pick) => name.startsWith(pick)));
// The usual run: the sizes operators use. VISUAL_SIZES=all adds the design system's twelve-viewport sweep (phones,
// tablets, laptops and a wide desk), each checked for overflow and control alignment like the usual five.
const SIZES = process.env.VISUAL_SIZES === "all" ? [
  ["2560", { width: 2560, height: 1440 }],
  ["1920", { width: 1920, height: 1080 }],
  ["1440", { width: 1440, height: 900 }],
  ["1366", { width: 1366, height: 768 }],
  ["1280", { width: 1280, height: 800 }],
  ["1024", { width: 1024, height: 768 }],
  ["834", { width: 834, height: 1194 }],
  ["768", { width: 768, height: 1024 }],
  ["430", { width: 430, height: 932 }],
  ["390", { width: 390, height: 844 }],
  ["360", { width: 360, height: 780 }],
  ["320", { width: 320, height: 640 }],
] : process.env.VISUAL_SIZES === "review" ? [
  // The two sizes a design review compares, for a quick look between changes.
  ["1440", { width: 1440, height: 900 }],
  ["390", { width: 390, height: 844 }],
] : [
  ["1440", { width: 1440, height: 900 }],
  ["1366", { width: 1366, height: 768 }],
  ["1024", { width: 1024, height: 768 }],
  ["390", { width: 390, height: 844 }],
  ["320", { width: 320, height: 640 }],
];
const THEMES = ["light", "dark"];
const PERFORMANCE_SIZES = [
  ["1440", { width: 1440, height: 900 }],
  ["1280", { width: 1280, height: 800 }],
  ["1024", { width: 1024, height: 768 }],
  ["768", { width: 768, height: 1024 }],
  ["390", { width: 390, height: 844 }],
  ["320", { width: 320, height: 640 }],
];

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
// Performance's fixture has its own clock: Friday, December 18, 2026, 8:05 AM in New York (./performance-fixture.ts).
const PERFORMANCE_NOW = Date.UTC(2026, 11, 18, 13, 5);
// Prospector's fixture keeps the test backend's clock: Monday, March 1, 2027, 10:00 AM in Austin.
const PROSPECTOR_NOW = JSON.parse(readFileSync(path.join(root, "tests/fixtures/prospectorScreens.json"), "utf8")).recordedAt;
// PERFORMANCE_SIZES=all: the dashboard's own sweep (1440, 1280, 1024, 768, 390, 320), both themes at every size.
const PERFORMANCE_SWEEP = process.env.PERFORMANCE_SIZES === "all";
const failures = [];
const metrics = {};
for (const [name, address, screen, extra] of SCREENS) {
  for (const theme of THEMES) {
    const sizes = screen === "performance" && PERFORMANCE_SWEEP ? PERFORMANCE_SIZES : SIZES;
    for (const [size, viewport] of sizes) {
      if (theme === "dark" && (size === "1024" || size === "320") && !(screen === "performance" && PERFORMANCE_SWEEP)) continue;
      // The Inbox's records are in the company's own time zone (Chicago), as an operator there sees them.
      const context = await browser.newContext({ viewport, deviceScaleFactor: Number(process.env.VISUAL_SCALE) || 1, ...(screen === "inbox" || screen.startsWith("prospector") ? { timezoneId: "America/Chicago" } : screen === "performance" ? { timezoneId: "America/New_York" } : {}) });
      await context.clock.install({ time: screen === "performance" ? PERFORMANCE_NOW : screen.startsWith("prospector") ? PROSPECTOR_NOW : NOW });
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
      if (wide > 1) {
        // Name the narrowest-nested elements that reach past the screen, so the failure says where to look.
        const culprits = await page.evaluate(() => {
          const out = [];
          for (const node of document.querySelectorAll("body *")) {
            const box = node.getBoundingClientRect();
            if (box.width === 0 || box.right <= window.innerWidth + 1) continue;
            if ([...node.children].some((child) => child.getBoundingClientRect().right > window.innerWidth + 1)) continue;
            let clipped = false;
            for (let up = node.parentElement; up && up !== document.body; up = up.parentElement) {
              if (getComputedStyle(up).overflowX !== "visible" && up.getBoundingClientRect().right <= window.innerWidth + 1) {
                clipped = true;
                break;
              }
            }
            if (clipped) continue;
            const label = node.getAttribute("aria-label") || (node.textContent || "").trim().slice(0, 40);
            out.push(`${node.tagName.toLowerCase()}${node.className && typeof node.className === "string" ? "." + node.className.split(/\s+/).slice(0, 3).join(".") : ""} "${label}" (right ${Math.round(box.right)})`);
            if (out.length >= 3) break;
          }
          return out;
        });
        errors.push(`${wide}px wider than the screen${culprits.length ? `: ${culprits.join("; ")}` : ""}`);
      }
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
// Performance's interactions (./performance-checks.mjs): keyboard, touch, reduced motion, 200% zoom, Customize, print.
if (only.includes("performance-checks")) {
  const { run } = await import("./performance-checks.mjs");
  await run({ browser, base, shots, failures, now: PERFORMANCE_NOW });
}
// The Inbox's interactions (./inbox-checks.mjs): only when asked for by name, `inbox-checks`.
if (only.includes("inbox-checks")) {
  const { run } = await import("./inbox-checks.mjs");
  await run({ browser, base, shots, failures });
}

// Live updates (Stage 4): Home open, then the record changes. A Sales → Dispatch handoff arrives and the first
// decision is decided. The new line must step in with its handoff, and the decision must leave the queue; nothing
// may animate on first draw. Then the same with reduced motion: the change shows, with no movement.
if (!only.length || only.includes("live")) {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const name = `live ${reducedMotion === "reduce" ? "(reduced motion)" : ""}`.trim();
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, reducedMotion });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${base}/app?screen=home`, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => ({ arrived: document.querySelectorAll("[data-arrived]").length, decisions: document.querySelectorAll("#decisions [data-slot], #decisions article, #decisions h3").length }));
    if (before.arrived) errors.push(`${before.arrived} rows animated on first draw`);
    await page.evaluate(() => {
      const w = window;
      const answers = w.__answers;
      const events = answers["details:activity"];
      answers["details:activity"] = [{ ...events[0], id: "event_live", at: Date.now(), type: "opportunity.booked", text: "booked Dana Lee and handed the visit to Dispatch.", actor: { kind: "agent", label: "Sales", agent: "sales" }, ref: null }, ...events];
      answers["overview:decisions"] = answers["overview:decisions"].slice(1);
      w.__notify();
    });
    await page.waitForTimeout(60);
    if (shots) await page.screenshot({ path: path.join(shots, `${name.replace(/[^a-z]+/g, "-")}-during.png`) });
    await page.waitForTimeout(700);
    const after = await page.evaluate(() => ({
      arrived: [...document.querySelectorAll("[data-arrived]")].map((row) => row.getAttribute("data-highlight")),
      handoff: document.querySelector('[data-highlight="event_live"] [data-handoff]')?.getAttribute("data-handoff") ?? null,
      words: document.querySelector('[data-highlight="event_live"] [data-handoff] .sr-only')?.textContent ?? null,
      opacity: getComputedStyle(document.querySelector('[data-highlight="event_live"]')).opacity,
    }));
    if (!after.arrived.includes("event_live")) errors.push("the new event did not arrive as new");
    if (after.handoff !== "sales>dispatch") errors.push(`handoff chip: ${after.handoff}`);
    if (after.words !== "From Sales to Dispatch") errors.push(`handoff words: ${after.words}`);
    if (after.opacity !== "1") errors.push(`the new row settled at opacity ${after.opacity}`);
    if (shots) await page.screenshot({ path: path.join(shots, `${name.replace(/[^a-z]+/g, "-")}-after.png`) });
    if (errors.length) failures.push(`${name}: ${errors.join("; ")}`);
    console.log(`${errors.length ? "FAIL" : "ok  "} ${name}`);
    await context.close();
  }
}

// A run followed live: a step is recorded and the run stops to wait for a decision. The step steps onto the
// timeline, the badge changes in place, the "working" tail becomes the Approvals link, and the change is said once.
if (!only.length || only.includes("live")) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${base}/app/agents/runs/run_1?screen=run`, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  if (await page.locator("[data-arrived]").count()) errors.push("steps animated on first draw");
  if ((await page.locator("[data-run-tail]").getAttribute("data-run-tail")) !== "running") errors.push("no working tail while running");
  if (await page.locator("[data-run-outcome]").count()) errors.push("an outcome was said on first draw");
  await page.evaluate(() => {
    const run = window.__answers["agentRuntime:run"];
    window.__answers["agentRuntime:run"] = { ...run, status: "waiting_approval", turns: 2, steps: [...run.steps, window.__nextRunStep] };
    window.__notify();
  });
  await page.waitForTimeout(80);
  if (shots) await page.screenshot({ path: path.join(shots, "live-run-during.png") });
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => ({
    arrived: [...document.querySelectorAll("[data-arrived]")].map((row) => row.getAttribute("data-step")),
    tail: document.querySelector("[data-run-tail]")?.getAttribute("data-run-tail") ?? null,
    outcome: document.querySelector("[data-run-outcome]")?.textContent ?? null,
    badge: document.querySelector("h1")?.textContent ?? "",
  }));
  if (after.arrived.join() !== "2") errors.push(`arrived steps: ${after.arrived.join()}`);
  if (after.tail !== "waiting_approval") errors.push(`tail: ${after.tail}`);
  if (!/waiting for your decision/i.test(after.outcome ?? "")) errors.push(`outcome: ${after.outcome}`);
  if (!/Waiting for you/.test(after.badge)) errors.push(`badge: ${after.badge}`);
  if (shots) await page.screenshot({ path: path.join(shots, "live-run-after.png"), fullPage: true });
  if (errors.length) failures.push(`live run: ${errors.join("; ")}`);
  console.log(`${errors.length ? "FAIL" : "ok  "} live run`);
  await context.close();
}

writeFileSync(path.join(shots, "metrics.json"), JSON.stringify(metrics, null, 2));
await browser.close();
server.close();
if (failures.length) {
  console.error(`\n${failures.length} screen(s) failed:\n${failures.join("\n")}`);
  process.exitCode = 1;
}
