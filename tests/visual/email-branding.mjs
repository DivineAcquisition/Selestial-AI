/**
 * Settings › Email branding, pressed in a real browser: `node tests/visual/email-branding.mjs [screenshot-directory]`. The
 * records are made up (./branding-fixture.ts) and every change is only written to window.__calls: nothing is sent.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";

import { base, browser, close } from "./app-server.mjs";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const PAGE = "/app/settings/email-branding?screen=settings-email-branding";

/** A made-up company's wide logo, as a PNG. */
const drawing = await browser.newPage({ viewport: { width: 400, height: 100 } });
await drawing.setContent(`<body style="margin:0;display:flex;align-items:center;gap:14px;height:100px;font:700 40px Arial;color:#12395c"><svg width="72" height="72" viewBox="0 0 72 72"><circle cx="36" cy="36" r="34" fill="#12395c"/><path d="M12 42q12-12 24 0t24 0" stroke="#8fd3ff" stroke-width="6" fill="none"/></svg>Harbor Clean</body>`);
const logo = await drawing.screenshot({ omitBackground: true });
await drawing.close();

const results = [];
async function check(name, address, run, { width = 1440, dark = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: dark ? "dark" : "light" });
  await context.route("**/made-up-logo.png", (route) => route.fulfill({ body: logo, contentType: "image/png" }));
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    await page.goto(`${base}${address}${dark ? "&theme=dark" : ""}`, { waitUntil: "load" });
    await page.getByRole("heading", { level: 1, name: "Email branding" }).waitFor();
    await run(page);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "wider than the screen");
    if (shots) await page.screenshot({ path: path.join(shots, `${name.replace(/\W+/g, "-")}-${width}-${dark ? "dark" : "light"}.png`), fullPage: true });
    assert.deepEqual(errors, []);
    results.push([true, `${name} (${width}${dark ? ", dark" : ""})`]);
  } catch (error) {
    results.push([false, `${name} (${width}${dark ? ", dark" : ""})\n     ${String(error.message ?? error).split("\n").slice(0, 4).join("\n     ")}`]);
  }
  await context.close();
}
const calls = (page, name) => page.evaluate((wanted) => (window.__calls ?? []).filter((call) => call.name === wanted).map((call) => call.args), name);
const called = (page, name) => page.waitForFunction((wanted) => (window.__calls ?? []).some((call) => call.name === wanted), name);
const email = (page) => page.frameLocator('iframe[title^="Sample email"]');
const shows = (page, words) => page.waitForFunction((wanted) => [...document.querySelectorAll("iframe")].some((frame) => frame.srcdoc.includes(wanted)), words);

for (const size of [{ width: 1440 }, { width: 390 }, { width: 1440, dark: true }, { width: 390, dark: true }]) {
  await check("nothing chosen", PAGE, async () => {}, size);
  await check("saved banner", `${PAGE}&shows=set`, async (page) => {
    if (size.width === 390) await page.getByText("Preview", { exact: true }).first().click();
    await email(page).getByRole("img", { name: "Harbor Clean Co." }).waitFor();
    const button = email(page).getByRole("link", { name: "Manage booking" });
    assert.equal(await button.evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(122, 31, 92)");
    await email(page).getByText("1420 Harbor Ave, Chicago, IL 60601").waitFor();
  }, size);
}
await check("a color typed shows in the preview, a light one can't be saved, and a save sends what was chosen", PAGE, async (page) => {
  const accent = page.getByRole("textbox", { name: "Accent color code" });
  const save = page.getByRole("button", { name: "Save changes" });
  await accent.fill("#FFFF66");
  await page.getByText("The accent color is too light to read. Choose a darker shade.").first().waitFor();
  assert.ok(await save.isDisabled());
  await accent.fill("#1F3A93");
  await shows(page, "background-color:#1F3A93");
  assert.ok(await page.getByRole("button", { name: "Send a test to myself" }).isDisabled(), "a test uses what is saved");
  await save.click();
  await called(page, "emailBranding:save");
  assert.deepEqual(await calls(page, "emailBranding:save"), [{ companyId: "company_visual", baseRevision: 0, choices: { logoSource: "company", accent: "#1F3A93", header: "light", layout: "classic", logoAlign: "left" } }]);
});
await check("back to the standard look, then a test to the Owner", `${PAGE}&shows=set`, async (page) => {
  await page.getByRole("button", { name: "Back to the standard look" }).click();
  await shows(page, "background-color:#0B5D3B");
  await page.getByRole("button", { name: "Discard changes" }).click();
  await shows(page, "background-color:#7A1F5C");
  await page.getByRole("button", { name: "Send a test to myself" }).click();
  await called(page, "managedEmail:sendTest");
  assert.equal((await calls(page, "managedEmail:sendTest"))[0].show, "branding");
});
await check("a Manager looks and changes nothing", `${PAGE}&shows=off&role=manager`, async (page) => {
  await page.getByText("Only the Owner can change these settings. You can view them.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Save changes" }).count(), 0);
  assert.ok(await page.getByRole("textbox", { name: "Accent color code" }).isDisabled());
});
await close();
for (const [ok, name] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
process.exit(results.some(([ok]) => !ok) ? 1 : 0);
