/**
 * The Dispatch Board and the Schedule in a real browser: `node tests/visual/dispatch.mjs [screenshot-dir]` (docs/dispatch/02-screens.md).
 * The visits are made up (./app-fixture.ts) and nobody is reached.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";

import { base, browser, close } from "./app-server.mjs";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const NOW = Date.UTC(2026, 11, 14, 15, 0);
const BOARD = { screen: "dispatch-board", address: "/app/agents/dispatch/dispatch-board" };
const WEEK = { screen: "schedule-lanes", address: "/app/agents/dispatch/schedule" };
const PHONE = { width: 390, height: 844 };
const results = [];

async function check(name, { screen, address, query = "", width = 1440, height = 900 }, run) {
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
  if (shots) await page.screenshot({ path: path.join(shots, `${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 60)}.png`) }).catch(() => undefined);
  await context.close();
}
const names = (page, column) => page.getByRole("region", { name: column, exact: true }).getByRole("heading", { level: 3 }).allInnerTexts();
const h1 = (page) => page.getByRole("heading", { level: 1 }).innerText();
/** What the page finds today, said under its fixed name. */
const says = async (page, words) => assert.ok((await page.locator("[data-page-says]").innerText()).startsWith(words), `${await page.locator("[data-page-says]").innerText()} isn't "${words}"`);
const param = (page, key) => page.evaluate((name) => new URL(location.href).searchParams.get(name), key);

/** As app-fixture.ts numbers the board's visits. */
const ID = (n) => `visit${String(n).padStart(27, "0")}`;
const over = (page, words) => page.waitForFunction((text) => document.querySelector("[data-page-says]")?.innerText.replace(/\s+/g, " ").endsWith(text), words);

const jobs = [
  check("the board says whose move each visit is, once each", BOARD, async (page) => {
    await says(page, "2 need you.");
    assert.deepEqual(await names(page, "Your move"), ["Priya Shah", "Okafor household"]);
    assert.deepEqual(await names(page, "Nobody asked"), ["Northshore Rentals, Unit 4B"]);
    assert.deepEqual(await names(page, "Asking"), ["Hannah Morales", "Bright Smiles Orthodontics and Pediatric Dentistry"]);
    assert.deepEqual(await names(page, "Covered"), ["Lakeview Dental Group", "Marcus Reed"]);
    await page.getByRole("button", { name: "See 1 finished or cancelled" }).click();
    assert.deepEqual(await names(page, "Finished or cancelled"), ["Grace Chen"]);
  }),
  check("a card and its press open the visit beside the board, and closing keeps the board", BOARD, async (page) => {
    await page.getByRole("button", { name: "Decide: Okafor household" }).click();
    await page.getByRole("complementary", { name: "Visit" }).waitFor();
    assert.equal(await param(page, "open"), ID(6));
    await page.getByRole("button", { name: "Marcus Reed", exact: true }).click();
    assert.equal(await param(page, "open"), ID(4));
    assert.equal(await page.getByRole("button", { name: "Marcus Reed", exact: true }).getAttribute("aria-current"), "true");
    await page.getByRole("button", { name: "Close the visit" }).click();
    assert.equal(await param(page, "open"), null);
    assert.equal((await names(page, "Covered")).length, 2);
  }),
  check("on a phone the visit takes the page, and the way back is to the same card", { ...BOARD, ...PHONE }, async (page) => {
    const card = page.getByRole("button", { name: "Marcus Reed", exact: true });
    await card.click();
    await page.getByTestId("record-sheet").waitFor();
    assert.equal(await page.getByRole("button", { name: "Marcus Reed", exact: true }).count(), 0, "the board behind it is out of reach");
    await page.getByRole("button", { name: "Dispatch Board", exact: true }).click();
    await card.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent?.includes("Marcus Reed"));
  }),
  check("narrowing the board says so and never hides a clash", BOARD, async (page) => {
    await page.getByRole("button", { name: "Filters" }).click();
    const side = page.getByRole("dialog", { name: "Filters" });
    await side.getByRole("combobox").nth(0).click();
    await page.getByRole("option", { name: "Standard clean" }).click();
    await side.getByRole("button", { name: "Show 3 visits" }).click();
    await page.getByText("Showing 3 of 8.").waitFor();
    assert.deepEqual(await names(page, "Your move"), ["Priya Shah"]);
    await page.getByRole("button", { name: "Show everything" }).click();
    assert.equal((await names(page, "Your move")).length, 2);
  }),
  check("the week says which day is short and how full each person is", WEEK, async (page) => {
    await says(page, "Monday is thin.");
    await page.getByText("4 visits are short a cleaner on Monday.").locator("visible=true").waitFor();
    // What an unanswered offer holds is still time for the work it was for, so asking Grace doesn't make the day look shorter.
    await page.getByText("11.5 hours free across the team, and 13 to fill.").locator("visible=true").waitFor();
    assert.match(await page.getByRole("link", { name: "Fill Monday" }).locator("visible=true").getAttribute("href"), /dispatch-board\?day=2026-12-14$/);
    assert.match(await page.getByRole("link", { name: "4 open on Monday, December 14" }).getAttribute("href"), /dispatch-board\?day=2026-12-14$/);
    for (const cell of ["Ana Silva, Monday, December 14: 6 of 10 h", "Jo Park, Monday, December 14: Clash", "Grace Kim, Monday, December 14: Asked twice", "Ana Silva, Saturday, December 19: Off", "Ana Silva, Tuesday, December 15: Free"]) await page.getByRole("button", { name: cell }).waitFor();
  }),
  check("a cell opens that person's day, and a visit from it", WEEK, async (page) => {
    await page.getByRole("button", { name: "Jo Park, Monday, December 14: Clash" }).click();
    const side = page.getByRole("dialog", { name: "Jo Park" });
    await side.getByText("Works 8 to 4 PM.").waitFor();
    assert.equal(await side.getByText("Overlaps another visit").count(), 2);
    assert.match(await side.getByRole("link", { name: "Hours and time off" }).getAttribute("href"), /\/app\/cleaners\/cleaner_jo\/availability$/);
    await side.getByRole("button", { name: "Open" }).first().click();
    await side.waitFor({ state: "detached" });
    await page.getByRole("dialog").waitFor();
  }),
  check("a day's name opens it as lanes, and the week comes back", WEEK, async (page) => {
    await page.getByTitle("See Tuesday, December 15").click();
    await over(page, "Tuesday, December 15");
    await page.getByRole("button", { name: "The day before" }).click();
    await over(page, "Monday, December 14");
    await says(page, "One clash on Mon, Dec 14.");
    await page.getByRole("tab", { name: "7 days" }).click();
    await page.getByRole("table").waitFor();
  }),
  check("on a phone the week is a day at a time", { ...WEEK, ...PHONE }, async (page) => {
    assert.equal(await page.getByRole("table").isVisible(), false);
    const tuesday = page.getByRole("button", { name: "Tuesday, December 15" });
    assert.equal(await page.getByRole("button", { name: "Monday, December 14, 4 open" }).getAttribute("aria-pressed"), "true");
    await tuesday.click();
    assert.equal(await tuesday.getAttribute("aria-pressed"), "true");
    assert.equal(await page.getByRole("link", { name: "Fill Monday" }).locator("visible=true").count(), 0);
    await page.getByRole("button", { name: /^Ana Silva Free 8 to 6/ }).click();
    await page.getByRole("dialog", { name: "Ana Silva" }).getByText("No visits.").waitFor();
  }),
];
await Promise.all(jobs);
for (const [ok, name] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
await close();
process.exit(results.every(([ok]) => ok) ? 0 : 1);
