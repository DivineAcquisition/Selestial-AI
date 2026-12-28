/**
 * Presses every button on every drawn page, one at a time on a fresh page, and reports any that does nothing:
 * `node tests/visual/press-everything.mjs [name-pattern]` (PRESS_PART=2/4 does a quarter of them). A press must change what is on the page, move to another
 * address, call the backend (window.__calls), open a file chooser or a dialog, or write to the clipboard. It also follows
 * nothing off the page: a link is only checked for having somewhere to go. The records are the test ones, so nothing is
 * sent, bought or changed. What may do nothing on purpose is listed in QUIET, with why.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { base, browser, close } from "./app-server.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const listed = readFileSync(path.join(here, "app.mjs"), "utf8");
const SCREENS = [...listed.matchAll(/^ {2}\["([\w-]+)", "([^"]+)", "([\w-]+)"(?:, "([^"]*)")?\],/gm)].map((m) => ({ name: m[1], address: m[2], screen: m[3], extra: m[4] ?? "" })).filter((row) => !row.extra.includes("act=") && !/^(controls|controls-dialog|site-buttons|agent-art)$/.test(row.name));
const [part, parts] = (process.env.PRESS_PART ?? "1/1").split("/").map(Number);
const wanted = SCREENS.filter((row) => !process.argv[2] || new RegExp(process.argv[2]).test(row.name)).filter((_, index) => index % parts === part - 1);
const clockOf = (screen) => (screen.startsWith("retention-") ? JSON.parse(readFileSync(path.join(here, "../fixtures/retentionScreens.json"), "utf8")).now : screen.startsWith("prospector") || screen.startsWith("commercial") ? JSON.parse(readFileSync(path.join(here, "../fixtures/prospectorScreens.json"), "utf8")).recordedAt : screen === "performance" ? Date.UTC(2026, 11, 18, 13, 5) : Date.UTC(2026, 11, 14, 15, 0));

/** Presses that rightly change nothing here, by what they are. */
const QUIET = [
  /^(Close|Dismiss)$/,
  // Its words are shown by hovering or focusing it (finance/overview.tsx), which the pointer has already done.
  /^How .+ is counted$/,
  // These samples are drawn on their own, with nothing behind them to close or to buy (app-entry.tsx).
  /^(Return to Usage|Upgrade to Recruiter)$/,
];
const PRESSABLE = 'button:not(:disabled):not([aria-disabled="true"]), [role="button"]:not([aria-disabled="true"]), summary, [role="tab"], [role="switch"]:not(:disabled):not([data-disabled]):not([aria-disabled="true"]), [role="checkbox"]:not([data-disabled]):not([aria-disabled="true"]), [role="radio"]';

async function open(row) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: "America/Chicago", permissions: ["clipboard-read", "clipboard-write"] });
  await context.clock.install({ time: clockOf(row.screen) });
  const page = await context.newPage();
  page.setDefaultTimeout(3000);
  page.on("dialog", (dialog) => void dialog.dismiss().catch(() => undefined));
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error).slice(0, 200)));
  await page.goto(`${base}${row.address}?screen=${row.screen}&dock=1${row.extra ? `&${row.extra}` : ""}`, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("main, h1, form") && !document.querySelector('main [aria-busy="true"]:only-child'), undefined, { timeout: 4000 }).catch(() => undefined);
  await page.clock.runFor(200).catch(() => undefined);
  await page.waitForTimeout(60);
  await page.evaluate(() => {
    // A folded part is opened first, so what is inside it is pressed too.
    for (const part of document.querySelectorAll("main details:not([open])")) part.open = true;
    window.__seen = 0;
    const count = () => (window.__seen += 1);
    const root = document.body;
    // Only what a person would notice counts: text, structure, or a state said to a screen reader; never a hover style.
    new MutationObserver((records) => records.forEach((r) => (r.type !== "attributes" || !["class", "style", "data-hover", "data-focus", "data-focused", "tabindex", "data-pressed", "data-focus-visible"].includes(r.attributeName) ? count() : undefined))).observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
    document.addEventListener("input", count, true);
    document.addEventListener("change", count, true);
    for (const type of ["file"]) document.addEventListener("click", (e) => (e.target instanceof HTMLInputElement && e.target.type === type ? count() : undefined), true);
    // A file handed to the person, and a part of the page lit up or scrolled to, are answers too.
    document.addEventListener("scroll", count, true);
    const [link, light] = [HTMLAnchorElement.prototype.click, Element.prototype.animate];
    HTMLAnchorElement.prototype.click = function () { count(); if (!this.download) link.call(this); };
    Element.prototype.animate = function (...args) { count(); return light.apply(this, args); };
    // The browser says itself what a form is missing.
    document.addEventListener("invalid", count, true);
    const print = window.print;
    window.print = () => (count(), print);
    window.open = () => (count(), null);
  });
  return { context, page, errors };
}
/** The page's own controls: not the menu, the bar on top or the chat button, which every page shares. */
const controls = (page) =>
  page.evaluate((selector) => {
    // With a window open over the page, only what is in the window can be pressed.
    const windows = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter((node) => node.getClientRects().length > 0 && !node.closest("[data-agent-chat]"));
    const inPage = (node) => (windows.length ? windows.at(-1).contains(node) : node.closest("main") || !document.querySelector("main"));
    // Records shown read only: the choices in them are held on purpose, and only what opens something can be pressed.
    const held = (node) => node.closest("[data-read-only-records]") && /^(checkbox|switch|radio)$/.test(node.getAttribute("role") ?? "");
    const chosen = (node) => ["aria-selected", "aria-pressed"].some((name) => node.getAttribute(name) === "true") || node.getAttribute("aria-current") !== null || (node.getAttribute("role") === "radio" && node.getAttribute("aria-checked") === "true");
    return [...document.querySelectorAll(selector)].map((node, index) => ({ node, index })).filter(({ node }) => inPage(node) && !held(node) && node.checkVisibility({ visibilityProperty: true })).map(({ node, index }) => ({ index, name: (node.getAttribute("aria-label") || node.textContent || document.getElementById(node.getAttribute("aria-labelledby") ?? "")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 70), selected: chosen(node) }));
  }, PRESSABLE);

/** Each finding is said as it is found, so a run that is stopped still leaves what it saw. */
const found = (title) => Object.assign([], { push(row) { console.error(`${title}: ${row}`); return Array.prototype.push.call(this, row); } });
const nothing = found("nothing"), broke = found("broke"), nowhere = found("nowhere");
let pressed = 0;
async function screen(row) {
  let first;
  try {
    first = await open(row);
  } catch (error) {
    broke.push(`${row.name}: didn't open. ${String(error).slice(0, 120)}`);
    return;
  }
  const list = (await controls(first.page)).filter((item) => !item.selected);
  for (const link of await first.page.evaluate(() => [...document.querySelectorAll("main a")].filter((a) => !a.getAttribute("href") || a.getAttribute("href") === "#").map((a) => (a.textContent ?? "").trim().slice(0, 60)))) nowhere.push(`${row.name}: ${link}`);
  await first.context.close();
  // The same control repeated down a list is the same control: three of a name are enough.
  const seen = new Map();
  for (const item of list) {
    const key = item.name.replace(/\d+/g, "#");
    seen.set(key, (seen.get(key) ?? 0) + 1);
    if (seen.get(key) > 2 || QUIET.some((rule) => rule.test(item.name))) continue;
    const { context, page, errors } = await open(row);
    try {
      const target = page.locator(PRESSABLE).nth(item.index);
      const before = await page.evaluate(() => ({ url: location.href, calls: (window.__calls ?? []).length }));
      const chooser = page.waitForEvent("filechooser", { timeout: 700 }).then(() => true, () => false);
      await target.scrollIntoViewIfNeeded().catch(() => undefined);
      await page.evaluate(() => (window.__seen = 0));
      // Some approvals are held, not tapped, so that nothing goes out by accident.
      if (/^Hold to/.test(item.name)) {
        await target.hover();
        await page.mouse.down();
        await page.clock.runFor(1600);
        await page.waitForTimeout(1500);
        await page.mouse.up();
      } else if (await target.evaluate((node) => Boolean(node.closest("label") && node.closest(".sr-only")))) await target.locator("xpath=ancestor::label[1]").click({ timeout: 2500 });
      else await target.click({ timeout: 2500 });
      await page.clock.runFor(350).catch(() => undefined);
      await page.waitForTimeout(90);
      const after = await page.evaluate(() => ({ url: location.href, calls: (window.__calls ?? []).length, seen: window.__seen })).catch(() => ({ moved: true }));
      pressed += 1;
      const did = after.moved || after.url !== before.url || after.calls > before.calls || after.seen > 0 || (await chooser);
      if (!did) nothing.push(`${row.name}: “${item.name}”`);
      if (errors.length) broke.push(`${row.name}: “${item.name}” ${errors[0]}`);
    } catch (error) {
      const words = String(error?.message ?? error).split("\n")[0].slice(0, 140);
      broke.push(`${row.name}: “${item.name}” couldn't be pressed. ${words}`);
    }
    await context.close();
  }
}
const queue = [...wanted];
await Promise.all(Array.from({ length: Number(process.env.PRESS_WORKERS) || 4 }, async () => { for (let row = queue.shift(); row; row = queue.shift()) { await screen(row); console.error(`${wanted.length - queue.length}/${wanted.length} ${row.name}`); } }));
await close();
console.log(`${wanted.length} pages, ${pressed} controls pressed.`);
for (const [title, rows] of [["Did nothing", nothing], ["Broke or couldn't be pressed", broke], ["Links with nowhere to go", nowhere]]) {
  console.log(`\n${title}: ${rows.length}`);
  rows.forEach((row) => console.log(`  ${row}`));
}
process.exit(nothing.length + nowhere.length ? 1 : 0);
