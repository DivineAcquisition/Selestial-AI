/**
 * Every settings page, signed in, at 1440 px and 390 px: its heading, sideways scroll, loading placeholders
 * and page or console errors, with a screenshot of each. Exits 1 on any problem.
 *
 *   NODE_USE_ENV_PROXY=1 CLERK_SECRET_KEY=... node tests/e2e/settings-sweep.mjs <screenshot-directory>
 *
 * Needs the app (AUTH_E2E_BASE) against a development sign-in instance and a test backend. Makes one test
 * person and removes them at the end. password-policy is a JSON endpoint for the sign-up form, not a page.
 */
import { createRequire } from "node:module";
import { BASE, CODE, makePerson, passBotCheck, removePerson, skipWelcomeVideo } from "./auth-lib.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const out = process.argv[2];
const PAGES = ["", "business", "people", "security", "notifications", "messaging", "email-branding", "company-messages", "agents", "ai", "recruiting", "services", "dispatch", "agreements", "billing", "connections", "integrations", "activity", "compliance", "support-access", "developers", "jobber"];
let problems = 0;
const run = Date.now().toString(36);
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "<-loopback>,localhost,127.0.0.1" } : undefined });
const owner = await makePerson(run, "sa", `Tidy-sa-Harbor-${run}-91`, "Sol Owner");
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await passBotCheck(ctx);
  await skipWelcomeVideo(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`${new URL(page.url()).pathname}: ${String(e.message).split("\n")[0]}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`${new URL(page.url()).pathname} console: ${m.text().slice(0, 160)}`); });
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password", { exact: true }).fill(owner.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForFunction(() => !location.pathname.startsWith("/login") || document.querySelector("h1")?.textContent === "Confirm it is you.", null, { timeout: 30000 });
  if ((await page.locator("h1").first().innerText()) === "Confirm it is you.") { await page.getByLabel("Code").fill(CODE); await page.getByRole("button", { name: "Continue", exact: true }).click(); }
  await page.getByLabel("Company name").fill(`Settings Audit ${run}`);
  await page.getByLabel("Time zone").fill("America/Chicago");
  await page.getByRole("option", { name: /Central Time/ }).first().click();
  await page.getByRole("checkbox", { name: /I accept the/ }).first().click();
  await page.getByRole("button", { name: "Create company" }).click();
  await page.getByRole("button", { name: "Save and exit" }).first().click({ timeout: 45000 });
  await page.getByRole("button", { name: "Save and open my workspace" }).click({ timeout: 15000 });
  await page.getByRole("button", { name: /Account menu/ }).waitFor({ timeout: 45000 });
  for (const [w, tag] of [[1440, "d"], [390, "p"]]) {
    await page.setViewportSize({ width: w, height: 900 });
    for (const p of PAGES) {
      const before = errors.length;
      await page.goto(`${BASE}/app/settings/${p}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(1200);
      const h1 = await page.locator("h1").first().innerText().catch(() => "(no h1)");
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      const skeletons = await page.locator('[data-slot="skeleton"]').count();
      const finalPath = new URL(page.url()).pathname;
      if (sw > w || skeletons > 0 || errors.length > before || h1 === "(no h1)") problems += 1;
      console.log(`${tag} ${p || "(root)"} -> ${finalPath} | h1="${h1}" | scroll=${sw}${sw > w ? " OVERFLOW" : ""} | skeletons=${skeletons} | errors=${errors.slice(before).join(" ; ")}`);
      await page.screenshot({ path: `${out}/${tag}-${p || "root"}.png`, fullPage: true });
    }
  }
} finally { await removePerson(owner.id); await browser.close(); }
console.log(`\n${problems} page loads with a problem`);
process.exit(problems ? 1 : 0);
