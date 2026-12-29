/**
 * Two visits bought at once, in a real browser (docs/booking/00-architecture.md, section 12): the split on the card, two
 * calendars where the second follows the first, one payment, both dates on the review and the confirmation, and the two
 * visits that come of it. The amounts are the brief's fixture.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";

import { ALPHA, bookingCompany, choosePolicy, connectStripe, editForm, records, saveRules, type BookingCompany } from "../bookingHarness";
import { alsoOffer, DEEP, FRESH_START, HALF, STANDARD } from "../offerHarness";
import { address, contact, details, enterZip, forward, heading, range, shot, world, type World } from "./journey";

let w: World;
let shop: BookingCompany;

beforeAll(async () => {
  w = await world();
  shop = await bookingCompany(w.t, { ...ALPHA, cleaners: 3, everyDay: true, spec: DEEP({ included: [{ id: "a", label: "Scrub the oven", section: "Kitchen", requiresPhoto: false }] }) });
  await connectStripe(shop, w.stripe, w.settle);
  await choosePolicy(shop, HALF);
  const second = await alsoOffer(shop, STANDARD({ included: [{ id: "b", label: "Dust shelves", section: "Living areas", requiresPhoto: false }] }));
  await saveRules(shop, { capabilities: { pairs: true } });
  await editForm(shop, (def) => {
    def.services.pairs = [{ ...FRESH_START, first: { serviceKey: shop.serviceKey }, second: { serviceKey: second, off: { kind: "percent", value: 50 } } }];
  });
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${await w.said()}`);
  for (const context of w.browser.contexts()) await context.close();
  expect(w.problems.splice(0)).toEqual([]);
});
afterAll(() => w?.close());

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
const visit = (page: Page, which: "First visit" | "Second visit") => page.locator("#bk-schedule").getByRole("group", { name: which, exact: true });
const pickDay = async (page: Page, which: "First visit" | "Second visit", n: number) => {
  const days = visit(page, which).getByRole("button", { name: new RegExp(`^(${MONTHS}) \\d+$`) }).and(page.locator("button:enabled"));
  await days.first().waitFor();
  if ((await days.count()) <= n) await visit(page, which).getByRole("button", { name: "Next month" }).click();
  await days.nth(n).click();
};
const pickTime = async (page: Page, which: "First visit" | "Second visit") => {
  await visit(page, which).getByRole("button", { name: /^Arrives/ }).and(page.locator("button:enabled")).first().click();
  await visit(page, which).locator('button[aria-pressed="true"][aria-label^="Arrives"]').waitFor();
};

describe.each([["360", { width: 360, height: 740 }], ["820", { width: 820, height: 1180 }], ["1440", { width: 1440, height: 900 }]] as const)("two visits at %spx", (label, viewport) => {
  it("are chosen, paid for once and confirmed together", async () => {
    const { page } = await w.open({ viewport });
    const name = `Pair${label}`;
    await page.goto(address(shop));
    await enterZip(page, "02108");
    await contact(page, [name, "Vale"]);
    await range(page);
    const card = page.locator(".bk-select-card", { hasText: "Fresh start" });
    await card.getByText("$320").first().waitFor();
    expect(await card.innerText()).toMatch(/First visit[\s\S]*Second visit, 1 to 14 days after the first · 50% off/);
    expect(await card.innerText()).toContain("$160.00");
    await shot(page, `pair-card-${label}`);
    await page.getByRole("button", { name: /^Choose Fresh start/ }).click();
    await page.getByText("Choose the first visit's time, then the second one's here").waitFor();

    // The bar doesn't go on with one of two.
    await pickDay(page, "First visit", 1);
    await pickTime(page, "First visit");
    await visit(page, "Second visit").getByText(/1 to 14 days after/).first().waitFor();
    await forward(page);
    await page.getByRole("alert").filter({ hasText: "Choose a date and an arrival time." }).waitFor();
    await pickDay(page, "Second visit", 3);
    await pickTime(page, "Second visit");
    await shot(page, `pair-times-${label}`);

    // A reload keeps both.
    await page.reload();
    await visit(page, "Second visit").locator('button[aria-pressed="true"][aria-label^="Arrives"]').waitFor();
    await forward(page);
    await heading(page, "Tell us about the property.");
    await details(page);
    await forward(page);
    await page.getByLabel("Test card").waitFor();
    const review = await page.locator("main").innerText();
    for (const words of ["Fresh start", "First visit: Deep clean", "Second visit: Standard clean", "Scrub the oven", "Dust shelves", "$240.00", "$320.00"]) expect(review).toContain(words);
    expect(review).not.toContain("One time");
    await shot(page, `pair-review-${label}`);
    await page.getByRole("button", { name: /^Pay \$160\.00/ }).click();
    await page.getByText("Booking confirmed").waitFor();
    expect(await page.getByRole("region", { name: "First visit", exact: true }).count()).toBe(1);
    expect(await page.getByRole("region", { name: "Second visit", exact: true }).count()).toBe(1);
    const file = decodeURIComponent((await page.getByRole("link", { name: /\.ics/ }).getAttribute("href"))!);
    expect(file.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    // Each visit has its own entry in an online calendar too.
    for (const which of ["first", "second"]) expect(await page.getByRole("link", { name: `Google Calendar, ${which} visit` }).getAttribute("href")).toMatch(/visit\+[12]\+of\+2/);
    await shot(page, `pair-confirmed-${label}`);

    await w.settle();
    const all = await records(w.t, shop.companyId);
    const session = all.sessions.find((s) => s.contact?.email === `${name.toLowerCase()}@example.com`)!;
    expect(all.jobs.filter((j) => j.purchase?.sessionId === session._id).map((j) => j.priceCents).sort()).toEqual([24000, 8000].sort());
    expect(all.invoices.filter((i) => i.bookingSessionId === session._id)).toMatchObject([{ totals: { totalCents: 32000, paidCents: 16000 } }]);
  });
});
