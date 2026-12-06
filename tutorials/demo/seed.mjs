#!/usr/bin/env node
/**
 * Seeds the local demo backend for a tutorial's starting state. Every record is synthetic.
 *
 *   node tutorials/demo/seed.mjs plan <label>        the label's company gets the Operate plan
 *   node tutorials/demo/seed.mjs company <label>     Juniper Cleaning Co. through the current setup: outcome "Find
 *                                                    and onboard cleaners", essentials, hiring context, Build my
 *                                                    workspace (waits for the agents' first work), workspace
 *                                                    opened, then ZIP codes and booking hours
 *   node tutorials/demo/seed.mjs service <label>     publishes "Standard home cleaning" through the real screens,
 *                                                    as tutorial 2 does (unrecorded)
 *
 * <label> names a demo owner made by owner.mjs (tutorials/.auth/<label>.person.json).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { BASE, COMPANY, convex, launch, ROOT } from "./lib.mjs";

const [command, label] = process.argv.slice(2);
const person = JSON.parse(readFileSync(join(ROOT, "tutorials/.auth", `${label}.person.json`), "utf8"));
const me = person.identity;
const company = () => {
  const rows = convex("companies:mine", {}, me);
  if (!rows?.length) throw new Error(`${label} has no company yet.`);
  return rows[0].companyId;
};

if (command === "plan") {
  convex("tutorialDemo:setPlan", { companyId: company(), plan: "operate" });
  console.log("plan: operate");
} else if (command === "company") {
  // The same saves the setup screens make (src/components/app/setup/flow.tsx), stage by stage.
  const companyId = convex("companies:create", { name: COMPANY.name, timezone: COMPANY.timezone, acceptTerms: "terms-2026-11-16" }, me);
  convex("tutorialDemo:setPlan", { companyId, plan: "operate" });
  if (!convex("setup:state", { companyId }, me)?.setup) convex("setup:begin", { companyId }, me);
  const at = (step, extra = {}) => {
    const state = convex("setup:state", { companyId }, me);
    convex("setup:save", { companyId, expectedRevision: state.setup.revision, step, ...extra }, me);
  };
  at("outcome", { priority: "recruiter" });
  at("essentials", { facts: { "company.location": "Austin, TX", "services.categories": ["residential", "commercial"] } });
  at("context", { facts: { "workforce.arrangement": ["contractors"] }, answers: { "hiring.now": "now", "hiring.sources": ["job_boards"] } });
  at("build", { confirmContext: true });
  // Build my workspace: business configuration and the agents' first work run in the background.
  convex("setup:build", { companyId }, me);
  // Settled: nothing is still preparing (lib/setup/build.ts, summarize), and a failure stops the seed.
  const settled = (status) => status?.started === true && status.counts.total > 0 && status.counts.preparing === 0;
  let status = null;
  for (let tries = 0; tries < 40; tries++) {
    status = convex("setup:buildStatus", { companyId }, me);
    if (settled(status)) break;
    await new Promise((done) => setTimeout(done, 3000));
  }
  if (!settled(status)) throw new Error(`Build my workspace did not settle in two minutes: ${JSON.stringify(status?.counts ?? status)}`);
  if (status.counts.failed) throw new Error(`Build my workspace failed for ${status.counts.failed} item(s): ${JSON.stringify(status.counts)}`);
  convex("setup:enter", { companyId }, me);
  // Company profile: what tutorials 3 to 5 book and staff against.
  const business = convex("settings:business", { companyId }, me);
  const weekdays = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 480, endMinute: 1020 }));
  convex("settings:saveBusiness", { companyId, expectedRevision: business.revision, name: COMPANY.name, timezone: COMPANY.timezone, serviceAreas: ["78701", "78702", "78704", "78745"], hours: weekdays, services: business.services ?? [] }, me);
  console.log(`company: ${companyId} · ${status.headline ?? "built"} · ${status.counts.usable} usable, ${status.counts.ready} ready to review`);
} else if (command === "service") {
  const browser = await launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, storageState: join(ROOT, "tutorials/.auth", `${label}.json`) })).newPage();
  await page.goto(`${BASE}/app/services/new?mode=blank`, { waitUntil: "networkidle" });
  await page.getByLabel("Name customers will see").fill("Standard home cleaning");
  await page.getByText("Residential", { exact: true }).first().click();
  await page.getByRole("button", { name: "Start building" }).click();
  await page.waitForURL(/services\/[a-z0-9]{20,}/, { timeout: 30000 });
  await page.getByText("Bedrooms and bathrooms", { exact: true }).first().click();
  for (const [field, value] of [["Base price", "120"], ["Each extra bedroom", "20"], ["Each extra bathroom", "15"]]) {
    await page.getByLabel(field).fill(value);
    await page.getByLabel(field).blur();
  }
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Review & publish" }).click();
  await page.getByLabel("Why this change").pressSequentially("Our standard home clean, priced by bedrooms and bathrooms.", { delay: 5 });
  await page.waitForTimeout(800);
  await page.locator('button:text-is("Publish"):not([disabled]):visible').first().click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByText(/not live yet/).waitFor({ state: "detached", timeout: 30000 });
  await browser.close();
  console.log("service: Standard home cleaning, published");
} else throw new Error(`Unknown command ${command}.`);
