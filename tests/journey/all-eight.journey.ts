/** Every agent chosen at once: what the screens say is counted against the records, and every result opens. */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { OUTCOME_IDS, OUTCOMES } from "../../convex/lib/setup/outcomes";
import type { Priority } from "../../convex/lib/setup/schema";
import { answer, newOwner, outbound, overview, tasksOf } from "../onboardingHarness";
import { begin, shot, SHOTS, sound, type Journey } from "./journey";

const ANSWERS = { "services.cadence": "biweekly", "pricing.path": "later", "hiring.now": "now", "hiring.role": "residential_cleaner", "hiring.openings": "2", "hiring.engagement": "employee", "hiring.payFrequency": "weekly", "marketing.offer": "Recurring home cleaning", "marketing.channels": ["social"], "prospector.segments": ["offices"], "care.escalate": ["refunds"], "quality.evidence": "checklist" };

describe("all eight agents", () => {
  let j: Journey;
  beforeEach(async () => {
    j = await begin();
  });
  afterEach(async () => {
    await j.close();
  });

  it("are chosen on the page, survive a reload, are built once, and every result named on the page is a record that opens", async () => {
    const owner = await newOwner(j.t, { plan: "operate", stripe: j.stripe, name: "Harbor Home Cleaning" });
    const { page } = await j.open("owner-a");
    await page.goto("/app");
    await page.waitForURL("**/app/setup*");
    for (const id of OUTCOME_IDS) await page.getByRole("checkbox", { name: new RegExp(OUTCOMES[id].title) }).click();
    await expect.poll(() => page.locator("header [data-save]").getAttribute("data-save")).toBe("saved");
    // On a plan that includes all of them, no card asks for another.
    expect(await page.locator("main").innerText()).not.toMatch(/Needs (Launch|Operate)/);
    await shot(page, "20-all-eight-chosen");
    await page.reload();
    await page.getByRole("complementary", { name: "Your AI team, live" }).getByText("8 agents").waitFor();
    for (const id of OUTCOME_IDS) expect(await page.getByRole("checkbox", { name: new RegExp(OUTCOMES[id].title) }).getAttribute("aria-checked"), id).toBe("true");

    // The rest of the answers, through the same saves the screens make; the open page picks them up.
    await answer(owner, "sales", OUTCOME_IDS.filter((id) => id !== "sales") as Priority[], { answers: ANSWERS, step: "build" });
    await page.goto("/app/setup?step=build");
    await page.getByRole("heading", { name: "Review your workspace" }).waitFor();
    await expect.poll(() => page.getByRole("region", { name: "Your preview" }).locator("button[aria-expanded]").count(), { timeout: 10_000 }).toBe(8);
    await page.getByRole("region", { name: "Your preview" }).getByText("Preview from your details").waitFor();
    expect(await page.getByText("The plan for what you chose").count()).toBe(0);
    await sound(page, "review of eight");
    await shot(page, "21-all-eight-review");
    // Pressed twice, quickly, as an impatient person would.
    await page.getByRole("contentinfo").getByRole("button", { name: "Build my workspace" }).dblclick();
    await page.getByRole("heading", { level: 1, name: /Harbor Home Cleaning|preparing work/ }).waitFor({ timeout: 20_000 });
    await expect.poll(async () => { const now = await overview(owner); return [now.counts.running, now.counts.agents.ready]; }, { timeout: 60_000, interval: 1000 }).toEqual([0, 8]);

    const status = await overview(owner);
    await expect.poll(() => page.getByRole("heading", { level: 1 }).innerText()).toBe(status.headline);
    await sound(page, "eight results");
    await shot(page, "22-all-eight-results");

    // Every connection it offers says its real state, and none that can't be made has a button to make it.
    await page.getByText("Connect your tools").click();
    await page.getByText("See and change each agent’s choice").click();
    await page.getByRole("complementary", { name: "Your AI team, live" }).getByRole("button", { name: /^Care/ }).click();
    for (const row of await page.locator("[data-connection]").all()) {
      const said = await row.innerText();
      expect(said).toMatch(/Connected|Not connected|Not finished|Reconnect needed|Not available yet/);
      if (/Not available yet/.test(said)) expect(await row.getByRole("button").count()).toBe(0);
    }
    await sound(page, "connections and permissions open");
    await shot(page, "22b-connections-and-permissions");

    // What the page lists is what exists: each draft and decision once, nothing more.
    const items = status.outcomes.flatMap((row) => row.evidence.filter((item) => item.state === "draft" || item.state === "decision"));
    const text = await page.locator("main").innerText();
    for (const item of items) expect(text, item.label).toContain(item.label);
    const drafts = new Set(items.filter((item) => item.state === "draft").map((item) => item.key));
    expect(status.counts.drafts).toBe(drafts.size);
    const tasks = await tasksOf(j.t, owner.companyId);
    expect(new Set(tasks.map((task) => task.template)).size).toBe(tasks.length);

    // Every one opens to a page that draws, while still in setup, and offers the way back.
    const opened: { agent: string; label: string; href: string; page: string }[] = [];
    for (const row of status.outcomes) {
      const item = row.evidence.find((one) => one.state === "draft") ?? row.evidence.find((one) => one.state === "decision")!;
      const href = item.state === "decision" && item.fix ? item.fix.href : item.href;
      await page.goto(href);
      await page.getByRole("region", { name: "Setup in progress" }).waitFor({ timeout: 15_000 });
      await expect.poll(() => page.evaluate(() => document.querySelector("main")?.innerText.length ?? 0), { timeout: 15_000 }).toBeGreaterThan(80);
      await page.waitForTimeout(800);
      await sound(page, `${row.agentName}: ${href}`);
      opened.push({ agent: row.agentName, label: item.label, href, page: (await page.locator("main").first().innerText()).split("\n").filter(Boolean).slice(0, 3).join(" | ").slice(0, 160) });
      await shot(page, `23-opened-${row.id}`, false);
    }
    if (SHOTS) writeFileSync(path.join(SHOTS, "all-eight-opened.json"), JSON.stringify(opened, null, 2));

    // Home says the same, once they go in.
    await page.goto("/app/setup?step=result");
    await page.getByRole("button", { name: "Open my workspace" }).click();
    await page.waitForURL("**/app");
    await page.getByRole("region", { name: status.headline }).waitFor({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    expect(await page.getByText("Start my first agent tasks").count()).toBe(0);
    await sound(page, "Home with eight");
    await shot(page, "24-home-all-eight");
    expect(j.problems).toEqual([]);
    expect(await outbound(j.t, owner.companyId)).toEqual([]);
  });
});
