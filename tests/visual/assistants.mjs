/**
 * Settings › Assistants in a real browser, by keyboard alone: `node tests/visual/assistants.mjs [screenshot-dir]`. The Owner gives an
 * assistant read-only access, sees the token once, closes it and finds it nowhere on the page; then revokes access, with
 * a question first. Everything is made up (./app-fixture.ts) and nothing is sent.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";

import { base, browser, close } from "./app-server.mjs";

const TOKEN = "smcp_made-up-token-for-this-check";
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
const press = async (name, role = "button") => {
  await page.getByRole(role, { name }).first().focus();
  await page.keyboard.press("Enter");
};
const calls = (name) => page.evaluate((wanted) => (window.__calls ?? []).filter((call) => call.name === wanted).map((call) => call.args), name);
try {
  await page.goto(`${base}/app/settings/assistants?screen=settings-assistants`, { waitUntil: "networkidle" });
  await page.evaluate((token) => (window.__afterCall = { "mcpAccess:createToken": () => ({ token }), "mcpAccess:revokeToken": () => null }), TOKEN);
  await press("Give an assistant access");
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  await dialog.getByLabel(/^Name/).focus();
  await page.keyboard.type("Claude Code");
  await page.keyboard.press("Enter");
  await page.getByRole("dialog", { name: "Your access token" }).waitFor();
  assert.deepEqual((await calls("mcpAccess:createToken")).map(({ name, scopes, days }) => ({ name, scopes, days })), [{ name: "Claude Code", scopes: ["objectives:read", "capacity:read"], days: 30 }], "read-only unless drafting is chosen");
  assert.equal(await page.locator("#developer-secret").inputValue(), TOKEN);
  await press(/stored it/);
  // The form and the token's box fade out together, so there can be two of them on the way.
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
  assert.ok(!(await page.content()).includes(TOKEN), "the token is gone once the box is closed");
  await press("Revoke Planning helper");
  await page.getByRole("alertdialog").waitFor();
  assert.equal((await calls("mcpAccess:revokeToken")).length, 0, "nothing is revoked before the answer");
  await press("Revoke access");
  await page.getByRole("alertdialog").waitFor({ state: "detached" });
  assert.deepEqual((await calls("mcpAccess:revokeToken")).map((args) => args.tokenId), ["mcp2"]);
  assert.deepEqual(errors, []);
  console.log("ok   Assistants by keyboard: read-only access, a token shown once, and revoking");
} catch (error) {
  if (process.argv[2]) {
    mkdirSync(process.argv[2], { recursive: true });
    await page.screenshot({ path: path.join(process.argv[2], "assistants.png"), fullPage: true });
  }
  throw error;
} finally {
  await context.close();
  await close();
}
