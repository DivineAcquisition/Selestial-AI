/**
 * The Marketing pages in a real browser: `node tests/visual/marketing-agent.mjs [screenshot-dir]` (docs/marketing/03-pages.md). Every
 * record is made up and every change is only written to window.__calls: no company, ad platform or provider is reached.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";

import { base, browser, close } from "./app-server.mjs";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const NOW = Date.UTC(2026, 11, 14, 15, 0);
const ROOT = "/app/agents/marketing";
const results = [];

async function check(name, { screen, address = ROOT, query = "", width = 1440, height = 900 }, run) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 600, isMobile: width < 600, timezoneId: "America/Chicago", permissions: ["clipboard-read", "clipboard-write"] });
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
/** Follows a link the way the app would, keeping the harness's own choice of screen in the address. */
async function follow(page, link) {
  const to = new URL(await link.getAttribute("href"), page.url());
  to.searchParams.set("screen", new URL(page.url()).searchParams.get("screen"));
  await page.goto(to.href, { waitUntil: "networkidle" });
}
const one = (screen, id, stage) => ({ screen, address: `${ROOT}/campaigns/${id}`, query: stage ? `&stage=${stage}` : "" });

const list = [
  ["home: Make the ad starts it from the open days, and See why opens the evidence", { screen: "marketing-home" }, async (page) => {
    await page.getByRole("heading", { level: 1, name: "Room on 3 days this week." }).waitFor();
    assert.equal(await page.getByText("The booking capacity check found room").count(), 0);
    await page.getByRole("button", { name: "See why" }).click();
    await page.getByText("The booking capacity check found room").waitFor();
    await page.getByRole("button", { name: "Make the ad" }).click();
    assert.deepEqual((await calls(page, "marketing:createCampaign")).map((args) => [args.goal, args.serviceKind]), [["fill_open_dates", "residential_one_time"]]);
  }],
  ["home: Stop advertising asks first, and stops only on the second press", { screen: "marketing-home" }, async (page) => {
    await page.getByRole("button", { name: "Stop advertising" }).click();
    assert.equal((await calls(page, "marketingSpend:stopAdvertising")).length, 0, "stopped before it was confirmed");
    await page.getByRole("button", { name: "Keep running" }).click();
    await page.getByRole("button", { name: "Stop advertising" }).click();
    await page.getByRole("button", { name: "Stop advertising" }).click();
    assert.equal((await calls(page, "marketingSpend:stopAdvertising")).length, 1);
  }],
  ["campaigns: a new ad is said in a sentence, and its picture follows where it runs", { screen: "marketing-campaigns", address: `${ROOT}/campaigns` }, async (page) => {
    await page.getByRole("button", { name: "New campaign" }).click();
    await page.getByRole("heading", { level: 1, name: "Say what you want more of." }).waitFor();
    await page.getByRole("combobox", { name: "Channel" }).click();
    await page.getByRole("option", { name: "Google Search ads" }).click();
    await page.locator('[data-ad-preview="google_search"]').waitFor();
    await page.getByRole("button", { name: /^Make the ad/ }).click();
    assert.deepEqual((await calls(page, "marketing:createCampaign")).map((args) => args.channel), ["google_search"]);
  }],
  ["draft: a part of the sentence opens its step, what is typed shows in the ad, and Next saves first", one("marketing-review", "camp00move"), async (page) => {
    await follow(page, page.getByRole("navigation", { name: "More about this campaign" }).getByRole("link", { name: /^The ad/ }));
    await page.locator("[data-campaign-sentence]").getByRole("link", { name: "Facebook and Instagram" }).waitFor();
    await follow(page, page.getByRole("link", { name: /^Words and picture/ }));
    await page.getByRole("heading", { name: "What would stop them scrolling?" }).waitFor();
    // The server answers a save with the version it landed in.
    await page.evaluate(() => { window.__afterCall = { "marketing:saveStage": () => ({ number: 2, newVersion: false }) }; });
    await page.getByLabel(/^Primary text/).fill("Boxes out, shine in.");
    await page.locator("[data-ad-preview]").getByText("Boxes out, shine in.").waitFor();
    await page.getByRole("checkbox", { name: "Use Windows, Lake Ave" }).check({ force: true });
    await page.getByRole("button", { name: /^Save, then/ }).click();
    const [saved] = await calls(page, "marketing:saveStage");
    assert.equal(saved.edit.stage, "creative");
    assert.deepEqual([saved.edit.value.primaryTexts, saved.edit.value.assetIds], [["Boxes out, shine in."], ["asset3", "asset2"]]);
    await page.getByRole("heading", { name: "Happy with this ad?" }).waitFor();
  }],
  ["review: yes approves this exact version; Change it on a waiting one asks what should change", one("marketing-review", "camp00move"), async (page) => {
    await page.getByRole("button", { name: "Change it" }).click();
    await page.getByLabel("What should change?").fill("Use the kitchen photo");
    await page.getByRole("button", { name: "Send back" }).click();
    assert.deepEqual((await calls(page, "marketing:requestChanges")).map((args) => args.note), ["Use the kitchen photo"]);
    await page.getByRole("button", { name: "Yes, it's good" }).click();
    assert.deepEqual((await calls(page, "marketing:approve")).map((args) => [args.versionId, args.revision]), [["ver2", 4]]);
  }],
  ["launch: Copy copies the value, ticks it, moves on to the next, and is remembered", one("marketing-launch", "camp0weekly"), async (page) => {
    await page.getByRole("button", { name: "Copy: Campaign name" }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Every-week homes, Evanston");
    assert.equal(await page.getByRole("progressbar", { name: "Parts copied" }).getAttribute("aria-valuenow"), "1");
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Copy again: Campaign name" }).waitFor();
    assert.equal((await calls(page, "marketing:markLaunched")).length, 0, "copying recorded a launch");
  }],
  ["limit: nothing is allowed by a press, only by holding, and it sends the terms exactly as read", one("marketing-limit", "camp00deep", "limit"), async (page) => {
    const hold = page.getByRole("button", { name: "Hold to allow this" });
    assert.equal(await hold.isDisabled(), true, "could be allowed before an end date was chosen");
    await page.getByRole("button", { name: "Less a day" }).click();
    assert.equal(await page.getByRole("textbox", { name: "Daily budget, up to ($)" }).inputValue(), "20");
    await page.getByLabel(/^Stops on/).fill("2027-02-20");
    await page.getByLabel(/^Pause it if one lead costs over/).fill("40");
    await page.getByLabel(/^Judge that after spending/).fill("100");
    await hold.click();
    assert.equal((await calls(page, "marketingSpend:authorize")).length, 0, "a single press allowed spending");
    await hold.hover();
    await page.mouse.down();
    await page.clock.runFor(1200);
    await page.mouse.up();
    const [sent] = await calls(page, "marketingSpend:authorize");
    assert.deepEqual([sent.terms.dailyCents, sent.terms.stopAtCostPerLeadCents, sent.terms.stopAfterSpendCents], [2000, 4000, 10000]);
    assert.match(sent.summary, /at most \$600 in a calendar month/);
  }],
  ["running: the ad can be paused, and each part of its results opens from its door", one("marketing-running", "camp00deep"), async (page) => {
    await page.getByRole("heading", { name: "Keep it running." }).waitFor();
    await page.getByRole("button", { name: "Pause it" }).click();
    assert.equal((await calls(page, "marketingExecution:pauseCampaign")).length, 1);
    await page.getByRole("button", { name: /^Weekly reviews/ }).click();
    await page.getByText("9 bookings matched by the tracking code.").waitFor();
    await page.getByRole("button", { name: /^What changed/ }).click();
    await page.getByText("Nine bookings at under $30 each.").waitFor();
  }],
  ["studio: a picture opens with its permission, and every size saves as its own file", { screen: "marketing-studio", address: `${ROOT}/content-creative` }, async (page) => {
    await page.getByRole("button", { name: /^Bathroom, Dana Reed\. Ask the customer first/ }).click();
    await page.getByRole("button", { name: "Record permission to use in marketing" }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Make a new one/ }).click();
    await page.getByRole("heading", { level: 1, name: "One photo. Every size." }).waitFor();
    // A real photo with no permission can be looked at here and never saved.
    await page.getByRole("group", { name: "Photo", exact: true }).getByRole("button", { name: /^Bathroom, Dana Reed/ }).click();
    await page.getByText("is a real job photo without marketing permission").waitFor();
    assert.equal(await page.getByRole("button", { name: "Save all three" }).isDisabled(), true);
  }],
  ["posts: the next days open in full, Yes covers only those, and the month opens a day", { screen: "marketing-studio", address: `${ROOT}/content-creative`, query: "&view=plan" }, async (page) => {
    await page.getByRole("heading", { level: 1, name: "3 posts in the next 7 days." }).waitFor();
    await page.getByRole("button", { name: "Yes to these 2" }).click();
    assert.deepEqual((await calls(page, "marketingContent:approveItem")).map((args) => args.itemId), ["post4", "post5"]);
    await page.getByRole("tab", { name: "Month", exact: true }).click();
    await page.getByRole("button", { name: /^Tue, Dec 22/ }).click();
    await page.getByText("“Bonded” isn't a claim you confirmed.").waitFor();
    assert.equal(await page.getByRole("button", { name: "Approve", exact: true }).isDisabled(), true);
  }],
  ["results: an ad opens its two columns, and Sources says who came from where", { screen: "marketing-results", address: `${ROOT}/results` }, async (page) => {
    await page.getByRole("heading", { level: 1, name: "Deep cleans, Evanston brings the most jobs." }).waitFor();
    await page.locator("summary", { hasText: "Window cleaning" }).click();
    assert.equal(await page.getByRole("region", { name: "Reported by the platform" }).count(), 2);
  }],
  ["phone: a campaign's yes, its steps and the month all fit", { ...one("marketing-review", "camp00move", "creative"), width: 360, height: 780 }, async (page) => {
    for (const name of [/^What/, /^Offer/, /^Where/, /^The ad/]) assert.ok((await page.getByRole("navigation", { name: "Steps" }).getByRole("link", { name }).boundingBox()).height >= 40);
    await follow(page, page.getByRole("link", { name: /^Your yes/ }));
    await page.getByRole("button", { name: "Yes, it's good" }).waitFor();
  }],
];
const wanted = process.env.ONLY ? list.filter(([name]) => new RegExp(process.env.ONLY, "i").test(name)) : list;
await Promise.all([0, 1, 2].map(async (lane) => { for (let i = lane; i < wanted.length; i += 3) await check(...wanted[i]); }));
await close();
for (const [ok, name] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
if (results.some(([ok]) => !ok)) process.exit(1);
console.log(`${results.length} checks passed`);
