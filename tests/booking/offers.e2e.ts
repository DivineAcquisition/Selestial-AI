/**
 * What one screen says and what the next one does, on a phone and a computer: the day on screen, the time that is
 * reserved and the button that continues (docs/booking/00-architecture.md, section 10). One cleaner, so a time another
 * customer takes is really gone.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Locator, Page } from "playwright";

import { ALPHA, bookingCompany, choosePolicy, connectStripe, records, type BookingCompany } from "../bookingHarness";
import { chooseOn, HALF, toCalendar } from "../offerHarness";
import { address, contact, DESKTOP, enterZip, forward, heading, PHONE, service, shot, size, world, type World } from "./journey";

let w: World;
let shop: BookingCompany;

beforeAll(async () => {
  w = await world();
  shop = await bookingCompany(w.t, { ...ALPHA, cleaners: 1, everyDay: true });
  await connectStripe(shop, w.stripe, w.settle);
  await choosePolicy(shop, HALF);
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${await w.said()}`);
  for (const context of w.browser.contexts()) await context.close();
  w.backend.hold.clear();
  // The next customer finds every time free again.
  await w.t.run(async (ctx) => {
    for (const hold of await ctx.db.query("bookingHolds").collect()) await ctx.db.patch(hold._id, { status: "released" });
  });
  expect(w.problems.splice(0)).toEqual([]);
});
afterAll(() => w?.close());

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
const openDays = (page: Page) => page.getByRole("button", { name: new RegExp(`^(${MONTHS}) \\d+$`) }).and(page.locator("button:enabled"));
const openTimes = (page: Page) => page.getByRole("button", { name: /^(Arrives|Starts)/ }).and(page.locator("button:enabled"));
const reservedTime = (page: Page) => page.locator('button[aria-pressed="true"][aria-label^="Arrives"]');
/** The next day after this one that can be pressed, past a month's end if need be. */
async function nextDay(page: Page): Promise<Locator> {
  if ((await openDays(page).count()) < 2) await page.getByRole("button", { name: "Next month" }).click();
  return openDays(page).nth(1);
}
async function calendar(page: Page, person: [string, string]) {
  await page.goto(address(shop));
  await enterZip(page, "02108");
  await contact(page, person);
  await size(page);
  await service(page);
}
const mine = async (name: string) => (await records(w.t, shop.companyId)).sessions.filter((s) => s.contact?.email === `${name.toLowerCase()}@example.com`).at(-1)!;

describe.each([["390", PHONE], ["1440", DESKTOP]] as const)("another day is on screen, at %spx", (label, viewport) => {
  it("neither control goes on with the day that was reserved before", async () => {
    const { page } = await w.open({ viewport });
    const name = `Mona${label}`;
    await calendar(page, [name, "Day"]);
    await openDays(page).first().click();
    await openTimes(page).first().click();
    await reservedTime(page).waitFor();
    const monday = (await mine(name)).schedule!;

    await (await nextDay(page)).click();
    await page.getByText("Still reserved for you:").waitFor();
    await forward(page);
    await page.getByRole("alert").filter({ hasText: /Choose an arrival time for \w+day, / }).waitFor();
    await page.getByRole("heading", { level: 1, name: "Choose a clean." }).waitFor();
    // Nothing was accepted, and the first time is still kept.
    expect(await mine(name)).toMatchObject({ schedule: { startsAt: monday.startsAt }, capacityState: "held" });
    expect((await mine(name)).accepted).toBeUndefined();
    await shot(page, `another-day-${label}`);

    // Back to the day that is reserved: one press, and it goes on with exactly that time.
    await page.getByRole("button", { name: "Keep that day" }).click();
    await forward(page);
    await heading(page, "Tell us about the property.");
    expect(await mine(name)).toMatchObject({ accepted: { startsAt: monday.startsAt } });
  });

  it("waits for a slow answer, ignores a second press, and keeps the old time when the new one is refused", async () => {
    const { page } = await w.open({ viewport });
    const name = `Slow${label}`;
    await calendar(page, [name, "Answer"]);
    await openDays(page).first().click();
    await openTimes(page).first().click();
    await reservedTime(page).waitFor();
    const kept = (await mine(name)).schedule!;

    let release = () => {};
    w.backend.hold.set("bookingSessions:chooseTime", new Promise<void>((resolve) => (release = resolve)));
    await (await nextDay(page)).click();
    const wanted = openTimes(page).first();
    const at = await wanted.getAttribute("aria-label");
    await wanted.click();
    const go = page.getByRole("button", { name: /^(Continue|Continue with this price|Working…)$/ }).and(page.locator("button:visible")).first();
    expect(await go.isDisabled()).toBe(true);
    expect(await page.getByRole("button", { name: /^(Arrives|Starts)/ }).and(page.locator("button:enabled")).count()).toBe(0);
    // Somebody else gets that very time while the answer is on its way.
    const rival = await toCalendar(w.t, shop, { visitor: `rival-${label}`, email: `rival${label}@example.com` });
    const day = await page.evaluate(() => document.querySelector('[aria-pressed="true"][aria-label]')?.getAttribute("aria-label"));
    const date = new Date(`${day}, ${new Date(kept.startsAt).getFullYear() + (/^January/.test(day!) && new Date(kept.startsAt).getMonth() === 11 ? 1 : 0)} 12:00:00 UTC`).toISOString().slice(0, 10);
    expect((await chooseOn(w.t, rival, date)).result).toMatchObject({ ok: true });
    w.backend.hold.clear();
    release();
    await page.getByRole("alert").filter({ hasText: "just taken" }).waitFor();
    expect(await mine(name)).toMatchObject({ schedule: { startsAt: kept.startsAt }, capacityState: "held" });
    await page.getByRole("button", { name: `${at}, taken` }).first().waitFor();
    await forward(page);
    await page.getByRole("alert").filter({ hasText: /Choose an arrival time for/ }).waitFor();
    // Reloading opens on the time that is really reserved, and goes on with it.
    await page.reload();
    await reservedTime(page).waitFor();
    await forward(page);
    await heading(page, "Tell us about the property.");
    expect(await mine(name)).toMatchObject({ accepted: { startsAt: kept.startsAt } });
  });
});

describe("two tabs of one booking", () => {
  it("a tab never goes on with a time the other one changed", async () => {
    const { page, context } = await w.open();
    await calendar(page, ["Tabs", "Two"]);
    await openDays(page).first().click();
    await openTimes(page).first().click();
    await reservedTime(page).waitFor();
    const other = await context.newPage();
    await other.goto(address(shop));
    await reservedTime(other).waitFor();
    await (await nextDay(other)).click();
    await openTimes(other).first().click();
    await reservedTime(other).waitFor();
    const moved = (await mine("Tabs")).schedule!;

    await page.getByText("Still reserved for you:").waitFor();
    await forward(page);
    await page.getByRole("alert").filter({ hasText: /Choose an arrival time for/ }).waitFor();
    expect((await mine("Tabs")).accepted).toBeUndefined();
    await forward(other);
    await heading(other, "Tell us about the property.");
    expect(await mine("Tabs")).toMatchObject({ schedule: { startsAt: moved.startsAt }, accepted: { startsAt: moved.startsAt } });
  });

  it("the keyboard reaches a day, its times and Continue, in that order", async () => {
    const { page } = await w.open({ viewport: DESKTOP });
    await calendar(page, ["Keys", "Only"]);
    await openDays(page).first().focus();
    await page.keyboard.press("Enter");
    await openTimes(page).first().waitFor();
    for (let i = 0; i < 60 && !(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")?.startsWith("Arrives"))); i += 1) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await reservedTime(page).waitFor();
    for (let i = 0; i < 40 && !(await page.evaluate(() => /^Continue/.test(document.activeElement?.textContent ?? ""))); i += 1) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await heading(page, "Tell us about the property.");
  });
});
