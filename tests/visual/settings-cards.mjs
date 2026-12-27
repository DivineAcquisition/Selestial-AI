/**
 * Settings as cards, and the plan cards, pressed in a real browser: `node tests/visual/settings-cards.mjs`. The records are made up and
 * every change is only written to window.__calls: nothing is bought, cancelled or charged.
 */
import assert from "node:assert/strict";

import { base, browser, close } from "./app-server.mjs";

const results = [];
async function check(name, address, run, width = 1440) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: "America/Chicago" });
  await context.clock.install({ time: Date.UTC(2026, 11, 14, 15) });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    await page.goto(`${base}${address}`, { waitUntil: "load" });
    await run(page);
    assert.deepEqual(errors, []);
    results.push([true, name]);
  } catch (error) {
    results.push([false, `${name}\n     ${String(error.message ?? error).split("\n").slice(0, 4).join("\n     ")}`]);
  }
  await context.close();
}
const calls = (page, name) => page.evaluate((wanted) => (window.__calls ?? []).filter((call) => call.name === wanted).map((call) => call.args), name);
const SETTINGS = "/app/settings?screen=settings-overview";
const PLAN = "/app/settings/billing?screen=plan-tab&tab=plan";

await Promise.all([
  check("settings: what needs someone leads, and no menu repeats the cards", `${SETTINGS}&shows=needs`, async (page) => {
    await page.getByRole("heading", { level: 1, name: "2 things need you." }).waitFor();
    const cards = await page.getByRole("navigation", { name: "Settings", exact: true }).getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    assert.deepEqual(cards.slice(0, 2), ["/app/settings/agents", "/app/settings/messaging"]);
    assert.equal(new Set(cards).size, cards.length);
    assert.ok(cards.length >= 12);
  }),
  check("settings: search finds a setting kept in another workspace, and look and motion opens here", `${SETTINGS}&shows=done`, async (page) => {
    await page.getByRole("heading", { level: 1, name: "Everything is set up." }).waitFor();
    await page.getByRole("searchbox", { name: "Search settings" }).fill("no-show");
    assert.equal(await page.getByRole("navigation", { name: "Settings found" }).getByRole("link").first().getAttribute("href"), "/app/agents/dispatch/playbook");
    await page.getByRole("searchbox", { name: "Search settings" }).fill("");
    await page.getByRole("button", { name: /Look and motion/ }).click();
    await page.getByRole("region", { name: "Look and motion" }).waitFor();
  }, 390),
  check("plans: the page is the cards, and Manage plan opens credits, limits and cancelling", PLAN, async (page) => {
    await page.getByRole("heading", { level: 3, name: "Operate" }).waitFor();
    assert.deepEqual(await page.getByRole("heading", { level: 3 }).allInnerTexts(), ["Operate", "Launch", "Recruiter"]);
    assert.equal(await page.getByRole("button", { name: "Cancel subscription" }).count(), 0);
    await page.getByRole("button", { name: "Manage plan" }).click();
    for (const words of ["credits left", "Office users", "Messaging balance", "Refresh billing details"]) await page.getByText(words).first().waitFor();
    await page.getByRole("button", { name: "Cancel subscription" }).click();
    await page.getByRole("dialog").waitFor();
  }),
  check("plans: what changes is one press away, and moving down asks for that plan", PLAN, async (page) => {
    const card = page.getByRole("region", { name: "Launch" });
    await card.getByText("What changes", { exact: true }).click();
    await card.getByText("4 agents not included").waitFor();
    await card.getByRole("button", { name: "Move to Launch at renewal" }).click();
    assert.deepEqual((await calls(page, "billing:startPlanChange")).map((args) => args.plan), ["essentials"]);
  }, 390),
  check("plans: an ending plan can be kept, and an overdue one says how to pay", `${PLAN}&shows=ending`, async (page) => {
    await page.getByText("Ends Jan 3, 2027 and won't renew.").waitFor();
    await page.getByRole("button", { name: "Reactivate subscription" }).click();
    assert.equal((await calls(page, "billing:resumePlan")).length, 1);
    await page.goto(`${base}${PLAN}&shows=overdue`);
    assert.equal(await page.getByRole("button", { name: "Update payment" }).or(page.getByRole("link", { name: "Update payment" })).first().getAttribute("href"), "/app/settings/billing?tab=billing");
  }),
  check("plans: buying shows the early price, what follows it and the card check, before anything is asked", `${PLAN}&shows=none`, async (page) => {
    const card = page.getByRole("region", { name: "Operate" });
    for (const words of ["$199", "For your first 12 months, then $349.", "a $1.00 hold checks it first", "4 of 25 early-user places left"]) await card.getByText(words).first().waitFor();
    assert.equal((await calls(page, "billing:startPlanChange")).length, 0);
    await card.getByRole("button", { name: "Choose Operate" }).click();
    assert.deepEqual((await calls(page, "billing:startPlanChange")).map((args) => args.plan), ["operate"]);
  }),
]);
await close();
for (const [ok, name] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
process.exit(results.some(([ok]) => !ok) ? 1 : 0);
