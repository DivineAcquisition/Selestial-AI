/** Saving, offline, a second tab, the browser's Back button, and answers that change after the work was made. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Priority } from "../../convex/lib/setup/schema";
import { answer, newOwner, overview, setupRow, tasksOf } from "../onboardingHarness";
import { company, begin, shot, sound, type Journey } from "./journey";

describe("setup keeps its word", () => {
  let j: Journey;
  beforeEach(async () => {
    j = await begin();
  });
  afterEach(async () => {
    await j.close();
  });
  const saved = (page: import("playwright").Page) => page.locator("header [data-save]");

  it("offline says so, and what was typed is saved by itself when the connection is back", async () => {
    const owner = await newOwner(j.t, { plan: "operate" });
    const { page, context } = await j.open("owner-a");
    await page.goto("/app/setup");
    await page.getByRole("checkbox", { name: /Answer leads/ }).click();
    await expect.poll(() => saved(page).getAttribute("data-save")).toBe("saved");
    await context.setOffline(true);
    await page.getByRole("checkbox", { name: /Bring customers back/ }).click();
    await expect.poll(() => saved(page).innerText()).toBe("Offline");
    await page.getByText("You’re offline. Your edits are kept on this device and save when you’re back.").waitFor();
    await shot(page, "50-offline", false);
    expect((await setupRow(j.t, owner.companyId)).secondary).toEqual([]);
    await context.setOffline(false);
    await expect.poll(() => saved(page).getAttribute("data-save"), { timeout: 10_000 }).toBe("saved");
    expect((await setupRow(j.t, owner.companyId)).secondary).toEqual(["retention"]);
    expect(j.problems).toEqual([]);
  });

  it("a failed save is retried with one press, and a second tab's edits are never overwritten silently", async () => {
    const owner = await newOwner(j.t, { plan: "operate" });
    const { page, context } = await j.open("owner-a");
    await page.goto("/app/setup");
    await page.getByRole("checkbox", { name: /Answer leads/ }).click();
    await expect.poll(() => saved(page).getAttribute("data-save")).toBe("saved");
    j.bridge.lose = { name: "setup:save", when: "before" };
    await page.getByRole("checkbox", { name: /Hire cleaners/ }).click();
    await expect.poll(() => saved(page).getAttribute("data-save")).toBe("failed");
    await shot(page, "51-save-failed", false);
    await page.getByRole("button", { name: "Retry" }).click();
    await expect.poll(() => saved(page).getAttribute("data-save")).toBe("saved");
    expect((await setupRow(j.t, owner.companyId)).secondary).toEqual(["recruiter"]);

    // Two tabs: the second saves while the first has something unsaved.
    const second = await context.newPage();
    await second.goto("/app/setup");
    await second.getByRole("checkbox", { name: /Plan a campaign/ }).waitFor();
    let release = () => undefined as void;
    j.bridge.hold.set("setup:save", new Promise<void>((resolve) => (release = resolve)));
    await page.getByText("Or tell us in your own words").click();
    await page.getByLabel("Tell us in your own words").fill("Typed in the first tab");
    await second.getByRole("checkbox", { name: /Plan a campaign/ }).click();
    await page.waitForTimeout(1200);
    j.bridge.hold.delete("setup:save");
    release();
    // Whichever arrived second is told, with both versions to compare; nothing it typed is gone.
    await expect.poll(async () => [await saved(page).getAttribute("data-save"), await saved(second).getAttribute("data-save")].sort(), { timeout: 10_000 }).toEqual(["conflict", "saved"]);
    const told = (await saved(page).getAttribute("data-save")) === "conflict" ? page : second;
    await told.getByText(/Compare both versions/).click();
    await shot(told, "52-two-tabs", false);
    await told.getByRole("button", { name: "Keep my changes" }).click();
    await expect.poll(() => saved(told).getAttribute("data-save"), { timeout: 10_000 }).toBe("saved");
    const row = await setupRow(j.t, owner.companyId);
    expect([row.firstRequest, row.secondary.includes("marketing")]).toEqual(["Typed in the first tab", true]);
    expect(j.problems).toEqual([]);
  });

  it("Back and Forward move through setup with everything kept, and a reload stays where it was", async () => {
    await newOwner(j.t, { plan: "operate" });
    const { page } = await j.open("owner-a");
    await page.goto("/app/setup");
    await page.getByRole("checkbox", { name: /Answer leads/ }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("heading", { name: "What’s your website?" }).waitFor();
    expect(new URL(page.url()).search).toBe("?step=essentials&part=website");
    // The new screen's heading has the focus, for someone who can't see it change.
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("step-heading");
    await company(page);
    // Back goes one screen at a time, inside a stage and across stages.
    await page.goBack();
    await page.goBack();
    await page.getByRole("heading", { name: "What’s your website?" }).waitFor();
    await page.goBack();
    await page.getByRole("heading", { name: "What should your team help with first?" }).waitFor();
    await page.goForward();
    await page.getByRole("heading", { name: "What’s your website?" }).waitFor();
    await page.goForward();
    await page.getByRole("heading", { name: "Is this right?" }).waitFor();
    // Given once, it is shown to confirm instead of being asked again.
    await page.getByRole("button", { name: "Change where you're based" }).waitFor();
    expect(await page.locator("main").innerText()).toContain("Baltimore, MD");
    await page.reload();
    await page.getByRole("heading", { name: "Is this right?" }).waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: "Change where you're based" }).waitFor();
    expect(j.problems).toEqual([]);
  });

  it("biweekly becomes monthly: drafts nobody edited follow, an edited one is left alone, and hiring isn't redone", async () => {
    const owner = await newOwner(j.t, { plan: "operate" });
    await answer(owner, "sales", ["retention", "recruiter"] as Priority[], { answers: { "services.cadence": "biweekly", "pricing.path": "later", "hiring.now": "now", "hiring.role": "residential_cleaner", "hiring.openings": "2", "hiring.engagement": "employee" }, step: "build" });
    const { page } = await j.open("owner-a");
    await page.goto("/app/setup?step=build");
    await page.getByRole("contentinfo").getByRole("button", { name: "Build my workspace" }).click({ timeout: 15_000 });
    await expect.poll(async () => { const now = await overview(owner); return now.counts.running === 0 && now.counts.agents.ready === 3; }, { timeout: 60_000, interval: 1000 }).toBe(true);
    const roleBefore = await j.t.run((ctx) => ctx.db.query("hiringNeeds").collect());
    const plan = await owner.as.query(api.retentionAgent.followUpPlan, { companyId: owner.companyId });
    expect(plan!.message).toContain("every two weeks");

    // The answer is changed where it was given.
    await page.goto("/app/setup?step=build");
    await page.getByRole("region", { name: "Your preview" }).getByRole("button", { name: /^Bring customers back/ }).click({ timeout: 15_000 });
    await page.getByRole("dialog").getByRole("button", { name: "Edit details" }).click();
    await page.getByRole("button", { name: "Change an earlier answer" }).click();
    await page.getByRole("button", { name: /^Change: How often/ }).first().click();
    await page.getByText("Every month", { exact: true }).click();
    await expect.poll(() => saved(page).getAttribute("data-save")).toBe("saved");
    await page.goto("/app/setup?step=result");
    await page.getByRole("region", { name: "Your answers changed" }).waitFor({ timeout: 15_000 });
    await sound(page, "outdated results");
    await shot(page, "53-answers-changed", false);
    await page.getByRole("button", { name: "Update my workspace" }).first().click();
    await expect.poll(async () => (await owner.as.query(api.retentionAgent.followUpPlan, { companyId: owner.companyId }))!.message, { timeout: 30_000, interval: 500 }).toContain("once a month");
    await expect.poll(async () => (await overview(owner)).outdated, { timeout: 30_000, interval: 500 }).toBe(false);
    await expect.poll(() => page.getByRole("region", { name: "Your answers changed" }).count()).toBe(0);
    const roleAfter = await j.t.run((ctx) => ctx.db.query("hiringNeeds").collect());
    expect(roleAfter.map((row) => [row._id, row.title])).toEqual(roleBefore.map((row) => [row._id, row.title]));
    const templates = (await tasksOf(j.t, owner.companyId)).map((task) => task.template);
    expect(new Set(templates).size).toBe(templates.length);

    // The Owner makes the plan theirs. From then on an answer never rewrites it.
    await page.goto("/app/agents/retention/playbook#follow-up-plan");
    await page.getByRole("button", { name: "Change it" }).click({ timeout: 15_000 });
    await page.getByLabel(/^The message/).fill("Hi {first name}, it's Harbor. We'd love to look after your home again whenever suits you.");
    await page.getByRole("button", { name: "Save my version" }).click();
    await page.getByText("We'd love to look after your home again").waitFor();
    await shot(page, "54-plan-edited", false);
    await page.goto("/app/setup?step=context");
    await page.getByRole("button", { name: "Change an earlier answer" }).click({ timeout: 15_000 });
    await page.getByRole("button", { name: /^Change: How often/ }).first().click();
    await page.getByText("Every week", { exact: true }).click();
    await expect.poll(() => saved(page).getAttribute("data-save")).toBe("saved");
    await page.goto("/app/setup?step=result");
    await page.getByRole("button", { name: "Update my workspace" }).first().click({ timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(4000);
    expect((await owner.as.query(api.retentionAgent.followUpPlan, { companyId: owner.companyId }))!.message).toContain("We'd love to look after your home again");
    expect(j.problems).toEqual([]);
  });

  it("switched off for a company, the earlier results and Home card show the same records", async () => {
    vi.stubEnv("SETUP_WORKSPACE", "off");
    const owner = await newOwner(j.t, { plan: "operate" });
    await answer(owner, "sales", ["retention", "marketing"] as Priority[], { answers: { "pricing.path": "later" }, step: "build" });
    const { page } = await j.open("owner-a");
    await page.goto("/app/setup?step=build");
    await page.getByRole("contentinfo").getByRole("button", { name: "Build my workspace" }).click({ timeout: 15_000 });
    await expect.poll(async () => { const now = await overview(owner); return now.counts.running === 0 && now.counts.agents.ready === 3; }, { timeout: 60_000, interval: 1000 }).toBe(true);
    await page.getByRole("heading", { name: "Everything you asked for" }).waitFor({ timeout: 15_000 });
    await sound(page, "the earlier results");
    await page.getByRole("button", { name: "Open my workspace" }).click();
    await page.waitForURL("**/app");
    await page.getByRole("link", { name: "Open setup" }).waitFor({ timeout: 15_000 });
    expect(await page.locator("[data-setup-home]").count()).toBe(0);
    await sound(page, "Home with the earlier card");
    const before = (await tasksOf(j.t, owner.companyId)).length;
    // Turned back on, nothing is made again.
    vi.stubEnv("SETUP_WORKSPACE", "all");
    await page.locator("[data-setup-home]").waitFor({ timeout: 15_000 });
    expect((await tasksOf(j.t, owner.companyId)).length).toBe(before);
    expect(j.problems).toEqual([]);
  });

  it("a read that is never answered is said, and the notice goes when the answer comes; one that fails is said too", async () => {
    const owner = await newOwner(j.t, { plan: "operate" });
    await owner.as.mutation(api.setup.enter, { companyId: owner.companyId });
    const { page } = await j.open("owner-a");
    const notice = page.getByText("Part of this page didn’t load.");
    // The list of clients, and Help's own "Loading…" in words.
    for (const [path, read, answered] of [["/app/clients", "clients:needYou", "No clients yet"], ["/app/help", "supportAssistant:availability", "Common questions"]] as const) {
      j.bridge.broken.set(read, "silent");
      await page.goto(path);
      await notice.waitFor({ timeout: 25_000 });
      await page.getByRole("button", { name: "Retry" }).waitFor();
      if (path === "/app/clients") await shot(page, "55-never-answered", false);
      j.bridge.broken.delete(read);
      await page.getByText(answered).first().waitFor({ timeout: 15_000 });
      await notice.waitFor({ state: "hidden" });
    }
    // A pulsing dot, a hidden shape and an agent that is still writing are not a page that didn't load.
    await page.evaluate(() => document.querySelector("main")!.insertAdjacentHTML("beforeend", '<div id="extra"><span class="animate-pulse" style="display:block;width:6px;height:6px"></span><div hidden><div data-slot="skeleton" style="height:40px"></div></div><div data-working><div data-slot="skeleton" style="height:40px"></div></div></div>'));
    await page.waitForTimeout(10_500);
    expect(await notice.count()).toBe(0);
    await page.evaluate(() => document.getElementById("extra")!.insertAdjacentHTML("beforeend", '<div data-slot="skeleton" style="height:40px"></div>'));
    await notice.waitFor({ timeout: 15_000 });
    expect(j.problems).toEqual([]);
    j.bridge.broken.set("clients:needYou", "fails");
    await page.goto("/app/clients");
    await page.getByRole("region", { name: "Page recovery" }).waitFor({ timeout: 25_000 });
    await shot(page, "56-read-failed", false);
    // The workspace around it still works.
    await page.getByRole("link", { name: "Calendar" }).first().waitFor();
  });

  it("one section of a page that was too busy for a moment comes back by itself, and one that stays broken has Retry", async () => {
    await newOwner(j.t, { plan: "operate" });
    const { page } = await j.open("owner-a");
    const gone = page.getByText("This section couldn't load right now");
    j.bridge.broken.set("billing:planAndUsage", "busy once");
    // And two of the workspace's own around it, which only go missing until they are answered.
    for (const read of ["agentChat:unread", "billing:entitlements"]) j.bridge.broken.set(read, "busy once");
    await page.goto("/app/settings/billing");
    await page.getByText("This is taking longer than usual").waitFor({ timeout: 20_000 });
    expect(await gone.count(), "nothing for the person to do yet").toBe(0);
    await page.getByText("Active plan").first().waitFor({ timeout: 15_000 });
    expect(await gone.count()).toBe(0);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __entries: () => string[] }).__entries()), { timeout: 15_000 }).toEqual([]);
    expect([...j.bridge.broken.keys()], "each was asked for, and was busy").toEqual([]);

    j.bridge.broken.set("billing:planAndUsage", "fails");
    await page.reload();
    await gone.waitFor({ timeout: 20_000 });
    j.bridge.broken.delete("billing:planAndUsage");
    await page.getByRole("button", { name: "Retry this section" }).click();
    await page.getByText("Active plan").first().waitFor({ timeout: 15_000 });
  });
});
