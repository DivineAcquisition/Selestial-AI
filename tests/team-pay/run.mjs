/**
 * The pay pages in a real browser, without signing in: where the month's pay is, checking a job, who gets paid, reading it and
 * saying yes, a run on its way, one person, past runs, bank transfers, and what a contractor sees. "convex/react" answers from tests/fixtures/teamPayScreens.json (written by
 * convex/teamPayScreens.test.ts and convex/teamPayConnectScreens.test.ts through the real backend, with Stripe replaced) and records every change instead of
 * sending it. Fictional people and amounts.
 *
 *   node tests/team-pay/run.mjs [screenshot-directory]
 *   TEAM_PAY_SHOTS=own node tests/team-pay/run.mjs shots    only the pictures whose answers start with "own"
 *
 * What it covers: what is shown in each state, ribbons as thick as the money, that the confirmation starts unchecked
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
const fixture = { ...read("teamPayScreens.json"), ...read("teamPayConnectScreens.json"), ...read("teamPayOwnScreens.json") };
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
async function perform(name, set, run, { viewport = { width: 1280, height: 900 }, reducedMotion = "no-preference", at = "" } = {}) {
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
    await open(page, set, at);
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
/** What a person's presses sent. Bringing the records up to date on opening is nobody's press. */
const calls = (page) => page.evaluate(() => window.__calls.filter((c) => c.name !== "payAch:refresh" && c.name !== "connectPay:checkBank" && c.name !== "teamPay:refresh"));
const noSidewaysScroll = async (page, what) => {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  truthy(wide <= 1, `${what} scrolls sideways by ${wide}px on a phone`);
};
const usd = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
/** Opens a pay page as a link would: `at` is what follows the section in the address, and "portal" is the contractor's own. */
const open = async (page, answers, at = "") => {
  await page.goto(`${base}?answers=${answers}${at === "portal" ? "&portal" : `&tab=team-pay${at}`}`);
  await page.getByRole("heading", { level: 1 }).waitFor();
};
const heading = (page) => page.getByRole("heading", { level: 1 }).innerText();
const RUN = "&view=run", YES = "&view=run&step=yes";
const from = (set) => { const p = fixture[set].period; return `&from=${p.from}&to=${p.to}`; };
const names = (list) => list.getByRole("listitem");
const more = (page) => page.getByRole("navigation", { name: "More about pay" });
const has = (text, words, what) => { for (const w of words) truthy(w instanceof RegExp ? w.test(text) : text.includes(w), `${what} says ${w}: ${text}`); };
const idOf = (set, name) => fixture[set]["payRelease:view"].contractors.find((w) => w.name === name).cleanerId;
const drawn = (page) => page.locator("[data-ribbon]").evaluateAll((all) => all.map((g) => ({ id: g.dataset.ribbon, look: g.dataset.look, wide: (() => { const xs = [...g.querySelector("path").getAttribute("d").matchAll(/[ML]?(-?[\d.]+) (-?[\d.]+)/g)].map((x) => Number(x[1])); return Math.abs(xs.at(-1) - xs[0]); })() })));

// ── Where the month's pay is ─────────────────────────────────────────────────────────────────────

check("Home: a card for each place pay can be, adding up to the panel, with ribbons to one scale", "connectMonth", async (page) => {
  same(await heading(page), "Where March’s pay is.", "the page's answer");
  const cards = page.getByRole("list", { name: "Where March's pay is" });
  same(await names(cards).count(), 5, "cards");
  const t = fixture.connectMonth.overviews.review.totals;
  has(await cards.innerText(), ["To check", "$230", "Rosa: Offered $110.00", "Ready", "$465", "2 people", "On its way", "$680", "Held up", "$165", "Jo Park", "Paid", "$990", "3 people", "confirmed by you"], "the cards");
  const total = t.reviewCents + 46500 + t.startedCents + 16500 + t.paidThisMonthCents;
  truthy(await page.getByText(usd(total), { exact: true }).count(), `the panel says ${usd(total)}`);
  const wide = await drawn(page), by = { check: t.reviewCents, ready: 46500, going: t.startedCents, held: 16500, paid: t.paidThisMonthCents };
  same(wide.map((r) => [r.id, r.look]), [["check", "solid"], ["ready", "solid"], ["going", "solid"], ["held", "waiting"], ["paid", "solid"]], "the ribbons");
  const scale = wide.map((r) => (r.wide + 1) / by[r.id]);
  truthy(Math.max(...scale) / Math.min(...scale) < 1.02, `one scale for all: ${scale}`);
  same(await calls(page), [], "what opening the page sends");
});
check("Home: every card and way opens its own page, and Back returns", "connectMonth", async (page) => {
  const cards = page.getByRole("list", { name: "Where March's pay is" });
  for (const [press, title, view] of [["Check them", "2 jobs to check.", "check"], ["Pay them", "Who gets paid?", "run"], ["See where it is", /./, "runs"], ["Send the link", "Only Jo’s bank is left.", "bank"], ["See the runs", "$990 paid this March.", "runs"]]) {
    await cards.getByRole("button", { name: press, exact: true }).click();
    await page.waitForFunction((v) => new URLSearchParams(location.search).get("view") === v, view);
    const said = await heading(page);
    truthy(title instanceof RegExp ? title.test(said) : said === title, `${press} opens ${view}: ${said}`);
    same(await page.getByRole("tablist").count() + await page.getByRole("navigation", { name: "Revenue sections" }).count(), 0, "the row of sections on an inner page");
    await page.goBack();
    await cards.waitFor();
  }
  await page.getByRole("button", { name: /5 on your team/ }).click();
  await page.getByRole("list", { name: "Everyone" }).getByRole("button", { name: /Rosa Mendez/ }).click();
  has(await heading(page), ["Rosa Mendez"], "the person's page");
});
check("Home: a payment made by hand asks who it was to, then which jobs", "outside", async (page) => {
  await page.getByRole("button", { name: "Record a payment" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Ana Lopez/ }).click();
  await page.getByRole("dialog").getByText(/Ana/).first().waitFor();
  same(await calls(page), [], "what choosing sends");
});
check("Not open to this company: no pay page mentions bank transfers", "unconnected", async (page) => {
  for (const at of ["", RUN, "&view=runs", "&view=people"]) {
    await open(page, "unconnected", at);
    same(await page.getByText(/bank transfer|Stripe|Global Payouts/i).count(), 0, `mentions of bank transfers at ${at || "home"}`);
  }
});

// ── Check a job ──────────────────────────────────────────────────────────────────────────────────

check("A job: what the customer pays, who gets what, what you keep, and approving it once", "connectMonth", async (page) => {
  const rosa = fixture.connectMonth.overviews.review.rows.find((r) => r.cleaner === "Rosa Mendez");
  await page.getByRole("list", { name: "Jobs" }).getByRole("button", { name: /Rosa Mendez/ }).click();
  const paper = page.getByRole("region", { name: /^Rosa Mendez/ });
  has(await paper.innerText(), ["The customer pays", "$280.00", "Rosa gets", "$140.00", "You keep", "Offered $110.00 when they took the job", "Nothing is sent yet"], "the paper");
  const [a, b] = await drawn(page);
  truthy(Math.abs(a.wide - b.wide) < 2, "two halves draw two equal ribbons");
  await paper.getByRole("button", { name: "Approve $140.00" }).evaluate((node) => { node.click(); node.click(); });
  await page.waitForFunction(() => window.__calls.some((c) => c.name === "teamPay:approve"));
  const sent = await calls(page);
  same(sent.map((c) => [c.name, c.args.earningId, c.args.bindsTo]), [["teamPay:approve", rosa.id, fixture.connectMonth.earnings[rosa.id].bindsTo]], "what approving sends");
}, { at: "&view=check" });
check("A job: every way to change it is one press away, and each asks for its reason", "connectMonth", async (page) => {
  await page.getByRole("list", { name: "Jobs" }).getByRole("button", { name: /Rosa Mendez/ }).click();
  await page.getByRole("button", { name: "Change it" }).click();
  has(await page.getByRole("dialog").innerText(), ["Add or take off pay", "Record a tip"], "the ways to change it");
  await page.getByRole("dialog").getByRole("button", { name: /Add or take off pay/ }).click();
  await page.getByRole("dialog").getByLabel(/reason|why/i).first().waitFor();
  same(await calls(page), [], "what opening it sends");
}, { at: "&view=check" });
check("Jobs: the tabs count and list each state, an approved job can be undone, and a paid one can't be changed", "connectMonth", async (page) => {
  const list = page.getByRole("list", { name: "Jobs" });
  for (const [tab, id] of [["Approved", "approved"], ["Paid", "paid"]]) {
    await page.getByRole("group", { name: "Which jobs" }).getByText(tab).click();
    await page.waitForFunction((f) => new URLSearchParams(location.search).get("filter") === f, id);
    same(await names(list).count(), fixture.connectMonth.overviews[id].rows.length, `jobs under ${tab}`);
    if (id === "approved") {
      await page.getByRole("button", { name: "Change it" }).click();
      await page.getByRole("dialog").getByRole("button", { name: /Undo the approval/ }).click();
      same((await calls(page)).at(-1).name, "teamPay:unapprove", "what undoing sends");
      await page.getByRole("dialog").waitFor({ state: "detached" });
    } else same(await page.getByRole("button", { name: /Change it|^Approve \$/ }).count(), 0, "ways to change a paid job");
  }
}, { at: "&view=check" });

check("Jobs on a phone: pressing one further down brings it into view", "connectMonth", async (page) => {
  const last = page.getByRole("list", { name: "Jobs" }).getByRole("listitem").last();
  await last.scrollIntoViewIfNeeded();
  await last.getByRole("button").click();
  await page.waitForFunction(() => { const r = document.querySelector("section[aria-label^='Mia Kerr']")?.getBoundingClientRect(); return r && r.top >= 0 && r.top < innerHeight / 2; });
}, { at: "&view=check", viewport: PHONE, reducedMotion: "reduce" });

// ── Who gets paid ────────────────────────────────────────────────────────────────────────────────

check("Who gets paid: ready people are ticked, the rest say why, and unticking counts again without sending", "crew", async (page) => {
  same(await heading(page), "Who gets paid?", "the page's answer");
  const list = page.getByRole("list", { name: "Who gets paid" });
  same(await names(list).count(), 7, "four ready, three waiting");
  for (const box of await list.getByRole("checkbox").all()) same(await box.getAttribute("aria-checked"), "true", "a ready person's tick");
  for (const [name, why] of [["Jo Park", /Hasn't chosen how to be paid/], ["Dee Morgan", /Paused: Checking hours with the client/], ["Lena Voss", /approve/i]]) {
    const row = names(list).filter({ hasText: name });
    truthy(why.test(await row.innerText()), `why ${name} waits: ${await row.innerText()}`);
    same(await row.getByRole("checkbox").count(), 0, `a tick for ${name}`);
  }
  await list.getByRole("checkbox", { name: /Pay Rosa Mendez/ }).click();
  await page.getByRole("button", { name: "Pay 3 people" }).click();
  await page.getByRole("region", { name: "What you're approving" }).waitFor();
  same(await page.evaluate(() => window.__asked["payRelease:preview"].at(-1).cleanerIds.length), 3, "how many the review asks for");
  same(await calls(page), [], "what choosing sends");
}, { at: RUN + from("crew") });
check("Who gets paid: someone left out stays out after looking at another person's page", "crew", async (page) => {
  const list = page.getByRole("list", { name: "Who gets paid" }), rosa = list.getByRole("checkbox", { name: /Pay Rosa Mendez/ });
  await rosa.click();
  await list.getByRole("button", { name: /Mia Kerr/ }).click();
  await page.getByRole("list", { name: "Where Mia's pay is" }).waitFor();
  await page.goBack();
  same(await rosa.getAttribute("aria-checked"), "false", "Rosa's tick after coming back");
  await page.getByRole("button", { name: "Pay 3 people" }).waitFor();
}, { at: RUN + from("crew") });
check("$583.99 cleared: $0.01 short, and it can't be approved", "short", async (page) => {
  same(await heading(page), "$0.01 short to pay everyone.", "the page's answer");
  truthy(await page.getByRole("link", { name: /How to add funds/ }).isVisible(), "how to add money");
  await page.getByRole("button", { name: "Review anyway" }).click();
  await page.getByText(/\$0\.01 short of this run/).waitFor();
  truthy(await page.getByRole("checkbox").isDisabled(), "the confirmation is off");
  truthy(await page.getByRole("button", { name: /Send ACH now/ }).isDisabled(), "Send is off");
  await page.getByRole("button", { name: "Show the whole sum" }).click().catch(() => undefined);
  await page.getByRole("button", { name: "Check with Stripe" }).click();
  truthy((await page.evaluate(() => window.__calls)).some((c) => c.name === "payAch:refresh"), "asked Stripe again");
  same(await calls(page), [], "what was approved");
}, { at: RUN + from("short") });
check("Stripe can't be reached: Balance unavailable, with no figure, and nothing can be approved", "unavailable", async (page) => {
  const paper = page.getByRole("region", { name: "What it comes to" });
  await paper.getByText("Balance unavailable").waitFor();
  truthy(!(await paper.innerText()).includes("$583"), "no old balance is shown");
  await page.getByRole("button", { name: "Review anyway" }).click();
  truthy(await page.getByRole("button", { name: /Send ACH now/ }).isDisabled(), "Send is off");
}, { at: RUN + from("unavailable") });
check("Fourteen people: everyone is listed, ticked, and what stays with you is counted", "many", async (page) => {
  const list = page.getByRole("list", { name: "Who gets paid" });
  same(await list.getByRole("checkbox").count(), 14, "people to pay");
  has(await page.getByRole("region", { name: "What it comes to" }).innerText(), ["Stays with you", "$7,131.00", "Pay 14 people"], "the paper");
}, { at: RUN + from("many") });
check("The days, the numbers and the reminder: every figure and person is one press away", "crew", async (page) => {
  const t = fixture.crew["payRelease:view"].totals;
  await more(page).getByRole("button", { name: "The numbers" }).click();
  const sheet = page.getByRole("dialog"), text = await sheet.innerText();
  has(text, [t.readyCents, t.pendingReviewCents, t.outstandingCents, t.periodCents, t.paidCents].map(usd), "the numbers");
  has(text, fixture.crew["payRelease:view"].contractors.map((w) => w.name), "the numbers");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  await page.getByRole("button", { name: /^Days: Mar 1 to Mar 7/ }).click();
  await page.getByLabel("From").fill("2027-02-22");
  await page.getByLabel("To", { exact: true }).fill("2027-02-28");
  await page.getByRole("button", { name: "Show these days" }).click();
  await page.getByRole("button", { name: /^Days: Feb 22 to Feb 28/ }).waitFor();
  await more(page).getByRole("button", { name: /Reminder/ }).click();
  await page.getByText(/It never selects, approves or pays anyone/).waitFor();
}, { at: RUN + from("crew") });

// ── Read it once more, and say yes ───────────────────────────────────────────────────────────────

const paper = (page) => page.getByRole("region", { name: "What you're approving" });
check("$584.00 cleared: the whole sum is shown, and nothing can be sent until the box is ticked", "ready", async (page) => {
  same(await heading(page), "Read it once more.", "the page's answer");
  await page.getByRole("button", { name: /Show the whole sum/ }).click();
  has(await page.getByRole("region", { name: "Funding" }).innerText(), ["Contractor pay", "$580.00", "Fee buffer (estimate)", "$4.00", "Needed in your account", "$584.00", "$0.00 · covered", "From Selestial"], "the funding table");
  has(await paper(page).innerText(), ["Ana Lopez", "$350.00", "ACH to bank ending 1111", "Ben Ortiz", "$230.00", "ACH to bank ending 2222"], "the review");
  const consent = page.getByRole("checkbox");
  same(await consent.getAttribute("aria-checked"), "false", "the confirmation to start with");
  truthy(await page.getByRole("button", { name: "Tick the box to approve" }).isDisabled(), "Send is off until the confirmation is ticked");
  await consent.click();
  // Two clicks before React can paint the button as busy.
  await page.getByRole("button", { name: "Send ACH now $580.00", exact: true }).evaluate((node) => { node.click(); node.click(); });
  await page.getByText(/\$580\.00 to 2 contractors approved/).waitFor();
  const sent = await calls(page), now = fixture.ready.previews.now, args = sent[0].args;
  same(sent.length, 1, "approvals sent by a double click");
  same([sent[0].name, args.route, args.bindsTo, args.confirmed, args.scheduledFor ?? null, args.cleanerIds.length], ["payRelease:release", "live_provider", now.bindsTo, true, null, 2], "what was approved");
}, { at: YES + from("ready") });
check("Scheduling: the company's clock, and the confirmation unticks when anything changes", "ready", async (page) => {
  const box = page.getByRole("checkbox");
  await box.click();
  await page.getByRole("button", { name: "Pick a day" }).click();
  same(await box.getAttribute("aria-checked"), "false", "the confirmation after choosing a day");
  await page.getByText(/company's clock: Central Time/).waitFor();
  await page.getByLabel("Day").fill("2027-03-12");
  truthy((await page.locator("#root").innerText()).includes(fixture.ready.previews.later.when.words), "the day, time and zone it sends");
  await box.click();
  await page.getByLabel("Time").fill("10:15");
  same(await box.getAttribute("aria-checked"), "false", "the confirmation after the time changed");
  await box.click();
  await page.getByRole("button", { name: "Schedule ACH $580.00", exact: true }).click();
  await page.getByText(/you can cancel until it goes/).waitFor();
  same((await calls(page))[0].args.scheduledFor, fixture.ready.previews.later.when.scheduledFor, "the moment the server worked out");
}, { at: YES + from("ready") });
check("Paying them yourself: no Stripe balance is claimed, and the record says how", "outside", async (page) => {
  has(await heading(page), ["Who gets paid?"], "the page's answer");
  same(await page.getByText(/Stripe balance|Cleared in Stripe/).count(), 0, "a balance that isn't connected");
  await page.getByRole("button", { name: "Pay 2 people" }).click();
  same(await page.getByText("Send ACH now").count(), 0, "a transfer offered with nothing connected");
  await page.getByText("You pay them yourself").first().waitFor();
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Approve $580.00", exact: true }).click();
  await page.getByText(/Pay them now/).waitFor();
  const args = (await calls(page))[0].args;
  same([args.route, args.method, args.confirmed, args.cleanerIds.length], ["outside", "bank_transfer", true, 2], "what was recorded");
}, { at: RUN + from("outside") });
check("Paying them yourself: the way they are paid is theirs, changing it takes the yes back, and no bank step is shown", "outside", async (page) => {
  const way = page.getByRole("combobox", { name: "How you pay them" });
  same((await way.innerText()).trim(), "Direct deposit", "how both are set to be paid");
  has(await page.getByRole("list", { name: "Where this pay is" }).innerText(), ["You pay"], "the steps");
  same(await page.getByRole("list", { name: "Where this pay is" }).getByText("Bank").count(), 0, "a bank step");
  await page.getByRole("checkbox").click();
  await way.click();
  await page.getByRole("option", { name: "Cash" }).click();
  same(await page.getByRole("checkbox").getAttribute("aria-checked"), "false", "the confirmation after the way changed");
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Approve $580.00", exact: true }).click();
  await page.getByText(/Pay them now/).waitFor();
  same((await calls(page))[0].args.method, "cash", "what was recorded");
}, { at: YES + from("outside") });
check("Paying them yourself, each their own way: it has to be said before the box can be ticked", "outsideMixed", async (page) => {
  truthy(await page.getByRole("checkbox").isDisabled(), "the confirmation is off");
  truthy(await page.getByRole("button", { name: "Choose how you pay them first" }).isDisabled(), "approving is off");
  await page.getByRole("combobox", { name: "How you pay them" }).click();
  await page.getByRole("option", { name: "Zelle" }).click();
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Approve $580.00", exact: true }).click();
  await page.getByText(/Pay them now/).waitFor();
  same((await calls(page))[0].args.method, "zelle", "what was recorded");
}, { at: YES + from("outsideMixed") });
check("Phone: the open section of Revenue is in view", "outside", async (page) => {
  const seen = await page.getByRole("navigation", { name: "Revenue sections" }).evaluate((nav) => { const t = nav.querySelector("[aria-current=page]").getBoundingClientRect(), r = nav.getBoundingClientRect(); return [t.left >= r.left, t.right <= r.right - r.width * 0.15]; });
  same(seen, [true, true], "Team Pay's own tab, clear of both edges");
}, { viewport: PHONE });
check("By bank: one charge, what it is made of, the day they are paid, and the authorization in full", "connectReady", async (page) => {
  has(await page.getByRole("region", { name: "What it comes to" }).innerText(), ["$1,180.00", "Transfer fee", "$6.00", "Stripe's cost to pay them", "$11.95", "Charged to CHASE 6789", "$1,197.95"], "the paper");
  await page.getByRole("button", { name: "Pay 4 people" }).click();
  const when = await page.getByRole("group", { name: "What happens after you approve" }).innerText();
  has(when, [/Charged today/, /about Mar 17/, /clears about Mar 15/], "when");
  const parts = (await page.getByLabel("What the charge is made of").innerText()).replace(/\s+/g, " ");
  for (const [label, amount] of [["For your contractors", "$1,180.00"], ["Transfer fee", "$6.00"], ["Stripe's cost to pay them", "$11.95"], ["Your bank is charged", "$1,197.95"]]) truthy(parts.includes(`${label} ${amount}`), `${label} isn't ${amount}: ${parts}`);
  truthy(/I authorize Selestial to charge \$1,197\.95 once to Alpha Cleaning's CHASE account ending 6789/.test(await paper(page).innerText()), "the authorization isn't in full");
  truthy(await page.getByRole("button", { name: "Tick the box to approve" }).isDisabled(), "it can be approved before the box is ticked");
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Approve and charge $1,197.95", exact: true }).click();
  await page.getByText(/Contractors are paid after it clears/).waitFor();
  const [sent] = await calls(page);
  same([sent.name, sent.args.route, sent.args.confirmed, sent.args.scheduledFor ?? null], ["payRelease:release", "connect", true, null], "the approval");
}, { at: RUN + from("connectReady") });
check("Keyboard: the run is read, ticked and left without a mouse", "ready", async (page) => {
  await page.getByRole("button", { name: "Pay 2 people" }).focus();
  await page.keyboard.press("Enter");
  await paper(page).waitFor();
  await page.getByRole("checkbox").focus();
  await page.keyboard.press("Space");
  same(await page.getByRole("checkbox").getAttribute("aria-checked"), "true", "the confirmation by keyboard");
  await page.keyboard.press("Tab");
  truthy(/Send ACH now/.test(await page.evaluate(() => document.activeElement.textContent)), "the send button is next");
  truthy(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== "none" || getComputedStyle(document.activeElement).boxShadow !== "none"), "where the keyboard is can be seen");
  await page.getByRole("button", { name: "Back to who gets paid" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("list", { name: "Who gets paid" }).waitFor();
  same(await calls(page), [], "what leaving sends");
}, { at: RUN + from("ready") });

// ── A run, on its way and after ──────────────────────────────────────────────────────────────────

check("On its way: each payment says where it stands, and one that came back leads", "sent", async (page) => {
  same(await heading(page), "1 needs you. 3 on the way.", "the page's answer");
  const text = await page.getByRole("list", { name: "Who is paid" }).innerText();
  has(text, ["Processing", "Sent", "Needs attention"], "a line");
  truthy(!/\bPaid\b/.test(text), "no transfer is called Paid because Stripe accepted it");
  await page.getByRole("button", { name: /^It arrived: Ana Lopez/ }).click();
  const dialog = page.getByRole("dialog");
  truthy(await dialog.getByRole("button", { name: "They received it" }).isDisabled(), "receipt needs the box ticked");
  await dialog.getByRole("checkbox").click();
  await dialog.getByRole("button", { name: "They received it" }).click();
  await dialog.waitFor({ state: "detached" });
  same((await calls(page)).at(-1).name, "teamPay:confirmPaid", "what a receipt sends");
  await page.getByRole("button", { name: "Stop for good" }).first().click();
  await dialog.getByRole("checkbox").click();
  await dialog.getByRole("button", { name: "Stop this transfer" }).click();
  await dialog.waitFor({ state: "detached" });
  same((await calls(page)).at(-1).name, "payRelease:stopFailedPayout", "what stopping sends");
}, { at: RUN + from("sent") });
check("By bank, on its way: leaving the bank, then clearing, with about when, and never called paid", "connectCollecting", async (page) => {
  has(await heading(page), [/leaving your bank/], "the title");
  const steps = await page.getByRole("list", { name: "Where the money is" }).innerText();
  has(steps, [/\$1,197\.95 charged/, /Money cleared[\s\S]*about Mar 15/, /Contractors paid[\s\S]*about Mar 17/], "the steps");
  truthy(!/Fee buffer|Actual Stripe fees/.test(await page.locator("#root").innerText()), "it shows fees that don't belong to this way of paying");
  await page.getByRole("button", { name: "Cancel this run" }).click();
  truthy(/goes back to it after the money clears/.test(await page.getByRole("dialog").innerText()), "canceling doesn't say what happens to the money");
}, { at: RUN + from("connectCollecting") });
check("By bank, finished: who was paid, who wasn't, and what went back", "connectPaid", async (page) => {
  has(await page.locator("#root").innerText(), [/3 of 4 paid/, /\$190\.00 back to your bank/], "the end");
  same(await page.getByRole("button", { name: /^It arrived/ }).count(), 3, "receipts to confirm");
}, { at: `&view=runs&run=${fixture.connectPaid["payRelease:batches"][0].batchId}` });
check("By bank, refused: nobody was paid, why, and it can be tried again", "connectBounced", async (page) => {
  has(await page.locator("#root").innerText(), ["Your bank said no.", /Nobody was paid/, /There wasn't enough money in the account/], "what happened");
  await open(page, "connectBounced", RUN + from("connectBounced"));
  await page.getByRole("button", { name: "Pay 2 people" }).waitFor();
}, { at: `&view=runs&run=${fixture.connectBounced["payRelease:batches"][0].batchId}` });

const batch = (find) => fixture.history["payRelease:batches"].find(find).batchId;
check("History: each run says how it went, and what can be done about it is on its page", "history", async (page) => {
  const text = await page.getByRole("list", { name: "Past runs" }).innerText();
  truthy(!/\bPaid\b/.test(text), "no run is called Paid because Stripe accepted it");
  const act = async (id, press, fill, go, sends) => {
    await open(page, "history", `&view=runs&run=${id}`);
    await page.getByRole("button", { name: press }).first().click();
    const dialog = page.getByRole("dialog");
    await fill(dialog);
    await dialog.getByRole("button", { name: go }).click();
    await dialog.waitFor({ state: "detached" });
    const last = (await calls(page)).at(-1);
    same(last.name, sends, `what ${press} sends`);
    return last.args;
  };
  const stage = (s) => (b) => b.recipients.some((r) => r.transfer?.stage === s);
  same((await act(batch(stage("unknown")), "I found it in Stripe", (d) => d.getByLabel("Stripe payout ID").fill("poi_example123"), "Match it", "payRelease:linkPayout")).ref, "poi_example123", "what matching sends");
  await act(batch((b) => b.status === "scheduled"), "Cancel this run", async () => undefined, /^Cancel/, "payRelease:cancelScheduled");
  const fee = batch((b) => b.run?.startedAt && !b.run.actualFees);
  same((await act(fee, "Enter from statement", async (d) => { await d.getByLabel("Stripe fees").fill("1.50"); await d.getByLabel("From").fill("March statement"); }, "Save", "payAch:recordFees")).cents, 150, "the fee in cents");
}, { at: "&view=runs" });
check("A run that stopped by itself says nobody was paid and why, never that someone canceled it", "history", async (page) => {
  const stopped = fixture.history["payRelease:batches"].find((b) => b.run?.stage === "failed");
  await open(page, "history", `&view=runs&run=${stopped.batchId}`);
  same(await heading(page), "Nobody was paid.", "the page's answer");
  has(await page.locator("#root").innerText(), [stopped.run.words], "why");
  await page.getByRole("button", { name: "Review it again" }).click();
  await page.waitForFunction(() => new URLSearchParams(location.search).get("view") === "run");
}, { at: "&view=runs" });
check("Canceled after the bank was charged: it says so, and that the money comes back", "connectCanceled", async (page) => {
  const text = await page.getByRole("list", { name: "Past runs" }).innerText();
  truthy(/Canceled/.test(text) && !/You confirmed it|got it/.test(text), `the card says: ${text}`);
  await page.getByRole("button", { name: /^Open the run/ }).click();
  await page.getByRole("heading", { name: "This run was canceled." }).waitFor();
  has(await page.locator("#root").innerText(), [/goes back to you once it clears/], "where the money is");
  // Stripe refused Ben: their link can't help, so it isn't offered.
  await open(page, "connectCanceled", "&view=bank");
  has(await page.locator("#root").innerText(), ["Stripe can't pay this person."], "Ben's card");
  same(await page.getByRole("button", { name: /Send Ben/ }).count(), 0, "ways to send Ben the link");
}, { at: "&view=runs" });
check("Selestial Support: every pay page opens without asking how the company's money moves", "connectMonth", async (page) => {
  for (const at of ["", "&view=check", RUN, "&view=people", "&view=runs", `&cleaner=${idOf("connectMonth", "Rosa Mendez")}`]) {
    await open(page, "connectMonth", `${at}&support`);
    same(await more(page).getByRole("button", { name: /Bank transfers|Autopay/ }).count(), 0, `the Owner's own parts at ${at || "home"}`);
  }
}, { at: "&support" });
check("Past runs: a paper each, who has it, and asking the one who hasn't said", "connectMonth", async (page) => {
  has(await page.getByRole("list", { name: "Past runs" }).innerText(), ["$490", "$1,180", /Mia hasn't said yet/], "the runs");
  await page.getByRole("button", { name: "Ask Mia" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/Mia/).first().waitFor();
  same(await calls(page), [], "what opening the note sends");
  await dialog.getByRole("button", { name: /^Send/ }).evaluate((node) => { node.click(); node.click(); });
  await page.waitForFunction(() => window.__calls.some((c) => c.name === "payTexts:send"));
  const sent = await calls(page);
  same([sent.length, sent[0].args.about.kind, sent[0].args.channel], [1, "receipt", "sms"], "what asking sends");
}, { at: "&view=runs" });

// ── One person ───────────────────────────────────────────────────────────────────────────────────

check("One person: their ribbon, their month as a ledger ending at what they're owed, and paying only them", "connectMonth", async (page) => {
  const cards = page.getByRole("list", { name: "Where Rosa's pay is" });
  has(await cards.innerText(), ["Owed now", "$255", "To check", "$140", "Rosa got it", "$410"], "the cards");
  const rows = (await page.getByRole("table").innerText()).replace(/\s+/g, " ");
  has(rows, ["$160.00", "$95.00", "$410.00", /March \$[\d,.]+ \$410\.00 \$255\.00/], "the ledger");
  await cards.getByRole("button", { name: "Pay Rosa $255" }).click();
  same(await heading(page), "Pay Rosa?", "the run for one");
  await page.getByRole("button", { name: "Pay Rosa" }).click();
  await paper(page).waitFor();
  same(await page.evaluate(() => window.__asked["payRelease:preview"].at(-1).cleanerIds), [idOf("connectMonth", "Rosa Mendez")], "who the review asks for");
  same(await calls(page), [], "what getting there sends");
}, { at: `&cleaner=${idOf("connectMonth", "Rosa Mendez")}` });
check("One person, money still leaving the bank: it is never called sent, and nobody is asked if it arrived", "connectMonth", async (page) => {
  const text = await page.getByRole("list", { name: "Where Ana's pay is" }).innerText();
  has(text, ["Leaving your bank", "See that run", "Ana got it"], "the cards");
  same([/\bSent\b/.test(await page.locator("#root").innerText()), await page.getByRole("button", { name: /^Ask Ana|^It arrived/ }).count()], [false, 0], "called sent, or asked about");
}, { at: `&cleaner=${idOf("connectMonth", "Ana Lopez")}` });
check("One person: pausing asks why, a pause can be ended, and their statement and pay are one press away", "crew", async (page) => {
  await page.getByRole("button", { name: "Pause their pay" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Reason, as it will stay on the record").fill("Checking the hours");
  await dialog.getByRole("button", { name: "Pause", exact: true }).click();
  await page.waitForFunction(() => window.__calls.some((c) => c.name === "payRelease:pause"));
  await dialog.waitFor({ state: "detached" });
  for (const [press, words] of [["Statement", /Text it[\s\S]*Email it[\s\S]*Copy link/], ["How they're paid", /keep the pay they were worked out with/]]) {
    await page.getByRole("button", { name: press, exact: true }).click();
    has(await dialog.innerText(), [words], press);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  }
  await open(page, "crew", `&cleaner=${idOf("crew", "Dee Morgan")}`);
  has(await page.locator("#root").innerText(), [/Paused .*Checking hours with the client/], "why Dee waits");
  await page.getByRole("button", { name: "Resume" }).click();
  await page.getByLabel("What was resolved").fill("Hours agreed");
  await dialog.getByRole("button", { name: "Resume", exact: true }).click();
  await page.waitForFunction(() => window.__calls.some((c) => c.name === "payRelease:resume"));
}, { at: `&cleaner=${idOf("crew", "Rosa Mendez")}` });

check("One person: a run opened for them is for them, whatever days were open and whoever was left out", "connectMonth", async (page) => {
  const rosa = idOf("connectMonth", "Rosa Mendez");
  await page.getByRole("checkbox", { name: /Pay Rosa Mendez/ }).click();
  await page.getByRole("list", { name: "Who gets paid" }).getByRole("button", { name: /Rosa Mendez/ }).click();
  await page.getByRole("button", { name: "Pay Rosa $255" }).click();
  await page.getByRole("heading", { name: "Pay Rosa?" }).waitFor();
  same(new URL(page.url()).searchParams.get("from"), null, "the older days are let go");
  has(await page.getByRole("region", { name: "What it comes to" }).innerText(), ["$255.00", "Pay Rosa"], "the paper");
  truthy(await page.getByRole("button", { name: "Pay Rosa" }).isEnabled(), "Rosa can be paid from their own page");
  // Someone with nothing ready never becomes a run for everyone else.
  await open(page, "connectMonth", `&view=run&who=${idOf("connectMonth", "Ana Lopez")}`);
  same(await heading(page), "Ana has nothing ready to pay.", "the page's answer");
  same([await page.getByRole("checkbox").count(), await page.getByRole("button", { name: /^Pay \d|^Pay Rosa/ }).count(), rosa.length > 0], [0, 0, true], "anyone else offered");
}, { at: RUN + from("connectMonth") });
check("One person with many payments: the panel counts every one, and the last card is the rest", "history", async (page) => {
  const id = idOf("history", "Ana Lopez"), p = fixture.history.people[id], since = `${p.today.slice(0, 7)}-01`, day = (at) => new Date(at).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const mine = p.payments.filter((x) => x.status === "started" || (x.status === "paid" && x.stage !== "returned" && (x.paidOn ?? day(x.startedAt)) >= since));
  truthy(mine.length > 3, `more than three payments to count: ${mine.length}`);
  const total = p.owedCents + p.rows.filter((r) => r.status === "calculated" || r.status === "needs_review").reduce((s, r) => s + (r.totalCents ?? 0), 0) + mine.reduce((s, x) => s + x.amountCents, 0);
  await page.getByText(usd(total), { exact: true }).first().waitFor();
  has(await page.getByRole("list", { name: "Where Ana's pay is" }).innerText(), [`${mine.length - 2} more`], "the cards");
}, { at: `&cleaner=${idOf("history", "Ana Lopez")}` });
check("The clock moves on: nothing being typed is lost", "crew", async (page) => {
  await page.getByRole("button", { name: "Pause their pay" }).click();
  const box = page.getByRole("dialog").getByLabel("Reason, as it will stay on the record");
  await box.fill("Half a sentence");
  // Convex answers a question it hasn't been asked before a moment later: until then there is no answer.
  await page.evaluate(() => {
    const at = Date.now();
    for (const name of ["payRelease:view", "payAch:setup", "payAutopay:panel", "connectPay:setup"]) { const known = window.__answers[name]; window.__answers[name] = (args) => (args.asOf > at ? undefined : typeof known === "function" ? known(args) : known); }
  });
  await page.clock.runFor(130_000);
  same(await box.inputValue(), "Half a sentence", "what was typed, two minutes later");
}, { at: `&cleaner=${idOf("crew", "Rosa Mendez")}` });

// ── Bank transfers ───────────────────────────────────────────────────────────────────────────────

check("Bank, new: what is missing for the company and each contractor, and nobody is asked for a number", "connectNew", async (page) => {
  has(await page.locator("#root").innerText(), [/Connect the bank your team is paid from/, /never sees your bank login or account number/, /Hasn't set up their payout account/], "the page");
  same(await page.getByRole("textbox").count(), 0, "boxes to type in");
  await page.getByRole("button", { name: "Connect bank" }).click();
  same((await calls(page)).map((c) => c.name), ["connectPay:openBank"], "what was asked for");
}, { at: "&view=bank" });
check("Bank, one left: the note with their link is read first, and sent once", "connectMonth", async (page) => {
  has(await page.locator("#root").innerText(), ["Only Jo’s bank is left.", "CHASE ending 6789", "Transfers are on", "They keep it all"], "the page");
  same((await drawn(page)).map((r) => r.look).sort(), ["solid", "solid", "solid", "solid", "waiting"], "the ribbons");
  await page.getByRole("button", { name: "Send Jo the link" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/\[private link\]/).waitFor();
  same(await calls(page), [], "what opening the note sends");
  await dialog.getByRole("button", { name: /^Send/ }).evaluate((node) => { node.click(); node.click(); });
  await page.waitForFunction(() => window.__calls.some((c) => c.name === "payTexts:send"));
  same((await calls(page)).length, 1, "notes sent by a double click");
}, { at: "&view=bank" });
check("Bank, taken back after paying: contractors keep it, the amount owed is plain, and nothing new can be charged", "connectOwed", async (page) => {
  has(await page.locator("#root").innerText(), [/\$606\.75 is owed for an earlier run/, /contractors keep their pay/i, /Contact Selestial Support/, "New runs are paused."], "the page");
  await open(page, "connectOwed", RUN + from("connectOwed"));
  same(await page.getByText("Charged to CHASE").count(), 0, "a bank that can't be charged is offered");
}, { at: "&view=bank" });
check("Back from Stripe's page: bank transfers opens and Stripe is asked", "connectNew", async (page) => {
  await page.getByText("Your bank", { exact: true }).waitFor();
  truthy((await page.evaluate(() => window.__calls)).some((c) => c.name === "connectPay:checkBank"), "Stripe wasn't asked");
}, { at: "&view=run&bank=returned" });
check("Own Stripe account, setting up: every step to do says what to do next, contractor by contractor", "setup", async (page) => {
  const card = page.getByRole("region", { name: "Bank transfers" });
  await card.getByText("Contractors enrolled").waitFor();
  for (const step of fixture.setup["payAch:setup"].steps) if (step.state === "action") await card.getByText(step.next).first().waitFor();
  await card.getByText(/Stripe is still reviewing them/).first().waitFor();
}, { at: "&view=bank" });

// ── From the company's own Stripe ────────────────────────────────────────────────────────────────

check("Own key, new: three steps, the four permissions, and the key goes once and leaves the page", "ownNew", async (page) => {
  const text = (await page.locator("#root").innerText()).replace(/\s+/g, " ");
  has(text, ["Connect your company’s Stripe.", "Turn on Connect in your company’s Stripe", "Accounts Write", "Account Links Write", "Transfers Write", "Balance Read", /Use an account your company opened itself/, "No fee from Selestial"], "the page");
  same(await page.getByRole("link", { name: /Open Connect|Open API keys/ }).evaluateAll((all) => all.map((a) => [a.href, a.target, a.rel])), [["https://dashboard.stripe.com/connect", "_blank", "noreferrer"], ["https://dashboard.stripe.com/apikeys", "_blank", "noreferrer"]], "where the links go");
  const box = page.getByLabel("Restricted key"), button = page.getByRole("button", { name: "Connect Stripe" });
  same([await box.getAttribute("type"), await box.getAttribute("autocomplete"), await button.isDisabled()], ["password", "off", true], "the box");
  await box.fill("  rk_test_example_key  ");
  await button.evaluate((node) => { node.click(); node.click(); });
  await page.waitForFunction(() => window.__calls.some((c) => c.name === "ownStripe:saveKey"));
  const sent = (await calls(page)).filter((c) => c.name === "ownStripe:saveKey");
  same(sent.map((c) => c.args.key), ["rk_test_example_key"], "what was sent");
  await page.waitForFunction(() => document.querySelector("input[name=stripe-restricted-key]").value === "");
}, { at: "&view=bank" });
check("Own key, Connect is off: what to do in Stripe, and it can be checked again", "ownConnectOff", async (page) => {
  has(await page.locator("#root").innerText(), ["Your Stripe account needs you.", "Connect isn't turned on in your Stripe account.", /Get started/], "the page");
  same(await page.getByRole("link", { name: /Open Connect/ }).getAttribute("href"), "https://dashboard.stripe.com/connect", "the way there");
  same(await page.getByRole("button", { name: /the link/ }).count(), 0, "links offered to contractors before the account works");
  await page.getByRole("button", { name: "Check again" }).click();
  truthy((await page.evaluate(() => window.__calls)).filter((c) => c.name === "connectPay:checkBank").length >= 2, "Stripe wasn't asked again");
}, { at: "&view=bank" });
check("Own key, ready: the balance, who can be paid, and disconnecting asks first", "ownReady", async (page) => {
  has(await page.locator("#root").innerText(), ["Only Jo’s bank is left.", "Your Stripe balance", "$1,500.00", "Key ending Zz9Q", "Selestial never holds it", "Keep enough in Stripe for payday."], "the page");
  same((await drawn(page)).map((r) => r.look).sort(), ["solid", "solid", "solid", "solid", "waiting"], "the ribbons");
  await page.getByRole("button", { name: "Disconnect" }).click();
  await page.getByRole("dialog").getByText(/that pay stays owed/).waitFor();
  same(await calls(page), [], "what pressing Disconnect sends before it is confirmed");
  await page.getByRole("dialog").getByRole("button", { name: "Disconnect it" }).click();
  await page.waitForFunction(() => window.__calls.some((c) => c.name === "ownStripe:removeKey"));
}, { at: "&view=bank" });
check("From their own balance: exactly the pay, what is left, the authorization in full, and no bank charge anywhere", "ownReady", async (page) => {
  has(await page.getByRole("region", { name: "What it comes to" }).innerText(), ["$1,180.00", "Cleared in Stripe", "$1,500.00", "Stays with you", "$320.00"], "the paper");
  same(await page.getByText(/Set aside for fees|Transfer fee|Charged to/).count(), 0, "fees or charges that don't exist");
  await page.getByRole("button", { name: "Pay 4 people" }).click();
  has(await page.locator("#root").innerText(), ["Your Stripe balance", "$1,500.00 is in your Stripe balance", "As soon as you approve", /Stripe charges your Stripe account for paying them/, "I authorize $1,180.00 to be paid to these contractors from Alpha Cleaning's own Stripe balance on Mar 9."], "the review");
  same(await page.getByText(/bank is charged|after it clears/i).count(), 0, "words about charging a bank");
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Approve and pay $1,180.00", exact: true }).click();
  await page.getByText(/Selestial checks your balance and then pays each one/).waitFor();
  const [sent] = await calls(page);
  same([sent.name, sent.args.route, sent.args.confirmed], ["payRelease:release", "connect", true], "the approval");
}, { at: RUN + from("ownReady") });
check("From their own balance, short: by how much, where to add money, and nothing can be approved now", "ownShort", async (page) => {
  has(await page.locator("#root").innerText(), ["$280 short to pay", "Short by", "$280.00"], "the page");
  same(await page.getByRole("link", { name: /Add money in Stripe/ }).getAttribute("href"), "https://dashboard.stripe.com/balance", "the way there");
  await page.getByRole("button", { name: "Review anyway" }).click();
  await page.getByText(/Your Stripe balance is \$280\.00 short of this run/).waitFor();
  truthy(await page.getByRole("checkbox").isDisabled(), "it can be agreed to while short");
}, { at: RUN + from("ownShort") });
check("From their own balance, sent: from where, no fees line, and each waits for the Owner's word", "ownSent", async (page) => {
  has(await page.locator("#root").innerText(), ["From your Stripe balance", "$1,180.00", "Sent to your contractors", "It arrived"], "the run");
  same(await page.getByText(/in fees|back to your bank/i).count(), 0, "words about fees or money coming back");
}, { at: RUN + from("ownSent") });
check("From their own balance, it ran out: who was paid, who wasn't and why, and they stay owed", "ownRanOut", async (page) => {
  has(await page.locator("#root").innerText(), [/Your Stripe balance ran out before them/, /Their pay is owed again/], "the run");
}, { at: `&view=runs&run=${fixture.ownRanOut["payRelease:batches"][0].batchId}` });
for (const [set, at, what] of [["ownNew", "&view=bank", "setting up"], ["ownReady", "&view=bank", "the balance"], ["ownReady", YES + from("ownReady"), "the review"], ["ownShort", RUN + from("ownShort"), "a short balance"]])
  check(`Own Stripe on a phone: ${what} fits`, set, (page) => noSidewaysScroll(page, what), { at, viewport: PHONE });

// ── Autopay ──────────────────────────────────────────────────────────────────────────────────────

const autopay = async (page) => {
  await more(page).getByRole("button", { name: /Autopay/ }).click();
  const card = page.getByRole("dialog").getByRole("region", { name: "Autopay" });
  await card.waitFor();
  return card;
};
check("Autopay off: nobody is chosen, nothing can be authorized until every choice is made, and the words are agreed to", "autopayOff", async (page) => {
  const card = await autopay(page);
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
  const card = await autopay(page);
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

// ── What a contractor sees ───────────────────────────────────────────────────────────────────────

const pocket = { viewport: PHONE, at: "portal" };
const mine = (page) => page.getByRole("navigation", { name: "Portal" }).getByRole("button", { name: "Pay" }).click();
check("Contractor: what is on its way and about when, their month with one total, and no one else's pay", "connectMonth", async (page) => {
  await mine(page);
  const text = (await page.locator("#root").innerText()).replace(/\s+/g, " "), pay = fixture.connectMonth["portal:earnings"].pay;
  has(text, ["On its way to you", usd(pay.onTheWayCents), "bank ending 1111, about", "The day is an estimate.", "Your March", "you got it", "on its way", "Paid and coming", usd(pay.totalCents)], "the page");
  for (const name of ["Rosa", "Mia", "Ben", "Jo Park"]) truthy(!text.includes(name), `it shows ${name}`);
  truthy(await page.getByRole("link", { name: "Statement" }).isVisible(), "their statement");
  await noSidewaysScroll(page, "a contractor's pay");
}, pocket);
check("Contractor: a job that looks wrong goes to a person", "connectMonth", async (page) => {
  await mine(page);
  await page.getByRole("button", { name: "Something’s wrong" }).click();
  await page.getByRole("button", { name: "Something wrong with this record?" }).first().click();
  await page.getByLabel("What is wrong with this record?").fill("I was there two hours longer");
  await page.getByRole("button", { name: "Send to the office" }).click();
  await page.getByText(/The office will look at it/).waitFor();
  same((await calls(page)).at(-1).name, "portal:disputeRecord", "what it sends");
}, pocket);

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
const PAGES = { home: "", check: "&view=check", run: RUN, yes: YES, runs: "&view=runs", people: "&view=people", bank: "&view=bank" };
/** Every page a set can show: the seven, its newest run, and the person with the most ready. */
const pagesOf = (set) => {
  const f = fixture[set], run = f["payRelease:batches"][0], person = [...f["payRelease:view"].contractors].sort((a, b) => b.readyCents - a.readyCents)[0];
  return [...Object.entries(PAGES).map(([name, at]) => [name, at.startsWith(RUN) ? at + from(set) : at]), ...(run ? [["one-run", `&view=runs&run=${run.batchId}`]] : []), ...(person ? [["person", `&cleaner=${person.cleanerId}`]] : []), ...(f["portal:view"] ? [["contractor", "portal"]] : [])];
};
const settle = async (page, name) => {
  if (name === "contractor") await mine(page);
  await page.waitForFunction(() => !document.querySelector("[aria-busy=true]"));
};
for (const set of Object.keys(fixture)) {
  check(`No orange or green, and one solid button at most: ${set}`, set, async (page) => {
    for (const [name, at] of pagesOf(set)) {
      await open(page, set, at);
      await settle(page, name);
      same(await orangeOrGreen(page), [], `orange or green on ${name}`);
      if (name !== "contractor") truthy((await page.locator("#root [data-variant=primary], #root button.bg-primary").count()) <= 1, `${name} has more than one solid button`);
    }
  });
  check(`Phone: ${set} fits`, set, async (page) => {
    for (const [name, at] of pagesOf(set)) {
      await open(page, set, at);
      await settle(page, name);
      truthy(!/undefined|\bnull\b|NaN|\[object/.test(await page.locator("body").innerText()), `${name}: something it didn't have words for`);
      await noSidewaysScroll(page, `${set}, ${name}`);
    }
  }, { viewport: PHONE });
}

// A few at a time: each has its own browser context, so none can see another's answers or calls.
await Promise.all([0, 1, 2, 3].map(async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await perform(...next);
}));
console.log(results.join("\n"));

if (shots) {
  const wanted = [["desktop", { width: 1440, height: 1000 }], ["phone", PHONE]].flatMap(([width, viewport]) => [
    ...["connectMonth", "crew", "connectNew", "history", "outside", "sent", "connectOwed", "ownNew", "ownConnectOff", "ownReady", "ownShort", "ownSent"].flatMap((set) => pagesOf(set).map(([name, at]) => [set, name, at, width, viewport, false])),
    ...["connectMonth", "ownNew", "ownReady"].flatMap((set) => pagesOf(set).map(([name, at]) => [set, name, at, width, viewport, true])),
  ]).filter(([set, name, , width]) => (name !== "contractor" || width === "phone") && set.startsWith(process.env.TEAM_PAY_SHOTS ?? ""));
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let next = wanted.shift(); next; next = wanted.shift()) {
      const [set, name, at, width, viewport, dark] = next;
      const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await page.clock.install({ time: fixture[set].now });
      await open(page, set, at);
      await settle(page, name);
      if (dark) await page.evaluate(() => document.documentElement.classList.add("dark"));
      // The bar at the foot of a contractor's page stays at the foot of the picture.
      if (name === "contractor") await page.setViewportSize({ width: viewport.width, height: await page.evaluate(() => document.documentElement.scrollHeight) });
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(shots, `${set}-${name}-${width}${dark ? "-dark" : ""}.png`), fullPage: true });
      await context.close();
    }
  }));
}

await browser.close();
server.close();
if (failures.length) {
  console.error(`\n${failures.length} failed:\n\n${failures.join("\n\n")}`);
  process.exit(1);
}
console.log(`\nAll ${results.length} checks passed.`);
