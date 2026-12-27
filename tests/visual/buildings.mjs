/**
 * Buildings, a building's page, the calendar and the bid in a real browser: `node tests/visual/buildings.mjs [screenshot-dir]`
 * (docs/commercial/04-pages.md). Every record is a test backend's own answer or made up, and every change is only written to
 * window.__calls: no company, client or provider is reached.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { base, browser, close, root } from "./app-server.mjs";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const NOW = JSON.parse(readFileSync(path.join(root, "tests/fixtures/prospectorScreens.json"), "utf8")).recordedAt;
const results = [];

async function check(name, { address = "/app/buildings", screen = "commercial-buildings", query = "", width = 1440, height = 900 }, run) {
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
const asked = (page) => page.evaluate(() => (window.__calls ?? []).filter((call) => call.name === "commercialFacilities:ask").length);
const PLACE = { address: "/app/clients/visual/properties/visual", screen: "commercial-building" };
const BID = { address: "/app/agents/sales/book/visual", screen: "commercial-proposal", query: "#pricing" };
const SCOPE = { ...BID, query: "#plan" };

const list = [
  ["a shift opens from the week with who could take it, and closes", {}, async (page) => {
    await page.getByRole("heading", { level: 1, name: "3 spots open this week." }).waitFor();
    const shift = page.getByRole("button", { name: /^Northwind HQ, Tue.*1 place open/ }).locator("visible=true");
    await shift.click();
    await page.getByRole("button", { name: "Offer this shift to Mia" }).click();
    assert.equal(await asked(page), 1);
    await page.getByRole("button", { name: "Close this shift" }).click();
    assert.equal(await page.getByRole("list", { name: "Who could cover" }).count(), 0);
  }],
  ["Dispatch’s suggestion is offered only by a held press", {}, async (page) => {
    const button = page.getByRole("button", { name: "Hold to offer it to Mia" });
    await button.click();
    assert.equal(await asked(page), 0, "a click offered the shift");
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.clock.runFor(1200);
    await page.mouse.up();
    assert.equal(await asked(page), 1);
  }],
  ["on a phone the week opens on the first day that needs someone", { width: 390, height: 844 }, async (page) => {
    assert.equal(await page.getByRole("button", { name: "Tuesday 2, needs someone" }).getAttribute("aria-pressed"), "true");
    await page.getByRole("button", { name: /^Friday 5/ }).tap();
    await page.getByRole("button", { name: /^Northwind HQ, Fri.*nobody on it/ }).locator("visible=true").waitFor();
    await page.getByRole("button", { name: "Sunday 7, no shifts" }).tap();
    await page.getByText("No shifts Sunday.").waitFor();
  }],
  ["the list keeps the client and who answers for each building", {}, async (page) => {
    await page.getByRole("radio", { name: "List" }).click();
    assert.match(await page.evaluate(() => window.location.search), /view=list/);
    await page.getByText("owner-a answers for it").first().waitFor();
  }],
  ["a building opens on the place to fill, and its doors lead to every part", PLACE, async (page) => {
    await page.getByRole("heading", { level: 1, name: "One spot open." }).waitFor();
    const doors = await page.getByRole("navigation", { name: "Running Northwind HQ" }).getByRole("link").evaluateAll((links) => links.map((link) => new URL(link.href).search));
    assert.deepEqual(doors, ["shifts", "crew", "work", "access", "contract", "client"].map((part) => `?part=${part}`));
    await page.getByRole("button", { name: "Offer this shift to Mia" }).click();
    assert.equal(await asked(page), 1);
  }],
  ["the calendar says each day in words, by pointer and by key", { ...PLACE, query: "&part=work" }, async (page) => {
    await page.getByRole("region", { name: "Friday, April 2" }).getByText("5 tasks, 3 h 30 min").waitFor();
    await page.getByRole("button", { name: /^Wednesday, April 7/ }).click();
    await page.getByRole("region", { name: "Wednesday, April 7" }).getByText("Empty trash, Clean restrooms, Clean glass").waitFor();
    await page.getByRole("button", { name: /^Monday, April 12/ }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("region", { name: "Monday, April 12" }).waitFor();
    await page.getByRole("button", { name: "The next month" }).click();
    await page.getByRole("heading", { name: "May 2027" }).waitFor();
  }],
  ["the price follows the numbers behind a receipt line", BID, async (page) => {
    const bid = page.getByRole("region", { name: "Bid" });
    await bid.getByRole("button", { name: /^Labor/ }).click();
    await bid.getByRole("button", { name: "More: People" }).click();
    // 3 people × 2 hours × 13 visits × $24 = $1,872, and $152 of supplies: $2,024 at a 30% margin, up to the next $5.
    await bid.getByRole("radio", { name: /^\$2,895 a month: 30% margin on direct costs/ }).waitFor();
    await bid.getByRole("button", { name: "Less: Margin to keep, percent" }).click();
    await bid.getByRole("radio", { name: /29% margin on direct costs/ }).waitFor();
  }],
  ["your own price needs a number and a reason", BID, async (page) => {
    const bid = page.getByRole("region", { name: "Bid" });
    await bid.getByRole("radio", { name: /^Another price/ }).check({ force: true });
    const use = bid.getByRole("button", { name: "Put it on the proposal" });
    assert.equal(await use.isEnabled(), false);
    await bid.getByLabel("Monthly price").fill("1400");
    assert.equal(await use.isEnabled(), false);
    await bid.getByText("you lose").waitFor();
    await bid.getByLabel("Why it's different").fill("A pilot month");
    assert.equal(await use.isEnabled(), true);
  }],
  ["a task in the scope opens, changes and folds", SCOPE, async (page) => {
    const row = page.getByRole("group", { name: "Clean glass" });
    assert.equal(await row.getByRole("textbox").count(), 0);
    await row.getByRole("button", { name: "Clean glass, Wednesday" }).click();
    await row.getByRole("textbox", { name: "Instruction for the crew: Clean glass" }).waitFor();
    await row.getByRole("button", { name: "Clean glass, Wednesday" }).click();
    assert.equal(await row.getByRole("textbox").count(), 0);
  }],
  ["the smallest phone holds every page", { width: 320, height: 640 }, async (page) => {
    for (const [address, query] of [["/app/buildings", "screen=commercial-buildings"], [PLACE.address, "screen=commercial-building"], ...["shifts", "crew", "work", "access", "contract", "client", "details"].map((part) => [PLACE.address, `screen=commercial-building&part=${part}`]), [BID.address, "screen=commercial-proposal"]]) {
      await page.goto(`${base}${address}?${query}`, { waitUntil: "networkidle" });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth > 1), false, `${query} is wider than the screen`);
    }
  }],
];
const queue = [...list];
await Promise.all(Array.from({ length: 4 }, async () => { for (let next = queue.shift(); next; next = queue.shift()) await check(...next); }));
await close();
for (const [ok, words] of results) console.log(`${ok ? "ok  " : "FAIL"} ${words}`);
if (results.some(([ok]) => !ok)) process.exit(1);
