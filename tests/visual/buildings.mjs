/**
 * Buildings and the bid, pressed in a real browser: `node tests/visual/buildings.mjs [presses|scans] [name]` (docs/commercial/04-pages.md).
 * Each press sends exactly what the page says it does, a yes takes a held press, nothing beside a change is lost when it is saved,
 * and every page passes an accessibility scan in both themes. The records are a test backend's own answers or made up, and every
 * change is only written to window.__calls: no company, client or provider is reached.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { base, browser, close, root } from "./app-server.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const read = (name) => JSON.parse(readFileSync(path.join(root, "tests/fixtures", name), "utf8"));
const records = read("buildingScreens.json");
const BID_NOW = read("prospectorScreens.json").recordedAt;
const view = records.at.yes.views[records.propertyId];
const who = Object.fromEntries(view.options.cleaners.map((row) => [row.name.split(" ")[0], row.id]));
const results = [];

async function check(name, { address, width = 1440, height = 900, dark = false, now }, run) {
  const moment = new URL(`http://x${address}`).searchParams.get("at");
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 600, isMobile: width < 600, timezoneId: "America/Chicago" });
  await context.clock.install({ time: now ?? (records.at[moment] ?? records.at.yes).now });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    await page.goto(`${base}${address}${dark ? "&theme=dark" : ""}`, { waitUntil: "load" });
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
const only = async (page, name) => {
  await page.waitForFunction((wanted) => (window.__calls ?? []).some((call) => call.name === wanted), name);
  const made = await calls(page, name);
  assert.equal(made.length, 1, `${name} was called ${made.length} times`);
  return made[0];
};
/** What a menu offers, once it is open. */
const menu = async (page, name) => {
  await button(page, name).click();
  await page.getByRole("menuitem").first().waitFor();
  return page.getByRole("menuitem").allInnerTexts();
};
const hold = async (page, name) => {
  const button = page.getByRole("button", { name }).first();
  await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.clock.runFor(1200);
  await page.mouse.up();
};
const FRONT = "/app/buildings?screen=buildings";
const ONE = "/app/clients/visual/properties/visual?screen=building";
const part = (name, more = "") => `${ONE}&part=${name}${more}`;
const SHIFT = part("shifts", `&shift=${records.jobId}`);
const BID = "/app/agents/sales/book/visual?screen=commercial-proposal";
const button = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" }).first();
const dialog = (page) => page.getByRole("dialog");
const heading = (page, name) => page.getByRole("heading", { level: 1, name }).waitFor();
/** What a list finds today, said under its fixed name. */
const says = (page, words) => page.locator("[data-page-says]").filter({ hasText: words }).waitFor();
const goes = (page, wanted, press) => Promise.all([page.waitForURL((at) => `${decodeURIComponent(at.pathname)}${at.search}`.includes(wanted)), press()]);
const place = (name) => `/properties/${records.places[name]}`;

const PRESSES = [
  // ── The front page ──
  ["front: the one that needs you is open beside the list, and a press opens another there", { address: FRONT }, async (page) => {
    await says(page, "Dispatch needs one yes.");
    const panel = page.getByRole("complementary", { name: "Building" });
    await panel.getByRole("heading", { name: "Northwind HQ" }).waitFor();
    await page.getByRole("list", { name: "Buildings" }).getByRole("link", { name: /Harbor Clinic/ }).click();
    await panel.getByRole("heading", { name: "Harbor Clinic" }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("open"), records.places["Harbor Clinic"]);
    await page.goBack();
    await panel.getByRole("heading", { name: "Northwind HQ" }).waitFor();
  }],
  ["front: only a held press says yes, and the page turns to waiting", { address: FRONT }, async (page) => {
    await button(page, "Hold to ask Mia").click();
    assert.equal((await calls(page, "approvals:decide")).length, 0, "a click said yes");
    await hold(page, "Hold to ask Mia");
    const sent = await only(page, "approvals:decide");
    assert.deepEqual([sent.approvalId, sent.decision], [view.shifts.find((row) => row.jobId === records.jobId).picks[0].approvalId, "approved"]);
    await page.getByText("Omar is next if Mia says no.").waitFor();
    assert.equal(await page.getByRole("button", { name: "Hold to ask Mia" }).count(), 0);
  }],
  ["front: a yes that came too late is said in words", { address: `${FRONT}&refuse=1` }, async (page) => {
    await hold(page, "Hold to ask Mia");
    await page.getByRole("status").getByText("Mia Kerr is no longer free then.").waitFor();
  }],
  ["front: several that need you are stepped through one by one, and the pills narrow the list", { address: `${FRONT}&at=several` }, async (page) => {
    await says(page, "3 need your yes.");
    const panel = page.getByRole("complementary", { name: "Building" });
    const seen = [];
    for (let i = 1; i <= 3; i += 1) {
      await panel.getByText(`${i} of 3`, { exact: true }).waitFor();
      seen.push(await panel.getByRole("heading", { level: 2 }).first().innerText());
      await button(panel, "Next one").click();
    }
    assert.deepEqual([...seen].sort(), ["First Mutual", "Northwind HQ", "Pulse Gym"]);
    await panel.getByText("1 of 3", { exact: true }).waitFor();
    await page.getByRole("tab", { name: /Needs you/ }).click();
    assert.equal(await page.getByRole("list", { name: "Buildings" }).getByRole("listitem").count(), 3);
  }],
  ["front: every door, the list, the week and the contracts are one press away", { address: FRONT }, async (page) => {
    const doors = await page.getByRole("navigation", { name: "About this building" }).getByRole("link").evaluateAll((links) => links.map((link) => new URL(link.href).search));
    assert.deepEqual(doors, ["shifts", "crew", "work", "access", "checks", "contract", "client", "details"].map((name) => `?part=${name}`));
    assert.deepEqual(await menu(page, "More for buildings"), ["Every building in one list", "The week, day by day", "Contracts", "Book a visit", "Add a building"]);
    await goes(page, "view=list", () => page.getByRole("menuitem", { name: "Every building in one list" }).click());
  }],
  ["front: what is asked opens Chat with the words waiting, and sends nothing", { address: FRONT }, async (page) => {
    await goes(page, "/app/chat", () => button(page, "Why Mia?").click());
    assert.equal((await page.evaluate(() => (window.__calls ?? []).length)), 0);
  }],
  ["front: my own words go to Chat too", { address: FRONT }, async (page) => {
    await page.getByRole("textbox", { name: "Ask or tell Dispatch" }).fill("Keep Lena on Mondays");
    await goes(page, "/app/chat", () => page.keyboard.press("Enter"));
  }],
  ["front on a phone: a press opens the building's own page", { address: FRONT, width: 390 }, async (page) => {
    const row = page.getByRole("link", { name: /Harbor Clinic/ });
    await row.waitFor();
    assert.equal(await page.getByRole("complementary", { name: "Building" }).count(), 0);
    await goes(page, place("Harbor Clinic"), () => row.tap());
  }],
  ["the list is searched by building, client or city, and says when nothing matches", { address: `${FRONT}&view=list` }, async (page) => {
    const rows = page.getByRole("list", { name: "Buildings" }).getByRole("listitem");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 5);
    await page.getByRole("searchbox", { name: "Find a building" }).fill("evanston");
    assert.equal(await rows.count(), 1);
    await page.getByRole("searchbox", { name: "Find a building" }).fill("nowhere");
    await page.getByText("No building matches “nowhere”.").waitFor();
    await goes(page, "view=week", () => page.getByRole("tab", { name: "Week" }).click());
  }],
  ["the week opens a shift from its day", { address: `${FRONT}&view=week` }, async (page) => {
    await goes(page, `shift=${records.jobId}`, () => page.getByRole("link", { name: /^Northwind HQ, Wed, Dec 16.*1 place open/ }).locator("visible=true").click());
  }],
  ["the week on a phone is a day at a time, from the first that needs someone", { address: `${FRONT}&view=week`, width: 390 }, async (page) => {
    assert.equal(await button(page, "Wednesday 16, needs someone").getAttribute("aria-pressed"), "true");
    await button(page, "Sunday 20, no shifts").tap();
    await page.getByText("No shifts Sunday.").waitFor();
  }],
  // ── One building ──
  ["building: a held press says yes, and the page stays on that shift while Mia answers", { address: ONE }, async (page) => {
    await heading(page, "Dispatch needs one yes.");
    await hold(page, "Hold to ask Mia");
    await only(page, "approvals:decide");
    await heading(page, "Waiting on Mia.");
    await page.getByRole("link", { name: "Ask someone else too" }).waitFor();
  }],
  ["building: the yes works from the keyboard", { address: ONE }, async (page) => {
    await button(page, "Hold to ask Mia").focus();
    await page.keyboard.down("Enter");
    await page.clock.runFor(1200);
    await page.keyboard.up("Enter");
    await only(page, "approvals:decide");
  }],
  ["building: a refused yes keeps the press and says why", { address: ONE }, async (page) => {
    await page.evaluate(() => { window.__failNext = "approvals:decide"; });
    await hold(page, "Hold to ask Mia");
    await page.getByRole("alert").first().waitFor();
    await button(page, "Hold to ask Mia").waitFor();
  }],
  ["building: nobody is left, so the visit is yours to move", { address: `${ONE}&at=nobody` }, async (page) => {
    await heading(page, "Nobody can take Wednesday.");
    await button(page, "Move the visit").click();
    await dialog(page).waitFor();
  }],
  ["building: the way back, the call and the menu", { address: ONE }, async (page) => {
    assert.equal(await page.getByRole("link", { name: /^Call Carla Dunn/ }).getAttribute("href"), "tel:+13125550148");
    assert.deepEqual(await menu(page, "More for this building"), ["Book a visit", "Edit details", "Change the address", "Open Northwind Offices", "Put it away"]);
    await page.getByRole("menuitem", { name: "Edit details" }).click();
    await dialog(page).getByText("Edit Northwind HQ").waitFor();
    await page.keyboard.press("Escape");
    await button(page, "Book a visit").click();
    await dialog(page).getByText("Priced from Services").waitFor();
    await dialog(page).getByRole("button", { name: "Close" }).first().click();
    await dialog(page).waitFor({ state: "detached" });
    await goes(page, "/app/buildings", () => page.getByRole("link", { name: "Back to buildings" }).click());
  }],
  ["building: putting it away asks first", { address: ONE }, async (page) => {
    await button(page, "More for this building").click();
    await page.getByRole("menuitem", { name: "Put it away" }).click();
    assert.equal((await calls(page, "clientProperties:archive")).length, 0);
    await button(page, "Put it away").click();
    assert.equal((await only(page, "clientProperties:archive")).propertyId, records.propertyId);
  }],
  // ── Shifts ──
  ["shift: someone else is asked with one press", { address: SHIFT }, async (page) => {
    await heading(page, "Dispatch picked Mia.");
    await button(page, "Ask Omar Diaz").click();
    const sent = await only(page, "commercialFacilities:ask");
    assert.deepEqual([sent.jobId, sent.cleanerId], [records.jobId, who.Omar]);
  }],
  ["shift: a Supervisor who needs a Manager is told so", { address: `${SHIFT}&exception=1` }, async (page) => {
    await button(page, "Ask Omar Diaz").click();
    await page.getByRole("status").getByText("This takes them past 40 hours this week.").waitFor();
  }],
  ["shift: someone who can't come opens only their spot", { address: SHIFT }, async (page) => {
    await button(page, "Lena can’t come").click();
    const panel = dialog(page);
    assert.equal(await panel.getByRole("radio", { name: /Lena Voss/ }).getAttribute("aria-checked"), "true");
    assert.equal(await button(panel, "Open their spot").isEnabled(), false);
    await panel.getByLabel("What did Lena say?").fill("Car won't start");
    await button(panel, "Open their spot").click();
    const sent = await only(page, "dispatchOps:recordCannotAttend");
    assert.deepEqual([sent.reason, sent.assignmentId], ["Car won't start", view.shifts.find((row) => row.jobId === records.jobId).crew[0].assignmentId]);
    await panel.waitFor({ state: "detached" });
  }],
  ["shifts: each opens to its own page, and what is done is behind one press", { address: part("shifts") }, async (page) => {
    await page.getByRole("tab", { name: "Done" }).click();
    const done = page.getByRole("list", { name: "Done" }).getByRole("listitem");
    assert.equal(await done.count(), 2);
    await done.first().getByRole("button").click();
    await dialog(page).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: /Coming up/ }).click();
    await goes(page, `shift=${records.jobId}`, () => page.getByRole("list", { name: "Coming up" }).getByRole("link", { name: /Mia can take it/ }).click());
  }],
  ["shifts: a closed day is added beside the others, and one is taken off", { address: part("shifts") }, async (page) => {
    await button(page, "Add a closed day").click();
    const panel = dialog(page);
    await panel.getByLabel("First day").fill("2026-12-31");
    await panel.getByLabel("Why").fill("New Year's Eve");
    await button(panel, "Close these days").click();
    const sent = await only(page, "commercialFacilities:save");
    assert.deepEqual(sent.closures, [...view.closures, { from: "2026-12-31", to: "2026-12-31", reason: "New Year's Eve" }]);
    assert.deepEqual([sent.revision, sent.teams, sent.details], [view.revision, undefined, undefined]);
    await button(page, "Remove the closed day for Christmas").click();
    await page.waitForFunction(() => window.__calls.filter((call) => call.name === "commercialFacilities:save").length === 2);
    assert.deepEqual((await calls(page, "commercialFacilities:save"))[1].closures, []);
  }],
  ["shifts: only what the Owner changes about Dispatch is saved", { address: part("shifts") }, async (page) => {
    await button(page, "Change what it may do").click();
    const panel = dialog(page);
    assert.equal(await button(panel, "Nothing changed").isEnabled(), false);
    await panel.getByRole("radiogroup", { name: "Replace someone who can’t come" }).getByRole("radio", { name: /^Act and notify me/ }).click();
    await button(panel, "Save").click();
    const sent = await only(page, "permissions:set");
    assert.deepEqual([sent.action, sent.level], ["dispatch.run_backup_coverage", "execute_and_report"]);
  }],
  ["shifts: a Manager reads how Dispatch works and doesn't change it", { address: part("shifts", "&role=manager") }, async (page) => {
    await page.getByText("Asks you first").waitFor();
    assert.equal(await page.getByRole("button", { name: "Change what it may do" }).count(), 0);
  }],
  // ── The other parts ──
  ["crew: a change is saved whole", { address: part("crew") }, async (page) => {
    await button(page, "Change the crew").click();
    const panel = dialog(page);
    await button(panel, /Remove Theo Marsh/).click();
    await button(panel, "Save the crew").click();
    const sent = await only(page, "commercialFacilities:save");
    assert.deepEqual(sent.teams, [{ regularIds: [who.Lena], backupIds: view.teams[0].backupIds }]);
    assert.equal(sent.closures, undefined);
  }],
  ["getting in: the code shows only when asked, and hides again", { address: part("access") }, async (page) => {
    assert.equal(await page.getByText("Code 0000").count(), 0);
    await button(page, "Show it").click();
    await page.getByText("Badge box by the loading dock. Code 0000.").waitFor();
    await button(page, "Hide it").click();
    assert.equal(await page.getByText("Code 0000").count(), 0);
  }],
  ["getting in: changing the code keeps everything else about the place", { address: part("access") }, async (page) => {
    await button(page, "Change it").click();
    await dialog(page).getByLabel("Codes and keys").fill("Badge at reception");
    await button(dialog(page), "Save").click();
    const sent = await only(page, "clientProperties:save");
    const before = records.shared["clientProperties:detail"].property;
    assert.equal(sent.accessInstructions, "Badge at reception");
    assert.deepEqual([sent.details, sent.crewNotes, sent.clientNotes, sent.officeNotes, sent.parking, sent.kind, sent.expectedRevision], [before.details, before.crewNotes, before.clientNotes, before.officeNotes, before.parking, before.kind, before.revision]);
  }],
  ["getting in: the rules change without touching who to call", { address: part("access") }, async (page) => {
    await button(page, "Edit").click();
    await dialog(page).getByLabel("Safety").fill("Stay out of the server room and the lab");
    await button(dialog(page), "Save").click();
    const { details } = await only(page, "commercialFacilities:save");
    assert.deepEqual([details.safety, details.entryRules, details.managerContactId, details.billingContactId, details.supervisorId, details.alertHours, details.requiredSkills], ["Stay out of the server room and the lab", view.entryRules, view.managerContact.id, view.billingContact.id, view.supervisor.id, 4, ["floor care"]]);
  }],
  ["people: who answers changes without touching the rules", { address: part("client") }, async (page) => {
    await button(page, "Change").click();
    const hours = dialog(page).getByLabel("Tell them when a shift is short");
    await hours.fill("6");
    await button(dialog(page), "Save").click();
    const { details } = await only(page, "commercialFacilities:save");
    assert.deepEqual([details.alertHours, details.entryRules, details.safety, details.supervisorId], [6, view.entryRules, view.safety, view.supervisor.id]);
  }],
  ["checks: a visit is finished once every task has an answer, with who puts an issue right", { address: part("checks", "&due=1") }, async (page) => {
    const box = page.getByRole("region", { name: /^Check the visit on Friday/ });
    assert.equal(await button(box, "3 left to answer").isEnabled(), false);
    for (const task of ["Empty trash", "Dust surfaces"]) await box.getByRole("group", { name: `${task}: what you found` }).getByRole("button", { name: "Pass" }).click();
    await box.getByRole("group", { name: "Clean restrooms: what you found" }).getByRole("button", { name: "Issue", exact: true }).click();
    await box.getByRole("textbox", { name: "What is wrong with Clean restrooms" }).fill("Mirror streaked");
    await box.getByRole("combobox", { name: /Who puts it right/ }).click();
    await page.getByRole("option", { name: "Dana Cruz" }).click();
    await box.getByLabel("By").fill("2026-12-17");
    await button(box, "Finish").click();
    const sent = await only(page, "commercialInspections:save");
    assert.deepEqual([sent.finish, sent.items.map((row) => [row.outcome, row.note]), new Date(sent.corrective.dueAt).toISOString()], [true, [["pass", ""], ["issue", "Mirror streaked"], ["pass", ""]], "2026-12-17T23:00:00.000Z"]);
  }],
  ["checks: one task at a time, with its photos and the rarer answers", { address: part("checks", "&due=1"), width: 390 }, async (page) => {
    await button(page, "Look closer at Empty trash").tap();
    const panel = dialog(page);
    await button(panel, "Pass").tap();
    await panel.getByRole("heading", { name: "Clean restrooms" }).waitFor();
    assert.equal(await panel.getByRole("img", { name: /by Lena Voss/ }).count(), 2);
    await button(panel, "Couldn’t check it").tap();
    await panel.getByRole("heading", { name: "Dust surfaces" }).waitFor();
    await button(panel, "Doesn’t apply").tap();
    await panel.waitFor({ state: "detached" });
    await button(page, "Finish").tap();
    assert.deepEqual((await only(page, "commercialInspections:save")).items.map((row) => row.outcome), ["pass", "unavailable", "not_applicable"]);
  }],
  ["checks: an earlier issue opens to what was found", { address: part("checks", "&due=1") }, async (page) => {
    await button(page, /1 issue, put right/).click();
    await page.getByText("Mirror streaked").waitFor();
    assert.match(await page.getByRole("link", { name: "Open the case" }).getAttribute("href"), /cases\?open=case_1/);
  }],
  ["contract: a decision is recorded for this end date, and nothing else", { address: part("contract") }, async (page) => {
    await button(page, "Decide about renewing").click();
    const panel = dialog(page);
    assert.equal(await button(panel, "Save my decision").isEnabled(), false);
    await panel.getByRole("radio", { name: /^Renew it/ }).click();
    await panel.getByLabel("A note (optional)").fill("Carla is happy");
    await button(panel, "Save my decision").click();
    const sent = await only(page, "commercialBilling:decideRenewal");
    assert.deepEqual([sent.decision, sent.endsOn, sent.note, sent.contractId], ["renew", "2027-03-31", "Carla is happy", records.contractId]);
  }],
  ["contract: the reminders change", { address: part("contract") }, async (page) => {
    await button(page, "Change the reminders").click();
    await dialog(page).getByLabel("Days before the end").fill("120, 45");
    await button(dialog(page), "Save").click();
    assert.deepEqual((await only(page, "commercialBilling:planRenewal")).reminderDays, [120, 45]);
  }],
  ["contracts: the first to decide is decided from the list", { address: "/app/clients/contracts?screen=buildings-contracts&rows=1" }, async (page) => {
    await says(page, "Retention needs one answer.");
    await button(page, "Decide").click();
    await dialog(page).getByRole("radio", { name: /^Let it end/ }).click();
    await button(dialog(page), "Save my decision").click();
    assert.equal((await only(page, "commercialBilling:decideRenewal")).decision, "end");
  }],
  ["tasks: the month says each day in words, by pointer and by key", { address: part("work") }, async (page) => {
    await page.getByRole("region", { name: "Tonight" }).getByText("Dust surfaces").waitFor();
    await button(page, /^Wednesday, December 16/).click();
    await page.getByRole("region", { name: "Wednesday, Dec 16" }).getByText("Clean glass").waitFor();
    await button(page, "January").click();
    await page.getByRole("region", { name: "January 2027" }).waitFor();
    await button(page, /^Friday, January 22.*not booked yet/).focus();
    await page.keyboard.press("Enter");
    await page.getByText("Not booked yet. This is what was promised for that day.").waitFor();
  }],
  ["tasks: work that lost its day is skipped only with a reason", { address: part("work") }, async (page) => {
    await page.getByText("“Detail floors” lost its day").waitFor();
    await page.getByRole("button", { name: "Decide" }).nth(1).click();
    const panel = dialog(page);
    assert.equal(await button(panel, "Client agreed to skip it").isEnabled(), false);
    await panel.getByRole("textbox", { name: "Reason for Detail floors" }).fill("They redid the floors");
    await button(panel, "Client agreed to skip it").click();
    const sent = await only(page, "commercialContracts:decideOwed");
    assert.deepEqual([sent.decision, sent.reason], [{ kind: "waive" }, "They redid the floors"]);
    await page.getByRole("status").getByText("Detail floors isn't owed for December 2026.").waitFor();
  }],
  ["tasks: a change shows which visits it reaches before it is proposed", { address: part("work") }, async (page) => {
    await button(page, "Change the tasks").click();
    const panel = dialog(page);
    await panel.getByLabel("Starts on").fill("2027-01-08");
    await panel.getByLabel("Why it's changing").fill("They asked");
    assert.equal(await button(panel, "Propose this change").isEnabled(), false);
    await button(panel, "See what changes").click();
    await panel.getByText("4 booked visits from").waitFor();
    await button(panel, "Propose this change").click();
    const sent = await only(page, "commercialContracts:proposeAmendment");
    assert.deepEqual([sent.effectiveFrom, sent.reason, sent.rows.length], ["2027-01-08", "They asked", 6]);
  }],
  ["tasks: the Owner approves a change with how the client agreed", { address: part("work", "&change=1") }, async (page) => {
    await page.getByText("Glass on Fridays too, from January 8").waitFor();
    await page.getByRole("button", { name: "Decide" }).last().click();
    await dialog(page).getByRole("textbox", { name: "How the client agreed" }).fill("Email from Carla");
    await button(dialog(page), "Approve change").click();
    assert.deepEqual((await only(page, "commercialContracts:decideAmendment")).clientAgreed, "Email from Carla");
  }],
  ["history: agents and people are told apart, and a pick that waits can be opened", { address: part("history") }, async (page) => {
    await page.getByRole("tab", { name: "Agents" }).click();
    assert.equal(await page.getByText("Theo can't come Wednesday").count(), 0);
    await page.getByRole("tab", { name: "People" }).click();
    assert.equal(await page.getByText("Dispatch picked Mia for Wednesday").count(), 0);
    await page.getByRole("tab", { name: "Everything" }).click();
    await goes(page, `shift=${records.jobId}`, () => page.getByRole("link", { name: "Open it" }).click());
  }],
  // ── Who may do what ──
  ["the office reads every page and changes nothing", { address: `${ONE}&role=office` }, async (page) => {
    for (const name of ["", ...["shifts", "crew", "work", "access", "checks", "contract", "client", "details", "history"].map((id) => `&part=${id}`), `&part=shifts&shift=${records.jobId}`]) {
      await page.goto(`${base}${ONE}&role=office${name}`, { waitUntil: "load" });
      await page.getByRole("heading", { level: 1 }).waitFor();
      const presses = await page.locator("main").getByRole("button").allInnerTexts();
      assert.deepEqual(presses.filter((text) => /Hold to|^Ask$|Change|can’t come|Show it|Check it|Decide|Remove|^Add$/.test(text)), [], name);
    }
  }],
  ["a Supervisor asks someone themselves, and reads no price or code", { address: `${ONE}&as=supervisor&at=supervisor` }, async (page) => {
    await hold(page, "Hold to ask Mia");
    assert.deepEqual((await only(page, "commercialFacilities:ask")).cleanerId, who.Mia);
    assert.equal((await calls(page, "approvals:decide")).length, 0);
    for (const name of ["access", "contract", "client"]) {
      await page.goto(`${base}${ONE}&as=supervisor&at=supervisor&part=${name}`, { waitUntil: "load" });
      await page.getByRole("heading", { level: 1 }).waitFor();
      assert.doesNotMatch(await page.locator("main").innerText(), /\$\d|Codes and keys|Open the client|Open the contract/, name);
    }
  }],
  // ── The bid ──
  ["the price follows the numbers behind a receipt line", { address: `${BID}#pricing`, now: BID_NOW }, async (page) => {
    const bid = page.getByRole("region", { name: "Bid" });
    await bid.getByRole("button", { name: /^Labor/ }).click();
    await bid.getByRole("button", { name: "More: People" }).click();
    // 3 people × 2 hours × 13 visits × $24 = $1,872, and $152 of supplies: $2,024 at a 30% margin, up to the next $5.
    await bid.getByRole("radio", { name: /^\$2,895 a month: 30% margin on direct costs/ }).waitFor();
    await bid.getByRole("button", { name: "Less: Margin to keep, percent" }).click();
    await bid.getByRole("radio", { name: /29% margin on direct costs/ }).waitFor();
  }],
  ["your own price needs a number and a reason", { address: `${BID}#pricing`, now: BID_NOW }, async (page) => {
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
  ["a task in the scope opens, changes and folds", { address: `${BID}#plan`, now: BID_NOW }, async (page) => {
    const row = page.getByRole("group", { name: "Clean glass" });
    assert.equal(await row.getByRole("textbox").count(), 0);
    await row.getByRole("button", { name: "Clean glass, Wednesday" }).click();
    await row.getByRole("textbox", { name: "Instruction for the crew: Clean glass" }).waitFor();
    await row.getByRole("button", { name: "Clean glass, Wednesday" }).click();
    assert.equal(await row.getByRole("textbox").count(), 0);
  }],
  ["the smallest phone holds every page", { address: FRONT, width: 320, height: 640 }, async (page) => {
    for (const address of [FRONT, `${FRONT}&at=several`, `${FRONT}&view=list`, `${FRONT}&view=week`, `${FRONT}&at=none`, "/app/clients/contracts?screen=buildings-contracts&rows=1", ONE, `${ONE}&at=nobody`, `${ONE}&at=tonight`, `${ONE}&at=locked`, SHIFT, ...["shifts", "crew", "work&change=1", "access", "checks&due=1", "contract", "client", "details", "history"].map((name) => part(name))]) {
      await page.goto(`${base}${address}`, { waitUntil: "load" });
      await page.getByRole("heading", { level: 1 }).waitFor();
      await page.waitForTimeout(150);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth > 1), false, `${address} is wider than the screen`);
    }
  }],
];

const SCANS = [["front", FRONT], ["front, several", `${FRONT}&at=several`], ["front, covered", `${FRONT}&at=covered`], ["front, none", `${FRONT}&at=none`], ["front, not on the plan", `${FRONT}&at=locked`], ["list", `${FRONT}&view=list`], ["week", `${FRONT}&view=week`], ["contracts", "/app/clients/contracts?screen=buildings-contracts&rows=1"], ["building", ONE], ["building, waiting", `${ONE}&at=waiting`], ["building, nobody", `${ONE}&at=nobody`], ["building, tonight", `${ONE}&at=tonight`], ["building, office", `${ONE}&role=office`], ["building, not on the plan", `${ONE}&at=locked`], ["one shift", SHIFT], ...["shifts", "crew", "work&change=1", "access", "checks&due=1", "contract", "client", "details", "history"].map((name) => [name.split("&")[0], part(name)])];
const scan = (name, address, dark, width) => [`scan ${dark ? "dark, phone" : "light, computer"}: ${name}`, { address, dark, width }, async (page) => {
  await page.getByRole("heading", { level: 1 }).waitFor();
  await page.waitForTimeout(300);
  await page.addScriptTag({ content: axe });
  const found = await page.evaluate(() => window.axe.run("main", { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }).then((result) => result.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} ${n.any?.[0]?.message ?? ""}`).join(" | ")}`)));
  assert.deepEqual(found, []);
}];

// A third word runs only the checks whose name holds it.
const want = process.argv[2];
const all = [...(want === "scans" ? [] : PRESSES), ...(want === "presses" ? [] : SCANS.flatMap(([name, address]) => [scan(name, address, false, 1440), scan(name, address, true, 390)]))];
const queue = process.argv[3] ? all.filter(([name]) => name.includes(process.argv[3])) : all;
await Promise.all(Array.from({ length: 5 }, async () => { for (let next = queue.shift(); next; next = queue.shift()) await check(...next); }));
await close();
for (const [ok, words] of results.sort((a, b) => a[0] - b[0])) console.log(`${ok ? "  ok" : "FAIL"} ${words}`);
const failed = results.filter(([ok]) => !ok).length;
console.log(`${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
