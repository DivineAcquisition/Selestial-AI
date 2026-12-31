/** The same setup on every screen: narrow to wide, zoomed in, by keyboard alone, with motion reduced and a very long name. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { OUTCOME_IDS } from "../../convex/lib/setup/outcomes";
import type { Priority } from "../../convex/lib/setup/schema";
import { answer, newOwner, overview } from "../onboardingHarness";
import { begin, shot, sound, type Journey } from "./journey";

const LONG = "The Brightwater & Chesapeake Residential and Commercial Cleaning Cooperative of Greater Baltimore, LLC";
const WIDTHS = [320, 390, 768, 1280, 1440];
/** Every screen by its address. A question's heading is the question, so "context" is only looked at. */
const STEPS: Record<string, string | null> = { outcome: "What should your team help with first?", "essentials&part=website": "What’s your website?", "essentials&part=place": "Is this right?", "essentials&part=kinds": "What do you clean?", context: null, build: "Here’s what they’ll make." };

describe("setup on every screen", () => {
  let j: Journey;
  beforeEach(async () => {
    j = await begin();
  });
  afterEach(async () => {
    await j.close();
  });

  it("fits from 320 to 1440 pixels at every step, before a plan and after the work is made", async () => {
    const owner = await newOwner(j.t, { stripe: j.stripe, name: LONG });
    await answer(owner, "sales", OUTCOME_IDS.filter((id) => id !== "sales") as Priority[], { answers: { "pricing.path": "later", "services.cadence": "biweekly" } });
    const { page } = await j.open("owner-a");
    for (const [step, heading] of Object.entries(STEPS)) {
      await page.goto(`/app/setup?step=${step}`);
      await page.getByRole("heading", { level: 1, ...(heading ? { name: heading } : {}) }).waitFor({ timeout: 15_000 });
      await page.waitForTimeout(700);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: width < 700 ? 780 : 900 });
        await page.waitForTimeout(120);
        await sound(page, `${step} at ${width}`);
        // The way on is on screen without scrolling, and big enough to press on a phone.
        const next = page.getByRole("contentinfo").getByRole("button").last();
        const box = (await next.boundingBox())!;
        expect(box.y + box.height, `${step} at ${width}: the action bar is on screen`).toBeLessThanOrEqual(width < 700 ? 780 : 900);
        if (width < 700) expect(box.height, `${step} at ${width}`).toBeGreaterThanOrEqual(44);
        if (width !== 1440) await shot(page, `60-${step.replace("&part=", "-")}-${width}`);
      }
    }
    expect(j.problems).toEqual([]);
  });

  it("shows eight results and Home at every width, with the first result led by its own button", async () => {
    const owner = await newOwner(j.t, { plan: "operate", stripe: j.stripe, name: LONG });
    await answer(owner, "retention", OUTCOME_IDS.filter((id) => id !== "retention") as Priority[], { answers: { "pricing.path": "later", "services.cadence": "biweekly", "hiring.now": "now", "hiring.role": "residential_cleaner", "hiring.engagement": "employee" }, step: "build" });
    await owner.as.mutation((await import("../../convex/_generated/api")).api.setup.build, { companyId: owner.companyId });
    await expect.poll(async () => (await overview(owner)).counts.running, { timeout: 60_000, interval: 1000 }).toBe(0);
    const { page } = await j.open("owner-a", { reducedMotion: "reduce" });
    await page.goto("/app/setup?step=result");
    await page.getByRole("button", { name: "See it" }).waitFor({ timeout: 15_000 });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width < 700 ? 780 : 900 });
      await page.waitForTimeout(150);
      await sound(page, `results at ${width}`);
      if (width !== 1440) await shot(page, `61-results-${width}`);
    }
    // Nothing keeps moving for someone who asked for less motion.
    expect(await page.evaluate(() => document.getAnimations().filter((item) => item.playState === "running" && (item.effect?.getTiming().iterations ?? 1) === Infinity).length)).toBe(0);
    await page.getByRole("button", { name: "Open my workspace" }).click();
    await page.waitForURL("**/app");
    await page.locator("[data-setup-home]").waitFor({ timeout: 15_000 });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width < 700 ? 780 : 900 });
      await page.waitForTimeout(150);
      await sound(page, `Home at ${width}`);
      if (width === 390 || width === 1280) await shot(page, `62-home-${width}`, false);
    }
    expect(j.problems).toEqual([]);
  });

  it("works by keyboard alone, and at 200% zoom", async () => {
    await newOwner(j.t, { plan: "operate" });
    // 1280 pixels at 200%: half the room, everything twice the size.
    const { page } = await j.open("owner-a", { viewport: { width: 640, height: 450 }, deviceScaleFactor: 2 });
    await page.goto("/app/setup");
    await page.getByRole("heading", { level: 1 }).waitFor({ timeout: 15_000 });
    const reach = async (name: RegExp, most = 60) => {
      for (let step = 0; step < most; step += 1) {
        await page.keyboard.press("Tab");
        // The page glides to what has the focus; what counts is where it comes to rest.
        await page.waitForTimeout(60);
        await page.evaluate(() => new Promise<void>((resolve) => { let last = -1; const still = () => (window.scrollY === last ? resolve() : ((last = window.scrollY), setTimeout(still, 80))); still(); }));
        const at = await page.evaluate(() => {
          const item = document.activeElement as HTMLElement | null;
          const box = item?.getBoundingClientRect();
          const bar = document.querySelector("footer")!.getBoundingClientRect();
          return { name: `${item?.getAttribute("aria-label") ?? ""} ${item?.innerText ?? ""}`, hidden: Boolean(box && !item!.closest("footer") && box.top >= bar.top), ring: item ? getComputedStyle(item).outlineStyle !== "none" || getComputedStyle(item).boxShadow !== "none" || Boolean(item.closest(":focus-within")) : false };
        });
        expect(at.hidden, `"${at.name.slice(0, 40)}" isn't under the action bar when focused`).toBe(false);
        if (name.test(at.name)) return at;
      }
      throw new Error(`Never reached ${name} with the keyboard`);
    };
    await reach(/Answer leads and prepare quotes/);
    await page.keyboard.press("Space");
    await expect.poll(() => page.getByRole("checkbox", { name: /Answer leads/ }).getAttribute("aria-checked")).toBe("true");
    await reach(/Continue/);
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "What’s your website?" }).waitFor();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("step-heading");
    await sound(page, "essentials at 200%");
    await shot(page, "63-zoomed", false);
    // Save and exit opens a dialog that keeps the focus and gives it back.
    await page.getByRole("button", { name: "Save and exit" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await expect.poll(() => page.getByRole("dialog").count()).toBe(0);
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Save and exit");
    expect(j.problems).toEqual([]);
  });
});
