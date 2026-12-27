/**
 * The first trial, in a real browser over the real server functions, on a phone and on a computer: a synthetic company on
 * the trial as it is sold today, and what happens to one Owner when something of Selestial's fails under them.
 */
import type { Page } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "../../convex/_generated/api";
import { mockEmailOutbox } from "../../convex/lib/email/provider";
import type { Priority } from "../../convex/lib/setup/schema";
import { company as newCompany } from "../harness";
import { activationsOf, answer, newOwner, outbound, overview, setupRow, tasksOf } from "../onboardingHarness";
import { billing } from "../setupBilling";
import { begin, shot, sound, type Journey } from "./journey";

const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");
const saved = (page: Page) => page.locator("header [data-save]").getAttribute("data-save");
const SCREENS = [
  { name: "phone", options: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  { name: "computer", options: { viewport: { width: 1280, height: 900 } } },
] as const;

describe("the first trial", () => {
  let j: Journey;
  beforeEach(async () => {
    j = await begin();
    vi.stubEnv("FREE_TRIAL", "on");
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    mockEmailOutbox.length = 0;
  });
  afterEach(async () => {
    await j.close();
  });
  const incidents = async (kind?: string) => (await j.t.run((ctx) => ctx.db.query("incidents").collect())).filter((row) => row.resolvedAt === 0 && (!kind || row.kind === kind));
  const alerts = () => mockEmailOutbox.filter((row) => row.idempotencyKey.startsWith("staff-alerts-") && row.result === "accepted");
  const checkNow = async () => {
    await j.t.mutation(internal.operations.runCheck, { check: "client_failures" });
    await j.t.action(internal.operations.sendStaffAlerts, {});
  };

  for (const screen of SCREENS) {
    it(`on a ${screen.name}: a trial starts with nothing due, builds once, and the first result and its agent open`, async () => {
      const owner = await newOwner(j.t, { stripe: j.stripe });
      await answer(owner, "sales", ["retention"] as Priority[], { answers: { "services.cadence": "biweekly", "pricing.path": "later" }, step: "build" });
      const { page } = await j.open("owner-a", screen.options);
      // The app's front door takes an Owner in setup back to where they were.
      await page.goto("/app");
      await page.waitForURL("**/app/setup*");
      await page.getByRole("heading", { name: "Here’s what they’ll make." }).waitFor({ timeout: 15_000 });
      await sound(page, "review");
      await page.getByRole("contentinfo").getByRole("button", { name: "Review Operate" }).click();
      const purchase = page.getByRole("region", { name: /Operate/ }).filter({ has: page.getByRole("button", { name: /Confirm|Start/ }) }).first();
      await purchase.waitFor({ timeout: 15_000 });
      expect(await purchase.innerText()).toMatch(/\$0(\.00)?/);
      await shot(page, `60-trial-review-${screen.name}`);
      await purchase.getByRole("button", { name: /Confirm|Start/ }).first().click();
      await page.getByRole("heading", { level: 1, name: "You’ve got a team." }).waitFor({ timeout: 25_000 });
      await expect.poll(async () => (await overview(owner)).counts.running, { timeout: 20_000 }).toBe(0);
      expect((await overview(owner)).access).toMatchObject({ state: "trial", planName: "Operate" });
      expect(attaches()).toHaveLength(1);
      expect(billing.customerFor(`company_${owner.companyId}`).invoices).toEqual([]);
      expect(await activationsOf(j.t, owner.companyId)).toHaveLength(1);
      await sound(page, "results");
      await shot(page, `61-trial-results-${screen.name}`);

      await page.getByRole("button", { name: "See it" }).click();
      await page.waitForURL("**/app/agents/sales/**");
      await page.getByRole("button", { name: "Test booking" }).or(page.getByRole("link", { name: "Test booking" })).first().waitFor({ timeout: 15_000 });
      await sound(page, "the first draft");
      await page.goto("/app/agents/sales");
      await page.locator("main").first().getByRole("heading").first().waitFor({ timeout: 15_000 });
      await sound(page, "the first agent");
      expect(await outbound(j.t, owner.companyId)).toEqual([]);
      // Nothing to tell staff about: a trial that works is quiet.
      await j.t.mutation(internal.operations.runCheck, { check: "setup_health" });
      await checkNow();
      expect(await incidents()).toEqual([]);
      expect(j.problems).toEqual([]);
    });
  }

  it("on a phone: a save that fails keeps the edits through a reload, tells staff once, and the Owner gets a reference without a plan", async () => {
    // Brand new: no plan and no billing record, so support requests aren't open to them yet.
    const owner = await newCompany(j.t, "owner-a", "Harbor Home Cleaning");
    const { page } = await j.open("owner-a", SCREENS[0].options);
    await page.goto("/app/setup");
    await page.getByRole("checkbox", { name: /Answer leads/ }).click();
    await expect.poll(() => saved(page)).toBe("saved");
    j.bridge.lose = { name: "setup:save", when: "before" };
    await page.getByRole("checkbox", { name: /Hire cleaners/ }).click();
    await expect.poll(() => saved(page)).toBe("failed");
    expect((await setupRow(j.t, owner.companyId)).secondary).toEqual([]);

    await page.getByRole("button", { name: "Tell Selestial" }).click();
    const told = page.getByRole("status").filter({ hasText: "Your reference is" });
    await told.waitFor();
    const reference = (await told.innerText()).match(/F-[A-Z2-9]{7}/)![0];
    await sound(page, "save failed");
    await shot(page, "62-save-failed-reported", false);
    await expect.poll(async () => (await j.t.run((ctx) => ctx.db.query("opsSignals").collect())).length).toBe(2);
    await checkNow();
    await checkNow();
    const [incident] = await incidents("client_failure_blocking");
    expect(await incidents()).toHaveLength(1);
    expect(incident).toMatchObject({ title: "Setup couldn't be saved", severity: "high", state: "needs_staff" });
    expect(incident.diagnostics).toContain(reference);
    expect(JSON.stringify([incident, alerts()])).not.toContain("Harbor");
    expect(alerts().map((row) => row.to)).toEqual(["ops@selestial.test"]);

    // A reload loses nothing: what was chosen is still chosen, and saves by itself.
    page.on("dialog", (dialog) => void dialog.accept());
    await page.reload();
    await page.getByRole("checkbox", { name: /Hire cleaners/, checked: true }).waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: "Continue" }).click();
    await expect.poll(() => saved(page), { timeout: 10_000 }).toBe("saved");
    expect((await setupRow(j.t, owner.companyId)).secondary).toEqual(["recruiter"]);
    expect(j.problems).toEqual([]);
  });

  it("the build's answer is lost after it was written: pressed again, it is one build, one set of drafts and nothing sent", async () => {
    const owner = await newOwner(j.t, { plan: "operate" });
    await answer(owner, "sales", ["retention"] as Priority[], { answers: { "services.cadence": "biweekly", "pricing.path": "later" }, step: "build" });
    const { page } = await j.open("owner-a");
    await page.goto("/app/setup?step=build");
    j.bridge.lose = { name: "setup:build", when: "after" };
    const build = page.getByRole("contentinfo").getByRole("button", { name: /Build my workspace|See your results|Update my workspace/ });
    await build.click({ timeout: 15_000 });
    // The page can't know, so it says so, and it never says it failed.
    await page.getByText(/We couldn't confirm the result/).waitFor({ timeout: 15_000 });
    expect(await activationsOf(j.t, owner.companyId)).toHaveLength(1);
    await page.reload();
    await build.click({ timeout: 15_000 });
    await page.getByRole("heading", { level: 1, name: "You’ve got a team." }).waitFor({ timeout: 25_000 });
    await expect.poll(async () => (await overview(owner)).counts.running, { timeout: 20_000 }).toBe(0);
    expect(await activationsOf(j.t, owner.companyId)).toHaveLength(1);
    const tasks = (await tasksOf(j.t, owner.companyId)).map((row) => row.template);
    expect(new Set(tasks).size).toBe(tasks.length);
    const pages = await j.t.run((ctx) => ctx.db.query("bookingExperiences").collect());
    expect(new Set(pages.map((row) => row.kind)).size).toBe(pages.length);
    expect(attaches()).toEqual([]);
    expect(await outbound(j.t, owner.companyId)).toEqual([]);
    expect(j.problems).toEqual([]);
  });
});
