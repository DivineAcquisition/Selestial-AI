/**
 * Draws and presses the Residential playbook and the screens around a visit at a home, in Chromium, over what the real
 * queries answered for a test company. Nothing signs in, calls out or sends:
 *
 *   node tests/visual/residential.mjs <screenshot-directory>
 *
 * It fails on a page error, a screen wider than its viewport, a control without a name, or a press that sends more or
 * less than it should.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const shots = process.argv[2];
if (!shots) throw new Error("Usage: node tests/visual/residential.mjs <screenshot-directory>");
mkdirSync(shots, { recursive: true });
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const require = createRequire(path.join(root, "package.json"));
const { build } = await import(require.resolve("vite"));
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");
const mocks = path.join(root, "tests/interaction/mocks");
const css = path.join(root, "src/app/globals.css");
const [built, sheet] = await Promise.all([
  build({
    root: here,
    logLevel: "error",
    configFile: false,
    oxc: { jsx: { runtime: "automatic", development: false } },
    define: { "process.env.NODE_ENV": JSON.stringify("production"), "process.env": "{}" },
    resolve: {
      alias: [
        { find: /^@\//, replacement: `${path.join(root, "src")}/` },
        { find: /^convex\/react$/, replacement: path.join(here, "mocks/convex-react.tsx") },
        { find: /^next\/navigation$/, replacement: path.join(mocks, "next-navigation.ts") },
        { find: /^next\/link$/, replacement: path.join(mocks, "next-link.tsx") },
        { find: /^next\/image$/, replacement: path.join(mocks, "next-image.tsx") },
        { find: /^@clerk\/nextjs$/, replacement: path.join(here, "mocks/clerk.tsx") },
        { find: /^@stripe\/react-stripe-js\/checkout$/, replacement: path.join(here, "mocks/stripe-checkout.tsx") },
        { find: /^@stripe\/stripe-js(\/pure)?$/, replacement: path.join(here, "mocks/stripe-js.ts") },
      ],
    },
    build: { write: false, minify: false, sourcemap: false, cssCodeSplit: false, rollupOptions: { input: path.join(here, "residential-entry.tsx"), output: { format: "iife", codeSplitting: false } } },
  }),
  postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css }),
]);
const code = (Array.isArray(built) ? built[0] : built).output.find((file) => file.type === "chunk").code;
const file = path.join(mkdtempSync(path.join(tmpdir(), "residential-")), "index.html");
const font = readFileSync(path.join(root, "src/fonts/InterVariable.woff2")).toString("base64");
writeFileSync(
  file,
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Visits at homes</title><link rel="icon" href="data:,">
<style>@font-face{font-family:"Inter Variable";src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:100 900}</style><style>${sheet.css}</style><style>:root{--font-sans:"Inter Variable";--font-mono:ui-monospace,monospace}</style></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div id="root"></div><script>${code.replace(/<\/script/gi, "<\\/script")}</script></body></html>`,
);

const NOW = JSON.parse(readFileSync(path.join(root, "tests/fixtures/residentialScreens.json"), "utf8")).now;
const executablePath = process.env.PLAYWRIGHT_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await require("playwright").chromium.launch(executablePath ? { executablePath } : {});
const results = [];
const check = (name, pass, detail = "") => {
  results.push({ name, pass });
  if (!pass) console.log(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
};
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

async function open(hash, viewport, clock, dark = false) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: viewport.width < 500, hasTouch: viewport.width < 500, timezoneId: "America/Chicago" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.clock.setFixedTime(new Date(clock));
  page.setDefaultTimeout(6_000);
  await page.goto(`${pathToFileURL(file).href}#${hash}`);
  await page.waitForFunction(() => document.getElementById("root").children.length > 0 && !document.querySelector(".animate-skeleton"), undefined, { timeout: 10_000 });
  if (dark) await page.evaluate(() => document.documentElement.classList.add("dark"));
  return { page, errors, done: () => context.close() };
}
const calls = (page) => page.evaluate(() => window.__calls ?? []);

/** Every screen at both sizes: no error, nothing wider than the page, every control named, and a picture. */
async function look(name, hash, clock, sizes = { desktop: DESKTOP, phone: PHONE }, dark = false) {
  for (const [size, viewport] of Object.entries(sizes)) {
    const { page, errors, done } = await open(hash, viewport, clock, dark);
    const facts = await page.evaluate(() => {
      const wide = [...document.querySelectorAll("body *")].filter((node) => {
        const box = node.getBoundingClientRect();
        return box.width > 0 && box.right > window.innerWidth + 1 && !node.closest(".sr-only") && getComputedStyle(node).position !== "fixed";
      });
      const unnamed = [...document.querySelectorAll("button, input, select, textarea, a[href]")].filter((node) => {
        if (node.closest("[aria-hidden=true]") || node.type === "hidden" || !node.getClientRects().length) return false;
        const label = node.getAttribute("aria-label") || node.getAttribute("aria-labelledby") || node.labels?.length || node.textContent.trim() || node.title;
        return !label;
      });
      return { scroll: document.documentElement.scrollWidth, inner: window.innerWidth, wide: wide.slice(0, 3).map((node) => node.className?.toString().slice(0, 80)), unnamed: unnamed.map((node) => node.outerHTML.slice(0, 120)) };
    });
    check(`${name} ${size}: no page error`, errors.length === 0, errors[0]);
    check(`${name} ${size}: fits the screen`, facts.scroll <= facts.inner + 1, JSON.stringify(facts.wide));
    check(`${name} ${size}: every control has a name`, facts.unnamed.length === 0, facts.unnamed[0]);
    await page.screenshot({ path: path.join(shots, `${name}-${size}.png`), fullPage: true });
    await done();
  }
}

await Promise.all([
  look("playbook-off", "playbook-off", NOW.planning),
  look("playbook-on", "playbook-on", NOW.missing),
  look("playbook-dark", "playbook-off", NOW.planning, { desktop: DESKTOP }, true),
  look("playbook-manager", "playbook-off/manager", NOW.planning, { desktop: DESKTOP }),
  look("readiness", "readiness", NOW.planning),
]);
await Promise.all([
  look("cleaner-still-coming", "cleaner:asked", NOW.before, { phone: PHONE }),
  look("cleaner-on-my-way", "cleaner:ready", NOW.flagged, { phone: PHONE }),
  look("cleaner-said-so", "cleaner:onTheWay", NOW.flagged, { phone: PHONE }),
  ...["before", "flagged", "late", "missing"].map((moment) => look(`drawer-${moment}`, `drawer:${moment}`, NOW[moment], { desktop: { width: 460, height: 900 }, phone: PHONE })),
]);

// ── Pressing things ────────────────────────────────────────────────────────────────────────────────
await Promise.all([
  (async () => {
    const { page, done } = await open("playbook-off", DESKTOP, NOW.planning);
    check("Off, there is nothing to save yet, only to turn on", (await page.getByRole("button", { name: "Save changes" }).count()) === 0 && (await page.getByRole("button", { name: "Turn on for homes" }).isEnabled()));
    const timeline = page.getByRole("list", { name: "What happens, in order" });
    check("The example shows the day-before question at 10:00 AM", (await timeline.getByRole("listitem").filter({ hasText: "Still coming? · Alex, Sam" }).textContent()).includes("10:00 AM"));
    await page.getByRole("radio", { name: "Running late" }).check({ force: true });
    check("A new ETA counts the missing check-in from it", (await timeline.textContent()).includes("Sam sends a new ETA"));
    await page.getByRole("radio", { name: "Replaced" }).check({ force: true });
    check("A replacement is shown with what is skipped", (await timeline.getByRole("listitem").filter({ hasText: "Job reminder · Jo" }).textContent()).includes("Skipped"));
    await page.getByRole("radio", { name: "On time" }).check({ force: true });
    // Switching a step off takes it out of the example, and its own field with it.
    await page.getByRole("switch", { name: "Ask if they're still coming" }).click();
    await page.waitForFunction(() => ![...document.querySelectorAll("ol li")].some((row) => row.textContent.includes("Still coming?")));
    check("A step switched off leaves the example", true);
    const save = page.getByRole("button", { name: "Turn on for homes" });
    await page.getByLabel("Close by").fill("50");
    await page.getByText("The four weights must add up to 100.").waitFor();
    check("Weights that don't add up are refused in words, and can't be turned on", !(await save.isEnabled()));
    await page.getByLabel("Close by").fill("");
    await page.waitForTimeout(500);
    check("An empty number is refused, not read as zero", !(await save.isEnabled()));
    await page.getByLabel("Close by").fill("30");
    await page.waitForFunction(() => !document.getElementById("root").textContent.includes("Each weight must be"));
    await save.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("alertdialog");
    await dialog.waitFor();
    check("Turning on asks first, with the counts", /Up to 6 to each cleaner/.test(await dialog.textContent()) && (await calls(page)).length === 0, await dialog.textContent());
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(shots, "playbook-confirm-desktop.png") });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    check("Escape closes the question and sends nothing, with focus back on the button", (await calls(page)).length === 0 && (await save.evaluate((node) => node === document.activeElement)));
    await save.click();
    await dialog.getByRole("button", { name: "Turn on" }).dblclick();
    await page.waitForFunction(() => (window.__calls ?? []).length > 0);
    const sent = await calls(page);
    check("Turning on saves once, with the step left off and nothing about photos", sent.length === 1 && sent[0].name === "dispatchPlaybook:apply" && sent[0].args.policy.reconfirmLeadMinutes === 0 && sent[0].args.policy.beforePhotosRequired === 0 && sent[0].args.expectedRevision === null, JSON.stringify(sent));
    await done();
  })(),
  (async () => {
    const { page, done } = await open("playbook-off/manager", DESKTOP, NOW.planning);
    check("A manager reads it and can't change it", (await page.getByRole("button", { name: "Turn on for homes" }).count()) === 0 && (await page.locator("input:not([disabled]):not([type=radio]), textarea:not([disabled])").count()) === 0);
    await done();
  })(),
  (async () => {
    const { page, done } = await open("playbook-on", DESKTOP, NOW.missing);
    const save = page.getByRole("button", { name: "Save changes" });
    check("On, nothing to save until something changes", !(await save.isEnabled()));
    await page.getByLabel("Job reminder").last().fill("Hi {first_name}, {service} at {time} today. Details here:");
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some((node) => node.textContent === "Save changes" && !node.disabled));
    await page.evaluate(() => (window.__failNext = "dispatchPlaybook:apply"));
    await save.click();
    const failed = page.locator("#root").getByRole("alert").filter({ hasText: /\S/ });
    await failed.first().waitFor();
    check("A failed save says so and keeps the words", (await page.getByLabel("Job reminder").last().inputValue()).startsWith("Hi {first_name}"));
    await page.getByRole("button", { name: "Turn off" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Turn off" }).click();
    await page.waitForFunction(() => (window.__calls ?? []).some((call) => call.name === "dispatchPlaybook:turnOff"));
    check("Turning off is one call with the revision shown", (await calls(page)).filter((call) => call.name === "dispatchPlaybook:turnOff").length === 1);
    await done();
  })(),
  (async () => {
    const { page, done } = await open("cleaner:ready", PHONE, NOW.flagged);
    const twenty = page.getByTestId("way-20");
    await twenty.tap();
    check("The chosen time is marked as chosen", (await twenty.getAttribute("aria-pressed")) === "true");
    await page.evaluate(() => (window.__holdNext = "links:onMyWayJob"));
    const way = page.getByTestId("on-my-way");
    await way.evaluate((node) => {
      node.click();
      node.click();
    });
    check("On my way says it is working and can't be pressed twice", (await way.isDisabled()) && (await calls(page)).length === 1);
    await page.evaluate(() => window.__release());
    const [sent] = await calls(page);
    check("It sends the time and only for this visit", sent.name === "links:onMyWayJob" && sent.args.etaMinutes === 20);
    const box = await way.boundingBox();
    check("The button is big enough for a thumb", box.height >= 44);
    await done();
  })(),
  (async () => {
    const { page, done } = await open("cleaner:asked", PHONE, NOW.before);
    await page.getByTestId("still-coming").tap();
    check("Still coming is one press", (await calls(page)).map((call) => call.name).join() === "links:confirmAttendanceJob");
    await page.evaluate(() => (window.__failNext = "links:confirmAttendanceJob"));
    await page.getByTestId("still-coming").tap();
    check("A press that didn't go says so", await page.getByRole("alert").first().isVisible());
    await done();
  })(),
  (async () => {
    const { page, done } = await open("drawer:missing", { width: 460, height: 900 }, NOW.missing);
    await page.getByRole("tab", { name: "Activity" }).click();
    const said = page.getByRole("heading", { name: "To the customer" });
    check("The crew's texts and the customer's messages are apart", (await said.isVisible()) && (await page.getByRole("heading", { name: "To the crew" }).isVisible()));
    await page.getByText("Read it").last().click();
    check("A message is read without its link", (await page.textContent("#root")).includes("[their link]") && !(await page.textContent("#root")).includes("/c/job/"));
    await page.screenshot({ path: path.join(shots, "drawer-activity-desktop.png"), fullPage: true });
    await done();
  })(),
]);
await browser.close();
const failed = results.filter((row) => !row.pass).length;
console.log(`${results.length - failed} checks passed, ${failed} failed. Screenshots in ${shots}`);
process.exit(failed ? 1 : 0);
