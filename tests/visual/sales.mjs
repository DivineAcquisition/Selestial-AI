/**
 * The Sales pages in a real browser: `node tests/visual/sales.mjs [screenshot-dir]` (docs/sales/02-pages.md). Every record is
 * made up and every change is only written to window.__calls: no company, customer or provider is reached.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";

import { base, browser, close } from "./app-server.mjs";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const NOW = Date.UTC(2026, 11, 14, 15, 0);
const results = [];

async function check(name, { screen, address = "/app/agents/sales", query = "", width = 1440, height = 900 }, run) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 600, isMobile: width < 600, timezoneId: "America/Chicago" });
  await context.clock.install({ time: NOW });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    await page.goto(`${base}${address}?screen=${screen}${query}`, { waitUntil: "networkidle" });
    await run(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth > 1), false, "wider than the screen");
    assert.deepEqual(errors, [], "the page reported errors");
    results.push([true, name]);
  } catch (error) {
    results.push([false, `${name}\n     ${String(error?.message ?? error).split("\n").slice(0, 14).join("\n     ")}`]);
  }
  if (shots) await page.screenshot({ path: path.join(shots, `${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 60)}.png`), fullPage: true }).catch(() => undefined);
  await context.close();
}
const calls = (page, name) => page.evaluate((wanted) => (window.__calls ?? []).filter((call) => call.name === wanted).map((call) => call.args), name);
const STEPS = { screen: "booking-steps", address: "/app/agents/sales/book/visual" };

const list = [
  ["home: a reply Sales is holding opens in its line, is edited there, and goes once", { screen: "sales-home" }, async (page) => {
    await page.getByRole("heading", { level: 1, name: "3 jobs booked." }).waitFor();
    await page.getByRole("button", { name: /^Priya Shah/ }).click();
    await page.getByRole("button", { name: "Edit" }).click();
    await page.getByRole("textbox", { name: "Message to Priya Shah" }).fill("Thursdays work. 9 AM?");
    await page.getByRole("button", { name: "Send my edit" }).click();
    assert.deepEqual((await calls(page, "salesActions:decide")).map((args) => [args.decision, args.body]), [["send", "Thursdays work. 9 AM?"]]);
  }],
  ["home: the last 30 days, what Sales did and the set-up open from their doors", { screen: "sales-home" }, async (page) => {
    await page.getByRole("button", { name: /^Last 30 days/ }).click();
    await page.getByText("Median time to first reply").waitFor();
    await page.getByText("They do not say what Sales caused").waitFor();
    await page.getByRole("button", { name: /^Set up/ }).click();
    await page.getByRole("link", { name: "Set up" }).waitFor();
    assert.equal(await page.getByText("Median time to first reply").count(), 0);
  }],
  ["pipeline: homes and commercial work each have their own stages, a toggle apart, kept in the address", { screen: "pipeline", address: "/app/agents/sales/pipeline" }, async (page) => {
    const row = page.getByRole("group", { name: "Stage to show" });
    const inRow = async () => (await row.getByRole("button").allInnerTexts()).map((t) => t.trim().split(/\s*\n\s*/).join(" "));
    const columns = async () => (await page.locator("[data-stages]").getByRole("heading").allInnerTexts()).map((t) => t.trim());
    await page.locator("[data-page-says]").filter({ hasText: "$164 waiting on a yes." }).waitFor();
    assert.deepEqual(await inRow(), ["0 New", "1 Details", "0 Quote ready", "1 Quote sent", "0 Booking", "2 Won"]);
    assert.deepEqual(await columns(), ["Details", "Quote sent", "Won"], "a stage with no work has a column");
    await page.getByRole("tablist", { name: "Pipeline" }).getByText("Commercial").click();
    await page.locator("[data-page-says]").filter({ hasText: "$4,200 waiting on a yes." }).waitFor();
    assert.deepEqual(await inRow(), ["2 New", "0 Qualify", "1 Walkthrough", "1 Bid", "1 Proposal sent", "1 Changes", "1 Agreement", "1 Start-up", "1 Won"]);
    assert.deepEqual(await columns(), ["New", "Walkthrough", "Bid", "Proposal sent", "Changes", "Agreement", "Start-up", "Won"]);
    assert.match(page.url(), /pipeline=commercial/);
    assert.equal(await page.getByRole("button", { name: "Priya Shah", exact: true }).count(), 0, "a home on the commercial pipeline");
    // What happened to a deal is on its card, and a walkthrough or a signed agreement says what is next.
    await page.getByRole("region", { name: /^Walkthrough/ }).getByText("Walkthrough Wed, Dec 16").waitFor();
    await page.getByRole("region", { name: /^Start-up/ }).getByText("Still needed: access and a first day").waitFor();
    // Every stage can be reached, however many hold work.
    const won = page.getByRole("region", { name: /^Won/ });
    for (let i = 0; i < 4 && (await page.getByRole("button", { name: "Later stages" }).count()); i += 1) {
      await page.getByRole("button", { name: "Later stages" }).click();
      await page.waitForTimeout(700);
    }
    const box = await won.boundingBox();
    assert.ok(box.x + box.width <= 1440, "the last stage is still off the page");
    // A stage pressed is shown alone, an empty one too, with what a deal there waits for. Pressed again, the rest are back.
    await row.getByRole("button", { name: /Qualify/ }).click();
    assert.deepEqual(await columns(), ["Qualify"]);
    await page.getByText("Right building, right service, who decides").waitFor();
    await row.getByRole("button", { name: /Qualify/ }).click();
    assert.equal((await columns()).length, 8);
  }],
  ["pipeline: no colour on it is an orange or a green, and neighbouring stages differ", { screen: "pipeline", address: "/app/agents/sales/pipeline", query: "&pipeline=commercial" }, async (page) => {
    const hues = await page.locator("[data-stage-row] button > span:first-child").evaluateAll((caps) => caps.map((cap) => getComputedStyle(cap).backgroundColor.match(/[\d.]+/g).slice(0, 3).map(Number)));
    assert.equal(hues.length, 9);
    assert.equal(new Set(hues.map(String)).size, 9);
    for (const [r, g, b] of hues) assert.ok(b >= g && b >= r * 0.6, `rgb(${r} ${g} ${b}) is not of the violet family`);
  }],
  ["badges: an agent's is its own colour, what belongs to no one agent is violet, and so are the dots", { screen: "approvals", address: "/app/approvals", query: "&state=desk" }, async (page) => {
    await page.getByText("3 to decide").first().waitFor();
    const seen = await page.evaluate(() => {
      const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const rgb = (css) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = css; paint.fillRect(0, 0, 1, 1); return [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const badge = (words) => [...document.querySelectorAll("span[title]")].find((el) => el.title === words);
      const first = (css) => rgb(/(rgb|color)\([^()]*\)/.exec(css)[0]);
      return {
        all: rgb(getComputedStyle(badge("3 to decide")).color),
        dispatch: first(getComputedStyle(badge("1 for you")).backgroundImage),
        dots: [...document.querySelectorAll("[data-decision] [data-agent-avatar] > span")].map((el) => rgb(getComputedStyle(el).backgroundColor)),
      };
    });
    const violet = ([r, g, b]) => b > r && b > g;
    assert.ok(violet(seen.all) && seen.dots.length > 0 && seen.dots.every(violet), JSON.stringify(seen));
    // Dispatch's portrait is amber.
    assert.ok(seen.dispatch[0] > 230 && seen.dispatch[2] < 140, JSON.stringify(seen));
  }],
  ["pipeline: a deal is dropped on an empty stage in the row, and one a proposal decides offers only its end", { screen: "pipeline", address: "/app/agents/sales/pipeline", query: "&pipeline=commercial" }, async (page) => {
    const qualify = page.getByRole("group", { name: "Stage to show" }).getByRole("button", { name: /Qualify/ });
    assert.equal(await page.getByRole("region", { name: /^Qualify/ }).count(), 0, "an empty stage takes a column");
    await page.locator("article", { has: page.getByRole("button", { name: "Lakeview Dental Group", exact: true }) }).dragTo(qualify);
    assert.deepEqual((await calls(page, "pipeline:update")).map((args) => args.place), ["details"]);
    // A column takes one too.
    await page.locator("article", { has: page.getByRole("button", { name: "Lakeview Dental Group", exact: true }) }).dragTo(page.getByRole("region", { name: /^Bid/ }));
    assert.deepEqual((await calls(page, "pipeline:update")).map((args) => args.place), ["details", "ready"]);
    await page.getByRole("button", { name: "More for Northwind Offices" }).click();
    await page.getByRole("menuitem", { name: "Move to Lost" }).waitFor();
    assert.deepEqual((await page.getByRole("menuitem", { name: /^Move to/ }).allInnerTexts()).map((t) => t.trim()), ["Move to Won", "Move to Lost"]);
  }],
  ["pipeline: a deal moves by its menu, a lost one asks why, and lost deals have their own door", { screen: "pipeline", address: "/app/agents/sales/pipeline" }, async (page) => {
    await page.locator("[data-page-says]").filter({ hasText: "$164 waiting on a yes." }).waitFor();
    await page.getByRole("button", { name: "More for Dana Reed" }).click();
    await page.getByRole("menuitem", { name: "Move to Quote ready" }).click();
    assert.deepEqual((await calls(page, "pipeline:update")).map((args) => args.place), ["ready"]);
    await page.getByRole("button", { name: "More for Dana Reed" }).click();
    await page.getByRole("menuitem", { name: "Move to Lost" }).click();
    await page.getByRole("dialog", { name: "Why was the deal lost?" }).or(page.getByRole("alertdialog", { name: "Why was the deal lost?" })).waitFor();
    assert.equal((await calls(page, "pipeline:update")).length, 1, "a lost deal was moved before its reason was given");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Lost/ }).click();
    await page.getByRole("region", { name: "Lost deals" }).getByText("Elm Street duplex").first().waitFor();
  }],
  ["pipeline: Find a deal narrows every stage, and clearing brings them back", { screen: "pipeline", address: "/app/agents/sales/pipeline" }, async (page) => {
    await page.getByRole("button", { name: /^Find a deal/ }).click();
    // One on the other pipeline is found there.
    await page.getByRole("searchbox", { name: "Search deals" }).fill("northwind");
    await page.getByRole("button", { name: "Northwind Offices", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Priya Shah", exact: true }).count(), 0);
    await page.getByRole("searchbox", { name: "Search deals" }).fill("");
    await page.getByRole("button", { name: "Priya Shah", exact: true }).waitFor();
  }],
  ["phone: the pipeline shows one stage at a time", { screen: "pipeline", address: "/app/agents/sales/pipeline", width: 390, height: 844 }, async (page) => {
    const stages = page.getByRole("group", { name: "Stage to show" });
    assert.equal(await stages.getByRole("button", { name: /Quote sent/ }).getAttribute("aria-pressed"), "true");
    await stages.getByRole("button", { name: /Details/ }).click();
    await page.getByRole("button", { name: "Dana Reed", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Priya Shah", exact: true }).isVisible(), false);
  }],
  ["customer: They said yes opens the quote, Overview leads back, and Pipeline leads to the board", { screen: "sales-customer", address: "/app/agents/sales/pipeline", query: "&open=opp00000001" }, async (page) => {
    await page.getByText("Waiting on a yes.").waitFor();
    assert.deepEqual((await page.getByRole("list", { name: "How far along" }).getByRole("listitem").allInnerTexts()).map((t) => t.split(",")[0].trim()), ["New", "Details", "Quote ready", "Quote sent", "Booking", "Won"]);
    await page.getByRole("button", { name: "They said yes" }).click();
    assert.equal(await page.getByRole("tab", { name: "Quote", exact: true }).getAttribute("aria-selected"), "true");
    await page.getByRole("button", { name: "Overview" }).click();
    await page.getByRole("tab", { name: /^Conversation/ }).click();
    await page.getByRole("tabpanel").getByText("Can you do Thursdays instead?").waitFor();
    await page.getByRole("button", { name: "Pipeline", exact: true }).click();
    await page.locator("[data-page-says]").filter({ hasText: "$164 waiting on a yes." }).waitFor();
  }],
  ["booking: one step at a time, in the address, with nothing lost and Back returning", STEPS, async (page) => {
    const shown = () => page.evaluate(() => [...document.querySelectorAll("section[id]")].filter((node) => !node.hidden && ["customer", "service", "schedule", "payment", "review"].includes(node.id)).map((node) => node.id));
    await page.getByRole("navigation", { name: "Booking sections" }).getByRole("link", { name: /^When/ }).click();
    await page.getByRole("heading", { name: /When should we come\?/ }).waitFor();
    assert.deepEqual(await shown(), ["schedule"]);
    await page.getByRole("group", { name: /^(Date|First-service date)$/ }).getByRole("button", { name: /December 18/ }).click();
    await page.getByRole("group", { name: "Arrival time" }).getByRole("button", { name: "2:00 PM", exact: true }).click();
    await page.getByRole("link", { name: /^Next: pay/ }).click();
    await page.getByRole("heading", { name: /How will they pay\?/ }).waitFor();
    await page.goBack();
    await page.getByRole("heading", { name: /When should we come\?/ }).waitFor();
    assert.equal(await page.getByRole("button", { name: "2:00 PM", exact: true }).getAttribute("aria-pressed"), "true", "the time chosen was lost");
    // What the summary says is missing opens the step it belongs to.
    await page.getByRole("complementary", { name: "Live summary" }).getByRole("link", { name: /Add an email or mobile/ }).click();
    await page.getByRole("heading", { name: /Who is it for\?/ }).waitFor();
    assert.deepEqual(await shown(), ["customer"]);
  }],
  ["booking: one calendar chooses the day and time, reaches any month, and clears", STEPS, async (page) => {
    await page.getByRole("navigation", { name: "Booking sections" }).getByRole("link", { name: /^When/ }).click();
    const days = page.getByRole("group", { name: /^(Date|First-service date)$/ });
    const times = page.getByRole("group", { name: "Arrival time" });
    await times.waitFor();
    assert.equal(await page.getByRole("combobox", { name: "Arrival time" }).count(), 0, "the arrival time is asked for twice");
    assert.equal(await page.locator("#schedule").getByRole("group", { name: "Arrival time" }).count(), 1);
    // The window is part of the same card, which says what it means for the time chosen.
    await page.getByText("Crew arrives 9:00 AM to 10:00 AM").waitFor();
    await page.getByRole("radio", { name: "2 hours", exact: true }).check({ force: true });
    await page.getByText("Crew arrives 9:00 AM to 11:00 AM").waitFor();
    await page.getByRole("radio", { name: "Exact time", exact: true }).check({ force: true });
    await page.getByText("Crew arrives at 9:00 AM").waitFor();
    assert.equal(await page.getByRole("combobox", { name: "Arrival window" }).count(), 0, "the arrival window is asked for apart");
    assert.equal(await days.getByRole("button", { name: "Previous month" }).isDisabled(), true, "a month already over can be opened");
    assert.equal(await days.getByRole("button", { name: /December 13/ }).isDisabled(), true, "a day already over can be chosen");
    await days.getByRole("button", { name: "Next month" }).click();
    await days.getByText("January 2027").waitFor();
    await days.getByRole("button", { name: "Next month" }).click();
    const later = days.getByRole("button", { name: "Tuesday, February 9" });
    await later.click();
    assert.equal(await later.getAttribute("aria-pressed"), "true");
    // February 2027 starts on a Monday and has 28 days.
    assert.equal(await days.getByRole("button", { name: /February/ }).count(), 28);
    const half = times.getByRole("button", { name: "2:30 PM", exact: true });
    await half.click();
    assert.equal(await half.getAttribute("aria-pressed"), "true");
    await half.click();
    assert.equal(await times.locator('[aria-pressed="true"]').count(), 0, "pressing the chosen time did not clear it");
    await later.click();
    await page.getByText("Choose a day to see its times.").waitFor();
  }],
  ["booking: today offers only the times still ahead, and says when none are left", STEPS, async (page) => {
    await page.getByRole("navigation", { name: "Booking sections" }).getByRole("link", { name: /^When/ }).click();
    const today = page.getByRole("button", { name: "Monday, December 14" });
    const tomorrow = page.getByRole("button", { name: "Tuesday, December 15" });
    const time = (name) => page.getByRole("group", { name: "Arrival time" }).getByRole("button", { name, exact: true });
    // It is just after 9 AM at the company. The time chosen stays in view even once it has passed.
    await tomorrow.click();
    await time("8:00 AM").click();
    await today.click();
    assert.equal(await time("8:00 AM").getAttribute("aria-pressed"), "true");
    await time("10:00 AM").click();
    for (const name of ["7:00 AM", "8:00 AM", "9:00 AM"]) assert.equal(await time(name).count(), 0, `${name} has passed and is still offered`);
    await tomorrow.click();
    await time("7:00 AM").waitFor();
    // 5:10 PM: only a half hour is ahead, and it is offered.
    await page.clock.setSystemTime(Date.UTC(2026, 11, 14, 23, 10));
    await today.click();
    await time("5:30 PM").waitFor();
    assert.equal(await time("5:00 PM").count(), 0);
    await tomorrow.click();
    await page.clock.setSystemTime(Date.UTC(2026, 11, 15, 1, 0));
    await today.click();
    await page.getByText("No arrival times are left today.").waitFor();
    await tomorrow.click();
    assert.equal(await page.getByText("No arrival times are left today.").count(), 0);
  }],
  ["booking: a recurring visit repeats on the first day chosen, with no second place to choose the day", STEPS, async (page) => {
    await page.getByRole("navigation", { name: "Booking sections" }).getByRole("link", { name: /^When/ }).click();
    const when = page.locator("#schedule");
    // The sample was saved starting on a Wednesday and repeating on Tuesdays.
    await when.getByText("The first day isn’t one this repeats on").waitFor();
    await when.getByRole("button", { name: "Repeat from the first day" }).click();
    await when.getByText("Every 2 weeks on Wednesday").waitFor();
    assert.equal(await when.getByText("The first day isn’t one this repeats on").count(), 0);
    assert.equal(await when.getByText("Day of the week", { exact: true }).count(), 0, "the day is asked for twice");
    await when.getByRole("button", { name: "Friday, December 18" }).click();
    await when.getByText("Every 2 weeks on Friday").waitFor();
    assert.match(await when.getByRole("listitem").first().innerText(), /Fri, Dec 18\s+First visit/);
    await when.getByRole("radio", { name: "Monthly" }).check({ force: true });
    assert.equal(await when.getByText("Day of the month", { exact: true }).count(), 0);
    await when.getByRole("radio", { name: "Weekly", exact: true }).check({ force: true });
    await when.getByText("Weekly on Friday").waitFor();
    // Pressing the day again clears it, and the page says where the day will come from.
    await when.getByRole("button", { name: "Friday, December 18" }).click();
    await when.getByText("It repeats on the first day you choose.").waitFor();
  }],
  ["phone: the day and time fit the screen", { ...STEPS, width: 390, height: 844 }, async (page) => {
    await page.getByRole("navigation", { name: "Booking sections" }).getByRole("link", { name: /^When/ }).click();
    await page.getByRole("button", { name: "Next month" }).waitFor();
  }],
  ["Internal Booking: two presses on New booking ask for one draft", { screen: "sales-booking", address: "/app/agents/sales/internal-booking" }, async (page) => {
    await page.getByRole("heading", { level: 1, name: "Who’s calling?" }).waitFor();
    assert.equal((await calls(page, "sales:startDraft")).length, 0, "opening the page made a draft");
    await page.getByRole("button", { name: "New booking", exact: true }).evaluate((button) => { button.click(); button.click(); });
    // The same key each time, so the server gives back the one draft (convex/sales.ts startDraft).
    assert.equal(new Set((await calls(page, "sales:startDraft")).map((args) => args.clientKey)).size, 1);
  }],
  ["quotes: the price that ends first comes first, and a status narrows the rest", { screen: "sales-quotes", address: "/app/agents/sales/quotes-proposals" }, async (page) => {
    const tickets = page.getByRole("list", { name: "Waiting on a yes" }).getByRole("listitem");
    assert.match(await tickets.first().innerText(), /5 days left/);
    await page.getByRole("radio", { name: /^Expired/ }).check({ force: true });
    await page.getByText("Rosa Diaz").waitFor();
    assert.equal(await page.getByText("Ivy Chen").count(), 0);
  }],
  ["forms: a step's phone opens its words, and what is typed shows on it", { screen: "booking-builder", address: "/app/agents/sales/booking-forms/experience_1" }, async (page) => {
    const steps = page.getByRole("navigation", { name: "Steps" });
    await steps.getByRole("button", { name: /^Checkout/ }).click();
    const headline = page.getByRole("textbox", { name: "Headline" });
    await headline.fill("Nearly there.");
    await steps.getByText("Nearly there.").waitFor();
  }],
];

const queue = [...list];
await Promise.all(Array.from({ length: Math.max(1, Number(process.env.VISUAL_WORKERS) || 2) }, async () => { for (let job = queue.shift(); job; job = queue.shift()) await check(...job); }));
await close();
for (const [ok, name] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
const failed = results.filter(([ok]) => !ok).length;
console.log(failed ? `${failed} of ${results.length} failed.` : `All ${results.length} passed.`);
if (failed) process.exitCode = 1;
