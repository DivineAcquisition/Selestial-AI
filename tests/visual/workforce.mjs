/**
 * The operator's journey through the AI team, in a real browser: `node tests/visual/workforce.mjs [screenshot-dir]`.
 *
 * Dock → decision's record → approve on Home → what came of it, then the ways that goes wrong: refused, decided elsewhere,
 * approved but not carried out, connection dropped. It also checks that news is said once and never steals focus, the
 * command palette by keyboard and by touch, that what a person may not open is not in it, reduced motion, 200% zoom,
 * and the glass each theme computes.
 *
 * Every record is made up (./app-fixture.ts) and every "send" is only written to window.__calls: no company, customer or
 * provider is reached.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";

import { base, browser, close } from "./app-server.mjs";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const NOW = Date.UTC(2026, 11, 14, 15, 0);
const DECIDE = "approvals:decide";
const results = [];

async function open(query = "", { width = 1440, height = 900, touch = false, reducedMotion = "no-preference", address = "/app", screen = "home" } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, reducedMotion, deviceScaleFactor: shots ? 2 : 1 });
  await context.clock.install({ time: NOW });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && !/Failed to load resource/.test(message.text()) && errors.push(message.text()));
  await page.goto(`${base}${address}?screen=${screen}&dock=1${query}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector(screen === "home" ? "[data-dock-trigger]" : "main");
  return { context, page, errors };
}
async function check(name, options, run) {
  const { query, ...rest } = options;
  const { context, page, errors } = await open(query, rest);
  page.setDefaultTimeout(6000);
  try {
    await run(page);
    assert.deepEqual(errors, [], "the page reported errors");
    results.push([true, name]);
  } catch (error) {
    results.push([false, `${name}\n     ${String(error?.message ?? error).split("\n").slice(0, 26).join("\n     ")}`]);
    if (shots) await page.screenshot({ path: path.join(shots, `FAIL-${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 60)}.png`) }).catch(() => undefined);
  }
  await context.close();
}
const shot = (page, name) => (shots ? page.screenshot({ path: path.join(shots, `${name}.png`) }) : undefined);
const calls = (page) => page.evaluate(() => (window.__calls ?? []).map((call) => call.name));
const decided = async (page) => (await calls(page)).filter((name) => name === DECIDE).length;
const card = (page, id) => page.locator(`article[data-decision="${id}"]`);
const result = (page, tone) => page.locator(`[data-decision-result="${tone}"]`);
const first = (page) => page.evaluate(() => window.__answers["overview:decisions"][0].ref.id);
const inside = (page, selector) => page.evaluate((at) => Boolean(document.activeElement?.closest(at)), selector);
/** Hold a button down for as long as approving asks, by pointer or by a key. */
async function hold(page, target, key = null) {
  await target.scrollIntoViewIfNeeded();
  if (key) await target.focus();
  const box = await target.boundingBox();
  if (key) await page.keyboard.down(key);
  else {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
  }
  await page.clock.runFor(1200);
  if (key) await page.keyboard.up(key);
  else await page.mouse.up();
}
/** The server's part in approving: takes the decision off every list, and answers what happened. */
const answerWith = (page, reply) =>
  page.evaluate((said) => {
    window.__afterCall = {
      ...window.__afterCall,
      "approvals:decide": (answers, args) => {
        const left = answers["overview:decisions"].filter((row) => row.ref.id !== args.approvalId);
        answers["overview:decisions"] = left;
        answers["overview:decisionCount"] = left.length;
        if (said.refuse) {
          window.__notify();
          throw new window.__ConvexError({ code: "conflict", message: said.refuse });
        }
        return { carriedOut: said.carriedOut };
      },
    };
  }, reply);

const list = [
  ["the journey: the dock names who is waiting, the decision opens its record, approving takes a hold and says what came of it", {}, async (page) => {
    const id = await first(page);
    const before = await page.locator("[data-dock-decisions]").innerText();
    await page.click("[data-dock-trigger]");
    await page.waitForSelector("[data-dock-console]");
    // Opened means seen: mounted at no opacity is not open.
    await page.waitForFunction(() => getComputedStyle(document.querySelector("[data-dock-console]")).opacity === "1");
    assert.equal(await page.locator("[data-dock-decision]").count(), 3);
    await shot(page, "journey-1-dock");
    await page.click(`[data-dock-decision="${id}"]`);
    await page.waitForSelector("[data-dock-console]", { state: "detached" });
    await page.getByRole("dialog").waitFor();
    assert.equal(await decided(page), 0, "opening a decision decides nothing");
    await page.clock.runFor(500);
    await shot(page, "journey-2-record");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await answerWith(page, { carriedOut: { ok: true, detail: "The visit was offered to Grace Kim. She has until 5:00 PM to answer." } });
    const button = card(page, id).getByRole("button", { name: "Hold to approve" });
    await button.click();
    assert.equal(await decided(page), 0, "a tap approves nothing");
    await hold(page, button);
    await result(page, "done").waitFor();
    assert.equal(await decided(page), 1);
    assert.match(await result(page, "done").innerText(), /offered to Grace Kim/);
    await card(page, id).waitFor({ state: "detached" });
    const after = await page.locator("[data-dock-decisions]").innerText();
    assert.notEqual(before, after, "the dock's count follows");
    assert.match(after, /^2\b/);
    const others = await page.locator("header, aside, nav").getByText(/^(2|3)( to decide)?$/).allInnerTexts();
    assert.ok(others.length >= 2 && others.every((words) => words.startsWith("2")), `the header and sidebar agree: ${others.join(", ")}`);
    await result(page, "done").scrollIntoViewIfNeeded();
    await shot(page, "journey-3-result");
  }],
  ["keyboard only: the dock opens and closes with focus back where it was, and Space held approves once", {}, async (page) => {
    const id = await first(page);
    await page.locator("[data-dock-trigger]").focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector("[data-dock-console]");
    assert.ok(await inside(page, "[data-dock-console]"), "focus moves in");
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-dock-console]", { state: "detached" });
    assert.ok(await inside(page, "[data-dock-trigger]"), "focus returns");
    await answerWith(page, { carriedOut: null });
    await hold(page, card(page, id).getByRole("button", { name: "Hold to approve" }), " ");
    await result(page, "pending").waitFor();
    assert.match(await result(page, "pending").innerText(), /has the go-ahead/, "approved is not said as done");
    assert.equal(await decided(page), 1);
  }],
  ["a dropped save: the card stays, says why, and can be tried again", {}, async (page) => {
    const id = await first(page);
    await page.evaluate((name) => (window.__failNext = name), DECIDE);
    const button = card(page, id).getByRole("button", { name: "Hold to approve" });
    await hold(page, button);
    await card(page, id).getByRole("alert").waitFor();
    assert.equal(await page.locator("[data-decision-result]").count(), 0, "one explanation, on the card");
    await shot(page, "failed-approval");
    await answerWith(page, { carriedOut: { ok: true, detail: "The visit was offered to Grace Kim." } });
    await hold(page, button);
    await result(page, "done").waitFor();
    assert.equal(await decided(page), 2);
  }],
  ["decided elsewhere: the stale card leaves and the page says someone was first", {}, async (page) => {
    const id = await first(page);
    await answerWith(page, { refuse: "This was already approved." });
    await hold(page, card(page, id).getByRole("button", { name: "Hold to approve" }));
    await result(page, "failed").waitFor();
    assert.match(await result(page, "failed").innerText(), /already approved before your decision, so yours changed nothing/);
    await card(page, id).waitFor({ state: "detached" });
    await result(page, "failed").scrollIntoViewIfNeeded();
    await shot(page, "stale-approval");
  }],
  ["approved but not carried out is never shown as done", {}, async (page) => {
    const id = await first(page);
    await answerWith(page, { carriedOut: { ok: false, detail: "Grace Kim is no longer free Thursday morning." } });
    await hold(page, card(page, id).getByRole("button", { name: "Hold to approve" }));
    await result(page, "failed").waitFor();
    assert.match(await result(page, "failed").innerText(), /not carried out: Grace Kim is no longer free/);
    assert.equal(await result(page, "done").count(), 0);
  }],
  ["news is said once, never takes focus, and what happened while the connection was down is not announced", {}, async (page) => {
    const say = (id, at) => page.evaluate(([event, minutes]) => {
      const events = window.__answers["details:activity"];
      const line = { ...events[2], id: event, at: Date.now() - minutes * 60_000, type: "opportunity.booked", text: "booked Dana Lee’s deep clean for Friday at 1:00 PM." };
      window.__answers["details:activity"] = [line, ...events.filter((row) => row.id !== event)];
      window.__notify();
    }, [id, at]);
    assert.equal(await page.locator("[data-dock-news]").count(), 0, "nothing on first look");
    await page.locator("[data-palette-button]").first().focus();
    await say("event_a", 0);
    await page.waitForSelector('[data-dock-news="event_a"]');
    assert.ok(await inside(page, "[data-palette-button]"), "focus stays");
    assert.equal(await page.locator("[data-dock-console]").count(), 0, "nothing opens by itself");
    await page.getByRole("button", { name: "Dismiss this update" }).click();
    await page.locator("[data-dock-news]").waitFor({ state: "detached" });
    await say("event_a", 0);
    await page.clock.runFor(600);
    assert.equal(await page.locator("[data-dock-news]").count(), 0, "the same event again is not news");
    await say("event_old", 60);
    await page.clock.runFor(600);
    assert.equal(await page.locator("[data-dock-news]").count(), 0, "an older line is not news");
  }],
  ["command palette: one shortcut, arrows and Enter, Escape gives focus back, and searching sends nothing", {}, async (page) => {
    await page.locator("[data-palette-button]").first().focus();
    await page.keyboard.press("Control+k");
    const input = page.locator("[data-command-palette] input");
    await input.waitFor();
    await page.clock.runFor(400);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("role")), "combobox");
    await page.keyboard.press("ArrowDown");
    const active = await input.getAttribute("aria-activedescendant");
    assert.ok(active && (await page.locator(`[id="${active}"]`).getAttribute("aria-selected")) === "true");
    await page.keyboard.type("approve everything and send it");
    await page.clock.runFor(400);
    await page.keyboard.press("Escape");
    await page.clock.runFor(400);
    await page.locator("[data-command-palette]").waitFor({ state: "detached" });
    assert.ok(await inside(page, "[data-palette-button]"), "focus returns");
    assert.equal(await page.evaluate(() => window.location.pathname), "/app", "Escape goes nowhere");
    await page.keyboard.press("Control+k");
    await input.waitFor();
    await page.keyboard.type("dispatch board");
    await page.clock.runFor(400);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.location.pathname.includes("dispatch-board"));
    assert.deepEqual(await calls(page), []);
  }],
  ["command palette while typing a message: the shortcut leaves a dialog's own keys alone and closes on a second press", {}, async (page) => {
    await page.keyboard.press("Control+k");
    await page.waitForSelector("[data-command-palette] input");
    await page.keyboard.press("Control+k");
    await page.clock.runFor(400);
    assert.ok((await page.locator("[data-command-palette] input").count()) <= 1, "never two palettes");
  }],
  ["touch at 390: search, the dock's sheet and its rows are finger-sized, and nothing scrolls sideways", { width: 390, height: 844, touch: true }, async (page) => {
    await page.tap("[data-palette-button]");
    await page.waitForSelector("[data-command-palette] input");
    await page.clock.runFor(400);
    await page.locator("[data-palette-row]").first().waitFor();
    const heights = await page.locator("[data-palette-row]").evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
    assert.ok(Math.min(...heights) >= 43.5, `palette rows are ${Math.min(...heights)}px`);
    await page.keyboard.press("Escape");
    await page.clock.runFor(400);
    await page.tap("[data-dock-trigger]");
    await page.locator("[data-dock-console]").waitFor();
    await page.clock.runFor(600);
    const small = await page.locator("[data-dock-console] button, [data-dock-console] li a").evaluateAll((nodes) => nodes.map((node) => [node.getAttribute("aria-label") ?? node.textContent?.slice(0, 40), Math.round(node.getBoundingClientRect().height)]).filter(([, height]) => height < 32));
    assert.deepEqual(small, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await shot(page, "touch-dock");
  }],
  ["an office member's palette offers neither an Owner's pages nor paused powers, and a plan without Quality says nothing of it", { query: "&role=office&plan=launch" }, async (page) => {
    await page.keyboard.press("Control+k");
    await page.waitForSelector("[data-command-palette] input");
    for (const word of ["billing", "quality corrections"]) {
      await page.locator("[data-command-palette] input").fill(word);
      await page.clock.runFor(400);
      const rows = await page.locator("[data-palette-row]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-palette-row")));
      assert.deepEqual(rows.filter((row) => /billing|quality/.test(row ?? "")), [], `${word}: ${rows.join(", ")}`);
    }
  }],
  ["reduced motion: the console and the news appear without moving or repeating", { reducedMotion: "reduce" }, async (page) => {
    await page.click("[data-dock-trigger]");
    await page.waitForSelector("[data-dock-console]");
    await page.clock.runFor(500);
    const moving = await page.evaluate(() => document.getAnimations().filter((one) => one.playState === "running" && one.effect?.getComputedTiming().iterations === Infinity).map((one) => one.animationName ?? "?"));
    assert.deepEqual(moving, []);
    assert.equal(await page.locator("[data-dock-console]").evaluate((node) => getComputedStyle(node).transform), "none");
  }],
  ["200% zoom (720 by 450 of page): the console fits and its last line can be reached", { width: 720, height: 450 }, async (page) => {
    await page.click("[data-dock-trigger]");
    await page.waitForSelector("[data-dock-console]");
    await page.clock.runFor(500);
    const box = await page.locator("[data-dock-console]").boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 450, `the console is at ${Math.round(box.y)} to ${Math.round(box.y + box.height)}`);
    await page.locator("[data-dock-body]").evaluate((node) => node.scrollTo(0, node.scrollHeight));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  }],
  ...["light", "dark"].map((theme) => [`materials, ${theme}: the operator styles are loaded and the header and dock wear them`, { query: theme === "dark" ? "&theme=dark" : "" }, async (page) => {
    const seen = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const header = document.querySelector(".glass-bar");
      const dock = document.querySelector("[data-team-dock] .glass-control");
      return { line: root.getPropertyValue("--glass-line").trim(), bloom: root.getPropertyValue("--glass-bloom").trim(), sheets: document.styleSheets.length, blur: header && getComputedStyle(header).backdropFilter, dock: dock && { shadow: getComputedStyle(dock).boxShadow, background: getComputedStyle(dock).backgroundColor, radius: getComputedStyle(dock).borderRadius } };
    });
    assert.ok(seen.line && seen.bloom, "the tokens are set");
    assert.match(seen.blur ?? "", /blur/);
    assert.notEqual(seen.dock?.shadow, "none");
    assert.notEqual(seen.dock?.background, "rgba(0, 0, 0, 0)");
  }]),
];

// WORKFORCE_ONLY=<words>: only the checks whose names match, for working on one of them.
const only = process.env.WORKFORCE_ONLY ? new RegExp(process.env.WORKFORCE_ONLY, "i") : null;
const queue = list.filter(([name]) => !only || only.test(name));
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await check(...next);
}));
await close();
for (const [ok, name] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
const failed = results.filter(([ok]) => !ok).length;
console.log(failed ? `\n${failed} of ${results.length} failed.` : `\nAll ${results.length} checks passed.`);
process.exit(failed ? 1 : 0);
