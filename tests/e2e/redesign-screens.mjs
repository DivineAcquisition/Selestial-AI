/**
 * The redesigned screens, signed in: setup essentials, Home, Recruiter's overview and Applicants, in a real
 * browser against the real (development) sign-in service and a test backend.
 *
 *   NODE_USE_ENV_PROXY=1 CLERK_SECRET_KEY=... node tests/e2e/redesign-screens.mjs [screenshot-directory]
 *
 * Needs the app running (AUTH_E2E_BASE, default http://localhost:3200) and NEXT_PUBLIC_CONVEX_URL for the
 * same backend. It makes one test person ("+clerk_test@example.com": no email is sent) and removes them at
 * the end. Applicants are made-up test records, never real applicant messages.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";

import { ConvexHttpClient } from "convex/browser";

import { assertDevelopment, BASE, CODE, expect, makePerson, passBotCheck, removePerson, reporter } from "./auth-lib.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const shots = process.argv[2] ?? null;
if (shots) mkdirSync(shots, { recursive: true });
const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL ?? "http://127.0.0.1:3210";

const run = Date.now().toString(36);
let page = null;
const errors = [];
const report = reporter(async (count) => {
  if (shots && page && !page.isClosed()) await page.screenshot({ path: `${shots}/fail-${count}.png`, fullPage: true }).catch(() => undefined);
});
const shot = async (name) => (shots ? page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }) : undefined);
const noSidewaysScroll = async () => {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll <= width, `Page scrolls sideways: ${scroll} > ${width}`);
};
const browser = await chromium.launch({
  // A machine whose browser does not match this Playwright version can name it (PW_CHROMIUM).
  executablePath: process.env.PW_CHROMIUM || undefined,
  proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "<-loopback>,localhost,127.0.0.1" } : undefined,
});

/** A backend client signed in as the browser's person, for setting up test records. */
async function backend() {
  const token = await page.evaluate(() => window.Clerk.session.getToken({ template: "convex" }));
  const client = new ConvexHttpClient(CONVEX_URL);
  client.setAuth(token);
  return client;
}

const owner = await makePerson(run, "rd", `Tidy-rd-Harbor-${run}-91`, "Rae Owner");
try {
  await assertDevelopment();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true });
  await passBotCheck(ctx);
  page = await ctx.newPage();
  page.on("pageerror", (error) => errors.push(`${new URL(page.url()).pathname}: ${String(error.message).split("\n")[0]}`));
  const company = `Redesign Check ${run}`;

  await report.check("signs in and creates a company with a time zone", async () => {
    await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
    await page.getByLabel("Email").fill(owner.email);
    await page.getByLabel("Password", { exact: true }).fill(owner.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForFunction(() => !location.pathname.startsWith("/login") || document.querySelector("h1")?.textContent === "Confirm it is you", null, { timeout: 30000 });
    if ((await page.locator("h1").first().innerText()) === "Confirm it is you") {
      await page.getByLabel("Code").fill(CODE);
      await page.getByRole("button", { name: "Continue", exact: true }).click();
    }
    await page.getByLabel("Company name").fill(company);
    await page.getByLabel("Time zone").fill("America/Chicago");
    await page.getByRole("option", { name: /Central Time/ }).first().click();
    await page.getByRole("checkbox", { name: /I accept the/ }).first().click();
    await page.getByRole("button", { name: "Create company" }).click();
    await page.getByRole("heading", { name: /What would you like Selestial to help you accomplish first|Find and onboard cleaners/ }).first().waitFor({ timeout: 45000 });
  });

  await report.check("setup essentials confirms the name and time zone given at creation instead of asking again", async () => {
    await page.getByText("Find and onboard cleaners").first().click();
    await page.getByRole("button", { name: /^Continue/ }).first().click();
    await page.getByRole("heading", { name: "Confirm a few essentials" }).waitFor({ timeout: 20000 });
    expect(await page.getByRole("button", { name: "Change company name" }).isVisible(), "The company name is not shown to confirm");
    expect(await page.getByRole("button", { name: "Change time zone" }).isVisible(), "The time zone is not shown to confirm");
    expect((await page.locator("#setup-timezone").count()) === 0, "The time zone picker is asked again");
    expect(await page.getByText(company).first().isVisible(), "The company name is not shown");
    expect(await page.getByText(/Central Time/).first().isVisible(), "The time zone is not shown");
    // Nothing confirmed a location yet, so it is asked.
    await page.getByLabel(/Where you're based/).fill("Austin, TX");
    await shot("setup-essentials");
    // Change still opens the picker.
    await page.getByRole("button", { name: "Change time zone" }).click();
    expect(await page.locator("#setup-timezone").isVisible(), "Change did not open the time zone picker");
    await page.getByRole("button", { name: "Save and exit" }).first().click();
    await page.getByRole("button", { name: "Save and open my workspace" }).click({ timeout: 15000 });
    await page.getByRole("button", { name: /Account menu/ }).waitFor({ timeout: 45000 });
  });

  let companyId = null;
  await report.check("test applicants are added (made-up records)", async () => {
    const client = await backend();
    companyId = (await client.query("companies:mine", {})).find((row) => row.name === company)?.companyId;
    expect(companyId, "The new company was not found");
    const needId = await client.mutation("hiringNeeds:create", { companyId, title: "House Cleaner", responsibilities: "Clean homes to our checklist.", location: "Austin, TX", requiredAvailability: "Weekdays", engagement: "contractor", openings: 1 });
    for (const name of ["Jordan Sample", "Casey Example"]) await client.mutation("applications:addManually", { companyId, needId, name, email: `${name.split(" ")[0].toLowerCase()}-${run}+clerk_test@example.com` });
  });

  await report.check("Home opens with Needs you first and no page error", async () => {
    const before = errors.length;
    await page.goto(`${BASE}/app`, { waitUntil: "networkidle" });
    await page.getByText("Needs you").first().waitFor({ timeout: 30000 });
    const text = await page.locator("main").innerText();
    const at = ["Needs you", "In progress", "Recent activity"].map((word) => text.indexOf(word));
    expect(at.every((value) => value >= 0) && at[0] < at[1] && at[1] < at[2], `Home sections out of order: ${at.join(",")}`);
    const guides = text.indexOf("Getting started");
    expect(guides === -1 || at[0] < guides, "Getting started comes before Needs you");
    // Setup saves many times; Recent activity shows that as one line with a count, not a wall of repeats.
    const repeats = await page.getByText(/made a change/).count();
    expect(repeats <= 1, `"made a change" is listed ${repeats} times`);
    await noSidewaysScroll();
    await shot("home");
    expect(errors.length === before, `Page errors: ${errors.slice(before).join(" | ")}`);
  });

  await report.check("Recruiter overview answers needs you, working on and completed, with a way to find an applicant", async () => {
    const before = errors.length;
    await page.goto(`${BASE}/app/agents/recruiter`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: /Needs you/ }).first().waitFor({ timeout: 30000 });
    for (const heading of [/Working on/, /Completed/]) expect(await page.getByRole("heading", { name: heading }).first().isVisible(), `Missing section ${heading}`);
    await shot("recruiter-overview");
    expect(errors.length === before, `Page errors: ${errors.slice(before).join(" | ")}`);
  });

  await report.check("Applicants: one Add menu with every way to add, and add-by-hand opens its form", async () => {
    await page.goto(`${BASE}/app/agents/recruiter/applicants`, { waitUntil: "networkidle" });
    await page.getByText("Jordan Sample").first().waitFor({ timeout: 30000 });
    // The first press can land before the page is interactive: press again until the menu opens.
    const menu = page.getByRole("menuitem", { name: "Add one by hand" });
    for (let tries = 0; tries < 5 && !(await menu.isVisible()); tries += 1) {
      await page.getByRole("button", { name: "Add applicants" }).click();
      await menu.waitFor({ timeout: 3000 }).catch(() => undefined);
    }
    for (const item of ["Add one by hand", "Import from a file", "Send the application link"]) expect(await page.getByRole("menuitem", { name: item }).isVisible(), `Menu is missing "${item}"`);
    await shot("applicants-add-menu");
    await page.getByRole("menuitem", { name: "Add one by hand" }).click();
    expect(await page.getByRole("form", { name: "Add an applicant" }).isVisible(), "The add form did not open");
    await page.getByRole("form", { name: "Add an applicant" }).getByRole("button", { name: "Cancel" }).click();
  });

  await report.check("Applicants: search narrows the list and stays when the view changes", async () => {
    const search = page.getByRole("searchbox", { name: "Search applicants by name or role" });
    await search.fill("jordan");
    await page.waitForTimeout(300);
    expect(await page.getByText("Jordan Sample").first().isVisible(), "Jordan is not found");
    expect((await page.getByText("Casey Example").count()) === 0, "Casey still shows after searching for Jordan");
    await page.getByRole("tab", { name: "Needs a decision" }).click();
    await page.waitForURL(/view=decisions/);
    expect((await search.inputValue()) === "jordan", "The search was dropped when the view changed");
    await page.getByRole("tab", { name: "Everyone" }).click();
    expect((await search.inputValue()) === "jordan", "The search was dropped coming back");
    await search.fill("");
  });

  await report.check("Applicants board: an applicant opens beside the board on a wide screen", async () => {
    await page.getByRole("radio", { name: "Board" }).click();
    await page.waitForURL(/layout=board/);
    await page.getByText("Jordan Sample").first().click();
    const aside = page.getByRole("complementary", { name: "Applicant" });
    await aside.waitFor({ timeout: 15000 });
    // The panel is the applicant's own record, not a loading placeholder.
    await aside.getByText("Jordan Sample").first().waitFor({ timeout: 15000 });
    await aside.getByRole("tab", { name: "Overview" }).waitFor({ timeout: 15000 });
    const loading = async () => aside.locator('[data-slot="skeleton"], .animate-pulse').count();
    const until = Date.now() + 20000;
    while ((await loading()) > 0 && Date.now() < until) await page.waitForTimeout(250);
    expect((await loading()) === 0, `The applicant panel is still loading after 20 s (${await loading()} placeholders)`);
    const [board, panel] = await Promise.all([page.getByTestId("board").boundingBox(), aside.boundingBox()]);
    expect(board && panel && panel.x > board.x + board.width - 1, "The applicant did not open beside the board");
    await noSidewaysScroll();
    await shot("applicants-board-open");
  });

  // The other agents follow Recruiter's order: what needs a person comes before the counts, and Ask offers
  // only a question that agent's chat tools can answer (Care has none yet, so it shows no Ask).
  const AGENTS = [
    { path: "sales", name: "Sales", count: "Waiting on the customer", ask: true },
    { path: "dispatch", name: "Dispatch", count: "Counted from today", ask: true },
    { path: "quality", name: "Quality", count: "Cases and reviews waiting on a person", ask: true },
    { path: "retention", name: "Retention", count: "Cases waiting on a person", ask: true },
    { path: "customer-care", name: "Care", count: "Requests waiting on a person", ask: false },
  ];
  for (const agent of AGENTS) {
    await report.check(`${agent.name} overview puts Needs you before its counts`, async () => {
      const before = errors.length;
      await page.goto(`${BASE}/app/agents/${agent.path}`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: /^Needs you/ }).first().waitFor({ timeout: 30000 });
      const text = await page.locator("main").innerText();
      const needs = text.indexOf("Needs you");
      const counts = text.indexOf(agent.count);
      expect(counts > needs, `"${agent.count}" (${counts}) comes before Needs you (${needs})`);
      const ask = await page.locator("main").getByRole("button", { name: "Ask Selestial" }).count();
      expect(agent.ask ? ask > 0 : ask === 0, `Ask Selestial shown ${ask} times`);
      await shot(`${agent.path}-overview`);
      expect(errors.length === before, `Page errors: ${errors.slice(before).join(" | ")}`);
    });
  }

  await report.check("Applicants on a phone: no sideways scroll, toolbar fits", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/app/agents/recruiter/applicants`, { waitUntil: "networkidle" });
    await page.getByText("Jordan Sample").first().waitFor({ timeout: 30000 });
    await noSidewaysScroll();
    await shot("applicants-phone");
  });
} finally {
  await removePerson(owner.id).catch(() => undefined);
  await browser.close();
}
process.exit(report.done() ? 1 : 0);
