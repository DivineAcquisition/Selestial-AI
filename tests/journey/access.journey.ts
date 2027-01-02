/**
 * What someone on a phone, with a keyboard or with a screen reader meets on every page: the link past the menu, a name on
 * everything that can be pressed, and nothing under the chat button.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Page } from "playwright";

import { juniper, still } from "./everything";
import { begin, shot, type Journey } from "./journey";

let j: Journey;
beforeAll(async () => {
  j = await begin();
  await juniper(j);
}, 120_000);
afterAll(() => j.close());

/** Of what can be pressed on the screen: what has no name, and what sits in a bar or dialog with the chat button on top of it. */
const look = (page: Page) =>
  page.evaluate(() => {
    const onScreen = (each: Element) => {
      const at = each.getBoundingClientRect();
      return at.width > 1 && at.height > 1 && at.bottom > 0 && at.top < innerHeight && at.right > 0 && at.left < innerWidth && each.checkVisibility({ visibilityProperty: true });
    };
    const labelled = (each: Element) => (each.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join("");
    const name = (each: Element) => (each.getAttribute("aria-label") || labelled(each) || each.textContent || each.querySelector("img")?.alt || each.getAttribute("title") || "").trim();
    const controls = [...document.querySelectorAll("button, a[href], [role=button], [role=tab], [role=switch]")].filter(onScreen);
    const chat = document.querySelector("[data-chat-launcher]");
    const covered = controls.filter((each) => {
      const bar = each.closest("[role=dialog], header, nav");
      if (!chat || !bar || !onScreen(chat)) return false;
      const at = each.getBoundingClientRect();
      const top = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
      return top !== null && chat.contains(top);
    });
    return { unnamed: controls.filter((each) => !name(each)).map((each) => each.outerHTML.slice(0, 200)), covered: covered.map(name) };
  });
const nothing = { unnamed: [], covered: [] };

it.each([
  ["a phone", { width: 390, height: 844 }],
  ["a desktop", { width: 1280, height: 900 }],
])("on %s, everything has a name and nothing is covered", async (size, viewport) => {
  const { page, context } = await j.open("presenter", { viewport });
  for (const path of ["/app", "/app/approvals", "/app/calendar", "/app/clients", "/app/cleaners", "/app/services", "/app/agents/recruiter/applicants", "/app/agents/sales/booking-forms", "/app/settings", "/app/settings/billing"]) {
    await page.goto(path);
    await still(page);
    expect(await look(page), path).toEqual(nothing);
  }
  // The first press of Tab offers the way past the menu, and it works.
  await page.goto("/app");
  await still(page);
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  expect(await skip.evaluate((each) => each === document.activeElement && each.getBoundingClientRect().width > 50)).toBe(true);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("main#content"))), "the next thing is in the page").toBe(true);
  if (size === "a phone") {
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("dialog").getByRole("link", { name: "Calendar" }).waitFor();
    await page.waitForTimeout(500);
    await shot(page, "phone-menu", false);
    expect(await look(page), "the phone's menu").toEqual(nothing);
  }
  await context.close();
}, 200_000);
