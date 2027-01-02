/**
 * Agreements, pressed in a real browser: `node tests/visual/agreements.mjs`. Each press sends exactly what the page says it does,
 * an approval needs a hold and not a tap, nothing typed is lost, and every page passes an accessibility scan in both themes.
 * The records are made up and every change is only written to window.__calls: nothing is sent, signed or approved.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { base, browser, close } from "./app-server.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const records = JSON.parse(readFileSync(new URL("../fixtures/agreementScreens.json", import.meta.url), "utf8"));
const results = [];
async function check(name, address, run, { width = 1440, dark = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: "America/Chicago" });
  await context.clock.install({ time: Date.UTC(2026, 11, 14, 15) });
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
const one = (who, extra = "") => `/app/agreements/visual?screen=agreements-one&who=${who}${extra}`;
const button = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" }).first();
/** Holds a button down with the space bar for long enough to mean it. */
const hold = async (page, name) => {
  await button(page, name).focus();
  await page.keyboard.down("Space");
  await page.clock.runFor(1300);
  await page.keyboard.up("Space");
};

const PRESSES = [
  () => check("front page: the first card opens the most pressing one, by keyboard", "/app/agreements?screen=agreements", async (page) => {
    const first = page.getByRole("list", { name: "What needs you" }).getByRole("link").first();
    await first.focus();
    await Promise.all([page.waitForURL((url) => decodeURIComponent(url.pathname) === `/app/agreements/${records.ids.theo}`), page.keyboard.press("Enter")]);
  }),
  () => check("writing: one answer is saved against the version on the page, and one can wait", one("priya"), async (page) => {
    await page.getByLabel("What days and times may the crew arrive?").fill("weekdays 9 AM to noon");
    await page.keyboard.press("Enter");
    const saved = await only(page, "companyAgreements:answer");
    assert.deepEqual([saved.answers, saved.clear, saved.baseVersion], [{ serviceWindow: "weekdays 9 AM to noon" }, [], records.detail.priya.currentVersion]);
    await button(page, "Decide later").click();
    assert.deepEqual(await only(page, "companyAgreements:skipTerm").then((args) => [args.key, args.skipped]), ["serviceWindow", true]);
  }),
  () => check("writing: a blank on the paper opens its own question, and what is typed is kept when the panel closes", one("priya"), async (page) => {
    await button(page, "Start date").click();
    const panel = page.getByRole("dialog", { name: "Every answer" });
    const field = panel.locator("input[type=date]").first();
    await field.waitFor();
    await field.fill("2027-01-05");
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    await button(page, /^Answers/).click();
    assert.equal(await panel.locator("input[type=date]").first().inputValue().catch(async () => { await panel.getByRole("button", { name: /^Start, term/ }).click(); return panel.locator("input[type=date]").first().inputValue(); }), "2027-01-05");
    // Nothing was sent by closing it, and leaving the page asks first.
    assert.equal((await calls(page, "companyAgreements:answer")).length, 0);
  }, { width: 390 }),
  () => check("approving: a tap does nothing, a hold approves exactly the version on the page", one("lakeview"), async (page) => {
    await button(page, "Hold to approve").click();
    await page.clock.runFor(1200);
    assert.equal((await calls(page, "companyAgreements:approveVersion")).length, 0);
    await hold(page, "Hold to approve");
    const { version, hash } = await only(page, "companyAgreements:approveVersion");
    assert.deepEqual([version, hash], [records.detail.lakeview.currentVersion, records.detail.lakeview.version.hash]);
  }),
  () => check("approving: a note is marked done by its own press", one("lakeview"), async (page) => {
    await button(page, /^Done with this note/).click();
    assert.equal((await only(page, "companyAgreements:resolveComment")).resolved, true);
  }),
  () => check("sending: it is open for as many days as the page says", one("approved"), async (page) => {
    await button(page, "More days").click();
    await button(page, "Send to sign").click();
    assert.equal((await only(page, "agreementSigning:send")).expiresInDays, 15);
  }),
  () => check("never arrived: a new address is put right and sent again, only by a hold", one("theo"), async (page) => {
    await page.getByLabel("Theo's email").fill("theo@example.test");
    await page.getByText("the address changes, you approve this version again, and Theo gets a new link").waitFor();
    await hold(page, "Hold to send it again");
    const sent = await only(page, "agreementSigning:fixAddress");
    assert.deepEqual([sent.wrong, sent.right], ["theo@exmaple.test", "theo@example.test"]);
    assert.equal((await calls(page, "agreementSigning:replace")).length, 0);
  }),
  () => check("never arrived: the same address is tried again without another approval", one("theo"), async (page) => {
    await hold(page, "Hold to send it again");
    await only(page, "agreementSigning:replace");
    assert.equal((await calls(page, "agreementSigning:fixAddress")).length, 0);
  }),
  () => check("waiting: a reminder, and taking it back with a reason", one("hannah"), async (page) => {
    await button(page, "Remind Hannah").click();
    await only(page, "agreementSigning:remindSigners");
    await button(page, "Take it back").click();
    const panel = page.getByRole("dialog", { name: "Take it back" });
    await panel.getByLabel("Why").fill("Wrong start date");
    await panel.getByRole("button", { name: /^Take it back/ }).click();
    assert.equal((await only(page, "agreementSigning:withdrawRequest")).reason, "Wrong start date");
  }),
  () => check("renewing: letting it renew names the end it was shown", one("grace"), async (page) => {
    await button(page, /^Let it renew/).click();
    assert.equal((await only(page, "companyAgreements:letItRenew")).endsOn, "2027-01-15");
  }),
  () => check("ending: a last day is only recorded, and the notice is a draft of its own", one("grace"), async (page) => {
    await button(page, /^End it/).click();
    const panel = page.getByRole("dialog", { name: "End it" });
    await panel.getByText("It doesn't tell Grace").waitFor();
    await panel.getByLabel("Last day").fill("2027-01-10");
    await panel.getByRole("button", { name: "Save its last day" }).click();
    assert.equal((await only(page, "companyAgreements:changeLifecycle")).terminatedOn, "2027-01-10");
    await button(page, /^End it/).click();
    await panel.getByRole("button", { name: /^Write the notice/ }).click();
    const made = await only(page, "companyAgreements:create");
    assert.equal(made.docType, "termination_notice");
    assert.deepEqual(made.links.map((link) => link.table).sort(), ["customers", "properties"]);
  }),
  () => check("signed: a change starts a new page and leaves the signed one alone", one("marcus"), async (page) => {
    await button(page, /^Change something/).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start the change" }).click();
    assert.equal((await only(page, "companyAgreements:amend")).kind, "amendment");
  }),
  () => check("the words: a hand edit is saved as a new version from the one that was open", one("priya"), async (page) => {
    await page.getByText("Every word", { exact: true }).first().click();
    await button(page, "Change the words").click();
    const box = page.getByLabel("Document text");
    await box.fill(`${await box.inputValue()}\n\nThe garage is not included.`);
    // Looking at the short version and back keeps what was typed.
    await page.getByText("Short", { exact: true }).click();
    await page.getByText("Every word", { exact: true }).first().click();
    assert.match(await box.inputValue(), /The garage is not included\.$/);
    await button(page, "Save as a new version").click();
    const saved = await only(page, "companyAgreements:saveText");
    assert.equal(saved.baseVersion, records.detail.priya.currentVersion);
    assert.match(saved.markdown, /The garage is not included\.$/);
  }),
  () => check("starting one: who, then what, carries the client and their one place", "/app/agreements/new?screen=agreements-new", async (page) => {
    await button(page, /^Priya Shah/).click();
    await button(page, /^Home cleaning, every two weeks/).click();
    const made = await only(page, "companyAgreements:create");
    assert.deepEqual([made.docType, made.templateId, made.links.map((link) => link.table)], ["recurring_residential", records.templates.homes, ["customers", "properties"]]);
  }, { width: 390 }),
  () => check("bringing one in: it is filed as what the person said, with who checked the signatures", "/app/agreements/new?screen=agreements-new&mode=upload&file=ready", async (page) => {
    await page.route("**/upload-here", (route) => route.fulfill({ json: { storageId: "kg0000visual" } }));
    await page.getByLabel("Choose a file").setInputFiles({ name: "signed-agreement.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
    await page.getByText("This copy was already signed outside Selestial, and I checked it").click();
    await page.getByLabel("Who signed").fill("Rae Owner, Priya Shah");
    await page.getByLabel("How you checked it").fill("Compared it to the paper copy");
    await button(page, "File it").click();
    const filed = await only(page, "agreementFiles:finalize");
    assert.deepEqual([filed.classification, filed.docType, filed.externallySigned.signers, filed.externallySigned.note], ["agreement", "recurring_residential", ["Rae Owner", "Priya Shah"], "Compared it to the paper copy"]);
  }),
  () => check("a template: a changed part is a new version, and the blank lands where it was asked for", "/app/agreements/templates/visual?screen=agreements-template", async (page) => {
    await page.getByRole("navigation", { name: "Its parts" }).getByRole("button", { name: /^4\s*Schedule/ }).click();
    await button(page, "Edit").click();
    await page.getByLabel("Its heading").fill("When we come");
    await button(page, "Add a blank").click();
    await page.getByRole("dialog").getByRole("combobox").fill("Start date");
    await page.getByRole("option", { name: /^Start date/ }).first().click();
    await button(page, "Save as version 2").click();
    const saved = await only(page, "agreementTemplates:save");
    assert.deepEqual([saved.baseVersion, saved.clauses[3].title], [1, "When we come"]);
    assert.ok(saved.clauses[3].body.includes("{{startDate}}"));
  }),
  () => check("signing: nothing is signed without the box and a name, and then exactly this version is", "/c/sign/visual?screen=agreement-sign", async (page) => {
    await button(page, "Sign").click();
    await page.getByRole("alert").filter({ hasText: "Check the box first" }).waitFor();
    await page.getByRole("checkbox").click();
    await button(page, "Sign").click();
    await page.getByRole("alert").filter({ hasText: "Type your full name" }).waitFor();
    assert.equal((await calls(page, "sign:signNow")).length, 0);
    await page.getByLabel("Type your full name").fill("Hannah Morales");
    await button(page, "Sign").click();
    const signed = await only(page, "sign:signNow");
    assert.deepEqual([signed.typedName, signed.agreed, signed.hash], ["Hannah Morales", true, records.detail.hannah.version.hash]);
  }, { width: 390 }),
];

/** What a person using a screen reader or a keyboard would run into, by the WCAG A and AA rules a machine can check. */
const SCANNED = [
  ["/app/agreements?screen=agreements"], ["/app/agreements/all?screen=agreements-list"], ["/app/agreements/new?screen=agreements-new"], ["/app/agreements/new?screen=agreements-new&mode=upload"],
  ...["priya", "lakeview", "approved", "hannah", "theo", "marcus", "grace"].map((who) => [one(who)]),
  [one("hannah", "&view=history")], ["/app/agreements/templates?screen=agreements-templates"], ["/app/agreements/templates/visual?screen=agreements-template"], ["/app/clients/visual?screen=agreements-client"], ["/c/sign/visual?screen=agreement-sign"],
  [one("priya"), /^Answers/], [one("priya"), "Who signs"], [one("priya"), "Dates"], [one("priya"), "More"], ["/app/agreements/all?screen=agreements-list", "Narrow it"],
];
const scans = SCANNED.flatMap(([address, opens]) => [false, true].map((dark) => () => check(`scan: ${address.replace(/^.*screen=/, "")}${opens ? `, ${String(opens)}` : ""}, ${dark ? "dark" : "light"}`, address, async (page) => {
  await page.locator("h1, main section").first().waitFor();
  if (opens) {
    await button(page, opens).click();
    await page.getByRole("dialog").waitFor();
    await page.waitForTimeout(600);
  }
  await page.addScriptTag({ content: axe });
  // The frame around the page is every page's and has its own checks.
  const found = await page.evaluate(async (inside) => (await window.axe.run(document.querySelector(inside) ?? document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"], resultTypes: ["violations"] })).violations.map((rule) => `${rule.id}: ${rule.nodes.slice(0, 3).map((node) => `${node.target.join(" ").slice(-80)} ${(node.any[0]?.message ?? "").slice(0, 110)}`).join(" | ")}`), opens ? '[role="dialog"]' : "main");
  assert.deepEqual(found, []);
}, { dark })));

const queue = process.argv[2] === "scan" ? scans : process.argv[2] === "press" ? PRESSES : [...PRESSES, ...scans];
await Promise.all(Array.from({ length: 4 }, async () => { for (let next = queue.shift(); next; next = queue.shift()) await next(); }));
await close();
for (const [ok, name] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
const failed = results.filter(([ok]) => !ok).length;
console.log(`\n${results.length - failed} of ${results.length} passed.`);
process.exit(failed ? 1 : 0);
