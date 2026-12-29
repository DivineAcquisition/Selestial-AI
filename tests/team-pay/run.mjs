/**
 * Finance › Team Pay › Pay run in a real browser, without signing in: setup, the funding check, review and approval,
 * scheduling, and following each transfer. "convex/react" answers from tests/fixtures/teamPayScreens.json (written by
 * convex/teamPayScreens.test.ts and convex/teamPayConnectScreens.test.ts through the real backend, with Stripe replaced) and records every change instead of
 * sending it. Fictional people and amounts.
 *
 *   node tests/team-pay/run.mjs [screenshot-directory]
 *
 * What it covers: what is shown in each state, a ribbon as thick as each person's pay, that the confirmation starts unchecked
 * and unchecks itself, exactly what an approval sends, the keyboard, the colours, and no sideways scrolling on a phone. What it cannot cover: anything the real backend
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
const read = (name) => JSON.parse(readFileSync(path.join(root, "tests/fixtures", name), "utf8"));
const fixture = { ...read("teamPayScreens.json"), ...read("teamPayConnectScreens.json") };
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
const calls = (page) => page.evaluate(() => window.__calls.filter((c) => c.name !== "payAch:refresh" && c.name !== "connectPay:checkBank"));
const noSidewaysScroll = async (page, what) => {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  truthy(wide <= 1, `${what} scrolls sideways by ${wide}px on a phone`);
};
const open = async (page, answers) => {
  await page.goto(`${base}?answers=${answers}`);
  await page.getByRole("navigation", { name: "More about this pay run" }).waitFor();
};
const behind = async (page, name) => {
  await page.getByRole("navigation", { name: "More about this pay run" }).getByRole("button", { name }).click();
  const sheet = page.getByRole("dialog");
  await sheet.waitFor();
  return sheet;
};
/** The page's own press: everyone ready, or the way into the review when the money isn't confirmed or doesn't cover them. */
const review = async (page) => {
  await page.getByRole("button", { name: /^(Pay .+, \$|Pay some of them|Review anyway)/ }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.waitFor();
  return sheet;
};
const sum = async (dialog) => {
  await dialog.getByRole("button", { name: /Show the whole sum/ }).click();
  const funding = dialog.getByRole("region", { name: "Funding" });
  await funding.waitFor();
  return funding.innerText();
};
const heading = (page) => page.getByRole("heading", { level: 2 }).first().innerText();
const cards = (page) => page.getByRole("list", { name: "Who is paid" }).getByRole("listitem");

check("$584.00 cleared: the whole sum is shown, and nothing can be sent until the box is ticked", "ready", async (page) => {
  same(await heading(page), "You can pay everyone.", "the page's answer");
  same(await calls(page), [], "what opening the page sends");
  const dialog = await review(page);
  const text = await sum(dialog);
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

check("Leaving someone out: the yes is taken back, they stay owed, and they can be put back", "crew", async (page) => {
  const dialog = await review(page);
  await dialog.getByRole("checkbox").click();
  await dialog.getByRole("button", { name: "Leave Rosa Mendez out" }).click();
  same(await dialog.getByRole("checkbox").getAttribute("aria-checked"), "false", "the confirmation after someone was left out");
  await dialog.getByText("Left out by you, still owed:").waitFor();
  const asked = await page.evaluate(() => window.__asked?.["payRelease:preview"]?.at(-1)?.cleanerIds.length ?? null);
  same(asked, 3, "how many the review asks for now");
  await dialog.getByRole("button", { name: "Put Rosa Mendez back" }).click();
  same(await dialog.getByText("Left out by you, still owed:").count(), 0, "anyone still left out");
  same(await calls(page), [], "what choosing sends");
});

check("$583.99 cleared: $0.01 short, and it can't be approved", "short", async (page) => {
  same(await heading(page), "$0.01 short to pay everyone.", "the page's answer");
  truthy(await page.getByRole("link", { name: /How to add funds/ }).isVisible(), "how to add money");
  same(await page.locator('[data-look="waiting"]').count(), 2, "ribbons drawn as not moving");
  const dialog = await review(page);
  const text = await sum(dialog);
  truthy(/Shortfall\s*\$0\.01/.test(text), `the shortfall: ${text}`);
  await dialog.getByText(/\$0\.01 short of this run/).waitFor();
  truthy(await dialog.getByRole("checkbox").isDisabled(), "the confirmation is off");
  truthy(await dialog.getByRole("button", { name: /Send ACH now/ }).isDisabled(), "Send is off");
  await dialog.getByRole("button", { name: "Check with Stripe" }).click();
  truthy((await page.evaluate(() => window.__calls)).some((c) => c.name === "payAch:refresh"), "asked Stripe again");
  same(await calls(page), [], "what was approved");
});

check("Stripe can't be reached: Balance unavailable, with no figure, and nothing can be approved", "unavailable", async (page) => {
  const panel = page.getByRole("region", { name: "Ready in Stripe" });
  await panel.getByText("Balance unavailable").waitFor();
  truthy(!(await panel.innerText()).includes("$583"), "no old balance is shown");
  const dialog = await review(page);
  truthy((await sum(dialog)).includes("Balance unavailable"), "the review says so too");
  truthy(await dialog.getByRole("button", { name: /Send ACH now/ }).isDisabled(), "Send is off");
});

check("Not open to this company: nothing on the page or in the review mentions bank transfers", "unconnected", async (page) => {
  same(await page.getByText(/bank transfer|Stripe|Global Payouts/i).count(), 0, "mentions of bank transfers");
});

check("Paying them yourself: no Stripe balance is claimed, and the record says how", "outside", async (page) => {
  same(await heading(page), "$580 is ready for 2 people.", "the page's answer");
  same(await page.getByText("Ready in Stripe").count(), 0, "a balance that isn't connected");
  const dialog = await review(page);
  same(await dialog.getByText("Send ACH now").count(), 0, "a transfer offered with nothing connected");
  await dialog.getByText(/You pay them yourself/).waitFor();
  await dialog.getByRole("checkbox").click();
  await dialog.getByRole("button", { name: "Approve · $580.00" }).click();
  await dialog.getByText(/Pay them now/).waitFor();
  const args = (await calls(page))[0].args;
  same([args.route, args.method, args.confirmed, args.cleanerIds.length], ["outside", "zelle", true, 2], "what was recorded");
});

check("Setup: every step to do says what to do next, contractor by contractor", "setup", async (page) => {
  const card = (await behind(page, /Bank transfers/)).getByRole("region", { name: "Bank transfers" });
  await card.getByText("Contractors enrolled").waitFor();
  for (const step of fixture.setup["payAch:setup"].steps) if (step.state === "action") await card.getByText(step.next).first().waitFor();
  await card.getByText(/Stripe is still reviewing them/).first().waitFor();
});

check("A crew: a ribbon each as thick as their pay, who can't be paid says why, and what stays is counted", "crew", async (page) => {
  const view = fixture.crew["payRelease:view"], ready = view.contractors.filter((w) => w.readyCents > 0);
  same(await heading(page), "You can pay 4 people.", "the page's answer");
  same(await cards(page).count(), 8, "cards: four to pay, what stays, and three waiting");
  await page.getByText("$312.00").first().waitFor();
  const drawn = await page.locator("[data-ribbon]").evaluateAll((all) => all.map((g) => ({ id: g.dataset.ribbon, look: g.dataset.look, wide: (() => { const xs = [...g.querySelector("path").getAttribute("d").matchAll(/[ML]?(-?[\d.]+) (-?[\d.]+)/g)].map((m) => Number(m[1])); return Math.abs(xs.at(-1) - xs[0]); })() })));
  same(drawn.map((d) => d.look).sort(), ["rest", "solid", "solid", "solid", "solid"], "the ribbons");
  const scale = ready.map((w) => (drawn.find((d) => d.id === w.cleanerId).wide + 1) / w.readyCents);
  truthy(Math.max(...scale) / Math.min(...scale) < 1.02, `one scale for everyone: ${scale}`);
  for (const [name, why] of [["Jo Park", /Hasn't chosen how to be paid/], ["Dee Morgan", /Paused: Checking hours with the client/], ["Lena Voss", /approve/i]]) {
    const card = cards(page).filter({ hasText: name });
    truthy(why.test(await card.innerText()), `why ${name} waits: ${await card.innerText()}`);
  }
});

check("One person: every job and amount, paying only them, and pausing asks why", "crew", async (page) => {
  await page.getByRole("button", { name: /^Rosa Mendez/ }).click();
  const sheet = page.getByRole("dialog");
  const text = await sheet.innerText();
  for (const words of ["Ready to pay", "$410.00", "Owed in all", "Bank ending 3333", "3 jobs", "$170.00"]) truthy(text.includes(words), `Rosa's sheet says ${words}: ${text}`);
  await sheet.getByRole("button", { name: /Pause their pay/ }).click();
  const pause = page.getByRole("dialog").filter({ hasText: "Pause paying Rosa Mendez" }).last();
  await pause.getByLabel("Reason, as it will stay on the record").fill("Checking the hours");
  await pause.getByRole("button", { name: "Pause", exact: true }).click();
  await page.waitForFunction(() => window.__calls.some((c) => c.name === "payRelease:pause"));
  await sheet.getByRole("button", { name: /Pay just Rosa/ }).click();
  await page.getByRole("dialog").getByRole("checkbox").waitFor();
  same(await page.evaluate(() => window.__asked["payRelease:preview"].at(-1).cleanerIds.length), 1, "how many the review asks for");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.getByRole("button", { name: /^Dee Morgan/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Resume" }).click();
  await page.getByLabel("What was resolved").fill("Hours agreed");
  await page.getByRole("button", { name: "Resume", exact: true }).last().click();
  await page.waitForFunction(() => window.__calls.some((c) => c.name === "payRelease:resume"));
});

check("On the way: each payment says where it stands, one that came back leads, and nothing is called paid", "sent", async (page) => {
  same(await heading(page), "1 needs you. 3 on the way.", "the page's answer");
  const text = await page.getByRole("list", { name: "Who is paid" }).innerText();
  for (const words of ["Processing", "Sent", "Needs attention"]) truthy(text.includes(words), `a card says ${words}: ${text}`);
  truthy(!/\bPaid\b/.test(text), "no transfer is called Paid because Stripe accepted it");
  same((await page.locator("[data-ribbon]").evaluateAll((all) => all.map((g) => g.dataset.look))).sort(), ["back", "solid", "solid", "solid"], "the ribbons");
  await page.getByRole("button", { name: /^It arrived: Ana Lopez/ }).click();
  const dialog = page.getByRole("dialog");
  truthy(await dialog.getByRole("button", { name: "They received it" }).isDisabled(), "receipt needs the box ticked");
  await dialog.getByRole("checkbox").click();
  await dialog.getByRole("button", { name: "They received it" }).click();
  same((await calls(page)).at(-1).name, "teamPay:confirmPaid", "what a receipt sends");
  await page.getByRole("button", { name: /^Look at it: Rosa Mendez/ }).click();
  await page.getByRole("region", { name: "Past runs" }).getByRole("button", { name: "Stop for good" }).first().waitFor();
});

check("Fourteen people: everyone has a card and a ribbon, in rows that don't overlap", "many", async (page) => {
  same(await heading(page), "You can pay everyone.", "the page's answer");
  same(await cards(page).count(), 14, "cards");
  await page.getByText(/\$7,131\.00 stays with you/).waitFor();
  same(await page.locator('[data-look="solid"]').count(), 14, "ribbons");
  const boxes = await cards(page).evaluateAll((all) => all.map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
  for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) truthy(boxes[i][2] <= boxes[j][0] + 1 || boxes[j][2] <= boxes[i][0] + 1 || boxes[i][3] <= boxes[j][1] + 1 || boxes[j][3] <= boxes[i][1] + 1, `cards ${i} and ${j} overlap`);
  truthy(new Set(boxes.map((x) => Math.round(x[1]))).size >= 3, "more than one row");
});

check("The numbers, the days and the reminder: every figure and person is one press away", "crew", async (page) => {
  const t = fixture.crew["payRelease:view"].totals, usd = (c) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  const sheet = await behind(page, "The numbers");
  const text = await sheet.innerText();
  for (const cents of [t.readyCents, t.pendingReviewCents, t.outstandingCents, t.periodCents, t.paidCents]) truthy(text.includes(usd(cents)), `the numbers say ${usd(cents)}`);
  for (const w of fixture.crew["payRelease:view"].contractors) truthy(text.includes(w.name), `the numbers list ${w.name}`);
  await sheet.getByRole("button", { name: /Lena Voss/ }).click();
  await page.getByRole("dialog").getByText("Waiting for approval").first().waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.getByRole("button", { name: /^Days: Mar 1 to Mar 7/ }).click();
  await page.getByLabel("From").fill("2027-02-22");
  await page.getByLabel("To", { exact: true }).fill("2027-02-28");
  await page.getByRole("button", { name: "Show these days" }).click();
  await page.getByRole("button", { name: /^Days: Feb 22 to Feb 28/ }).waitFor();
  await page.getByRole("navigation", { name: "More about this pay run" }).getByRole("button", { name: /Reminder/ }).click();
  await page.getByText(/It never selects, approves or pays anyone/).waitFor();
});

check("History: each run and transfer says where it stands, and only a confirmation says received", "history", async (page) => {
  const runs = (await behind(page, /Past runs/)).getByRole("region", { name: "Past runs" });
  const text = await runs.innerText();
  for (const label of ["Scheduled", "Sent", "Processing", "Receipt confirmed", "Needs attention", "Not sent", "Returned", "No answer yet", "Partly sent"]) truthy(text.includes(label), `a state called ${label}`);
  truthy(!/\bPaid\b/.test(text), "no transfer is called Paid because Stripe accepted it");
  truthy(text.includes("Not known yet"), "an actual fee that isn't known says so");
  // Each of these opens over the list of runs, so it is the last dialog on the page.
  const last = () => page.getByRole("dialog").last();
  await runs.getByRole("button", { name: "Confirm receipt" }).first().click();
  const yes = last().getByRole("button", { name: "They received it" });
  truthy(await yes.isDisabled(), "receipt needs the box ticked");
  await last().getByRole("checkbox").click();
  await yes.click();
  same((await calls(page)).at(-1).name, "teamPay:confirmPaid", "what a receipt sends");
  await runs.getByRole("button", { name: "Stop for good" }).first().click();
  await last().getByRole("checkbox").click();
  await last().getByRole("button", { name: "Stop this transfer" }).click();
  same((await calls(page)).at(-1).name, "payRelease:stopFailedPayout", "what stopping sends");
  await runs.getByRole("button", { name: "I found it in Stripe" }).first().click();
  await last().getByLabel("Stripe payout ID").fill("poi_example123");
  await last().getByRole("button", { name: "Match it" }).click();
  same((await calls(page)).at(-1).args.ref, "poi_example123", "what matching sends");
  await runs.getByRole("button", { name: "Cancel run" }).first().click();
  await last().getByRole("button", { name: "Cancel unsent transfers" }).click();
  same((await calls(page)).at(-1).name, "payRelease:cancelScheduled", "what canceling sends");
  await runs.getByRole("button", { name: "Enter from statement" }).first().click();
  await last().getByLabel("Stripe fees").fill("1.50");
  await last().getByLabel("From").fill("March statement");
  await last().getByRole("button", { name: "Save" }).click();
  same((await calls(page)).at(-1).args.cents, 150, "the fee in cents");
});

check("Autopay off: nobody is chosen, nothing can be authorized until every choice is made, and the words are agreed to", "autopayOff", async (page) => {
  const card = (await behind(page, /Autopay/)).getByRole("region", { name: "Autopay" });
  await card.getByRole("button", { name: "Set up autopay" }).click();
  const dialog = page.getByRole("dialog").last();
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
  await page.waitForFunction(() => window.__calls.some((c) => c.name === "payAutopay:authorize"));
  await page.getByText("What you authorize", { exact: true }).waitFor({ state: "detached" });
  const sent = await calls(page);
  same(sent.map((c) => c.name), ["payAutopay:authorize"], "what was sent");
  same([sent[0].args.cadence, sent[0].args.time, sent[0].args.endOn, sent[0].args.contractors.map((c) => c.capCents), sent[0].args.runLimitCents, sent[0].args.confirmed], ["weekly", "10:00", null, [50000], 90000, true], "what was authorized");
});

check("Autopay on: the next paydays, what happened and why, and skip, pause and cancel ask first", "autopayOn", async (page) => {
  const card = (await behind(page, /Autopay/)).getByRole("region", { name: "Autopay" });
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

const bankPart = (page) => behind(page, /Bank transfers/);
check("Connect, new: the bank and each contractor say what is missing, and nobody is asked for a number", "connectNew", async (page) => {
  const sheet = await bankPart(page);
  const words = await sheet.innerText();
  truthy(/Connect the bank your team is paid from/.test(words) && /never sees your bank login or account number/.test(words), "the bank step isn't explained");
  truthy(/Hasn't set up their payout account/.test(words), "the contractors' step isn't explained");
  same(await sheet.getByRole("textbox").count(), 0, "boxes to type in");
  await sheet.getByRole("button", { name: "Connect bank" }).click();
  same((await calls(page)).map((c) => c.name), ["connectPay:openBank"], "what was asked for");
});
check("Connect, ready: the panel names the bank, and approving needs the box and says charge, clear and pay days", "connectReady", async (page) => {
  truthy(/You can pay 4 people/.test(await heading(page)), "the answer isn't first");
  truthy(await page.getByText("From CHASE ending 6789").count(), "the bank isn't named");
  truthy(await page.getByText("with $17.95 in fees").count(), "the fees on the panel aren't what the review charges");
  const dialog = await review(page);
  const steps = await dialog.getByRole("region", { name: "What happens after you approve" }).innerText();
  truthy(/\$1,197\.95 is charged to CHASE ending 6789/.test(steps) && /About Mar 15/.test(steps) && /About Mar 17/.test(steps), `the three steps read: ${steps}`);
  const parts = await dialog.getByLabel("What the charge is made of").innerText();
  for (const [label, amount] of [["For your contractors", "$1,180.00"], ["Transfer fee", "$6.00"], ["Stripe's cost to pay them", "$11.95"], ["Your bank is charged", "$1,197.95"]]) truthy(parts.replace(/\s+/g, " ").includes(`${label} ${amount}`), `${label} isn't ${amount}: ${parts}`);
  truthy(/I authorize Selestial to charge \$1,197\.95 once to Alpha Cleaning's CHASE account ending 6789/.test(await dialog.innerText()), "the authorization isn't in full");
  const go = dialog.getByRole("button", { name: /Approve and charge · \$1,197\.95/ });
  truthy(await go.isDisabled(), "it can be approved before the box is ticked");
  await dialog.getByRole("checkbox").click();
  await go.click();
  const [sent] = await calls(page);
  same([sent.name, sent.args.route, sent.args.confirmed, sent.args.scheduledFor ?? null], ["payRelease:release", "connect", true, null], "the approval");
  truthy(/Contractors are paid after it clears/.test(await page.getByRole("dialog").innerText()), "what happens next isn't said");
});
check("Connect, on its way: leaving the bank, then clearing, and never called paid", "connectCollecting", async (page) => {
  truthy(/The money is leaving your bank/.test(await heading(page)), "the title doesn't say where the money is");
  const sheet = await behind(page, /Past runs/);
  const steps = await sheet.getByRole("list", { name: "Where the money is" }).innerText();
  truthy(/\$1,197\.95 charged/.test(steps) && /Money cleared\s*(, not yet)?\s*Not yet/.test(steps), `the steps read: ${steps}`);
  truthy(!/Fee buffer|Actual Stripe fees/.test(await sheet.innerText()), "it shows fees that don't belong to this way of paying");
  await sheet.getByRole("button", { name: "Cancel run" }).click();
  truthy(/goes back to it after the money clears/.test(await page.getByRole("dialog", { name: /Cancel this run/ }).innerText()), "canceling doesn't say what happens to the money");
});
check("Connect, finished: who was paid, who wasn't, and what went back", "connectPaid", async (page) => {
  const text = await (await behind(page, /Past runs/)).innerText();
  truthy(/3 of 4 paid/.test(text) && /\$190\.00 back to your bank/.test(text), "the end isn't told in full");
  same(await page.getByRole("dialog").getByRole("button", { name: "Confirm receipt" }).count(), 3, "receipts to confirm");
});
check("Connect, bounced: nobody was paid, why, and it can be tried again", "connectBounced", async (page) => {
  const text = await (await behind(page, /Past runs/)).innerText();
  truthy(/Nobody was paid/.test(text) && /There wasn't enough money in the account/.test(text), "the reason isn't given");
  await page.keyboard.press("Escape");
  truthy(/You can pay/.test(await heading(page)), "it can't be tried again");
});
check("Connect, taken back after paying: contractors keep it, the amount owed is plain, and nothing new can be charged", "connectOwed", async (page) => {
  const text = await (await bankPart(page)).innerText();
  truthy(/\$606\.75 is owed for an earlier run/.test(text) && /contractors keep their pay/i.test(text) && /Contact Selestial Support/.test(text), "what is owed isn't plain");
  await page.keyboard.press("Escape");
  same(await page.getByText("From CHASE ending").count(), 0, "a bank that can't be charged is offered");
});
check("Back from Stripe's page: the bank transfers part opens and Stripe is asked", "connectNew", async (page) => {
  await page.goto(`${base}?answers=connectNew&bank=returned`);
  await page.getByRole("dialog").getByText("Your bank", { exact: true }).waitFor();
  truthy((await page.evaluate(() => window.__calls)).some((c) => c.name === "connectPay:checkBank"), "Stripe wasn't asked");
});

check("Keyboard: the review opens, holds focus, is approved and closes without a mouse", "ready", async (page) => {
  await page.getByRole("button", { name: /^Pay 2 people/ }).focus();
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

/** The owner's choice (December 29, 2026): violet and glass here, with red only for pay that did not go through. */
const orangeOrGreen = (page) =>
  page.evaluate(() => {
    const found = new Set();
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    for (const el of document.querySelectorAll("#root *, [data-base-ui-portal] *")) {
      const style = getComputedStyle(el);
      for (const part of ["color", "backgroundColor", "borderTopColor", "fill", "stroke"]) {
        const value = style[part];
        if (!value || value === "none" || value.startsWith("url")) continue;
        canvas.clearRect(0, 0, 1, 1);
        canvas.fillStyle = value;
        canvas.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
        const most = Math.max(r, g, b), least = Math.min(r, g, b), spread = most - least;
        if (a < 20 || spread < 40) continue;
        const hue = most === r ? (((g - b) / spread) % 6) * 60 : most === g ? ((b - r) / spread + 2) * 60 : ((r - g) / spread + 4) * 60;
        if (hue > 18 && hue < 185) found.add(`${part} ${value} on ${el.tagName} "${el.textContent.slice(0, 30)}"`);
      }
    }
    return [...found];
  });
for (const [set, parts] of [["crew", [/Bank transfers/, "The numbers"]], ["sent", [/Past runs/]], ["history", [/Past runs/]], ["autopayOn", [/Autopay/]], ["short", []], ["outside", []], ["connectNew", [/Bank transfers/]], ["connectReady", [/Bank transfers/]], ["connectCollecting", [/Past runs/]], ["connectPaid", [/Past runs/]], ["connectOwed", [/Bank transfers/, /Past runs/]]])
  check(`No orange or green: ${set}`, set, async (page) => {
    same(await orangeOrGreen(page), [], "orange or green on the page");
    for (const part of parts) {
      await behind(page, part);
      same(await orangeOrGreen(page), [], `orange or green behind ${part}`);
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
    }
    if (set === "crew" || set === "short" || set === "connectReady") {
      await review(page);
      same(await orangeOrGreen(page), [], "orange or green in the review");
    }
  });

for (const set of Object.keys(fixture))
  check(`Phone: ${set} fits`, set, async (page) => {
    truthy(!/undefined|\bnull\b|NaN|\[object/.test(await page.locator("body").innerText()), "something the page didn't have words for");
    await noSidewaysScroll(page, set);
    if (await page.getByRole("button", { name: /^(Pay .+, \$|Pay some of them|Review anyway)/ }).count()) {
      const dialog = await review(page);
      truthy(!/undefined|\bnull\b|NaN|\[object/.test(await dialog.innerText()), "something the review didn't have words for");
      await noSidewaysScroll(page, `${set}, reviewing`);
      const inner = await dialog.evaluate((node) => [...node.querySelectorAll("*")].filter((el) => el.tagName !== "INPUT" && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible" && !el.classList.contains("sr-only") && getComputedStyle(el).overflowX !== "hidden").map((el) => el.className));
      same(inner, [], "parts of the review that scroll sideways");
    }
  }, { viewport: PHONE });

// A few at a time: each has its own browser context, so none can see another's answers or calls.
await Promise.all([0, 1, 2].map(async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await perform(...next);
}));
console.log(results.join("\n"));

if (shots) {
  const shoot = async (set, width, viewport, dark) => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.clock.install({ time: fixture[set].now });
    await open(page, set);
    if (dark) await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.waitForTimeout(300);
    const file = (name) => path.join(shots, `${name}-${width}${dark ? "-dark" : ""}.png`);
    await page.screenshot({ path: file(set), fullPage: true });
    if (!dark && ["ready", "crew", "short", "outside", "connectReady"].includes(set)) {
      const dialog = await review(page);
      await page.setViewportSize({ width: viewport.width, height: 1100 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: file(`${set}-review`) });
      if (set === "ready") {
        await dialog.getByText("Schedule ACH", { exact: true }).click();
        // The day the recorded answer is for, so the field and the review agree.
        await dialog.getByLabel("Day").fill("2027-03-12");
        await page.waitForTimeout(200);
        await page.screenshot({ path: file(`${set}-schedule`) });
      }
    }
    for (const [of, name, part] of [["history", "runs", /Past runs/], ["autopayOn", "autopay", /Autopay/], ["setup", "setup", /Bank transfers/], ["connectNew", "setup", /Bank transfers/], ["connectReady", "setup", /Bank transfers/], ["connectOwed", "setup", /Bank transfers/], ["connectPaid", "runs", /Past runs/], ["connectOwed", "runs", /Past runs/], ["connectBounced", "runs", /Past runs/], ["crew", "numbers", "The numbers"]])
      if (!dark && set === of) {
        if (set === "crew") { await page.keyboard.press("Escape"); await page.getByRole("dialog").waitFor({ state: "detached" }); }
        if (await page.getByRole("dialog").count()) { await page.keyboard.press("Escape"); await page.getByRole("dialog").waitFor({ state: "detached" }); }
        await behind(page, part);
        await page.setViewportSize({ width: viewport.width, height: 1100 });
        await page.waitForTimeout(400);
        await page.screenshot({ path: file(set.startsWith("connect") ? `${set}-${name}` : name) });
      }
    if (!dark && set === "crew") {
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await page.getByRole("button", { name: /^Rosa Mendez/ }).click();
      await page.waitForTimeout(400);
      await page.screenshot({ path: file("person") });
    }
    await context.close();
  };
  const wanted = [["desktop", { width: 1280, height: 900 }], ["phone", PHONE]].flatMap(([width, viewport]) => [...Object.keys(fixture).map((set) => [set, width, viewport, false]), ["crew", width, viewport, true], ["sent", width, viewport, true]]);
  await Promise.all([0, 1, 2].map(async () => {
    for (let next = wanted.shift(); next; next = wanted.shift()) await shoot(...next);
  }));
}

await browser.close();
server.close();
if (failures.length) {
  console.error(`\n${failures.length} failed:\n\n${failures.join("\n\n")}`);
  process.exit(1);
}
console.log(`\nAll ${results.length} checks passed.`);
