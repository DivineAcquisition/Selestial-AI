/**
 * The simplified screens, signed in: real pages, a real browser, the real sign-in service and a backend.
 *
 *   NODE_USE_ENV_PROXY=1 CLERK_SECRET_KEY=... node tests/e2e/ux-screens.mjs [screenshot-directory]
 *
 * Needs the app running (AUTH_E2E_BASE, default http://localhost:3200) against a DEVELOPMENT sign-in instance
 * and a test backend. It makes one test person ("+clerk_test@example.com": no email is sent) with a new
 * company, and removes the person at the end. The company stays in the test backend.
 *
 * What it checks (docs/ux-simplification/README.md):
 *  - each Playbook and setup screen opens signed in, with its heading and no page error;
 *  - Payments setup: Save is off until a change, says unsaved then "Saved.", and the backend keeps the value;
 *  - leaving with an unsaved change asks first, and staying keeps the typing;
 *  - a new expense category saved twice is kept once.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";

import { assertDevelopment, BASE, CODE, expect, makePerson, passBotCheck, removePerson, reporter, skipWelcomeVideo } from "./auth-lib.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const shots = process.argv[2] ?? null;
if (shots) mkdirSync(shots, { recursive: true });

const run = Date.now().toString(36);
let page = null;
const errors = [];
const report = reporter(async (count) => {
  if (shots && page && !page.isClosed()) await page.screenshot({ path: `${shots}/fail-${count}.png` }).catch(() => undefined);
});
const browser = await chromium.launch({
  proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "localhost,127.0.0.1" } : undefined,
});

/** The screens this work changed, by address and the heading each one opens with. */
const SCREENS = [
  ["/app/agents/sales/playbook", /Playbook/],
  ["/app/agents/retention/playbook", /Playbook/],
  ["/app/agents/dispatch/playbook", /Playbook/],
  ["/app/agents/quality/playbook", /Playbook/],
  ["/app/agents/customer-care/care-setup", /./],
  ["/app/agents/marketing/playbook", /Playbook/],
  ["/app/agents/marketing/setup", /./],
  ["/app/agents/recruiter/playbook", /Playbook/],
  ["/app/agents/recruiter/hiring-setup", /./],
  ["/app/agents/quality/standards", /./],
  ["/app/services/setup", /./],
  ["/app/finance/setup", /./],
  ["/app/agreements/templates", /./],
  ["/app/settings/business", /./],
];

async function open(path) {
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  await page.locator("h1").first().waitFor({ timeout: 30000 });
}
const settles = async (read, want, what, timeout = 15000) => {
  const until = Date.now() + timeout;
  let got;
  while (Date.now() < until) {
    got = await read();
    if (got === want) return;
    await page.waitForTimeout(200);
  }
  throw new Error(`${what}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
};

const owner = await makePerson(run, "ux", `Tidy-ux-Harbor-${run}-91`, "Uma Owner");
try {
  await assertDevelopment();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true });
  await passBotCheck(ctx);
  await skipWelcomeVideo(ctx);
  page = await ctx.newPage();
  page.on("pageerror", (error) => errors.push(`${new URL(page.url()).pathname}: ${String(error.message).split("\n")[0]}`));

  await report.check("signs in and creates a company", async () => {
    await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
    await page.getByLabel("Email").fill(owner.email);
    await page.getByLabel("Password", { exact: true }).fill(owner.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForFunction(() => !location.pathname.startsWith("/login") || document.querySelector("h1")?.textContent === "Confirm it is you.", null, { timeout: 30000 });
    if ((await page.locator("h1").first().innerText()) === "Confirm it is you.") {
      await page.getByLabel("Code").fill(CODE);
      await page.getByRole("button", { name: "Continue", exact: true }).click();
    }
    await page.getByLabel("Company name").fill(`UX Check ${run}`);
    await page.getByLabel("Time zone").fill("America/Chicago");
    await page.getByRole("option", { name: /Central Time/ }).first().click();
    await page.getByRole("checkbox", { name: /I accept the/ }).first().click();
    await page.getByRole("button", { name: "Create company" }).click();
    await page.getByRole("button", { name: "Save and exit" }).first().click({ timeout: 45000 });
    await page.getByRole("button", { name: "Save and open my workspace" }).click({ timeout: 15000 });
    await page.getByRole("button", { name: /Account menu/ }).waitFor({ timeout: 45000 });
  });

  for (const [path, heading] of SCREENS) {
    await report.check(`${path} opens signed in, with its heading and no page error`, async () => {
      const before = errors.length;
      await open(path);
      const title = (await page.locator("h1").first().innerText()).trim();
      expect(heading.test(title), `Heading was "${title}"`);
      expect((await page.getByText(/Something went wrong|Application error/).count()) === 0, "An error screen showed");
      expect(errors.length === before, `Page errors: ${errors.slice(before).join(" | ")}`);
    });
  }

  const note = `Checks to UX Check ${run}.`;
  await report.check("payments setup: Save is off until a change, says unsaved then Saved., and the backend keeps it", async () => {
    await open("/app/finance/setup");
    const save = page.getByRole("button", { name: "Save invoice settings" });
    await save.waitFor({ timeout: 30000 });
    expect(await save.isDisabled(), "Save was on before any change");
    await page.getByRole("textbox", { name: "Note on every invoice" }).fill(note);
    await page.getByText("You have unsaved changes.").first().waitFor({ timeout: 5000 });
    expect(!(await save.isDisabled()), "Save stayed off after a change");
    await save.click();
    await page.getByRole("status").filter({ hasText: /^Saved\.$/ }).first().waitFor({ timeout: 15000 });
    await settles(() => save.isDisabled(), true, "Save right after saving");
    await page.reload({ waitUntil: "networkidle" });
    await settles(() => page.getByRole("textbox", { name: "Note on every invoice" }).inputValue(), note, "the note after reloading");
  });

  await report.check("leaving payments setup with an unsaved change asks first, and staying keeps the typing", async () => {
    await page.getByRole("textbox", { name: "Note on every invoice" }).fill(`${note} Not saved.`);
    await page.locator('nav[aria-label="Main"] a[href="/app"]').first().click();
    const dialog = page.getByRole("alertdialog");
    await dialog.waitFor({ timeout: 5000 });
    await dialog.getByRole("button", { name: /Stay|Keep/ }).first().click();
    expect(new URL(page.url()).pathname === "/app/finance/setup", `Left to ${page.url()}`);
    await settles(() => page.getByRole("textbox", { name: "Note on every invoice" }).inputValue(), `${note} Not saved.`, "the typing after staying");
    await page.getByRole("textbox", { name: "Note on every invoice" }).fill(note);
  });

  await report.check("a new expense category saved twice is kept once", async () => {
    await open("/app/finance/setup");
    await page.locator("summary").filter({ hasText: "More options" }).first().click();
    const save = page.getByRole("button", { name: "Save categories" });
    await save.waitFor({ timeout: 15000 });
    const names = page.getByRole("textbox", { name: "Category name" });
    const startCount = await names.count();
    await page.getByRole("button", { name: "Add a category" }).click();
    await names.last().fill(`Gas ${run}`);
    // Save is also off while saving, so wait for the saved line before typing again.
    const savedLine = page.getByRole("status").filter({ hasText: /^Saved\.$/ });
    await save.click();
    await settles(() => savedLine.count(), 1, "Saved. after the first save");
    await names.last().fill(`Gas and tolls ${run}`);
    await settles(() => savedLine.count(), 0, "Saved. cleared by the edit");
    await save.click();
    await settles(() => savedLine.count(), 1, "Saved. after the second save");
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("summary").filter({ hasText: "More options" }).first().click();
    const values = await page.getByRole("textbox", { name: "Category name" }).evaluateAll((inputs) => inputs.map((input) => input.value));
    expect(values.length === startCount + 1, `Categories went from ${startCount} to ${values.length}`);
    expect(values.filter((value) => value.includes(run)).join() === `Gas and tolls ${run}`, `New categories: ${values.filter((value) => value.includes(run)).join(" | ")}`);
  });

  if (shots) await page.screenshot({ path: `${shots}/last.png` });
} finally {
  await removePerson(owner.id);
  await browser.close();
}
process.exit(report.done() ? 1 : 0);
