/**
 * The lists of records (docs/ux/layout-system.md) at every size and in every state: `node tests/visual/records.mjs [folder]`.
 * For each: one heading, nothing past the screen's edge, no button cut off, and no fault a scan can find. Then what a person
 * does with the keyboard, the sidebar, the chat and the open record together. Made-up records; nothing is sent.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { base, browser, close } from "./app-server.mjs";

const out = process.argv[2];
/** Only the checks whose name has this in it. */
const only = new RegExp(process.argv[3] ?? "");
if (out) mkdirSync(out, { recursive: true });
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const clients = JSON.parse(readFileSync(new URL("../fixtures/clientScreens.json", import.meta.url), "utf8"));
const LIVE_NOW = JSON.parse(readFileSync(new URL("../fixtures/fieldScreens.json", import.meta.url), "utf8")).now;
const NOW = Date.UTC(2026, 11, 14, 15);
const visit = (n) => `visit${String(n + 1).padStart(27, "0")}`;
const applicant = (n) => `applicant${String(n + 1).padStart(15, "0")}`;
const CLIENTS = ["/app/clients?screen=clients", clients.now];
const APPLICANTS = ["/app/agents/recruiter/applicants?screen=recruiter-applicants&rules=1", NOW];
const NEWEST = ["/app/agents/recruiter/applicants?screen=recruiter-applicants", NOW];
const LIVE = ["/app/agents/dispatch/live-jobs?screen=live-jobs", LIVE_NOW];

/** [name, page, what else is in the address, words that must show, and whether the page's own top is there] */
const STATES = [
  ["clients", CLIENTS, "", /Hannah Morales/],
  ["clients-open", CLIENTS, `&open=${clients.ids.hannah}`, /Open the whole page/],
  ["clients-none", CLIENTS, "&clients=none", /No clients yet/],
  ["clients-no-match", CLIENTS, "&q=zzz", /Nobody matches/],
  ["clients-loading", CLIENTS, "&wait=clients:directory,clients:needYou,clients:overview", /Clients/],
  ["clients-office", CLIENTS, "&role=office", /Hannah Morales/],
  ["clients-missing", CLIENTS, "&open=nothing-like-this", /Hannah Morales/],
  ["applicants", APPLICANTS, "", /Sam Ortiz with a much longer name than usual/],
  ["applicants-open", APPLICANTS, `&peek=${applicant(0)}`, /Open the full application/],
  ["applicants-no-match", APPLICANTS, "&stage=decision_pending&result=mismatch", /Nobody matches/],
  ["applicants-loading", APPLICANTS, "&wait=applicantSearch:page", /Applicants/],
  ["applicants-board", APPLICANTS, "&layout=board", /Screening/],
  ["applicants-newest", NEWEST, "", /Maria Lopez/],
  ["applicants-office", APPLICANTS, "&role=office", /Dana Cole/],
  ["live-map", LIVE, "", /7 jobs/],
  ["live-list", LIVE, "&view=list", /Halcyon Dental and Orthodontics/],
  ["live-list-open", LIVE, `&view=list&visit=${visit(2)}`, /Next action/],
  ["live-board", LIVE, "&view=board", /Every place is accepted/],
  ["live-none", LIVE, "&visits=none", /No visits are scheduled/],
  ["live-no-match", LIVE, "&view=list&status=submitted", /Nothing matches|No.*match/],
  ["live-loading", LIVE, "&visits=loading", /Live Jobs/],
  ["live-no-map", LIVE, "&map=off", /The map isn.t available right now/],
  ["live-office", LIVE, "&view=list&role=office", /Dana Whitfield/],
];
const WIDTHS = [1440, 1280, 1024, 768, 390];
const results = [];
async function check(name, [address, now], extra, width, run, { dark = false } = {}) {
  if (!only.test(name)) return;
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, timezoneId: "America/Chicago", reducedMotion: "reduce", hasTouch: width <= 768, isMobile: width === 390 });
  await context.clock.install({ time: now });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    await page.goto(`${base}${address}${extra}${dark ? "&theme=dark" : ""}`, { waitUntil: "load" });
    await page.clock.runFor(1500);
    await run(page);
    assert.deepEqual(errors, []);
    results.push([true, name]);
  } catch (error) {
    if (out) await page.screenshot({ path: `${out}/failed-${name.replace(/\W+/g, "-")}.png` }).catch(() => undefined);
    results.push([false, `${name}\n     ${String(error.message ?? error).split("\n").slice(0, 8).join("\n     ")}`]);
  }
  await context.close();
}
/** One heading, nothing wider than the screen, and every button of the page's own whole and on it. */
async function laidOut(page) {
  const found = await page.evaluate(() => {
    const seen = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
    const scrolls = (element) => { for (let at = element.parentElement; at && at.tagName !== "MAIN"; at = at.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(at).overflowX) && at.scrollWidth > at.clientWidth) return true; return false; };
    const main = document.querySelector("main");
    return {
      headings: [...document.querySelectorAll("h1")].filter(seen).length,
      wide: document.documentElement.scrollWidth - innerWidth,
      cut: [...main.querySelectorAll("button, a[href], input")].filter(seen).filter((element) => !scrolls(element)).filter((element) => { const box = element.getBoundingClientRect(); return box.width > 1 && (box.left < -1 || box.right > innerWidth + 1); }).map((element) => element.textContent || element.getAttribute("aria-label")),
    };
  });
  assert.deepEqual(found, { headings: 1, wide: 0, cut: [] });
}
async function scan(page) {
  await page.evaluate(axe);
  const faults = await page.evaluate(async () => (await window.axe.run({ include: [["main"], ...(document.querySelector('[role="dialog"][data-open]') ? [['[role="dialog"][data-open]']] : [])] }, { resultTypes: ["violations"], runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.map((one) => `${one.id}: ${one.nodes.slice(0, 2).map((node) => node.html.slice(0, 200)).join(" / ")}`));
  assert.deepEqual(faults, []);
}
const param = (page, key) => new URL(page.url()).searchParams.get(key);
const at = (page) => page.evaluate(() => document.activeElement?.getAttribute("data-record") ?? document.activeElement?.getAttribute("aria-label"));
const settled = (page) => page.clock.runFor(700);

const JOBS = [
  ...STATES.flatMap(([name, where, extra, words]) => WIDTHS.map((width) => () => check(`${name} at ${width}`, where, extra, width, async (page) => {
    await page.getByText(words).filter({ visible: true }).first().waitFor();
    await settled(page);
    await laidOut(page);
    if (width === 1440 || width === 390) await scan(page);
    if (out) await page.screenshot({ path: `${out}/${name}-${width}.png` });
  }))),
  ...[["clients", CLIENTS, `&open=${clients.ids.hannah}`], ["applicants", APPLICANTS, `&peek=${applicant(0)}`], ["live", LIVE, `&view=list&visit=${visit(2)}`]].map(([name, where, extra]) => () => check(`${name} in the dark theme`, where, extra, 1440, async (page) => (await settled(page), await laidOut(page), await scan(page)), { dark: true })),

  // The same three things on each list: the keyboard opens and closes, Back closes, and what was typed in the search stays.
  ...[["clients", CLIENTS, "open", clients.ids.hannah, "Client"], ["applicants", APPLICANTS, "peek", applicant(1), "Applicant"], ["live", [`${LIVE[0]}&view=list`, LIVE[1]], "visit", visit(4), "Visit"]].map(([name, where, key, id, label]) => () => check(`${name}: opened by keyboard, closed by Escape to the same row, and by Back`, where, "", 1440, async (page) => {
    const row = page.locator(`[data-record="${id}"]`);
    const panel = page.getByRole("complementary", { name: label, exact: true });
    await row.focus();
    await page.keyboard.press("Enter");
    await panel.waitFor();
    assert.equal(param(page, key), id);
    assert.ok(await panel.evaluate((element) => element.contains(document.activeElement)), "the keyboard is in the panel");
    const box = await panel.boundingBox();
    assert.ok(box.y + box.height <= 900, "the whole panel is on the screen");
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    assert.equal(param(page, key), null);
    await settled(page);
    assert.equal(await at(page), id);
    await row.click();
    await panel.waitFor();
    await page.goBack();
    await panel.waitFor({ state: "detached" });
    await page.goForward();
    await panel.waitFor();
    // Its own link opens the same one.
    await page.goto(`${base}${where[0]}&${key}=${id}`, { waitUntil: "load" });
    await page.clock.runFor(1500);
    await panel.waitFor();
  })),
  () => check("a typed name never reaches the address, and what it hides is said", APPLICANTS, "", 1440, async (page) => {
    await page.getByRole("searchbox").fill("ortiz");
    await page.clock.runFor(800);
    await page.getByTestId("match-count").getByText(/^1 of 10 applicants/).waitFor();
    assert.ok(!/ortiz/i.test(page.url()));
  }),
  () => check("the same for a client's name on Live Jobs", LIVE, "&view=list", 1440, async (page) => {
    await page.getByRole("searchbox").fill("priya");
    await page.clock.runFor(800);
    await page.getByText("1 of 7 jobs").waitFor();
    assert.ok(!/priya/i.test(page.url()));
    await page.getByRole("button", { name: /^Needs attention/ }).click();
    assert.equal(await page.getByRole("searchbox").inputValue(), "priya");
  }),
  () => check("the other lists of applicants are behind the three dots", APPLICANTS, "", 1440, async (page) => {
    await page.getByRole("button", { name: "More for applicants" }).click();
    for (const name of ["Choose several", "Decisions", "Offers", "New cleaners"]) await page.getByRole("menuitem", { name }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Add applicants" }).click();
    for (const name of [/by hand/i, /file/i]) await page.getByRole("menuitem", { name }).first().waitFor();
  }),
  // The sidebar folded gives the page the room back, and the record moves from over the list to beside it.
  () => check("a folded sidebar makes room beside the list", CLIENTS, `&open=${clients.ids.hannah}`, 1180, async (page) => {
    const [panel, sheet] = [page.getByTestId("record-panel"), page.getByTestId("record-sheet")];
    const count = async () => [await panel.count(), await sheet.count()];
    const before = await count();
    assert.equal(before[0] + before[1], 1);
    await page.setViewportSize({ width: 1024, height: 900 });
    await settled(page);
    assert.deepEqual(await count(), [0, 1]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await settled(page);
    await page.waitForTimeout(300);
    assert.deepEqual(await count(), [1, 0], "one or the other, never both");
    await laidOut(page);
  }),
  () => check("on a phone the open record, the menu and the chat are never open together", CLIENTS, "&dock=1", 390, async (page) => {
    const sheet = page.getByTestId("record-sheet");
    const dialogs = () => page.locator('[role="dialog"][data-open]').count();
    await page.locator(`[data-record="${clients.ids.hannah}"]`).tap();
    await sheet.waitFor();
    await settled(page);
    assert.equal(await dialogs(), 1);
    // All of the page behind it, the menu button and the chat among it, is out of reach until it closes.
    assert.ok(await page.evaluate(() => { const menu = [...document.querySelectorAll("button")].find((one) => /menu/i.test(one.getAttribute("aria-label") ?? "")); const box = menu.getBoundingClientRect(); return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) !== menu && !menu.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)); }));
    for (let i = 0; i < 20; i += 1) { await page.keyboard.press("Tab"); await settled(page); }
    assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="record-sheet"]'))), "the keyboard stays in the record");
    await page.keyboard.press("Escape");
    await settled(page);
    await sheet.waitFor({ state: "detached" });
    await page.getByRole("button", { name: /menu/i }).first().tap();
    await settled(page);
    assert.equal(await dialogs(), 1);
    await page.getByRole("link", { name: "Clients" }).first().waitFor();
  }),
  // The round Chat button floats over the corner. The last button of an open record is never under it.
  ...[["clients", CLIENTS, `&open=${clients.ids.hannah}`], ["applicants", APPLICANTS, `&peek=${applicant(0)}`], ["live", LIVE, `&view=list&visit=${visit(2)}`]].map(([name, where, extra]) => () => check(`${name}: the Chat button covers nothing in the open record`, where, `${extra}&dock=1`, 1280, async (page) => {
    const chat = page.locator("[data-chat-launcher]");
    await chat.waitFor();
    await laidOut(page);
    const under = await page.getByTestId("record-panel").evaluate((panel) => {
      for (const one of [panel, ...panel.querySelectorAll("*")]) if (one.scrollHeight > one.clientHeight + 1) one.scrollTop = one.scrollHeight;
      const last = [...panel.querySelectorAll("button, a[href]")].filter((one) => one.getClientRects().length).sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
      const [box, dot] = [last.getBoundingClientRect(), document.querySelector("[data-chat-launcher]").getBoundingClientRect()];
      return box.bottom > dot.top && box.top < dot.bottom && box.right > dot.left && box.left < dot.right ? last.textContent : null;
    });
    assert.equal(under, null);
    if (out) await page.screenshot({ path: `${out}/${name}-dock-1280.png` });
  })),
];
await Promise.all([0, 1, 2].map(async () => {
  for (let job = JOBS.shift(); job; job = JOBS.shift()) await job();
}));
await close();
for (const [ok, name] of results.filter(([ok]) => !ok)) console.log(`${ok ? "✓" : "✗"} ${name}`);
console.log(`\n${results.filter(([ok]) => ok).length} passed, ${results.filter(([ok]) => !ok).length} failed`);
process.exit(results.every(([ok]) => ok) ? 0 : 1);
