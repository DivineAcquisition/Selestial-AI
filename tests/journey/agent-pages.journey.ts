/**
 * Every agent has the same Home and the same Playbook (docs/design-system/12-agent-pages.md): the same parts in the same
 * order, whatever the agent, on a computer and a phone, for a company with real work in it. What each page is about is the
 * agent's own; where a person finds it is not.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Page } from "playwright";

import { juniper, lived, still } from "./everything";
import { begin, shot, sound, type Journey } from "./journey";

const AGENTS = { sales: "Sales", marketing: "Marketing", prospector: "Prospector", dispatch: "Dispatch", recruiter: "Recruiter", quality: "Quality", "customer-care": "Care", retention: "Retention" } as const;
const SIZES = [
  ["a computer", { width: 1280, height: 900 }],
  ["a phone", { width: 390, height: 844 }],
] as const;

let j: Journey;
beforeAll(async () => {
  j = await begin();
  await lived(j, await juniper(j));
}, 180_000);
afterAll(() => j.close());

/** How far down the page each part starts, for the parts that are there. */
const tops = async (page: Page, parts: string[]) => {
  const at: number[] = [];
  for (const part of parts) {
    const found = page.locator(part).filter({ visible: true }).first();
    if (await found.count()) at.push((await found.boundingBox())!.y);
  }
  return at;
};
const rising = (at: number[]) => at.every((top, index) => index === 0 || top > at[index - 1]!);

it.each(SIZES)("every agent's Home has the same parts in the same order, on %s", async (size, viewport) => {
  const { page } = await j.open("presenter", { viewport });
  for (const [agent, name] of Object.entries(AGENTS)) {
    await page.goto(`/app/agents/${agent}`);
    const home = page.locator(`[data-agent-home="${agent}"]`);
    await home.waitFor();
    await still(page);
    expect(await home.getByRole("heading", { level: 1 }).count(), name).toBe(1);
    await home.getByRole("button", { name: /^More/ }).first().waitFor();
    await home.getByRole("list", { name: `Where ${name}’s work is` }).waitFor();
    const more = home.getByRole("navigation", { name: `More from ${name}` });
    const ways = await more.getByRole("link").allInnerTexts();
    expect(ways, name).toHaveLength(4);
    expect(ways[2], name).toContain(`What ${name} did`);
    expect(ways[3], name).toContain("How it works");
    const at = await tops(page, ["[data-agent-home] h1", `[data-agent-home] ol[aria-label="Where ${name}’s work is"]`, `[data-agent-home] section[aria-label="What ${name} needs from you"]`, `[data-agent-home] section[aria-label="Ask ${name}"]`, `[data-agent-home] nav[aria-label="More from ${name}"]`]);
    expect(at.length, `${name}'s parts`).toBeGreaterThanOrEqual(4);
    expect(rising(at), `${name}'s order: ${at}`).toBe(true);
    // One box to see to first, and one filled button for it.
    const needs = home.getByRole("list", { name: "Who to see to first" });
    if (await needs.count()) expect(await needs.getByRole("listitem").count(), name).toBeLessThanOrEqual(2);
    await sound(page, `${name}'s Home`);
    await shot(page, `home-${agent}-${size}`);
  }
  await page.context().close();
}, 180_000);

it.each(SIZES)("every agent's Playbook has the same parts in the same order, and every part opens and comes back, on %s", async (size, viewport) => {
  const { page } = await j.open("presenter", { viewport });
  for (const [agent, name] of Object.entries(AGENTS)) {
    await page.goto(`/app/agents/${agent}`);
    await page.locator(`[data-agent-home="${agent}"]`).getByRole("link", { name: "How it works" }).click();
    await page.getByRole("heading", { level: 1, name: `How ${name} works.` }).waitFor();
    const book = page.locator(`[data-agent-playbook="${agent}"]`);
    await book.waitFor();
    await still(page);
    await page.getByRole("link", { name: `Back to ${name}` }).waitFor();
    const line = book.getByRole("list", { name: /step by step$/ }).filter({ visible: true });
    expect(await line.getByRole("listitem").count(), name).toBeGreaterThanOrEqual(3);
    const at = await tops(page, ["[data-agent-playbook] h1", '[data-agent-playbook] ol[aria-label$="step by step"]', '[data-agent-playbook] summary:has-text("What it does, and what comes to you")']);
    expect(at, name).toHaveLength(3);
    expect(rising(at), `${name}'s order: ${at}`).toBe(true);
    // A step opens under the line.
    await line.getByRole("button").first().click();
    await line.getByRole("button", { expanded: true }).waitFor();
    await shot(page, `playbook-${agent}-${size}`);
    // A part opens on its own, under its own name, and one press comes back. Prospector's are behind its setup until the Owner confirms it.
    const parts = book.getByRole("tab").filter({ visible: true });
    if (await parts.count()) {
      const part = parts.nth((await parts.first().getAttribute("aria-selected")) === "true" ? 1 : 0);
      const title = await part.locator("[data-door-title]").innerText();
      await part.click();
      await page.getByRole("heading", { level: 1, name: title }).waitFor();
      await page.getByRole("button", { name: "Back to the Playbook" }).click();
      await page.getByRole("heading", { level: 1, name: `How ${name} works.` }).waitFor();
    }
    await sound(page, `${name}'s Playbook`);
  }
  await page.context().close();
}, 240_000);
