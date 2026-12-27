/**
 * The first questions on a new chat, pressed in a real browser: `node tests/visual/chat-openers.mjs`. The records are made up and nothing
 * is sent: every change is only written to window.__calls.
 */
import assert from "node:assert/strict";

import { base, browser, close } from "./app-server.mjs";

const results = [];
async function check(name, address, run, width = 1440) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: "America/Chicago" });
  await context.clock.install({ time: Date.UTC(2026, 11, 14, 15) });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    await page.goto(`${base}${address}`, { waitUntil: "load" });
    await run(page);
    assert.deepEqual(errors, []);
    results.push([true, name]);
  } catch (error) {
    results.push([false, `${name}\n     ${String(error.message ?? error).split("\n").slice(0, 4).join("\n     ")}`]);
  }
  await context.close();
}
const calls = (page, name) => page.evaluate((wanted) => (window.__calls ?? []).filter((call) => call.name === wanted).map((call) => call.args), name);
const CHAT = "/app/chat?screen=chat";
const questions = (page) => page.getByRole("list", { name: /^Suggestions/ }).getByRole("button");

await Promise.all([
  check("choosing a question fills the message box and sends nothing", CHAT, async (page) => {
    const first = (await questions(page).allInnerTexts())[0];
    await questions(page).first().click();
    assert.equal(await page.getByRole("textbox", { name: "Message Selestial AI" }).inputValue(), first);
    assert.equal(await questions(page).count(), 0);
    assert.deepEqual(await calls(page, "chat:send"), []);
  }),
  check("the questions are the server's, and nothing stands in for them when there are none", CHAT, async (page) => {
    const shown = await questions(page).allInnerTexts();
    assert.deepEqual(shown, await page.evaluate(() => window.__answers["chat:openers"]));
    await page.evaluate(() => { window.__answers["chat:openers"] = []; window.__notify(); });
    await questions(page).first().waitFor({ state: "detached" });
    assert.ok(await page.getByRole("textbox", { name: "Message Selestial AI" }).isVisible());
  }),
  check("they stay put when the minute changes, and one agent's never show under another", CHAT, async (page) => {
    const before = await questions(page).allInnerTexts();
    // The next minute's answer, and another agent's, haven't arrived.
    await page.evaluate(() => { delete window.__answers["chat:openers"]; });
    await page.clock.runFor(80_000);
    assert.deepEqual(await questions(page).allInnerTexts(), before);
    await page.getByRole("button", { name: /Sales/ }).and(page.locator(".chat-arc button")).click();
    await page.getByRole("textbox", { name: "Message Sales" }).waitFor();
    assert.equal(await questions(page).count(), 0);
  }),
]);
await close();
for (const [ok, name] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
process.exit(results.some(([ok]) => !ok) ? 1 : 0);
