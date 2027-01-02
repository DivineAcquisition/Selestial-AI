/**
 * Services, pressed in a real browser: `node tests/visual/services.mjs [presses|scans] [name]` (docs/services/01-verification.md).
 * Each press sends exactly what the page says it does, a yes takes a held press, what is typed is saved once and never over
 * someone else's, and every page and window passes an accessibility scan in both themes. The records are a test backend's own
 * answers, and every change is only written to window.__calls: no company, customer or provider is reached.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { base, browser, close, root } from "./app-server.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const records = JSON.parse(readFileSync(path.join(root, "tests/fixtures/serviceScreens.json"), "utf8"));
const id = records.ids;
const std = records.moments.waiting.each.std["services:service"];
const NOW = std.waiting.submittedAt + 3_600_000;
const results = [];

async function check(name, { address, width = 1440, height = 900, dark = false }, run) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 600, isMobile: width < 600, timezoneId: "America/Chicago" });
  await context.clock.install({ time: NOW });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    const to = new URL(`${base}/app/services${address}`);
    to.searchParams.set("screen", "services");
    if (dark) to.searchParams.set("theme", "dark");
    await page.goto(to.href, { waitUntil: "load" });
    await run(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth > 1), false, "wider than the screen");
    assert.deepEqual(errors, [], "the page reported errors");
    results.push([true, name]);
  } catch (error) {
    results.push([false, `${name}\n     ${String(error?.message ?? error).split("\n").slice(0, 12).join("\n     ")}`]);
  }
  await context.close();
}
const calls = (page, name) => page.evaluate((wanted) => (window.__calls ?? []).filter((call) => call.name === wanted).map((call) => call.args), name);
const made = async (page, name, count = 1) => {
  await page.waitForFunction(([wanted, least]) => (window.__calls ?? []).filter((call) => call.name === wanted).length >= least, [name, count]);
  const all = await calls(page, name);
  assert.equal(all.length, count, `${name} was called ${all.length} times`);
  return all.at(-1);
};
const button = (at, name) => at.getByRole("button", { name, exact: typeof name === "string" }).first();
const link = (at, name) => at.getByRole("link", { name, exact: typeof name === "string" }).first();
const heading = (page, name) => page.getByRole("heading", { level: 1, name }).waitFor();
/** What a list finds today, said under its fixed name. */
const says = (page, words) => page.locator("[data-page-says]").filter({ hasText: words }).waitFor();
const dialog = (page) => page.getByRole("dialog");
const at = (page, wanted) => page.waitForURL((url) => `${url.pathname}${url.search}`.includes(wanted));
/** What was saved last, once typing has stopped. A slow machine can pause long enough for a save between two presses, as a person can, so the last one counts. */
const saved = async (page, least = 1) => {
  await page.clock.runFor(1000);
  await page.waitForFunction((count) => (window.__calls ?? []).filter((call) => call.name === "services:saveDraft").length >= count, least);
  await page.clock.runFor(1000);
  return (await calls(page, "services:saveDraft")).at(-1);
};
const hold = async (page, where, name) => {
  const press = button(where, name);
  await press.scrollIntoViewIfNeeded();
  const box = await press.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.clock.runFor(1200);
  await page.mouse.up();
};
const menu = async (page, name) => {
  await button(page, name).click();
  await page.getByRole("menuitem").first().waitFor();
  return page.getByRole("menuitem").allInnerTexts();
};
const choose = async (page, name) => page.getByRole("menuitem", { name }).click();
const one = (name, query = "") => `/${id[name]}${query}`;
const part = (name, more = "&at=changing") => one("std", `?part=${name}${more}`);

const PRESSES = [
  // ── The front page ──
  ["front: only a held press publishes, for exactly the change shown", { address: "" }, async (page) => {
    await says(page, "One price needs your yes.");
    await button(page, "Hold to publish").click();
    assert.equal((await calls(page, "services:approve")).length, 0, "a click published it");
    await hold(page, page, "Hold to publish");
    const sent = await made(page, "services:approve");
    assert.deepEqual([sent.changeId, sent.hash, sent.publish], [std.waiting.id, std.waiting.hash, true]);
    await says(page, "Window cleaning isn’t finished.");
  }],
  ["front: several are gone through one by one", { address: "?at=several" }, async (page) => {
    const seen = [];
    for (let i = 1; i <= 3; i += 1) {
      await page.getByText(`${i} of 3`, { exact: true }).waitFor();
      seen.push(await page.getByRole("main").getByRole("heading", { level: 2 }).first().innerText());
      await button(page, "Next one").click();
    }
    assert.deepEqual([...seen].sort(), ["Deep clean", "Standard clean", "Turnover clean"]);
  }],
  ["front: a kind narrows the cards", { address: "?at=clear" }, async (page) => {
    await page.getByRole("tab", { name: /Rentals/ }).click();
    const cards = await page.getByRole("main").getByRole("listitem").allInnerTexts();
    assert.deepEqual(cards.map((text) => text.split("\n").filter(Boolean)[1]).slice(0, 2), ["Linen service", "Turnover clean"]);
  }],
  ["front: the rest is in the menu, by who is looking", { address: "" }, async (page) => {
    assert.deepEqual(await menu(page, "More for Services"), ["Bring in my prices", "Publish several", "Try a job", "Market prices", "Your costs", "Every change", "Not offered any more (1)"]);
    await choose(page, /Not offered/);
    await heading(page, "1 you stopped offering.");
    await link(page, /Gutter cleaning/).click();
    await heading(page, "You stopped offering it.");
  }],
  ["front: a Manager can't publish or see costs in the menu, and takes a price back", { address: "?role=manager" }, async (page) => {
    assert.deepEqual(await menu(page, "More for Services"), ["Bring in my prices", "Send several", "Try a job", "Market prices", "Every change", "Not offered any more (1)"]);
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("button", { name: /Hold to/ }).count(), 0);
    await button(page, "Take it back").click();
    assert.equal((await made(page, "services:withdraw")).changeId, std.waiting.id);
  }],
  ["front: an unfinished one opens on what it needs, and what is asked opens Chat unsent", { address: "" }, async (page) => {
    await link(page, /Window cleaning/).click();
    await heading(page, "Window cleaning needs 3 things.");
    await page.goBack();
    await button(page, "What do others charge near us?").click();
    await at(page, "/app/chat");
    assert.equal(await page.evaluate(() => (window.__calls ?? []).filter((call) => call.name === "chat:send").length), 0);
  }],
  ["front, first visit: writing them is one press", { address: "?at=first" }, async (page) => {
    await button(page, "Write them for me").click();
    assert.equal((await made(page, "configure:regenerate")).kind, "services");
  }],

  // ── One service ──
  ["service: a yes is held, and the page turns to calm", { address: one("std") }, async (page) => {
    await heading(page, "$190 becomes $202?");
    await hold(page, page, "Hold to publish");
    assert.equal((await made(page, "services:approve")).hash, std.waiting.hash);
    await heading(page, "How a standard clean runs.");
  }],
  ["service: sending it back needs words, and keeps them", { address: one("std") }, async (page) => {
    await link(page, "Send it back").click();
    const window = dialog(page);
    await window.getByText("Send it back to Dana").waitFor();
    assert.equal(await button(window, "Send it back").isDisabled(), true);
    await window.getByLabel("What should change?").fill("Raise only the bigger homes.");
    await button(window, "Send it back").click();
    const sent = await made(page, "services:returnChange");
    assert.deepEqual([sent.changeId, sent.reason], [std.waiting.id, "Raise only the bigger homes."]);
    await window.waitFor({ state: "hidden" });
  }],
  ["service: every step opens its own page, and Back returns", { address: one("std") }, async (page) => {
    const steps = await page.getByRole("list", { name: "How it runs" }).getByRole("link").evaluateAll((links) => links.map((one) => new URL(one.href).search));
    assert.deepEqual(steps, ["?part=booking", "?part=price", "?part=team", "?part=included", "?part=costs"]);
    await link(page, /They clean/).click();
    await heading(page, "6 tasks on every visit.");
    await page.goBack();
    await heading(page, "$190 becomes $202?");
  }],
  ["service: when an agent isn't sure, its fix is one press and keeping it is looked at first", { address: one("std", "?concern=1") }, async (page) => {
    await heading(page, "Dispatch says it takes too long.");
    assert.equal(await page.getByRole("button", { name: /Hold to/ }).count(), 0);
    await button(page, "Send 2").click();
    const sent = await made(page, "services:applySuggestion");
    assert.deepEqual([sent.field, sent.value], ["team.crewSize", 2]);
    await link(page, "Check it").waitFor();
  }],
  ["service: the menu holds the rest", { address: one("std", "?at=changing") }, async (page) => {
    assert.deepEqual(await menu(page, "More for Standard clean"), ["What customers see", "Name and words", "Try a job", "Market prices", "Every version", "Throw the changes away", "Stop offering it"]);
    await choose(page, "Throw the changes away");
    await button(page.getByRole("alertdialog"), "Throw it away").click();
    assert.equal((await made(page, "services:discardDraft")).serviceId, id.std);
    await heading(page, "How a standard clean runs.");
  }],
  ["service: stopping it says what it touches, needs a reason, and is one press for the Owner", { address: one("std", "?at=clear&open=stop") }, async (page) => {
    const window = dialog(page);
    await window.getByText("2 booking forms drop it").waitFor();
    assert.equal(await button(window, "Stop offering it").isDisabled(), true);
    await window.getByLabel("Why?").fill("We only do deep cleans now");
    await button(window, "Stop offering it").click();
    assert.equal((await made(page, "services:requestArchive")).reason, "We only do deep cleans now");
    assert.equal((await made(page, "services:approve")).publish, true);
    await heading(page, "You stopped offering it.");
  }],
  ["service: bringing it back asks for the same", { address: one("gutter") }, async (page) => {
    await link(page, "Bring it back").click();
    await dialog(page).getByLabel("Why?").fill("Clients keep asking");
    await button(dialog(page), "Bring it back").click();
    assert.equal((await made(page, "services:requestArchive")).restore, true);
    await made(page, "services:approve");
  }],
  ["service: a live one isn't changed until Change it is pressed, and nothing typed is lost between pages", { address: one("deep", "?part=price") }, async (page) => {
    const first = page.getByLabel("2 bed, 1 bath", { exact: true });
    assert.equal(await first.isDisabled(), true);
    await button(page, "Change it").click();
    await made(page, "services:editLive");
    await page.waitForFunction(() => document.activeElement?.closest("[data-service-part]"));
    await first.fill("275");
    await page.getByRole("navigation", { name: "Pages of this service" }).getByRole("link", { name: "Included" }).click();
    await button(page, /A photo of Beds made/).click();
    const sent = await saved(page);
    assert.equal(sent.spec.pricing.baseCents, 27500);
    assert.equal(sent.spec.included.find((item) => item.label === "Beds made").requiresPhoto, true);
    assert.equal((await calls(page, "services:saveDraft"))[0].expectedRevision, 1);
  }],
  ["service: what is typed is kept when the page is left at once", { address: part("price") }, async (page) => {
    await page.getByLabel("Each extra bedroom", { exact: true }).fill("30");
    await link(page, "Back to Standard clean").click();
    await link(page, "All services").click();
    assert.equal((await made(page, "services:saveDraft")).spec.pricing.perBedroomCents, 3000);
  }],
  ["service: a slow save is never taken for someone else's", { address: part("price") }, async (page) => {
    await page.evaluate(() => { window.__holdNext = "services:saveDraft"; });
    await page.getByLabel("Each extra bedroom", { exact: true }).fill("30");
    await saved(page);
    await page.getByLabel("Each extra bathroom", { exact: true }).fill("35");
    await page.clock.runFor(2000);
    assert.equal((await calls(page, "services:saveDraft")).length, 1, "a second save went before the first came back");
    await page.evaluate(() => window.__release());
    const second = await made(page, "services:saveDraft", 2);
    assert.deepEqual([second.expectedRevision, second.spec.pricing.perBedroomCents, second.spec.pricing.perBathroomCents], [3, 3000, 3500]);
    await page.getByText("Saved", { exact: true }).locator("visible=true").waitFor();
    assert.equal(await dialog(page).count(), 0);
  }],
  ["service: a save that fails says so and can be tried again", { address: part("price") }, async (page) => {
    await page.evaluate(() => { window.__failNext = "services:saveDraft"; });
    await page.getByLabel("Each extra bedroom", { exact: true }).fill("30");
    await saved(page);
    await button(page, "Save again").click();
    assert.equal((await made(page, "services:saveDraft", 2)).spec.pricing.perBedroomCents, 3000);
  }],
  ["service: when someone saved first, both are kept until one is picked", { address: part("price", "&at=changing&clash=1") }, async (page) => {
    await page.getByLabel("Each extra bedroom", { exact: true }).fill("30");
    await saved(page);
    const window = dialog(page);
    await window.getByText("Dana saved first").waitFor();
    const text = (await window.innerText()).replace(/\s+/g, " ");
    assert.match(text, /Keep yours .*\$30.*Keep Dana’s .*\$28/);
    // It opened while someone was typing: the next key picks nothing.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    assert.equal((await calls(page, "services:saveDraft")).length, 1);
    await page.keyboard.press("Escape");
    await button(page, "Pick one").click();
    await button(window, /Keep yours/).click();
    const second = await made(page, "services:saveDraft", 2);
    assert.deepEqual([second.expectedRevision, second.spec.pricing.perBedroomCents], [3, 3000]);
  }],
  ["service: taking theirs shows theirs, and saves nothing", { address: part("price", "&at=changing&clash=1") }, async (page) => {
    await page.getByLabel("Each extra bedroom", { exact: true }).fill("30");
    await saved(page);
    await button(dialog(page), /Keep Dana’s/).click();
    assert.equal(await page.getByLabel("Each extra bedroom", { exact: true }).inputValue(), "28");
    await page.clock.runFor(2000);
    assert.equal((await calls(page, "services:saveDraft")).length, 1);
  }],
  ["service: a change that was sent is locked, and changing it takes it back", { address: part("price", "") }, async (page) => {
    assert.equal(await page.getByLabel("Each extra bedroom", { exact: true }).isDisabled(), true);
    await button(page, "Change it").click();
    await page.getByLabel("Each extra bedroom", { exact: true }).fill("30");
    await saved(page);
    await link(page, "Back to Standard clean").click();
    await heading(page, "2 changes so far.");
  }],

  // ── Its pages ──
  ["price: trying a home changes only the figure beside it", { address: part("price") }, async (page) => {
    const box = page.getByRole("region", { name: "Try a job" });
    await box.getByText("$202", { exact: true }).waitFor();
    await button(box, "More: Bedrooms").click();
    await box.getByText("$227", { exact: true }).waitFor();
    await box.getByText("4 bed, 2 bath").waitFor();
    await page.clock.runFor(1500);
    assert.equal((await calls(page, "services:saveDraft")).length, 0);
  }],
  ["price: another way starts fresh, and says so first", { address: part("price") }, async (page) => {
    await link(page, "Another way").click();
    const window = dialog(page);
    assert.equal(await window.getByRole("radio").count(), 10);
    // The keyboard starts on the way in use, and the arrows go through them.
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-checked") === "true");
    await page.keyboard.press("ArrowDown");
    assert.equal(await window.getByRole("radio", { name: /For each one/ }).getAttribute("aria-checked"), "true");
    await window.getByRole("radio", { name: /One set price/ }).click();
    await window.getByText("The amounts start fresh.", { exact: false }).waitFor();
    await button(window, "Use it").click();
    await heading(page, "One set price.");
    assert.equal((await saved(page)).spec.pricing.method, "fixed");
  }],
  ["price: a half-typed amount is never saved", { address: part("price") }, async (page) => {
    await page.getByLabel("Each extra bedroom", { exact: true }).fill("3x");
    await page.getByText("Write it like 120 or 120.50.").waitFor();
    await page.clock.runFor(1500);
    assert.equal((await calls(page, "services:saveDraft")).length, 0);
  }],
  ["when: switching one on opens it, and switching one off keeps its figures out of the price", { address: part("when") }, async (page) => {
    await page.getByRole("switch", { name: "Short notice" }).click();
    const window = dialog(page);
    await window.getByLabel("Short notice adds", { exact: true }).fill("25");
    await button(window, "Done").click();
    let sent = await saved(page);
    const before = (await calls(page, "services:saveDraft")).length;
    assert.deepEqual(sent.spec.modifiers.rush, { enabled: true, adjustment: { kind: "percent", value: 25 } });
    await window.waitFor({ state: "hidden" });
    await page.getByRole("switch", { name: "First clean" }).click();
    sent = await saved(page, before + 1);
    assert.equal(sent.spec.modifiers.firstClean.enabled, false);
  }],
  ["when: regular visits say what they would pay", { address: part("when") }, async (page) => {
    await button(page, /Regular visits/).click();
    const window = dialog(page);
    await window.getByText("3 bed, 2 bath pays $171.70").waitFor();
    await window.getByRole("switch", { name: /Twice a month|Two times/ }).or(window.getByRole("switch").nth(4)).first().click();
    assert.equal((await saved(page)).spec.modifiers.recurring.options.length, 4);
  }],
  ["included: a task is added to its room, a photo asked for, and one taken off", { address: part("included") }, async (page) => {
    await page.getByLabel("A new task").fill("Stove top");
    await page.getByLabel("Its room").fill("Kitchen");
    await page.keyboard.press("Enter");
    await button(page, "Remove Dusting").click();
    await button(page, "Remove Laundry").click();
    await page.getByLabel("Something you don’t include").fill("Garage");
    await page.keyboard.press("Enter");
    const { spec } = await saved(page);
    assert.deepEqual(spec.included.at(-1), { id: spec.included.at(-1).id, label: "Stove top", section: "Kitchen", requiresPhoto: false });
    assert.equal(spec.included.some((item) => item.label === "Dusting"), false);
    assert.deepEqual(spec.excluded, ["Inside the oven", "Outside windows", "Garage"]);
  }],
  ["extras: one joins only when it is added, and its price changes in its row", { address: part("extras") }, async (page) => {
    await button(page, "Add an extra").click();
    const window = dialog(page);
    await window.getByLabel("What is it?").fill("Pet hair");
    await window.getByLabel("Price", { exact: true }).fill("25");
    await window.getByLabel("Adds", { exact: true }).fill("20");
    await page.clock.runFor(1500);
    assert.equal((await calls(page, "services:saveDraft")).length, 0, "it was saved before it was added");
    await button(window, "Add it").click();
    await page.getByLabel("Price for Inside the oven").fill("40");
    const { spec } = await saved(page);
    assert.equal(spec.addOns.find((extra) => extra.label === "Inside the oven").priceCents, 4000);
    const added = spec.addOns.find((extra) => extra.label === "Pet hair");
    assert.deepEqual([added.priceCents, added.laborMinutes, added.per], [2500, 20, "visit"]);
  }],
  ["team: how many go, for how long, and what it takes", { address: part("team") }, async (page) => {
    await button(page, "More: Usually").click();
    await page.getByLabel("Longest a visit runs", { exact: true }).fill("5");
    await page.getByLabel("A skill they need").fill("Windows");
    await page.keyboard.press("Enter");
    const { spec } = await saved(page);
    assert.deepEqual([spec.team.crewSize, spec.team.maxVisitMinutes, spec.team.skills], [2, 300, ["windows"]]);
  }],
  ["booking: a question says when you look first", { address: part("booking") }, async (page) => {
    await button(page, "Add a question").click();
    const window = dialog(page);
    await window.getByLabel("What do you ask?").fill("How many pets?");
    await window.getByRole("tab", { name: "A number" }).click();
    await window.getByLabel("You look first at").fill("4");
    await button(window, "Done").click();
    const { spec } = await saved(page);
    const asked = spec.questions.at(-1);
    assert.deepEqual([asked.label, asked.kind, asked.walkthroughIf], ["How many pets?", "number", { atLeast: 4 }]);
    await page.getByText("A number, if they like. 4 or more means you look first").waitFor();
  }],
  ["own prices: a home's own price goes for a yes with its reason", { address: one("std", "?part=own") }, async (page) => {
    await button(page, "Give a home its own").click();
    const window = dialog(page);
    await button(window, "Next, check it").click();
    await window.getByText("Pick the home.").waitFor();
    await window.getByRole("combobox").first().click();
    await page.getByRole("option", { name: "Priya Shah" }).click();
    await window.getByRole("combobox").nth(1).click();
    await page.getByRole("option", { name: "Lake Cottage" }).click();
    await window.getByLabel("Its price", { exact: true }).fill("155");
    await window.getByLabel("Why?").fill("Two big glass doors");
    await button(window, "Next, check it").click();
    const sent = await made(page, "propertyPrices:propose");
    assert.deepEqual([sent.propertyId, sent.baseCents, sent.until, sent.reason], ["property_1", 15500, null, "Two big glass doors"]);
    await at(page, "/app/services/changes/");
  }],
  ["own prices: ending one asks why", { address: one("std", "?part=own") }, async (page) => {
    await button(page, /Maple House/).click();
    await button(dialog(page), "End it").click();
    await page.getByLabel("Why?").last().fill("They moved");
    await page.getByRole("dialog").last().getByRole("button", { name: "End it" }).last().click();
    assert.equal((await made(page, "propertyPrices:end")).reason, "They moved");
  }],
  ["costs: another job shows what that one leaves", { address: one("std", "?part=costs&at=clear") }, async (page) => {
    await page.getByRole("tab", { name: "4 bed, 3 bath" }).click();
    await heading(page, /^You keep \$\d+ of \$2(40|52)\.$/);
  }],
  ["history: going back starts a new version, and says so", { address: one("std", "?part=history&at=clear") }, async (page) => {
    await button(page, /version 2/).click();
    await button(page.getByRole("alertdialog"), "Go back to it").click();
    const sent = await made(page, "services:startRollback");
    assert.deepEqual([sent.version, sent.replaceDraft], [2, false]);
  }],
  ["finish: only what is missing, ticked off as it is done", { address: one("windows", "?part=finish") }, async (page) => {
    await heading(page, "Window cleaning needs 3 things.");
    await page.getByLabel("Each window", { exact: true }).fill("8");
    await page.getByRole("switch", { name: /We have it/ }).click();
    const sent = await saved(page);
    assert.equal(sent.spec.pricing.unitCents, 800);
    assert.equal(sent.spec.requirements[0].confirmed, true);
    await heading(page, "Window cleaning needs 1 thing.");
    await button(page, "Write it for me").click();
    const asked = await made(page, "chat:send");
    assert.deepEqual(asked.origin, { kind: "service_draft", serviceId: id.windows });
    assert.match(asked.text, /Don't change any price or amount, and don't submit or publish/);
    await dialog(page).getByText("Selestial", { exact: true }).waitFor();
  }],

  // ── Its windows ──
  ["check: publishing needs a reason, a held press, and sends the version on screen", { address: one("std", "?open=review&at=changing") }, async (page) => {
    const window = dialog(page);
    await hold(page, window, "Hold to publish");
    await window.getByText("Say why first. It is kept with the change.").waitFor();
    await window.getByLabel("Why?").fill("Pay went up in January");
    await window.getByRole("switch", { name: /Customers need to know/ }).click();
    await window.getByLabel("What to tell them").fill("New price from January");
    await hold(page, window, "Hold to publish");
    const sent = await made(page, "services:publishDraft");
    assert.deepEqual([sent.expectedRevision, sent.reason, sent.customerNotice, sent.effectiveAt], [2, "Pay went up in January", { required: true, note: "New price from January" }, undefined]);
    await heading(page, "How a standard clean runs.");
  }],
  ["check: a start date is set, not published now", { address: one("std", "?open=review&at=changing") }, async (page) => {
    const window = dialog(page);
    await window.getByLabel("Why?").fill("New year");
    await window.getByRole("switch", { name: /Start on a date/ }).click();
    await window.getByLabel("It starts on").fill("2027-01-04");
    await hold(page, window, "Hold to set the date");
    const sent = await made(page, "services:publishDraft");
    assert.equal(new Date(sent.effectiveAt).toLocaleDateString("en-US", { timeZone: "America/Chicago" }), "1/4/2027");
  }],
  ["check: a Manager sends it to the Owner", { address: one("std", "?open=review&at=changing&role=manager") }, async (page) => {
    const window = dialog(page);
    await window.getByText("Check it, then send it to Rae").waitFor();
    await window.getByLabel("Why?").fill("Pay went up");
    await button(window, "Send it to Rae").click();
    assert.equal((await made(page, "services:submit")).reason, "Pay went up");
    await heading(page, "Rae has your new price.");
  }],
  ["Selestial: a chip under a page waits in its box, and only sending sends it", { address: one("deep") }, async (page) => {
    await button(page, "Raise the price").click();
    const window = dialog(page);
    assert.equal(await window.getByLabel("Tell Selestial").inputValue(), "Raise the price");
    assert.equal((await calls(page, "chat:send")).length, 0);
    await window.getByLabel("Tell Selestial").fill("Raise it by $10");
    await page.keyboard.press("Enter");
    const sent = await made(page, "chat:send");
    // A live service has no draft yet, so no revision is claimed.
    assert.deepEqual([sent.text, sent.origin.serviceId, sent.draftRevision], ["Raise it by $10", id.deep, undefined]);
  }],
  ["Selestial: what it changed can be undone", { address: one("std", "?open=assistant&at=changing&talked=1") }, async (page) => {
    await button(dialog(page), "Undo").click();
    assert.equal((await made(page, "services:undoEdit")).editId, "edit_1");
  }],
  ["words: its name changes everywhere at once", { address: part("included") }, async (page) => {
    await link(page, "Name and words").click();
    await dialog(page).getByLabel("Its name").fill("Everyday clean");
    await button(dialog(page), "Done").click();
    await page.getByText("Everyday clean", { exact: true }).waitFor();
    assert.equal((await saved(page)).spec.name, "Everyday clean");
  }],
  ["customers see what is live until the change is", { address: one("std", "?open=customers") }, async (page) => {
    const window = dialog(page);
    await window.getByText("$190", { exact: true }).waitFor();
    await window.getByRole("tab", { name: "With the changes" }).click();
    await window.getByText("$202", { exact: true }).waitFor();
    await window.getByRole("tab", { name: "The team" }).click();
    await window.getByText("Shoes off. Use the blue cloth on glass.").waitFor();
  }],

  // ── Adding, and the pages for all of them ──
  ["add: said in words, it is started and Selestial is told, once", { address: "/new" }, async (page) => {
    await page.getByLabel("What you want to sell").fill("Window cleaning, $8 a window");
    assert.equal(await page.getByLabel("Its name").inputValue(), "Window cleaning");
    await button(page, "Write it for me").click();
    const started = await made(page, "services:startDraft");
    assert.deepEqual([started.spec.name, started.category], ["Window cleaning", "specialty"]);
    assert.match((await made(page, "chat:send")).text, /use only amounts I give\.\n\nWindow cleaning, \$8 a window$/);
    await at(page, `${id.windows}?open=assistant`);
  }],
  ["add: a ready one opens on what it still needs", { address: "/new?mode=template" }, async (page) => {
    await button(page, /^Deep clean/).click();
    await button(dialog(page), "Use this one").click();
    assert.equal((await made(page, "services:startDraft")).templateId, "res-deep");
    await at(page, "part=finish");
  }],
  ["prices: a pasted list is sent as it is, and read as what it looks like", { address: "/new?mode=import" }, async (page) => {
    await page.getByLabel("Paste your list").fill("Name,Price\nDeep clean,$260");
    assert.equal(await page.getByRole("tab", { name: "A spreadsheet" }).getAttribute("aria-selected"), "true");
    await button(page, "Sort it for me").click();
    const sent = await made(page, "servicesImports:create");
    assert.deepEqual([sent.kind, sent.source], ["csv", "Name,Price\nDeep clean,$260"]);
    await at(page, "/imports/");
  }],
  ["prices: what it found becomes drafts only for what is ticked", { address: `/imports/${id.importId}?at=import-ready` }, async (page) => {
    await page.getByRole("checkbox", { name: "Make Move-out clean a draft" }).click();
    await page.getByRole("checkbox", { name: "Add Inside the fridge" }).click();
    await button(page, "Make 2 drafts").click();
    const sent = await made(page, "servicesImports:acceptArranged");
    assert.deepEqual([sent.services.map((row) => row.name), sent.extras], [["Standard clean", "Deep clean"], ["x1"]]);
  }],
  ["several: a held press says yes to each on its own, and leaves out what isn't ticked", { address: "/review?at=several" }, async (page) => {
    await hold(page, page, "Hold to publish 2");
    await made(page, "services:approve", 2);
    await page.getByText("Live now").nth(1).waitFor();
    await heading(page, "1 is ready to publish.");
  }],
  ["try a job: a service and its size are changed, and nothing is saved", { address: "/studio" }, async (page) => {
    await page.getByRole("region", { name: "Every 7 days" }).getByText("$161.50", { exact: true }).waitFor();
    await button(page.getByRole("region", { name: "One time" }), "Change").click();
    await button(page.getByRole("region", { name: "One time" }), "More: Bedrooms").click();
    await page.getByRole("region", { name: "One time" }).getByText("$215", { exact: true }).first().waitFor();
    await button(page, "As usual and longer").click();
    await page.getByRole("heading", { level: 2, name: "Takes 30% longer" }).waitFor();
    assert.equal(await page.evaluate(() => (window.__calls ?? []).length), 0);
  }],
  ["market prices: a price you know is added with its kind, and changes nothing else", { address: `/research/${id.briefId}` }, async (page) => {
    await button(page, "Add a price you know").click();
    const window = dialog(page);
    await window.getByLabel("Who charges it?").fill("Corner Clean");
    await window.getByLabel("How much?").fill("150");
    await window.getByRole("tab", { name: "From" }).click();
    await button(window, "Add it").click();
    const { source } = await made(page, "servicesResearch:addSource");
    assert.deepEqual([source.title, source.priceCents, source.priceKind, source.comparable], ["Corner Clean", 15000, "advertised_starting", true]);
  }],
  ["market prices: keeping it with a service is a press, and no price changes", { address: `/research/${id.briefId}` }, async (page) => {
    await button(page, "Keep it there").click();
    assert.equal((await made(page, "servicesResearch:attachToDraft")).serviceId, id.std);
  }],
  ["costs, the first time: one question at a time, and not sure stays not known", { address: "/setup?costs=none" }, async (page) => {
    await page.getByLabel("What do you pay a cleaner?").fill("20");
    await page.keyboard.press("Enter");
    await page.getByLabel("Taxes and insurance on top?").fill("10");
    await button(page, "Next").click();
    await page.getByLabel("Supplies for one visit?").waitFor();
    await button(page, "I’m not sure").click();
    await page.getByLabel("Travel for one visit?").fill("8");
    await button(page, "Next").click();
    await page.getByLabel("What does a card payment cost you?").fill("3");
    await button(page, "Next").click();
    await page.getByLabel("How much do you want to keep?").fill("35");
    await button(page, "Next").click();
    await heading(page, "That’s all of them.");
    assert.equal((await calls(page, "services:saveProfile")).length, 0);
    await button(page, "Finish").click();
    const sent = await made(page, "services:saveProfile");
    assert.deepEqual(sent.costs.pay, { model: "hourly", hourlyCents: 2000, burdenPercent: 10 });
    assert.deepEqual([sent.costs.suppliesPerVisitCents, sent.costs.travelPerVisitCents, sent.costs.floorMarginPercent, sent.completeSetup], [null, 800, 35, true]);
  }],
  ["costs, after that: each is saved as it is typed, once", { address: "/setup" }, async (page) => {
    await page.getByLabel("Supplies", { exact: true }).fill("11");
    await page.getByLabel("Travel", { exact: true }).fill("9");
    await page.clock.runFor(1000);
    const sent = await made(page, "services:saveProfile");
    assert.deepEqual([sent.costs.suppliesPerVisitCents, sent.costs.travelPerVisitCents, sent.expectedRevision], [1100, 900, 1]);
    await page.getByLabel("Supplies", { exact: true }).fill("12");
    await page.clock.runFor(1000);
    assert.equal((await made(page, "services:saveProfile", 2)).expectedRevision, 2);
  }],
  ["one change: a yes, a yes for later and sending it back are three different things", { address: `/changes/${std.waiting.id}` }, async (page) => {
    await heading(page, "$190 becomes $202?");
    await page.getByLabel("A note, if you like").fill("Good");
    await button(page, "Say yes, publish later").click();
    const later = await made(page, "services:approve");
    assert.deepEqual([later.publish, later.note, later.hash], [false, "Good", std.waiting.hash]);
    await button(page, "Send it back").click();
    await dialog(page).getByLabel("What should change?").fill("Not yet");
    await button(dialog(page), "Send it back").click();
    assert.equal((await made(page, "services:returnChange")).reason, "Not yet");
  }],
  ["older links open the page that does it now", { address: one("std", "?at=changing#price") }, async (page) => {
    await heading(page, "By bedrooms and bathrooms.");
    await page.evaluate((to) => window.history.pushState(null, "", to), `/app/services/${id.std}?panel=review`);
    await dialog(page).getByText("Check it, then publish").waitFor();
    await page.evaluate((to) => window.history.pushState(null, "", to), `/app/services/${id.std}?finish=1`);
    await at(page, "part=finish");
  }],
  ["on a phone: the box that needs you comes before the steps, and a step opens its page", { address: one("std"), width: 390, height: 844 }, async (page) => {
    const box = await button(page, "Hold to publish").boundingBox();
    const step = await link(page, /They book/).boundingBox();
    assert.ok(box.y < step.y);
    await link(page, /They pay/).tap();
    await heading(page, "By bedrooms and bathrooms.");
  }],
];

const SCANS = [
  ["front", ""], ["front, several", "?at=several"], ["front, clear", "?at=clear"], ["front, writing", "?at=writing"], ["front, first visit", "?at=first"], ["front, manager", "?role=manager"], ["front, office", "?role=office"], ["not offered", "?view=stopped"],
  ["service", one("std")], ["service, changing", one("std", "?at=changing")], ["service, not sure", one("std", "?concern=1")], ["service, new", one("windows")], ["service, manager", one("std", "?role=manager")], ["service, office staff", one("std", "?role=office")], ["service, stopped", one("gutter")], ["service, an office", one("office")],
  ...["price", "when", "included", "extras", "team", "booking"].map((name) => [name, part(name)]), ["price, waiting", part("price", "")], ["price, a rate", one("office", "?part=price")], ["guests", one("turnover", "?part=guests")], ["own", one("std", "?part=own")], ["costs", one("std", "?part=costs")], ["history", one("std", "?part=history")], ["finish", one("windows", "?part=finish")],
  ["add", "/new"], ["ready ones", "/new?mode=template"], ["empty", "/new?mode=blank"], ["bring in", "/new?mode=import"], ["sorting", `/imports/${id.importId}?at=import-working`], ["found", `/imports/${id.importId}?at=import-ready`], ["several", "/review?at=several"], ["try a job", "/studio"], ["market", "/research"], ["market, one", `/research/${id.briefId}`], ["your costs", "/setup"], ["your costs, first", "/setup?costs=none"], ["changes", "/changes"], ["one change", `/changes/${std.waiting.id}`],
  ["window: check", one("std", "?open=review&at=changing"), "dialog"], ["window: Selestial", one("deep", "?open=assistant"), "dialog"], ["window: method", part("price", "&open=method&at=changing"), "dialog"], ["window: send back", one("std", "?open=back"), "dialog"], ["window: stop", one("std", "?open=stop&at=clear"), "dialog"], ["window: words", part("included", "&open=words&at=changing"), "dialog"], ["window: customers", one("std", "?open=customers"), "dialog"], ["window: own price", one("std", "?part=own&open=own"), "dialog"],
];
const scan = (name, address, dark, width, where = "main") => [`scan ${dark ? "dark, phone" : "light, computer"}: ${name}`, { address, dark, width }, async (page) => {
  await (where === "dialog" ? dialog(page) : page.getByRole("heading", { level: 1 })).first().waitFor();
  await page.clock.runFor(800);
  await page.waitForTimeout(250);
  await page.addScriptTag({ content: axe });
  const found = await page.evaluate((root) => window.axe.run(root, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }).then((result) => result.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} ${n.any?.[0]?.message ?? ""}`).join(" | ")}`)), where === "dialog" ? "[role=dialog]" : "main");
  assert.deepEqual(found, []);
}];

// A third word runs only the checks whose name holds it.
const want = process.argv[2];
const all = [...(want === "scans" ? [] : PRESSES), ...(want === "presses" ? [] : SCANS.flatMap(([name, address, where]) => [scan(name, address, false, 1440, where), scan(name, address, true, 390, where)]))];
const queue = process.argv[3] ? all.filter(([name]) => name.includes(process.argv[3])) : all;
await Promise.all(Array.from({ length: 5 }, async () => { for (let next = queue.shift(); next; next = queue.shift()) await check(...next); }));
await close();
for (const [ok, words] of results.sort((a, b) => a[0] - b[0])) console.log(`${ok ? "  ok" : "FAIL"} ${words}`);
const failed = results.filter(([ok]) => !ok).length;
console.log(`${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
