/**
 * What an Owner presses either works or says it didn't, where they pressed it, and Retry does it (docs/reliability/04-errors.md).
 * Each press here fails once, as a dropped connection would, over the app's real server functions.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";

import { dispatchPlace } from "../harness";
import { newOwner } from "../onboardingHarness";
import { begin, shot, sound, type Journey } from "./journey";

const SIZES = { desk: { viewport: { width: 1280, height: 800 } }, phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } };

describe.each(["desk", "phone"] as const)("a press that fails says so (%s)", (size) => {
  let j: Journey;
  let owner: Awaited<ReturnType<typeof newOwner>>;
  let page: Page;
  beforeEach(async () => {
    j = await begin();
    owner = await newOwner(j.t, { plan: "operate", stripe: j.stripe });
    await dispatchPlace(owner.as, owner.companyId);
    await j.t.run(async (ctx) => {
      for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
    });
    page = (await j.open("owner-a", SIZES[size])).page;
  });
  afterEach(async () => {
    await j.close();
  });

  /** The next call fails, `press` runs, the page says so with Retry, and Retry is pressed. */
  async function failsThenRetries(name: string, press: () => Promise<unknown>, look: string) {
    j.bridge.lose = { name, when: "before" };
    await press();
    const retry = page.getByRole("alert").getByRole("button", { name: "Retry" });
    await retry.waitFor({ timeout: 15_000 });
    expect(j.bridge.lose, `${name} was asked`).toBeNull();
    // Safe to do twice, so it says to try again, not to go and check first.
    expect(await page.getByRole("alert").filter({ has: page.getByRole("button", { name: "Retry" }) }).innerText()).toContain("That didn't go through. Try again.");
    await sound(page, look);
    await shot(page, `press-${size}-${look}`, false);
    await retry.click();
    await retry.waitFor({ state: "detached", timeout: 15_000 });
  }

  it("hiding setup on Home", async () => {
    await page.goto("/app");
    const card = page.getByRole("region", { name: "Review your company setup" });
    await card.waitFor({ timeout: 15_000 });
    await failsThenRetries("setupProgress:dismissChecklist", () => page.getByRole("button", { name: "Hide this" }).click(), "home");
    await card.waitFor({ state: "detached" });
    await failsThenRetries("setup:reopen", () => page.getByRole("button", { name: "Review your company setup" }).click(), "home-again");
    await card.waitFor();
    expect(j.problems).toEqual([]);
  });

  it("marking every notification read", async () => {
    await j.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === owner.companyId)!;
      await ctx.db.insert("memberNotices", { companyId: owner.companyId, memberId: member._id, kind: "task_completed", headline: "Your campaign is drafted", summary: "Open it and change what you like.", dedupeKey: "one", createdAt: Date.now() });
    });
    await page.goto("/app");
    await page.getByRole("button", { name: "Notifications, 1 unread" }).click();
    await failsThenRetries("notifications:markAllRead", () => page.getByRole("button", { name: "Mark all read" }).click(), "notifications");
    await page.getByRole("button", { name: "Mark all read" }).waitFor({ state: "detached" });
    expect(j.problems).toEqual([]);
  });

  it("services still in Settings, and the first application form, are never 'on their way' for good", async () => {
    await j.t.run((ctx) => ctx.db.patch(owner.companyId, { servicesMigratedAt: undefined, businessSettings: { services: [{ id: "deep-clean", name: "Deep clean", scope: "Top to bottom", durationMinutes: 180, defaultCrew: 2, skills: [], startingPriceCents: 25000, status: "active" }] } as never }));
    await failsThenRetries("services:migrateFromSettings", () => page.goto("/app/services"), "services");
    await page.getByText("Deep clean").first().waitFor();

    await failsThenRetries("applicationForms:ensureStarter", () => page.goto("/app/agents/recruiter/forms"), "forms");
    await page.getByTestId("forms").getByRole("article").first().waitFor();
    expect(j.problems).toEqual([]);
  });
});
