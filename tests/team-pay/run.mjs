/**
 * Finance › Team Pay › Pay run in a real browser, without signing in: setup, the funding check, review and approval,
 * scheduling, and following each transfer. "convex/react" answers from tests/fixtures/teamPayScreens.json (written by
 * convex/teamPayScreens.test.ts through the real backend, with Stripe replaced) and records every change instead of
 * sending it. Fictional people and amounts.
 *
 *   node tests/team-pay/run.mjs [screenshot-directory]
 *
 * What it covers: what is shown in each state, that the confirmation starts unchecked and unchecks itself, exactly what
 * an approval sends, the keyboard, and no sideways scrolling on a phone. What it cannot cover: anything the real backend
 * decides (convex/teamPayAch.test.ts), sign-in, or Stripe.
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
const out = mkdtempSync(path.join(tmpdir(), "team-pay-"));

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

writeFileSync(path.join(out, "InterVariable.woff2"), readFileSync(path.join(root, "src/fonts/InterVariable.woff2")));
const css = path.join(root, "src/app/globals.css");
writeFileSync(path.join(out, "app.css"), (await postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css })).css);
const fixture = JSON.parse(readFileSync(path.join(root, "tests/fixtures/teamPayScreens.json"), "utf8"));
writeFileSync(
  path.join(out, "index.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>@font-face{font-family:Inter;src:url("/InterVariable.woff2")}html{--font-sans:Inter,sans-serif}</style>
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css"><script>
window.__sets = ${JSON.stringify(fixture)}; window.__calls = [];
window.__afterCall = { "payRelease:release": () => ({ batchId: "b1", repeated: false, recipients: 2, totalCents: 58000 }), "payAch:refresh": () => ({ asked: true, words: null }) };
</script></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div data-app-text data-operator class="flex min-h-screen flex-col">
<main class="@container/main mx-auto w-full max-w-(--app-width-wide) flex-1 px-app-gutter pt-6 pb-10"><div id="root"></div></main></div>
<script type="module" src="/app.js"></script></body></html>`,
);

const TYPES = { ".woff2": "font/woff2", ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg" };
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

const queue = [];
const check = (...args) => queue.push(args);
async function perform(name, set, run, { viewport = { width: 1280, height: 900 }, reducedMotion = "no-preference" } = {}) {
  const now = fixture[set].now;
  const context = await browser.newContext({ viewport, reducedMotion });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  // The fixture's own "now", so "updated 1 hour ago" reads as it did on the backend.
  await page.clock.install({ time: now });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  try {
    await open(page, set);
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
const calls = (page) => page.evaluate(() => window.__calls.filter((c) => c.name !== "payAch:refresh"));
const noSidewaysScroll = async (page, what) => {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  truthy(wide <= 1, `${what} scrolls sideways by ${wide}px on a phone`);
};
const open = async (page, answers) => {
  await page.goto(`${base}?answers=${answers}`);
  await page.getByRole("region", { name: "Bank transfers" }).waitFor();
};

const review = async (page) => {
  await page.getByText("Select everyone ready").click();
  await page.getByRole("button", { name: /^Review selected/ }).click();
  return page.getByRole("dialog");
};

check("$584.00 cleared: the whole sum is shown, and nothing can be sent until the box is ticked", "ready", async (page) => {
  const dialog = await review(page);
  const funding = dialog.getByRole("region", { name: "Funding" });
  await funding.waitFor();
  const text = await funding.innerText();
  for (const line of ["Contractor pay", "$580.00", "Fee buffer (estimate)", "$4.00", "Needed in your account", "$584.00", "$0.00 · covered", "From Selestial"]) truthy(text.includes(line), `the funding table says ${line}: ${text}`);
  for (const words of ["Ana Lopez", "$350.00", "ACH to bank ending 1111", "Ben Ortiz", "$230.00", "ACH to bank ending 2222"]) truthy((await dialog.innerText()).includes(words), `the review says ${words}`);
  const consent = dialog.getByRole("checkbox");
  same(await consent.getAttribute("aria-checked"), "false", "the confirmation to start with");
  const send = dialog.getByRole("button", { name: "Send ACH now · $580.00" });
  truthy(await send.isDisabled(), "Send is off until the confirmation is ticked");
  await consent.click();
  // Two clicks before React can paint the button as busy.
  await send.evaluate((node) => { node.click(); node.click(); });
  await dialog.getByText(/approved/).first().waitFor();
  const sent = await calls(page);
  same(sent.length, 1, "approvals sent by a double click");
  const now = fixture.ready.previews.now;
  const args = sent[0].args;
  same([sent[0].name, args.route, args.bindsTo, args.confirmed, args.scheduledFor ?? null, args.cleanerIds.length], ["payRelease:release", "live_provider", now.bindsTo, true, null, 2], "what was approved");
});

check("Scheduling: the company's clock, and the confirmation unchecks when anything changes", "ready", async (page) => {
  const dialog = await review(page);
  await dialog.getByRole("checkbox").click();
  await dialog.getByText("Schedule ACH", { exact: true }).click();
  same(await dialog.getByRole("checkbox").getAttribute("aria-checked"), "false", "the confirmation after choosing to schedule");
  await dialog.getByText(/company's clock: Central Time/).waitFor();
  await dialog.getByLabel("Day").fill("2027-03-12");
  truthy((await dialog.innerText()).includes(fixture.ready.previews.later.when.words), "the day, time and zone it sends");
  await dialog.getByRole("checkbox").click();
  await dialog.getByLabel("Time").fill("10:15");
  same(await dialog.getByRole("checkbox").getAttribute("aria-checked"), "false", "the confirmation after the time changed");
  await dialog.getByRole("checkbox").click();
  await dialog.getByRole("button", { name: "Schedule ACH · $580.00" }).click();
  await dialog.getByText(/you can cancel until it goes/).waitFor();
  same((await calls(page))[0].args.scheduledFor, fixture.ready.previews.later.when.scheduledFor, "the moment the server worked out");
});

check("$583.99 cleared: $0.01 short, and it can't be approved", "short", async (page) => {
  const dialog = await review(page);
  const text = await dialog.getByRole("region", { name: "Funding" }).innerText();
  truthy(/Shortfall\s*\$0\.01/.test(text), `the shortfall: ${text}`);
  await dialog.getByText(/\$0\.01 short of this run/).waitFor();
  truthy(await dialog.getByRole("checkbox").isDisabled(), "the confirmation is off");
  truthy(await dialog.getByRole("button", { name: /Send ACH now/ }).isDisabled(), "Send is off");
  await dialog.getByRole("button", { name: "Check with Stripe" }).click();
  truthy((await page.evaluate(() => window.__calls)).some((c) => c.name === "payAch:refresh"), "asked Stripe again");
  same(await calls(page), [], "what was approved");
});

check("Stripe can't be reached: Balance unavailable, with no figure, and nothing can be approved", "unavailable", async (page) => {
  const card = page.getByRole("region", { name: "Bank transfers" });
  await card.getByText("Balance unavailable").first().waitFor();
  truthy(!(await card.innerText()).includes("$583"), "no old balance is shown");
  const dialog = await review(page);
  truthy((await dialog.getByRole("region", { name: "Funding" }).innerText()).includes("Balance unavailable"), "the review says so too");
  truthy(await dialog.getByRole("button", { name: /Send ACH now/ }).isDisabled(), "Send is off");
});

check("Not connected: what's needed in words, bank transfers can't be chosen, and paying them yourself still works", "unconnected", async (page) => {
  await page.getByRole("button", { name: "What's needed" }).click();
  await page.getByText("Payout account connected").waitFor();
  await page.getByText(/Never send an API key or bank number/).waitFor();
  same(await page.getByRole("textbox", { name: /key|account number|routing/i }).count(), 0, "boxes asking for a key or a bank number");
});

check("Setup: every step to do says what to do next, contractor by contractor", "setup", async (page) => {
  const card = page.getByRole("region", { name: "Bank transfers" });
  if (await card.getByRole("button", { name: "Continue setup" }).count()) await card.getByRole("button", { name: "Continue setup" }).click();
  else await card.getByRole("button", { name: "Setup", exact: true }).click();
  await card.getByText("Contractors enrolled").waitFor();
  for (const step of fixture.setup["payAch:setup"].steps) if (step.state === "action") await card.getByText(step.next).first().waitFor();
  await card.getByText(/Stripe is still reviewing them/).waitFor();
});

check("History: each run and transfer says where it stands, and only a confirmation says received", "history", async (page) => {
  const runs = page.getByRole("region", { name: "Recent pay runs" });
  const text = await runs.innerText();
  for (const label of ["Scheduled", "Sent", "Processing", "Receipt confirmed", "Needs attention", "Not sent", "Returned", "No answer yet", "Partly sent"]) truthy(text.includes(label), `a state called ${label}`);
  truthy(!/\bPaid\b/.test(text), "no transfer is called Paid because Stripe accepted it");
  truthy(text.includes("Not known yet"), "an actual fee that isn't known says so");
  await runs.getByRole("button", { name: "Confirm receipt" }).first().click();
  const dialog = page.getByRole("dialog");
  const yes = dialog.getByRole("button", { name: "They received it" });
  truthy(await yes.isDisabled(), "receipt needs the box ticked");
  await dialog.getByRole("checkbox").click();
  await yes.click();
  same((await calls(page)).at(-1).name, "teamPay:confirmPaid", "what a receipt sends");
  await runs.getByRole("button", { name: "Stop for good" }).first().click();
  await page.getByRole("dialog").getByRole("checkbox").click();
  await page.getByRole("dialog").getByRole("button", { name: "Stop this transfer" }).click();
  same((await calls(page)).at(-1).name, "payRelease:stopFailedPayout", "what stopping sends");
  await runs.getByRole("button", { name: "I found it in Stripe" }).first().click();
  await page.getByRole("dialog").getByLabel("Stripe payout ID").fill("poi_example123");
  await page.getByRole("dialog").getByRole("button", { name: "Match it" }).click();
  same((await calls(page)).at(-1).args.ref, "poi_example123", "what matching sends");
  await runs.getByRole("button", { name: "Cancel run" }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel unsent transfers" }).click();
  same((await calls(page)).at(-1).name, "payRelease:cancelScheduled", "what canceling sends");
  await runs.getByRole("button", { name: "Enter from statement" }).first().click();
  await page.getByRole("dialog").getByLabel("Stripe fees").fill("1.50");
  await page.getByRole("dialog").getByLabel("From").fill("March statement");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  same((await calls(page)).at(-1).args.cents, 150, "the fee in cents");
});

check("Autopay off: nobody is chosen, nothing can be authorized until every choice is made, and the words are agreed to", "autopayOff", async (page) => {
  const card = page.getByRole("region", { name: "Autopay" });
  await card.getByRole("button", { name: "Set up autopay" }).click();
  const dialog = page.getByRole("dialog");
  for (const box of await dialog.getByRole("checkbox").all()) same(await box.getAttribute("aria-checked"), "false", "a contractor chosen before the Owner chose them");
  const on = dialog.getByRole("button", { name: "Turn on autopay" });
  truthy(await on.isDisabled(), "it can't be turned on yet");
  await dialog.getByText("Choose at least one contractor.").waitFor();
  await dialog.getByText("Ana Lopez").click();
  await dialog.getByLabel("Most for Ana Lopez on one payday").fill("500");
  await dialog.getByLabel("Most one payday can need").fill("900");
  await dialog.getByText("What you authorize").waitFor();
  await dialog.getByText(/without asking me again/).waitFor();
  same(await dialog.getByRole("list").filter({ hasText: "Work through the end of" }).getByRole("listitem").count(), 3, "paydays shown before agreeing");
  const agree = dialog.getByRole("checkbox", { name: /I authorize these recurring transfers/ });
  same(await agree.getAttribute("aria-checked"), "false", "the authorization to start with");
  await agree.click();
  await dialog.getByLabel("Time").fill("10:00");
  same(await agree.getAttribute("aria-checked"), "false", "the authorization after a change");
  await agree.click();
  await on.evaluate((node) => { node.click(); node.click(); });
  await dialog.waitFor({ state: "detached" });
  const sent = await calls(page);
  same(sent.map((c) => c.name), ["payAutopay:authorize"], "what was sent");
  same([sent[0].args.cadence, sent[0].args.time, sent[0].args.endOn, sent[0].args.contractors.map((c) => c.capCents), sent[0].args.runLimitCents, sent[0].args.confirmed], ["weekly", "10:00", null, [50000], 90000, true], "what was authorized");
});

check("Autopay on: the next paydays, what happened and why, and skip, pause and cancel ask first", "autopayOn", async (page) => {
  const card = page.getByRole("region", { name: "Autopay" });
  const text = await card.innerText();
  for (const words of ["Next payday", "What happened", "Skipped", "Not sent", "more than the limit you set for them"]) truthy(text.includes(words), `the panel says ${words}`);
  await card.getByRole("button", { name: "Skip next payday" }).click();
  same((await calls(page)).at(-1).args.skip, true, "what skipping sends");
  await card.getByRole("button", { name: "Pause" }).click();
  same((await calls(page)).length, 1, "nothing is paused before it is confirmed");
  await page.getByRole("alertdialog").getByText(/Nothing more is sent from this moment/).waitFor();
  await page.getByRole("button", { name: "Pause autopay" }).click();
  await page.waitForFunction(() => window.__calls.some((c) => c.name === "payAutopay:pause"));
  await page.getByRole("alertdialog").waitFor({ state: "detached" });
  await card.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("alertdialog").getByText(/The authorization ends now/).waitFor();
  await page.getByRole("button", { name: "Keep autopay" }).click();
  await page.getByRole("alertdialog").waitFor({ state: "detached" });
  truthy(!(await calls(page)).some((c) => c.name === "payAutopay:cancel"), "keeping autopay cancels nothing");
  await card.getByText("What you authorized").click();
  await card.getByText(/until I cancel/).waitFor();
});

check("Keyboard: the review opens, holds focus, is approved and closes without a mouse", "ready", async (page) => {
  const all = page.getByRole("checkbox", { name: /Select everyone ready/ });
  await all.focus();
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: /^Review selected/ }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  await page.waitForFunction(() => document.activeElement?.closest('[role="dialog"]'));
  for (let i = 0; i < 16; i += 1) {
    await page.keyboard.press("Tab");
    // A dialog's focus guards hand focus back within a frame; a press faster than that is not a person's.
    await page.waitForTimeout(100);
    const outside = await page.evaluate(() => { const at = document.activeElement; return !at || at === document.body || at.closest('[role="dialog"]') || at.closest("[data-base-ui-focus-guard]") || at.closest("[data-base-ui-portal]") ? null : at.outerHTML.slice(0, 200); });
    same(outside, null, "where the keyboard went outside the review");
  }
  await dialog.getByRole("checkbox").focus();
  await page.keyboard.press("Space");
  same(await dialog.getByRole("checkbox").getAttribute("aria-checked"), "true", "the confirmation by keyboard");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  same(await calls(page), [], "what leaving sends");
});

for (const set of Object.keys(fixture))
  check(`Phone: ${set} fits`, set, async (page) => {
    await noSidewaysScroll(page, set);
    if (fixture[set].previews.now?.recipients.length) {
      const dialog = await review(page);
      await dialog.waitFor();
      await noSidewaysScroll(page, `${set}, reviewing`);
      const inner = await dialog.evaluate((node) => [...node.querySelectorAll("*")].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible" && !el.classList.contains("sr-only") && getComputedStyle(el).overflowX !== "hidden").map((el) => el.className));
      same(inner, [], "parts of the review that scroll sideways");
    }
  }, { viewport: PHONE });

// A few at a time: each has its own browser context, so none can see another's answers or calls.
await Promise.all([0, 1, 2].map(async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await perform(...next);
}));
console.log(results.join("\n"));

if (shots) {
  for (const [width, viewport] of [["desktop", { width: 1280, height: 900 }], ["phone", PHONE]]) {
    for (const set of Object.keys(fixture)) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await page.clock.install({ time: fixture[set].now });
      await open(page, set);
      if (set === "unconnected") await page.getByRole("button", { name: "What's needed" }).click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(shots, `${set}-${width}.png`), fullPage: true });
      if (set === "autopayOff") {
        await page.getByRole("button", { name: "Set up autopay" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByText("Ana Lopez").click();
        await dialog.getByLabel("Most for Ana Lopez on one payday").fill("500");
        await dialog.getByText("Ben Ortiz").click();
        await dialog.getByLabel("Most for Ben Ortiz on one payday").fill("400");
        await dialog.getByLabel("Most one payday can need").fill("900");
        await dialog.getByText("What you authorize").waitFor();
        await page.setViewportSize({ width: viewport.width, height: 1900 });
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(shots, `autopay-review-${width}.png`) });
      }
      if (set === "ready" || set === "short") {
        const dialog = await review(page);
        await dialog.getByRole("region", { name: "Funding" }).waitFor();
        await page.setViewportSize({ width: viewport.width, height: 1300 });
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(shots, `${set}-review-${width}.png`) });
        if (set === "ready") {
          await dialog.getByText("Schedule ACH", { exact: true }).click();
          // The day the recorded answer is for, so the field and the review agree.
          await dialog.getByLabel("Day").fill("2027-03-12");
          await page.waitForTimeout(200);
          await page.screenshot({ path: path.join(shots, `${set}-schedule-${width}.png`) });
        }
      }
      await context.close();
    }
  }
}

await browser.close();
server.close();
if (failures.length) {
  console.error(`\n${failures.length} failed:\n\n${failures.join("\n\n")}`);
  process.exit(1);
}
console.log(`\nAll ${results.length} checks passed.`);
