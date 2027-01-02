/**
 * Cleaners in a real browser: `node tests/visual/cleaners.mjs [screenshot-dir]`. Pressing through the pages that answer one
 * question first (docs/cleaners/03-pages.md): asking who is free, the week's squares, a door and the way back, the
 * onboarding track, and a phone. Every record is made up (./app-fixture.ts) and every change is only written to window.__calls.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";

import { base, browser, close } from "./app-server.mjs";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const NOW = Date.UTC(2026, 11, 14, 15, 0);
const results = [];

async function check(name, { address = "/app/cleaners", screen = "cleaners", query = "", width = 1440, height = 900 }, run) {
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
const calls = (page) => page.evaluate(() => (window.__calls ?? []).map((call) => call.name));
const search = (page) => page.evaluate(() => window.location.search);

const list = [
  ["asking who is free keeps it in the address and answers with faces", {}, async (page) => {
    await page.getByLabel("Day").fill("2026-12-17");
    await page.getByRole("button", { name: "Show", exact: true }).click();
    assert.match(await search(page), /avail=2026-12-17%2C09%3A00%2C13%3A00/);
    await page.getByRole("status").filter({ hasText: "3 are" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Show", exact: true }).count(), 0);
    await page.getByRole("button", { name: "Clear the time" }).click();
    assert.doesNotMatch(await search(page), /avail/);
  }],
  ["what needs a person opens into the whole list, and folds away", {}, async (page) => {
    const line = page.getByRole("button", { name: /can't take visits yet/ });
    await line.click();
    await page.getByText("Background check, signed agreement and payout account are missing.").waitFor();
    await line.click();
    assert.equal(await page.getByText("Background check, signed agreement and payout account are missing.").count(), 0);
  }],
  ["a reminder is sent once from the shelf", {}, async (page) => {
    await page.getByRole("button", { name: "Remind Chris Lee" }).click();
    assert.deepEqual((await calls(page)).filter((name) => name === "cleanerFollowUps:sendNow"), ["cleanerFollowUps:sendNow"]);
  }],
  ["the week answers for the day pressed, and a square says its hours", { query: "&view=week" }, async (page) => {
    await page.getByRole("button", { name: "Thu 17", exact: true }).click();
    await page.locator("[data-page-says]").filter({ hasText: "3 are free Thursday." }).waitFor();
    await page.getByRole("button", { name: /^Lena Voss, Thursday: free/ }).click();
    await page.getByText("Free 8:00 AM to 5:00 PM.").waitFor();
    await page.getByRole("button", { name: /^Jo Park, Thursday: clash/ }).focus();
    await page.keyboard.press("Enter");
    await page.getByText(/^Office clean for Lakeview Dental.*overlaps another accepted job/).waitFor();
  }],
  ["the week on a phone is one day, with who isn't ready kept apart", { query: "&view=week", width: 390, height: 844 }, async (page) => {
    await page.getByRole("button", { name: "Thursday 17" }).tap();
    await page.getByRole("region", { name: "Needs you" }).getByText("Jo Park").waitFor();
    assert.equal(await page.getByRole("region", { name: "Free", exact: true }).getByRole("listitem").count(), 3);
    assert.equal(await page.getByRole("region", { name: "Free, but not ready yet" }).getByRole("listitem").count(), 1);
  }],
  ["a door opens the part and the name goes back", { address: "/app/cleaners/cleaner_jo", screen: "cleaner-profile" }, async (page) => {
    const doors = page.getByRole("navigation", { name: "Jo Park’s record" }).getByRole("link");
    assert.equal(await doors.count(), 6);
    assert.equal(await doors.first().getAttribute("href"), "/app/cleaners/cleaner_jo/availability");
    const details = page.getByRole("button", { name: /^All details/ });
    await details.click();
    assert.equal(await details.getAttribute("aria-expanded"), "true");
    await page.getByRole("button", { name: "Request a change" }).waitFor();
    await page.getByText("jo@example.test").waitFor();
  }],
  ["the track says what each step waits for, and makes someone active", { address: "/app/cleaners/onboarding", screen: "cleaners-onboarding" }, async (page) => {
    await page.getByRole("button", { name: "Waiting on you", exact: true }).click();
    await page.getByText("Holds up all work: Background check").waitFor();
    await page.getByRole("button", { name: "Make Theo James active" }).click();
    assert.ok((await calls(page)).includes("cleanerProfile:setEngagementStatus"));
  }],
  ["the smallest phone holds every page", { width: 320, height: 640 }, async (page) => {
    for (const [address, query] of [["/app/cleaners", "screen=cleaners&view=week"], ["/app/cleaners/cleaner_jo", "screen=cleaner-profile"], ["/app/cleaners/onboarding", "screen=cleaners-onboarding"], ["/app/cleaners", "screen=cleaners"]]) {
      await page.goto(`${base}${address}?${query}`, { waitUntil: "networkidle" });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth > 1), false, `${address}?${query} is wider than the screen`);
      const small = await page.evaluate(() => [...document.querySelectorAll("main button, main a")].filter((node) => { const box = node.getBoundingClientRect(); return box.width > 0 && box.height > 0 && box.height < 24; }).map((node) => (node.textContent || node.getAttribute("aria-label") || "").trim().slice(0, 40)).filter((words) => words !== "Show them"));
      assert.deepEqual(small, [], "too small to press");
    }
  }],
];
await Promise.all(list.map((entry) => check(...entry)));
await close();
for (const [ok, words] of results) console.log(`${ok ? "ok  " : "FAIL"} ${words}`);
if (results.some(([ok]) => !ok)) process.exit(1);
