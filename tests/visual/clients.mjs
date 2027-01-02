/**
 * Clients, pressed in a real browser: `node tests/visual/clients.mjs`. Each press sends exactly what the page says it does, a
 * change that cancels visits shows them first, nothing typed is lost, the list keeps its place, and every page passes an
 * accessibility scan in both themes. The records are made up and every change is only written to window.__calls.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { base, browser, close } from "./app-server.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const records = JSON.parse(readFileSync(new URL("../fixtures/clientScreens.json", import.meta.url), "utf8"));
const { ids } = records;
const hannah = records.clients[ids.hannah];
const results = [];
async function check(name, address, run, { width = 1440, dark = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: "America/Chicago" });
  await context.clock.install({ time: records.now });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    await page.goto(`${base}${address}${dark ? "&theme=dark" : ""}`, { waitUntil: "load" });
    await run(page);
    assert.deepEqual(errors, []);
    results.push([true, name]);
  } catch (error) {
    results.push([false, `${name}\n     ${String(error.message ?? error).split("\n").slice(0, 8).join("\n     ")}`]);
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
const front = (extra = "") => `/app/clients?screen=clients${extra}`;
const one = (part, extra = "") => `/app/clients/visual/${part}?screen=client-profile&part=${part}${extra}`;
const button = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" }).first();
const path = (page) => decodeURIComponent(new URL(page.url()).pathname);
const goes = (page, to, press) => Promise.all([page.waitForURL((url) => `${decodeURIComponent(url.pathname)}${url.search}`.startsWith(to)), press()]);

const PRESSES = [
  () => check("front: nothing opens by itself, a press opens a client beside the list, and Back closes them", front(), async (page) => {
    const panel = page.getByRole("complementary", { name: "Client", exact: true });
    const list = page.getByRole("list", { name: "Clients in this view" });
    await list.getByRole("link", { name: /Theo Grant/ }).waitFor();
    assert.equal(await panel.count(), 0);
    const whole = (await list.boundingBox()).width;
    await list.getByRole("link", { name: /Theo Grant/ }).click();
    await panel.getByRole("heading", { name: "Theo Grant" }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("open"), ids.theo);
    assert.equal(path(page), "/app/clients");
    assert.ok((await list.boundingBox()).width < whole);
    await page.goBack();
    await panel.waitFor({ state: "detached" });
    assert.equal((await list.boundingBox()).width, whole, "closed, the panel leaves no empty column");
  }),
  () => check("front on a phone: a press opens the client over the list, with the way back at the top, and their own page a press further", front(), async (page) => {
    const row = page.getByRole("link", { name: /Theo Grant/ });
    await row.waitFor();
    const sheet = page.getByTestId("record-sheet");
    assert.equal(await sheet.count(), 0);
    await row.click();
    await sheet.getByRole("heading", { name: "Theo Grant" }).waitFor();
    await page.clock.runFor(600);
    await sheet.getByRole("button", { name: "Clients" }).click();
    await page.clock.runFor(600);
    await sheet.waitFor({ state: "detached" });
    await page.waitForFunction((id) => document.activeElement?.getAttribute("data-record") === id, ids.theo);
    await row.click();
    await goes(page, `/app/clients/${ids.theo}`, () => sheet.getByRole("link", { name: "Open the whole page" }).click());
  }, { width: 390 }),
  () => check("front on a phone: a link that names a client still shows them, with a way to close", front(`&open=${ids.theo}`), async (page) => {
    const sheet = page.getByTestId("record-sheet");
    await sheet.getByRole("heading", { name: "Theo Grant" }).waitFor();
    await page.clock.runFor(600);
    await page.keyboard.press("Escape");
    await page.clock.runFor(600);
    await sheet.waitFor({ state: "detached" });
    assert.equal(new URL(page.url()).searchParams.get("open"), null);
  }, { width: 390 }),
  () => check("front: the views and a search narrow the same list, and stay in the address", front(), async (page) => {
    const list = page.getByRole("list", { name: "Clients in this view" });
    await button(page, /^Need you/).click();
    await page.waitForFunction(() => new URL(location.href).searchParams.get("view") === "need");
    assert.equal(await list.getByRole("listitem").count(), records.needYou.all.total);
    await button(page, /^Rentals/).click();
    await list.getByText("Northshore Rentals").waitFor();
    await button(page, /^All \d/).click();
    await page.getByRole("searchbox", { name: "Search clients" }).fill("okafor");
    await page.clock.runFor(400);
    await page.waitForFunction(() => new URL(location.href).searchParams.get("q") === "okafor");
    assert.equal(await list.getByRole("listitem").count(), 1);
    await button(page, /okafor.*Take this off/).click();
    await page.waitForFunction(() => new URL(location.href).searchParams.get("q") === null);
  }),
  () => check("front: every way to narrow it is in one panel", front(), async (page) => {
    await button(page, "Filters").click();
    const panel = page.getByRole("dialog", { name: "Filters" });
    await panel.getByRole("button", { name: /A visit is short of cleaners/ }).click();
    await page.waitForFunction(() => new URL(location.href).searchParams.get("attention") === "schedule");
    await panel.getByText("Put away", { exact: true }).click();
    await page.waitForFunction(() => new URL(location.href).searchParams.get("view") === "archived");
    await panel.getByRole("button", { name: "Show them" }).click();
    await panel.waitFor({ state: "hidden" });
    await page.getByText("Nobody put away").waitFor();
  }),
  () => check("front: what the older page's buttons did is behind the three dots", front(), async (page) => {
    await button(page, "More for clients").click();
    for (const name of ["See everyone in one list", "Book a visit", "A booking in Sales", "A proposal in Sales", "An agreement", "Bring in a list", "Buildings", "Contracts"]) await page.getByRole("menuitem", { name, exact: true }).waitFor();
    await page.getByRole("menuitem", { name: "Book a visit" }).click();
    await page.getByRole("dialog", { name: "Book a visit" }).waitFor();
  }),
  () => check("everyone: several are given to someone only after seeing who changes", "/app/clients/all?screen=clients-all", async (page) => {
    await page.getByRole("checkbox", { name: "Pick Hannah Morales" }).click();
    await page.getByRole("checkbox", { name: "Pick Marcus Reed" }).click();
    const box = page.getByRole("region", { name: "Several clients" });
    await box.getByRole("combobox", { name: "Who looks after them" }).click();
    await page.getByRole("option", { name: "Dana Cruz" }).click();
    await box.getByRole("button", { name: "See who changes" }).click();
    await box.getByText("Marcus Reed: from nobody to Dana Cruz").waitFor();
    assert.equal((await calls(page, "clients:assignOwner")).length, 0);
    await box.getByRole("button", { name: "Change 2" }).click();
    const sent = await only(page, "clients:assignOwner");
    assert.deepEqual([...sent.customerIds].sort(), [ids.hannah, ids.marcus].sort());
    assert.equal(sent.accountOwnerId, records.overview.owners.find((row) => row.name === "Dana Cruz").id);
  }),
  () => check("add: the kind picked decides what is saved, and the address can wait", "/app/clients/new?screen=client-new", async (page) => {
    await page.getByRole("radio", { name: "Office or shop" }).click();
    await page.getByLabel("Business name").fill("Corner Bakery");
    await page.getByLabel("Who you deal with").fill("Sam Ortiz");
    await page.getByLabel("Email").fill("sam@example.test");
    await page.getByRole("region", { name: "Their card" }).getByText("Corner Bakery").waitFor();
    await button(page, "Add them").click();
    const made = await only(page, "clients:create");
    assert.deepEqual([made.type, made.kind, made.name, made.contact.name, made.contact.email, made.relationship, made.addAnyway, "property" in made], ["business", "commercial", "Corner Bakery", "Sam Ortiz", "sam@example.test", "active", false, false]);
  }),
  () => check("add: someone already here is shown, and a second press is needed to add them anyway", "/app/clients/new?screen=client-new", async (page) => {
    await page.getByLabel("Name", { exact: true }).fill("Hannah Morales");
    await page.getByLabel("Email").fill("hannah@example.test");
    await page.getByRole("link", { name: "Open Hannah Morales" }).waitFor();
    await button(page, "Add them").click();
    await page.getByText("This looks like Hannah Morales").waitFor();
    await button(page, "Add them anyway").click();
    await page.waitForFunction(() => window.__calls.filter((call) => call.name === "clients:create").length === 2);
    assert.deepEqual((await calls(page, "clients:create")).map((made) => made.addAnyway), [false, true]);
  }, { width: 390 }),
  () => check("one client: the next visit opens the visit itself, by keyboard", one("overview"), async (page) => {
    const next = button(page, /One cleaner short.*Open the visit/);
    await next.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction((id) => new URL(location.href).searchParams.get("open") === `job:${id}`, hannah.summary.nextVisit.id);
  }),
  () => check("one client: every part is one press away", one("overview"), async (page) => {
    const doors = page.getByRole("navigation", { name: "Client sections" });
    const to = {};
    for (const link of await doors.getByRole("link").all()) to[(await link.innerText()).replace(/\s+/g, " ").trim().replace(/ to answer$/, "")] = decodeURIComponent(await link.getAttribute("href")).replace(ids.hannah, "ID");
    assert.deepEqual(Object.values(to).map((href) => href.replace(/properties\/.*/, "properties/PLACE")), ["/app/clients/ID/services", "/app/clients/ID/services?view=plans", "/app/clients/ID/conversations", "/app/clients/ID/documents", "/app/clients/ID/billing", "/app/clients/ID/properties/PLACE", "/app/clients/ID/details"]);
    await doors.getByRole("button", { name: "Ask" }).waitFor();
  }),
  () => check("one client: putting them away says what is still to come, and can't be done until then", one("overview"), async (page) => {
    await button(page, "More actions").click();
    await page.getByRole("menuitem", { name: "Put them away" }).click();
    const box = page.getByRole("dialog", { name: "Put Hannah Morales away" });
    await box.getByText("3 visits are booked").waitFor();
    assert.equal(await box.getByRole("button", { name: /Put .* away|Archive/ }).last().isDisabled(), true);
  }),
  () => check("one client put away: one press brings them back", one("overview", "&state=away"), async (page) => {
    await button(page, "Bring them back").click();
    assert.equal((await only(page, "clients:restore")).customerId, ids.hannah);
  }),
  () => check("an agent asking for a yes is on the client's page, and opens the approval", one("overview", "&state=asking"), async (page) => {
    await button(page, /Dispatch is asking for your yes/).click();
    await page.waitForFunction(() => new URL(location.href).searchParams.get("open") === "approval:approval_1");
  }),
  () => check("visits: done ones are under their own view, and the plan's press opens its form", one("services"), async (page) => {
    await page.getByRole("tab", { name: "Done" }).click();
    await page.getByRole("heading", { level: 1, name: "21 done." }).waitFor();
    await page.getByText("Hannah was away").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("view"), "history");
    assert.match(await page.getByRole("link", { name: "Set up a plan" }).getAttribute("href"), /services\?view=plans&new=1$/);
  }),
  () => check("plan: skipping one names the visit, says what the client is told, and only that one is sent", one("services", "&view=plans"), async (page) => {
    await button(page, "Skip one").click();
    const box = page.getByRole("dialog", { name: "Skip one visit" });
    await box.getByRole("button", { name: /Wed, Dec 30/ }).click();
    await box.getByText("Skip only Wed, Dec 30. Every other visit stays booked.").waitFor();
    assert.equal((await calls(page, "servicePlans:skipVisit")).length, 0);
    await box.getByRole("button", { name: "Skip this visit" }).click();
    const sent = await only(page, "servicePlans:skipVisit");
    assert.deepEqual([sent.jobId, sent.expectedRevision], [records.affected.visits[1].id, hannah.plans.plans[0].revision]);
  }),
  () => check("plan: pausing lists every visit it would cancel, and sends exactly those", one("services", "&view=plans"), async (page) => {
    await button(page, "Pause it").click();
    const box = page.getByRole("dialog", { name: "Pause the plan" });
    await box.getByText("2 booked visits will be cancelled").waitFor();
    await box.getByRole("button", { name: "Pause the plan" }).click();
    assert.deepEqual((await only(page, "servicePlans:pause")).shown, records.affected.visits.map((visit) => visit.id));
  }, { width: 390 }),
  () => check("plan: a booked day opens its visit", one("services", "&view=plans"), async (page) => {
    await button(page, "Dec 30, booked. Open the visit").click();
    await page.waitForFunction((id) => new URL(location.href).searchParams.get("open") === `job:${id}`, records.affected.visits[1].id);
  }),
  () => check("messages: a text goes to the person and number on the page, once", one("conversations"), async (page) => {
    await page.getByLabel("Message", { exact: true }).fill("Yes, we'll do the fridge on Wednesday.");
    await button(page, "Send").click();
    const sent = await only(page, "clientConversations:send");
    assert.deepEqual([sent.channel, sent.to, sent.body, "sendAt" in sent], ["sms", hannah.composer.recipients[0].sms.address, "Yes, we'll do the fridge on Wednesday.", false]);
    await page.getByText("It’s going now.").waitFor();
  }),
  () => check("messages: what is typed is kept from a text to a note, and a note is never sent", one("conversations"), async (page) => {
    await page.getByLabel("Message", { exact: true }).fill("Likes the fridge done");
    await page.getByRole("tab", { name: "Note" }).click();
    assert.equal(await page.getByLabel("Note", { exact: true }).inputValue(), "Likes the fridge done");
    await button(page, "Keep the note").click();
    assert.equal((await only(page, "clientConversations:addNote")).body, "Likes the fridge done");
    assert.equal((await calls(page, "clientConversations:send")).length, 0);
  }, { width: 390 }),
  () => check("messages: one can be sent later, on the company's clock", one("conversations"), async (page) => {
    await page.getByLabel("Message", { exact: true }).fill("See you soon");
    await button(page, "Send it later").click();
    await page.getByLabel("Send on").fill("2026-12-15");
    await button(page, "Schedule it").click();
    assert.equal((await only(page, "clientConversations:send")).sendAt, Date.UTC(2026, 11, 15, 15));
  }),
  () => check("messages: a draft from Chat waits in the box for a person", one("conversations", "&draft=Running+late&channel=sms"), async (page) => {
    await page.getByText("Nothing has gone").waitFor();
    assert.equal(await page.getByLabel("Message", { exact: true }).inputValue(), "Running late");
    assert.equal((await calls(page, "clientConversations:send")).length, 0);
  }),
  () => check("messages: taking over says what it stopped, and the waiting one can be cancelled", one("conversations"), async (page) => {
    await button(page, "Take over").click();
    await page.getByText("1 agent message was stopped.").waitFor();
    await button(page, /^Cancel the message to/).click();
    assert.equal((await only(page, "clientConversations:cancelScheduled")).messageId, hannah.thread.scheduled[0].id);
  }),
  () => check("messages: how one was sent is one press away", one("conversations"), async (page) => {
    await button(page, /Selestial, 4:02 PM/).click();
    await page.getByText("By text to Hannah Morales at (312) 555-0142.").waitFor();
  }),
  () => check("home: how to get in stays covered until it is pressed for, and covers again", one("properties"), async (page) => {
    assert.equal(await page.getByText("keypad code").count(), 0);
    await button(page, "Show it").click();
    await page.getByText("keypad code").waitFor();
    await button(page, "Cover it").click();
    await page.getByText("keypad code").waitFor({ state: "detached" });
  }),
  () => check("home: moving it shows every visit that goes along before anything is saved", one("properties"), async (page) => {
    await button(page, "Move it to a new address").click();
    const box = page.getByRole("dialog", { name: "Move it to a new address" });
    await box.getByLabel("New address").fill("9 Elm Street");
    await box.getByLabel("City").fill("Evanston");
    await box.getByLabel("State").fill("IL");
    await box.getByLabel("Postal code").fill("60202");
    await box.getByText(/2 booked visits will go to the new address/).waitFor();
    assert.equal((await calls(page, "clientProperties:changeAddress")).length, 0);
    await box.getByRole("button", { name: "Change the address" }).click();
    const sent = await only(page, "clientProperties:changeAddress");
    assert.deepEqual([sent.address.line1, sent.shown.length], ["9 Elm Street", 2]);
  }),
  () => check("home: putting it away asks first", one("properties"), async (page) => {
    await button(page, "Put this place away").click();
    const box = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    await box.getByText("Put 107 Birch Street away?").waitFor();
    assert.equal((await calls(page, "clientProperties:archive")).length, 0);
    await box.getByRole("button", { name: "Put it away" }).click();
    await only(page, "clientProperties:archive");
  }),
  () => check("money: every amount is one press away, and credit needs a reason", one("billing"), async (page) => {
    await button(page, "Every amount").click();
    await page.getByText("Nobody owes this yet.").waitFor();
    await button(page, "Give credit").click();
    await page.getByRole("textbox", { name: "Amount" }).fill("20");
    const give = button(page, /^Give \$20/);
    await give.waitFor();
    assert.equal(await give.isDisabled(), true);
    await page.getByLabel("Why").fill("Sorry about Friday");
    await give.click();
    const sent = await only(page, "clientBilling:addCredit");
    assert.deepEqual([sent.amountCents, sent.reason], [2000, "Sorry about Friday"]);
  }),
  () => check("details: a person is added with what to reach them for", one("details"), async (page) => {
    await button(page, "Add").click();
    const box = page.getByRole("dialog", { name: "Add someone" });
    await box.getByLabel("Name").fill("Mia Morales");
    await box.getByText("Billing contact").click();
    await box.getByRole("button", { name: "Add contact" }).click();
    const sent = await only(page, "clients:saveContact");
    assert.deepEqual([sent.name, sent.roles], ["Mia Morales", ["billing"]]);
  }),
  () => check("not a client yet: calling them and the quote are both there", one("overview", "&who=priya"), async (page) => {
    await page.getByRole("heading", { level: 1, name: "Priya has a quote. Follow up today." }).waitFor();
    assert.match(await page.getByRole("link", { name: "Call Priya", exact: true }).getAttribute("href"), /^tel:/);
    assert.match(await page.getByRole("link", { name: "Open it in Sales" }).getAttribute("href"), /^\/app\/agents\/sales\/book\//);
  }),
];

const SCANS = [["front", front()], ["front, nobody", front("&clients=none")], ["everyone", "/app/clients/all?screen=clients-all"], ["add", "/app/clients/new?screen=client-new"], ["not yet", one("overview", "&who=priya")], ["put away", one("overview", "&state=away")], ["done", one("services", "&view=history")], ["plan", one("services", "&view=plans")], ["money late", one("billing", "&state=late")], ["rental", one("properties", "&who=north")], ...["overview", "services", "conversations", "documents", "billing", "properties", "details"].map((part) => [part, one(part)])];
const scan = (name, address, dark, width) => () =>
  check(`${name}${dark ? ", dark" : ""}${width === 390 ? ", phone" : ""}: no accessibility problem`, address, async (page) => {
    await page.locator("main h1").first().waitFor();
    await page.clock.runFor(500);
    await page.addScriptTag({ content: axe });
    const found = await page.evaluate(() => window.axe.run("main", { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }).then((result) => result.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} ${n.failureSummary?.split("\n")[1] ?? ""}`).join(" | ")}`)));
    assert.deepEqual(found, []);
  }, { dark, width });

const want = process.argv[2];
const jobs = [...(want === "scans" ? [] : PRESSES), ...(want === "presses" ? [] : SCANS.flatMap(([name, address]) => [scan(name, address, false, 1440), scan(name, address, true, 390)]))];
await Promise.all(
  Array.from({ length: 5 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await job();
  }),
);
await close();
for (const [ok, name] of results.sort((a, b) => a[0] - b[0])) console.log(ok ? "  ok" : "FAIL", name);
const failed = results.filter(([ok]) => !ok).length;
console.log(`${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
