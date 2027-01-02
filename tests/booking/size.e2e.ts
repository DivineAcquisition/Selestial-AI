/**
 * The size step as a customer meets it: square-foot ranges on every home's form, the services' own when they have them, and a
 * typed size for an office priced by the square foot. Then the service, the payment, and the address last.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { ALPHA, BETA, bookingCompany, choosePolicy, cleanSpec, connectStripe, deepSpec, records, type BookingCompany } from "../bookingHarness";
import { HALF, offerToo } from "../offerHarness";
import { address, contact, DESKTOP, details, enterZip, forward, heading, oneBar, pressable, service, shot, time, world, type World } from "./journey";

let w: World;
/** Priced by bedrooms and bathrooms only, so its form asks the usual ranges. */
let rooms: BookingCompany;
/** The first operator's shape: a clean by rooms, a deep clean with its own sizes, and an office by the square foot. */
let mixed: BookingCompany;

beforeAll(async () => {
  w = await world();
  rooms = await bookingCompany(w.t, { ...ALPHA, cleaners: 3, everyDay: true, payFirst: true });
  mixed = await bookingCompany(w.t, { ...BETA, cleaners: 3, everyDay: true, payFirst: true });
  const band = (from: number, to: number, amountCents: number) => ({ from, to, amountCents, laborMinutes: 240 });
  await offerToo(mixed, { ...deepSpec(), pricing: { method: "size_bands", unit: "sq_ft", bands: [band(0, 1000, 22000), band(1000, 2000, 30000), band(2000, 3000, 38000), band(3000, 4500, 48000)] } });
  await offerToo(mixed, { ...cleanSpec({ name: "Office cleaning", addOns: [], questions: [] }), category: "commercial", pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 20000, laborMinutesPer1000: 45, walkthroughAbove: 10000 } });
  for (const c of [rooms, mixed]) {
    await connectStripe(c, w.stripe, w.settle);
    await choosePolicy(c, HALF);
  }
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${await w.said()}`);
  for (const context of w.browser.contexts()) await context.close();
  expect(w.problems.splice(0)).toEqual([]);
});
afterAll(() => w?.close());

describe.each([["360", { width: 360, height: 740 }], ["1440", DESKTOP]] as const)("at %spx", (label, viewport) => {
  it("asks ZIP code, square feet, service and time, payment, then the address", async () => {
    const { page } = await w.open({ viewport });
    await page.goto(address(rooms));
    await enterZip(page, "02108");
    await contact(page, [`Size${label}`, "Vale"]);
    const ranges = page.getByRole("radiogroup", { name: "Property size" }).getByRole("radio");
    await ranges.first().waitFor();
    expect(await ranges.count()).toBe(10);
    await shot(page, `size-usual-${label}`);
    if (label === "360") await oneBar(page, "size");
    await ranges.filter({ hasText: "1,501–2,000 sq ft" }).click();
    await page.getByRole("radiogroup", { name: "Bedrooms" }).getByRole("radio", { name: "2", exact: true }).click();
    await page.getByRole("radiogroup", { name: "Bathrooms" }).getByRole("radio", { name: "1", exact: true }).click();
    await shot(page, `size-chosen-${label}`);
    await forward(page);
    await service(page);
    await time(page);
    await forward(page);
    await page.getByLabel("Test card").waitFor();
    expect(await page.locator("main").innerText()).toContain("1,501–2,000 sq ft");
    await page.getByRole("button", { name: /^Pay \$/ }).last().click();
    await heading(page, "Tell us about the property.");
    await details(page);
    await (await pressable(page, "Finish my booking")).click();
    await page.getByText("Booking confirmed").waitFor();
    await w.settle();
    expect((await records(w.t, rooms.companyId)).jobs.length).toBeGreaterThan(0);
  });

  it("uses the deep clean's own sizes, and prices the office from the size typed", async () => {
    const { page } = await w.open({ viewport });
    await page.goto(address(mixed));
    await enterZip(page, "02108");
    await contact(page, [`Mixed${label}`, "Vale"]);
    const ranges = page.getByRole("radiogroup", { name: "Property size" }).getByRole("radio");
    await ranges.first().waitFor();
    expect((await ranges.allInnerTexts()).map((words) => words.trim())).toEqual(["Under 1,000 sq ft", "1,000–1,999 sq ft", "2,000–2,999 sq ft", "3,000–4,499 sq ft"]);
    await ranges.nth(1).click();
    await page.getByLabel(/^Know the exact size/).fill("1720");
    await page.getByRole("radiogroup", { name: "Bedrooms" }).getByRole("radio", { name: "3", exact: true }).click();
    await page.getByRole("radiogroup", { name: "Bathrooms" }).getByRole("radio", { name: "2", exact: true }).click();
    await shot(page, `size-mixed-${label}`);
    await forward(page);
    await page.getByRole("button", { name: /^Choose Office cleaning/ }).waitFor();
    const session = (await records(w.t, mixed.companyId)).sessions.at(-1)!;
    expect(session.home).toMatchObject({ sizeKey: "area-1000-2000", area: 1720, exact: true, bedrooms: 3 });
  });
});
