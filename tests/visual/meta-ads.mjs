/**
 * Setting up Meta in a real browser: `node tests/visual/meta-ads.mjs [screenshot-dir]` (docs/marketing/04-meta-ads.md). Every record
 * is made up (./meta-fixture.ts) and every change is only written to window.__calls: Meta is never reached.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";

import { base, browser, close } from "./app-server.mjs";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const NOW = Date.UTC(2026, 11, 14, 15, 0);
const ADDRESS = "/app/agents/marketing/results";
const results = [];

async function check(name, { scene, query, phone = false }, run) {
  const context = await browser.newContext({ viewport: phone ? { width: 360, height: 780 } : { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, hasTouch: phone, isMobile: phone, timezoneId: "America/New_York", permissions: ["clipboard-read", "clipboard-write"] });
  await context.clock.install({ time: NOW });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    await page.goto(`${base}${ADDRESS}?screen=marketing-meta-${scene}&${query}`, { waitUntil: "networkidle" });
    await run(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth > 1), false, "wider than the screen");
    if (phone) assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("main button, main a[data-slot=button], #root button")].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 24; }).map((b) => b.textContent?.trim().slice(0, 40))), [], "a button too small to press");
    assert.deepEqual(errors, [], "the page reported errors");
    results.push([true, name]);
  } catch (error) {
    results.push([false, `${name}\n     ${String(error?.message ?? error).split("\n").slice(0, 14).join("\n     ")}`]);
  }
  if (shots) await page.screenshot({ path: path.join(shots, `${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 60)}.png`), fullPage: true }).catch(() => undefined);
  await context.close();
}
const calls = (page, name) => page.evaluate((wanted) => (window.__calls ?? []).filter((call) => call.name === wanted).map((call) => call.args), name);
const heading = (page, name) => page.getByRole("heading", { name }).first().waitFor();
const CONNECT = "view=connections";

const list = [
  ["start: one next step, six capabilities apart, and connecting reads only", { scene: "new", query: CONNECT }, async (page) => {
    await heading(page, "Connect your ad account.");
    assert.equal(await page.getByRole("list", { name: "What Meta is connected for" }).getByRole("listitem").count(), 6);
    await page.locator("summary", { hasText: "What this lets Selestial do" }).first().click();
    await page.getByText("Asks Meta only for permission to read ads (ads_read).").waitFor();
    await page.getByRole("region", { name: "Set up Meta" }).getByRole("button", { name: "Connect an ad account" }).click();
    assert.equal((await calls(page, "marketingMeta:startConnect")).length, 1);
    assert.equal((await calls(page, "marketingMetaAccess:startConnect")).length, 0, "asked for more than reading");
  }],
  ["back from Meta: the Page is chosen by hand and one Meta won't allow says why", { scene: "new", query: `${CONNECT}&meta=confirm&pending=abc&capability=leads` }, async (page) => {
    await heading(page, "Which Page is your form on?");
    await page.getByText("You need the Ads task on this Page.").waitFor();
    assert.equal(await page.getByRole("radio", { name: /bakery/ }).isDisabled(), true);
    await page.getByRole("button", { name: "Connect this Page" }).click();
    assert.deepEqual((await calls(page, "marketingMetaAccess:confirmConnect")).map((a) => [a.token, a.assetId]), [["abc", "900000000007730"]]);
  }],
  ["back from Meta: two ad accounts and none is chosen for you", { scene: "new", query: `${CONNECT}&meta=confirm&pending=abc` }, async (page) => {
    await heading(page, "Which ad account is yours?");
    assert.equal(await page.getByRole("button", { name: "Connect, read only" }).isDisabled(), true);
    await page.getByRole("combobox", { name: "Ad account" }).click();
    await page.getByRole("option", { name: /Harborview Ads/ }).click();
    await page.getByRole("button", { name: "Connect, read only" }).click();
    assert.equal((await calls(page, "marketingMeta:confirmConnect"))[0].accountId, "900000000004821");
  }],
  ["declined at Meta: says so and keeps nothing", { scene: "new", query: `${CONNECT}&meta=no_permission&capability=leads` }, async (page) => {
    await page.getByText("Meta didn't grant every permission for form leads, so nothing was kept.").waitFor();
  }],
  ["map: a form's questions are matched, permission needs its box, and it is saved as chosen", { scene: "forms", query: "view=forms" }, async (page) => {
    await page.getByText("What each question means").waitFor();
    assert.equal(await page.getByRole("radio", { name: /Sales replies/ }).isDisabled(), true, "Sales could write first with no permission");
    await page.getByRole("button", { name: "Send its leads to Sales" }).isDisabled().then((off) => assert.equal(off, true, "saved without saying what people want"));
    await page.getByRole("combobox", { name: /People on this form want/ }).click();
    await page.getByRole("option", { name: "Home cleaning" }).click();
    await page.getByRole("checkbox", { name: "Texting" }).click();
    await page.getByRole("radio", { name: /Sales replies/ }).click();
    await page.getByRole("button", { name: "Send its leads to Sales" }).click();
    const [saved] = await calls(page, "marketingLeadDelivery:saveForm");
    assert.equal(saved.kind, "residential");
    assert.equal(saved.followUp, "sales");
    assert.deepEqual(saved.consents.map((c) => [c.checkboxKey, c.channel]), [["text_ok", "sms"]]);
    assert.match(saved.consents[0].wording, /^By ticking this box/);
  }],
  ["deliveries: the stuck one is first and can be tried again, a test made nobody", { scene: "working", query: "view=forms" }, async (page) => {
    await page.getByText("1 lead not in Sales").waitFor();
    await page.getByRole("button", { name: "Try again: lead ending 001001" }).click();
    assert.equal((await calls(page, "marketingLeadDelivery:retryDelivery")).length, 1);
    await page.getByText("Test, arrived").waitFor();
    assert.match(await page.getByRole("link", { name: "Lee Park" }).first().getAttribute("href"), /pipeline\?open=/);
  }],
  ["history: counted before anything comes in", { scene: "working", query: "view=forms" }, async (page) => {
    await page.locator("summary", { hasText: "Bring in earlier leads" }).click();
    await page.getByLabel("From", { exact: true }).fill("2026-12-01");
    await page.getByRole("button", { name: "Count them" }).click();
    assert.equal((await calls(page, "marketingLeadDelivery:previewHistory")).length, 1);
    assert.equal((await calls(page, "marketingLeadDelivery:bringHistory")).length, 0);
  }],
  ["campaigns: the others' spending is apart, and following changes nothing in Meta", { scene: "working", query: "view=campaigns-meta" }, async (page) => {
    await page.getByRole("link", { name: /Baltimore recurring homes/ }).waitFor();
    await page.getByRole("checkbox", { name: /Hiring cleaners/ }).click();
    await page.getByLabel("Campaign word already in its link").fill("hiring");
    await page.getByRole("button", { name: "Follow 1 campaign" }).click();
    assert.deepEqual((await calls(page, "marketingAdCampaigns:follow"))[0].campaigns, [{ externalId: "900000000000203", channel: "meta_to_booking", alias: "hiring" }]);
  }],
  ["one campaign: spend to money, every figure explained, the people behind it", { scene: "working", query: "view=campaigns-meta&campaign=camp00home" }, async (page) => {
    await page.getByText("3 new customers, $900 collected.").waitFor();
    const costs = page.getByRole("region", { name: "What it costs you" });
    for (const value of ["$15", "25%", "$60", "$100", "$3.00"]) await costs.getByText(value, { exact: true }).waitFor();
    assert.match(await page.getByRole("link", { name: "Dana Whitfield" }).getAttribute("href"), /pipeline\?open=/);
    await page.getByRole("button", { name: /^Copy: utm_source/ }).click();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /utm_id=\{\{campaign\.id\}\}/);
  }],
  ["feedback: agreed word for word, and off again in one press", { scene: "working", query: "view=feedback" }, async (page) => {
    await page.getByRole("button", { name: "Turn it off" }).click();
    assert.equal((await calls(page, "marketingConversions:setSending"))[0].on, false);
  }],
  ["access lost: the first thing said is to sign in again", { scene: "lost", query: CONNECT }, async (page) => {
    await heading(page, "Meta needs you to sign in again.");
    await page.getByRole("region", { name: "Set up Meta" }).getByRole("button", { name: "Reconnect" }).click();
    assert.equal((await calls(page, "marketingMetaAccess:startConnect"))[0].capability, "leads");
  }],
  ["disconnect: asks first and says what stays", { scene: "working", query: CONNECT }, async (page) => {
    await page.getByRole("button", { name: "More for Instant Form leads" }).click();
    await page.getByRole("menuitem", { name: "Disconnect" }).click();
    await page.getByText("New leads stop reaching Sales.").waitFor();
    assert.equal((await calls(page, "marketingMetaAccess:disconnect")).length, 0);
    await page.getByRole("button", { name: "Disconnect", exact: true }).click();
    assert.equal((await calls(page, "marketingMetaAccess:disconnect"))[0].capability, "leads");
  }],
  ["not offered here: files and hand entry stay, and nothing pretends", { scene: "off", query: CONNECT }, async (page) => {
    await heading(page, "Meta isn't ready here yet.");
    await page.getByText("Import leads from a Meta instant form").waitFor();
    assert.equal(await page.getByRole("button", { name: /^Connect/ }).count(), 0);
  }],
  ["keyboard: the next step and a capability's menu work without a mouse", { scene: "working", query: CONNECT }, async (page) => {
    await page.getByRole("button", { name: "More for Ad results" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Sign in again" }).waitFor();
    await page.keyboard.press("Escape");
    // The keyboard's place goes back to the menu's button once the menu has closed, a moment after the press.
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More for Ad results", null, { timeout: 6000 });
  }],
  ["paid: the Owner reads exactly what will be made, and only that is made, paused", { scene: "paid", query: "" }, async (page) => {
    await heading(page, "Let Selestial set it up.");
    await page.getByText("Made paused. Nothing runs or spends until you turn it on").waitFor();
    assert.equal(await page.getByRole("button", { name: "Turn it on" }).count(), 0, "could be turned on before it was made");
    const make = page.getByRole("button", { name: "Make it in Meta, paused" });
    assert.equal(await make.isDisabled(), true, "could be made without saying what the ad is about");
    await page.getByRole("checkbox", { name: /This ad sells cleaning/ }).click();
    await make.click();
    assert.equal((await calls(page, "marketingMetaAds:createPaused"))[0].key, "preview-key");
  }],
  ["phone: setup fits", { scene: "working", query: CONNECT, phone: true }, async (page) => {
    await heading(page, "Some leads need you.");
  }],
  ["phone: mapping a form fits", { scene: "forms", query: "view=forms", phone: true }, async (page) => {
    await page.getByRole("button", { name: "Send its leads to Sales" }).waitFor();
  }],
  ["phone: one campaign fits", { scene: "working", query: "view=campaigns-meta&campaign=camp00home", phone: true }, async (page) => {
    await page.getByText("3 new customers, $900 collected.").waitFor();
  }],
];
const wanted = process.env.ONLY ? list.filter(([name]) => new RegExp(process.env.ONLY, "i").test(name)) : list;
await Promise.all([0, 1, 2].map(async (lane) => { for (let i = lane; i < wanted.length; i += 3) await check(...wanted[i]); }));
await close();
for (const [ok, name] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
if (results.some(([ok]) => !ok)) process.exit(1);
console.log(`${results.length} checks passed`);
