/**
 * Prospector's pages in a real browser: `node tests/visual/prospector-agent.mjs [screenshot-dir]`
 * (docs/prospector/06-calls-and-visits.md). The records come from the test backend's own answers and every change is only
 * written to window.__calls: nobody is emailed, called or visited, and no map service is asked.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { base, browser, close } from "./app-server.mjs";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "../fixtures");
const touches = JSON.parse(readFileSync(path.join(fixtures, "prospectorTouches.json"), "utf8"));
const NOW = touches.recordedAt;
const ROOT = "/app/agents/prospector";
const results = [];

async function check(name, { screen, address = ROOT, query = "", width = 1440, height = 900 }, run) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 600, isMobile: width < 600, timezoneId: "America/Chicago" });
  await context.clock.install({ time: NOW });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  const outside = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => (new URL(request.url()).origin === new URL(base).origin || request.url().startsWith("data:") ? undefined : outside.push(request.url())));
  try {
    await page.goto(`${base}${address}?screen=${screen}${query}`, { waitUntil: "networkidle" });
    await run(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth > 1), false, "wider than the screen");
    assert.deepEqual(errors, [], "the page reported errors");
    assert.deepEqual(outside.filter((url) => /google|census|maps/.test(url)), [], "a map service was asked");
    results.push([true, name]);
  } catch (error) {
    results.push([false, `${name}\n     ${String(error?.message ?? error).split("\n").slice(0, 14).join("\n     ")}`]);
  }
  if (shots) await page.screenshot({ path: path.join(shots, `${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 60)}.png`), fullPage: true }).catch(() => undefined);
  await context.close();
}
const calls = (page, name) => page.evaluate((wanted) => (window.__calls ?? []).filter((call) => call.name === wanted).map((call) => call.args), name);
const recorded = (page) => calls(page, "prospectorTouches:record");
const { call, visit } = touches.prepared;
const CALL = { screen: "prospector-call", address: `${ROOT}/accounts`, query: `&view=call&account=${call.id}` };
const DOOR = { screen: "prospector-door", address: `${ROOT}/accounts`, query: `&view=visit&account=${visit.id}` };
const PHONE = { width: 390, height: 844 };

const list = [
  ["home: each way says how many and where its press goes, and a list can be added", { screen: "prospector-today" }, async (page) => {
    await page.getByRole("heading", { name: "Who should we win today?" }).waitFor();
    assert.match(await page.getByRole("link", { name: "Start calling" }).getAttribute("href"), /\/accounts\?view=call&account=.+/);
    assert.equal(await page.getByRole("link", { name: "See the route" }).getAttribute("href"), `${ROOT}/accounts?view=visit`);
    assert.match(await page.getByRole("link", { name: "See who wrote back" }).getAttribute("href"), /\/campaigns\//);
    await page.getByRole("button", { name: /Add your own list/ }).click();
    await page.getByText("Choose an Excel or CSV file").waitFor();
  }],
  ["draft: the words of the sentence change the campaign, and Start approves exactly what is shown", { screen: "prospector-compose", address: `${ROOT}/campaigns/c` }, async (page) => {
    await page.getByRole("heading", { level: 1, name: "Say who. I'll write to them." }).waitFor();
    await page.getByRole("button", { name: /^Kinds of business/ }).click();
    await page.getByRole("group", { name: "Kinds of business" }).getByRole("button", { name: "Dental practices" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    assert.deepEqual((await calls(page, "prospectorCampaigns:saveWho")).at(-1).targets.sort(), ["dental", "office"]);
    await page.getByRole("button", { name: /^Offer:/ }).click();
    await page.getByText("A quote", { exact: true }).click();
    assert.equal((await calls(page, "prospectorCampaigns:saveAsk")).at(-1).ask, "quote");
    await page.getByRole("button", { name: /^Next email/ }).click();
    await page.getByText("Jordan Reyes").first().waitFor();
    assert.equal((await calls(page, "prospectorCampaigns:launch")).length, 0);
    await page.getByRole("button", { name: "Start with 2 businesses" }).click();
    assert.equal((await calls(page, "prospectorCampaigns:launch")).length, 1);
    assert.ok((await calls(page, "prospectorCampaigns:launch"))[0].hash, "started without the version it approves");
  }],
  ["draft: with nobody found it can't start, and says only what is in the way", { screen: "prospector-new", address: `${ROOT}/campaigns/c`, ...PHONE }, async (page) => {
    await page.getByText("Nobody found yet").waitFor();
    assert.equal(await page.getByRole("button", { name: /^Start (with|emailing)/ }).isDisabled(), true);
    await page.getByText("Sending from your mailbox").waitFor();
    assert.equal(await page.getByText("Verifying email addresses").count(), 0, "listed something that is already ready");
    assert.match(await page.getByRole("link", { name: "Find them" }).getAttribute("href"), /step=who/);
  }],
  ["read it: the email is edited, the offer is changed and the other one opens", { screen: "prospector-review", address: `${ROOT}/campaigns/c`, query: "&step=ask" }, async (page) => {
    await page.getByRole("heading", { name: "Here's what Avery gets." }).waitFor();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByLabel("Subject").fill("Cleaning for Cedar Suites");
    await page.getByRole("button", { name: "Save edit" }).click();
    assert.equal((await calls(page, "prospectorCampaigns:editDraft"))[0].subject, "Cleaning for Cedar Suites");
    await page.getByRole("button", { name: /Tell Prospector/ }).click();
    await page.getByLabel("Anything Prospector should keep in mind?").fill("Mention we work evenings");
    await page.getByRole("button", { name: "Write them this way" }).click();
    assert.equal((await calls(page, "prospectorCampaigns:saveAsk")).at(-1).guidance, "Mention we work evenings");
    await page.getByRole("button", { name: /Read the other one/ }).click();
    await page.getByRole("button", { name: /Maple Offices/ }).click();
    await page.getByRole("heading", { name: "Here's what Jordan gets." }).waitFor();
    assert.equal((await calls(page, "prospectorCampaigns:launch")).length, 0, "reading started the campaign");
  }],
  ["running: who wrote back leads, each number opens its records, and Pause pauses", { screen: "prospector-replies", address: `${ROOT}/campaigns/c` }, async (page) => {
    await page.getByRole("heading", { name: "3 people wrote back." }).waitFor();
    await page.getByRole("button", { name: /3\s*replied/ }).click();
    await page.getByRole("dialog").getByText("Rivergate Law").waitFor();
    await page.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: /Every number/ }).click();
    await page.getByText("Opens aren't counted").waitFor();
    await page.getByRole("button", { name: "Pause" }).click();
    assert.equal((await calls(page, "prospectorCampaigns:pause")).length, 1);
  }],
  ["accounts, to call: the list and who asked to be called back", { screen: "prospector-calls", address: `${ROOT}/accounts`, query: "&view=call" }, async (page) => {
    await page.getByRole("heading", { level: 2, name: "6 people to call." }).waitFor();
    await page.getByRole("button", { name: /Call back later/ }).click();
    await page.getByRole("link", { name: /Congress Suites/ }).waitFor();
  }],
  ["a call: the number dials from the person's own phone, and no answer is one press", { ...CALL, ...PHONE }, async (page) => {
    await page.getByRole("heading", { level: 1, name: call.askFor.name }).waitFor();
    assert.equal(await page.getByRole("link", { name: /^Call 512/ }).getAttribute("href"), `tel:${call.phone.dial}`);
    await page.getByRole("button", { name: /^No answer/ }).click();
    assert.deepEqual((await recorded(page)).map((args) => [args.kind, args.outcome, args.organizationId]), [["call", "no_answer", call.id]]);
  }],
  ["a call: a walkthrough asks who and when, says email needs their yes, and goes to Sales", CALL, async (page) => {
    await page.getByRole("button", { name: /^Wants a walkthrough/ }).click();
    assert.equal((await recorded(page)).length, 0, "sent before anything was written");
    await page.getByLabel("When suits them?").fill("Thursday morning");
    await page.getByLabel("What did they say?").fill("Two floors, evenings");
    await page.getByRole("button", { name: "Send to Sales" }).click();
    await page.getByRole("heading", { name: `${call.name} is with Sales.` }).waitFor();
    const [args] = await recorded(page);
    assert.deepEqual([args.outcome, args.person.when, args.person.emailOk, args.note], ["walkthrough", "Thursday morning", false, "Two floors, evenings"]);
    assert.equal(await page.getByRole("link", { name: "Pick the time" }).getAttribute("href"), "/app/agents/sales/pipeline?open=opp1");
  }],
  ["a call: a call back keeps the day and time where the company is", CALL, async (page) => {
    await page.getByRole("button", { name: /^Call back later/ }).click();
    await page.getByRole("group", { name: "Day" }).getByRole("button").nth(2).click();
    await page.getByLabel("Time").fill("14:30");
    await page.getByRole("button", { name: "Save the day" }).click();
    // Thursday March 4, 2027, 2:30 PM in Chicago.
    assert.deepEqual((await recorded(page)).map((args) => args.callBackAt), [Date.UTC(2027, 2, 4, 20, 30)]);
  }],
  ["a call: not interested says what it means before it is saved", CALL, async (page) => {
    await page.getByRole("button", { name: /^Not interested/ }).click();
    await page.getByText("goes on your do-not-contact list").waitFor();
    assert.equal((await recorded(page)).length, 0);
    await page.getByRole("button", { name: "Never contact them" }).click();
    assert.deepEqual((await recorded(page)).map((args) => args.outcome), ["not_interested"]);
  }],
  ["accounts, to visit: the trip is kept when it starts, and its stops can be changed", { screen: "prospector-visits", address: `${ROOT}/accounts`, query: "&view=visit" }, async (page) => {
    await page.getByRole("heading", { level: 2, name: "5 doors, one trip." }).waitFor();
    await page.getByRole("img", { name: /5 stops in order: Congress Suites/ }).waitFor();
    assert.match(await page.getByRole("link", { name: "Open the whole trip in Google Maps" }).getAttribute("href"), /destination=.*Colorado.*waypoints=/);
    await page.getByRole("button", { name: "Change stops" }).click();
    await page.getByRole("button", { name: "Take Pulse Gym off the trip" }).click();
    assert.equal((await calls(page, "prospectorTouches:planTrip")).at(-1).organizationIds.length, 4);
    await page.getByRole("button", { name: "Add Maple Offices to the trip" }).click();
    assert.equal((await calls(page, "prospectorTouches:planTrip")).at(-1).organizationIds.length, 6);
    await page.getByRole("button", { name: "Done changing" }).click();
    await page.getByRole("button", { name: /^Start with/ }).click();
    assert.equal((await calls(page, "prospectorTouches:planTrip")).at(-1).organizationIds.length, 5);
  }],
  ["a door: what was seen goes with the walkthrough, on a phone", { ...DOOR, ...PHONE }, async (page) => {
    await page.getByRole("heading", { level: 1, name: "Pulse Gym" }).waitFor();
    assert.match(await page.getByRole("link", { name: "Directions" }).getAttribute("href"), /google\.com\/maps\/dir.*512%20Colorado/);
    await page.getByRole("checkbox", { name: "Locker rooms" }).click();
    await page.getByRole("button", { name: /^Wants a walkthrough/ }).click();
    await page.getByLabel("Their email").fill("ruben@pulse.example");
    await page.getByRole("checkbox", { name: "They said you can email them" }).click();
    await page.getByRole("button", { name: "Send to Sales" }).click();
    await page.getByRole("heading", { name: "Pulse Gym is with Sales." }).waitFor();
    const [args] = await recorded(page);
    assert.deepEqual([args.kind, args.noticed, args.person.email, args.person.emailOk], ["visit", ["Locker rooms"], "ruben@pulse.example", true]);
  }],
  ["an office member sees the call but can't save how it went", { ...CALL, query: `${CALL.query}&role=office` }, async (page) => {
    await page.getByText("An Owner or manager saves how it went").waitFor();
    assert.equal(await page.getByRole("button", { name: /^No answer/ }).isDisabled(), true);
  }],
  ["accounts: one list, its views, and an account opens with what can be done from it", { screen: "prospector-accounts", address: `${ROOT}/accounts` }, async (page) => {
    await page.locator("[data-page-says]").filter({ hasText: /businesses\.$/ }).waitFor();
    const views = page.getByRole("navigation", { name: "Which businesses" });
    assert.equal(await views.getByRole("link", { name: /^Replied/ }).getAttribute("href"), `${ROOT}/conversations`);
    assert.match(await views.getByRole("link", { name: /^Call/ }).getAttribute("href"), /view=call$/);
    await page.getByRole("button", { name: /Brightside Dental/ }).click();
    const record = page.getByRole("dialog");
    assert.match(await record.getByRole("link", { name: "Call them" }).getAttribute("href"), /view=call&account=/);
    await record.getByText("Research", { exact: true }).click();
    await record.getByRole("button", { name: /Pause for this account/ }).click();
    assert.equal((await calls(page, "prospectorAccounts:pauseAccount")).length, 1);
  }],
  ["what happened and what came of it are views of the one Prospector page", { screen: "prospector-today", query: "&view=performance" }, async (page) => {
    await page.getByRole("button", { name: /Week by week/ }).click();
    await page.getByRole("columnheader", { name: "Week of" }).waitFor();
    await page.getByRole("navigation", { name: "Prospector views" }).getByRole("link", { name: "Activity" }).waitFor();
  }],
  ["conversations: the ones waiting on a person lead, and one opens its account", { screen: "prospector-conversations", address: `${ROOT}/conversations`, ...PHONE }, async (page) => {
    await page.locator("[data-page-says]").filter({ hasText: "1 person is waiting on you." }).waitFor();
    assert.equal(await page.getByRole("list", { name: "Waiting on you" }).getByRole("listitem").count(), 1);
    assert.match(await page.getByRole("link", { name: /What would weekly cost/ }).getAttribute("href"), /conversations\?account=law/);
  }],
  ["pace is set on its own screen, and nothing there starts the campaign", { screen: "prospector-review", address: `${ROOT}/campaigns/c`, query: "&step=when" }, async (page) => {
    await page.getByLabel("New businesses a day").fill("10");
    assert.equal(await page.getByRole("button", { name: /start outreach|^Start/i }).filter({ hasNotText: "Pace" }).count(), 0, "a second place to start");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    assert.equal((await calls(page, "prospectorCampaigns:saveWhen"))[0].schedule.dailyNew, 10);
    assert.equal((await calls(page, "prospectorCampaigns:launch")).length, 0);
  }],
  ["walkthrough hours: days and one set of hours, saved together", { screen: "prospector-hours", address: `${ROOT}/strategy`, query: "&part=hours", ...PHONE }, async (page) => {
    await page.getByRole("button", { name: "Walkthroughs on Friday" }).click();
    await page.getByLabel("Every day from").fill("10:00");
    await page.getByRole("button", { name: "Save the hours" }).click();
    const [args] = await calls(page, "salesWalkthroughs:save");
    assert.deepEqual(args.hours.map((row) => [row.weekday, row.start]), [1, 2, 3, 4].map((day) => [day, 600]));
  }],
  ["Playbook: each way has its own steps, and a change shows the way to save it", { screen: "prospector-playbook", address: `${ROOT}/strategy` }, async (page) => {
    await page.getByRole("heading", { level: 2, name: "From a stranger to a walkthrough" }).waitFor();
    await page.locator("label").filter({ hasText: /^Visit$/ }).click();
    await page.getByRole("heading", { level: 2, name: "From a street to a walkthrough" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Save changes" }).count(), 0);
    await page.getByRole("tab", { name: /Pace and limit/ }).click();
    await page.getByLabel("Monthly credit limit").fill("500");
    await page.getByLabel("Monthly credit limit").blur();
    await page.getByRole("button", { name: "Save changes" }).click();
    assert.equal((await calls(page, "prospector:adjustStrategy")).at(-1).limits.monthlyCreditCap, 500);
  }],
  ["Playbook: kinds are pressed on and off, the others are one press away, and a line opens its setting", { screen: "prospector-playbook", address: `${ROOT}/strategy`, query: "#who", ...PHONE }, async (page) => {
    assert.equal(await page.getByRole("checkbox", { name: "Property managers" }).count(), 0);
    await page.getByRole("button", { name: "11 more kinds" }).click();
    await page.getByRole("checkbox", { name: "Property managers" }).click();
    await page.getByRole("checkbox", { name: "Offices", exact: true }).click();
    // Taken off, it stays where it was, so it can be put back.
    await page.getByRole("button", { name: "Show only the ones chosen" }).click();
    assert.equal(await page.getByRole("checkbox", { name: "Offices", exact: true }).getAttribute("aria-checked"), "false");
    await page.getByText("Size", { exact: true }).click();
    await page.getByLabel("Smallest business, in employees").fill("10");
    await page.getByLabel("Smallest business, in employees").blur();
    await page.getByText("10 people or more").waitFor();
    await page.getByRole("button", { name: "Save changes" }).click();
    const sent = (await calls(page, "prospector:adjustStrategy")).at(-1);
    assert.ok(sent.targets.includes("property_management") && !sent.targets.includes("office"));
    assert.equal(sent.minEmployees, 10);
  }],
  ["setup: nothing starts until it is read back, agreed to and confirmed", { screen: "prospector-setup", address: `${ROOT}/strategy` }, async (page) => {
    await page.getByRole("button", { name: "Read it back" }).click();
    await page.getByText("What you are agreeing to").waitFor();
    assert.equal((await calls(page, "prospector:confirm")).length, 0);
    const confirm = page.getByRole("button", { name: "Confirm and start" });
    assert.ok(await confirm.isDisabled());
    if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/setup-review.png`, fullPage: true });
    await page.getByRole("checkbox", { name: /I authorize Prospector/ }).click();
    await confirm.click();
    assert.equal((await calls(page, "prospector:confirm")).at(-1).acknowledged, true);
  }],
];

const queue = process.env.ONLY ? list.filter(([name]) => new RegExp(process.env.ONLY, "i").test(name)) : [...list];
await Promise.all([0, 1, 2, 3].map(async () => { for (let item = queue.shift(); item; item = queue.shift()) await check(...item); }));
await close();
for (const [ok, name] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
const failed = results.filter(([ok]) => !ok).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
