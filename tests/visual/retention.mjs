/**
 * Retention's pages in a real browser: `node tests/visual/retention.mjs [screenshot-dir]` (docs/retention/02-pages.md). The
 * records are the test backend's answers and every change is only written to window.__calls: nobody is reached.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { base, browser, close, root } from "./app-server.mjs";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const { now, overview, signals, reengagement } = JSON.parse(readFileSync(path.join(root, "tests/fixtures/retentionScreens.json"), "utf8"));
const caseOf = (customer) => overview.needsOwner.find((card) => card.customer === customer).caseId;
const signalOf = (customer) => signals.find((row) => row.customer === customer && row.status === "open").signalId;
const results = [];

async function check(name, { screen = "retention-operations", address = "/app/agents/retention", query = "", width = 1440, height = 900 }, run) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 600, isMobile: width < 600, timezoneId: "America/Chicago" });
  await context.clock.install({ time: now });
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
const calls = (page, name) => page.evaluate((wanted) => (window.__calls ?? []).filter((call) => call.name === `retentionAgent:${wanted}`).map((call) => call.args), name);
const list = (page) => page.getByRole("list", { name: "Who to look after" });
const panel = (page) => page.getByRole("dialog", { name: "Retention case" });
const RECOVERY = { screen: "retention-recovery", address: "/app/agents/retention/recovery" };

const checks = [
  ["home: a pill narrows the list, and Everyone brings it back", {}, async (page) => {
    await page.getByRole("button", { name: /^Keep on schedule/ }).click();
    await list(page).getByText("Sam Okafor").waitFor();
    assert.equal(await list(page).getByText("Lee Chen").count(), 0);
    await page.getByRole("button", { name: /^Everyone/ }).click();
    await list(page).getByText("Lee Chen").waitFor();
  }],
  ["home: Take over takes the serious case once, then opens it", {}, async (page) => {
    await list(page).getByRole("button", { name: "Take over" }).click();
    await panel(page).getByRole("heading", { name: "Lee Chen: a concern at 9 Cedar Ct" }).waitFor();
    assert.deepEqual((await calls(page, "takeOver")).map((args) => args.caseId), [caseOf("Lee Chen")]);
  }],
  ["home: Set pay opens the case, and the figure typed is what books the correction", {}, async (page) => {
    await list(page).getByRole("button", { name: "Set pay" }).click();
    const book = panel(page).getByRole("button", { name: "Book it" });
    assert.equal(await book.isDisabled(), true, "it can be booked without a figure");
    await panel(page).getByLabel("Crew pay for this visit is worked out from").fill("45");
    await book.click();
    assert.deepEqual((await calls(page, "setCorrectionPay")).map((args) => args.payBasisCents), [4500]);
  }],
  ["home: the words of a row open its case, and are a link that can be shared", {}, async (page) => {
    const row = list(page).getByRole("link", { name: "Hannah Morales: open the case" });
    assert.equal(await row.getAttribute("href"), `/app/agents/retention/recovery?case=${caseOf("Hannah Morales")}`);
    await row.click();
    await panel(page).getByText("Lovely crew, but the shower was not cleaned.").waitFor();
  }],
  ["home: a record unfolds to where it comes from, and Follow up turns it into a case", {}, async (page) => {
    await list(page).getByRole("button", { name: /^Marcus Reed, Paid/ }).click();
    await list(page).getByText("$160.00 paid").waitFor();
    await list(page).getByText("Not known").waitFor();
    await list(page).getByRole("listitem").filter({ hasText: "Marcus Reed" }).getByRole("button", { name: "Follow up" }).click();
    await page.waitForFunction(() => window.__calls.some((call) => call.name === "retentionAgent:caseFromSignal"));
    assert.deepEqual((await calls(page, "caseFromSignal")).map((args) => args.signalId), [signalOf("Marcus Reed")]);
  }],
  ["home: Nothing needed asks why before it dismisses", {}, async (page) => {
    await list(page).getByRole("listitem").filter({ hasText: "Sam Okafor" }).getByRole("button", { name: "Nothing needed" }).click();
    const dismiss = page.getByRole("button", { name: "Dismiss" });
    assert.equal(await dismiss.isDisabled(), true, "it can be dismissed without a reason");
    await page.getByRole("textbox", { name: "Why nothing is needed for Sam Okafor" }).fill("They moved the visit by phone.");
    await dismiss.click();
    assert.deepEqual((await calls(page, "dismissSignal")).map((args) => [args.signalId, args.reason]), [[signalOf("Sam Okafor"), "They moved the visit by phone."]]);
  }],
  ["home: the small links open first visits, endings, numbers and set-up in place, one at a time", {}, async (page) => {
    const more = page.getByRole("navigation", { name: "More from Retention" });
    await more.getByRole("button", { name: /^First visits/ }).click();
    await page.getByRole("region", { name: "First visits" }).getByText("Lakeview Dental Group").waitFor();
    await more.getByRole("button", { name: /^How cases ended/ }).click();
    assert.equal(await page.getByRole("region", { name: "First visits" }).count(), 0);
    await page.getByText("Customer confirmed the correction.").waitFor();
    await more.getByRole("button", { name: "The numbers" }).click();
    await page.getByText("Median days to close a recovery").click();
    await page.getByText("Closing is not the same as the customer confirming").waitFor();
    await more.getByRole("button", { name: /^Set up/ }).click();
    await page.getByText("Messaging balance").first().waitFor();
    await page.getByRole("link", { name: "its Playbook" }).waitFor();
  }],
  ["case: everything it held is there, folded, and each fold opens", { ...RECOVERY, query: `&case=${caseOf("Hannah Morales")}` }, async (page) => {
    for (const [fold, inside] of [["Why it happened", "It never changes a cleaner"], ["Client and property", "Open the client"], ["Work with other agents", "A handoff is progress"], ["Did it work?", "A sent message or a booked visit is not a resolved case"], ["Ask Retention", "Show the original scope"], ["History, notes and closing", "Close with this outcome"]]) {
      assert.equal(await panel(page).getByText(inside).first().isVisible(), false, `${fold} is open already`);
      await panel(page).locator("summary").filter({ hasText: fold }).click();
      await panel(page).getByText(inside).first().waitFor();
    }
    await panel(page).getByText("Cost and permission").click();
    await panel(page).getByText("Re-clean or credit inside the limit").waitFor();
  }],
  ["case: setting a step aside, a note and closing send what was chosen", { ...RECOVERY, query: `&case=${caseOf("Hannah Morales")}` }, async (page) => {
    await panel(page).getByRole("button", { name: "Set aside" }).click();
    assert.equal((await calls(page, "discard")).length, 1);
    await panel(page).locator("summary").filter({ hasText: "History, notes and closing" }).click();
    await panel(page).getByRole("textbox", { name: "Note, or what the customer told you" }).fill("Called. She is free on Tuesday.");
    await panel(page).getByRole("button", { name: "Add as a note" }).click();
    assert.deepEqual((await calls(page, "addNote")).map((args) => args.body), ["Called. She is free on Tuesday."]);
    await panel(page).getByRole("button", { name: "Close with this outcome" }).click();
    assert.deepEqual((await calls(page, "close")).map((args) => args.outcome), ["handled_by_person"]);
  }],
  ["re-engagement: the message is written in its row, and prepared for approval, not sent", { screen: "retention-back", address: "/app/agents/retention/re-engagement" }, async (page) => {
    await page.getByRole("button", { name: "Write to them" }).click();
    const prepare = page.getByRole("button", { name: "Prepare the offer" });
    assert.equal(await prepare.isDisabled(), true, "an empty message can be prepared");
    await page.getByRole("textbox", { name: "Message to Erin Lane" }).fill("Hi Erin, are you back this spring? We kept your Tuesday mornings.");
    await page.getByRole("textbox", { name: "Why this customer, why now" }).fill("They said they'd be back in spring.");
    await page.evaluate(() => (window.__afterCall = { ...window.__afterCall, "retentionAgent:prepareReturnOffer": () => ({ ok: false, words: "Offers follow your approved pricing." }) }));
    await prepare.click();
    await page.getByRole("alert").getByText("approved pricing").waitFor();
    assert.deepEqual((await calls(page, "prepareReturnOffer")).map((args) => args.customerId), [reengagement.candidates[0].customerId]);
  }],
  ["plans: Change opens its preview, and a mismatch is followed up", { screen: "retention-plans", address: "/app/agents/retention/continuity-renewals" }, async (page) => {
    await page.getByRole("button", { name: "Follow up" }).first().click();
    assert.deepEqual((await calls(page, "caseFromSignal")).map((args) => args.signalId), [signalOf("Sam Okafor")]);
    await page.getByRole("button", { name: "Close" }).first().click().catch(() => undefined);
    await page.getByRole("button", { name: "Change" }).last().click();
    await page.getByRole("dialog", { name: "Dana Whitfield · 12 Elm St" }).getByText("Nothing changes until you confirm.").waitFor();
  }],
  ["phone: the list, a case and its pay fit, and rows stay small", { width: 390, height: 844 }, async (page) => {
    const row = await list(page).getByRole("listitem").filter({ hasText: "Sam Okafor" }).boundingBox();
    assert.ok(row.height <= 72, `a row is ${row.height}px tall`);
    await list(page).getByRole("button", { name: "Set pay" }).click();
    await panel(page).getByLabel("Crew pay for this visit is worked out from").fill("45");
    await panel(page).getByRole("button", { name: "Book it" }).click();
    assert.equal((await calls(page, "setCorrectionPay")).length, 1);
  }],
  ["320 wide: nothing is wider than the screen", { screen: "retention-plans", address: "/app/agents/retention/continuity-renewals", width: 320, height: 640 }, async (page) => {
    await page.getByRole("heading", { level: 1 }).waitFor();
  }],
];
await Promise.all([0, 1, 2].map(async (lane) => { for (let i = lane; i < checks.length; i += 3) await check(...checks[i]); }));
for (const [ok, name] of results) console.log(ok ? "ok  " : "FAIL", name);
const failed = results.filter(([ok]) => !ok).length;
console.log(`${results.length - failed}/${results.length} passed`);
await close();
if (failed) process.exit(1);
