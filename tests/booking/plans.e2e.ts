/**
 * Starting a plan in a real browser (docs/booking/00-architecture.md, sections 13 and 14): a repeating visit that begins
 * with a deep clean, a monthly package, and the box to have the rest of one visit charged later. Each says what is due
 * today, what comes after and how it ends before anything is paid. The amounts are fixtures.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";

import { ALPHA, bookingCompany, choosePolicy, connectStripe, editForm, records, saveRules, type BookingCompany } from "../bookingHarness";
import { alsoOffer, DEEP, ENDING, HALF, offerToo, packageSpec, repeatSpec } from "../offerHarness";
import { address, contact, details, enterZip, forward, heading, range, shot, size, time, world, type World } from "./journey";

let w: World;
let shop: BookingCompany;

beforeAll(async () => {
  w = await world();
  shop = await bookingCompany(w.t, { ...ALPHA, cleaners: 8, everyDay: true, spec: repeatSpec() });
  await connectStripe(shop, w.stripe, w.settle);
  await choosePolicy(shop, { ...HALF, offerAutopay: true } as typeof HALF);
  const deep = await alsoOffer(shop, DEEP());
  const monthly = await offerToo(shop, packageSpec());
  await saveRules(shop, { capabilities: { plans: true, auto_balance: true } });
  await editForm(shop, (def) => {
    def.services.offered.find((o) => o.serviceKey === shop.serviceKey)!.repeat = { collect: "card", cancellation: ENDING, firstKey: deep };
    def.services.offered.find((o) => o.serviceKey === monthly)!.repeat = { collect: "card", cancellation: ENDING };
  });
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${await w.said()}`);
  for (const context of w.browser.contexts()) await context.close();
  expect(w.problems.splice(0)).toEqual([]);
});
afterAll(() => w?.close());

async function toOffers(page: Page, name: string) {
  await page.goto(address(shop));
  await enterZip(page, "02108");
  await contact(page, [name, "Vale"]);
  await range(page);
  await page.getByRole("button", { name: /^Choose / }).first().waitFor();
}
const plansOf = (name: string) =>
  w.t.run(async (ctx) => {
    const session = (await ctx.db.query("bookingSessions").collect()).filter((s) => s.contact?.email === `${name.toLowerCase()}@example.com`).at(-1)!;
    return { session, plans: (await ctx.db.query("servicePlans").collect()).filter((p) => p._id === session.planId), permissions: (await ctx.db.query("paymentAuthorizations").collect()).filter((p) => p.scope.sessionId === session._id) };
  });
void size;

describe.each([["390", { width: 390, height: 844 }], ["1440", { width: 1440, height: 900 }]] as const)("a plan at %spx", (label, viewport) => {
  it("repeats every 14 days after a deep clean, once its terms are ticked and the deposit is paid", async () => {
    const { page } = await w.open({ viewport });
    const name = `Repeat${label}`;
    await toOffers(page, name);
    await page.getByRole("button", { name: /^Choose Home clean/ }).click();
    await page.getByRole("radio", { name: /^Every 14 days/ }).click();
    await page.getByText("Then $100.00 for each visit, every 14 days.").waitFor();
    await page.getByRole("radio", { name: "Start with Deep clean" }).click();
    await page.locator('[data-selected="true"]').getByText("$240").first().waitFor();
    await shot(page, `plan-card-${label}`);
    await time(page);
    await forward(page);
    await heading(page, "Tell us about the property.");
    await details(page);
    await forward(page);
    const terms = page.getByRole("region", { name: "Your plan" });
    await terms.getByText(ENDING, { exact: true }).waitFor();
    expect(await terms.innerText()).toMatch(/First visit[\s\S]*Deep clean[\s\S]*How often[\s\S]*Every 14 days[\s\S]*\$240\.00[\s\S]*Paid today[\s\S]*\$120\.00[\s\S]*After the first visit[\s\S]*\$120\.00[\s\S]*\$100\.00 after each finished visit/);
    expect(await page.getByLabel("Price breakdown").first().innerText()).toMatch(/^Deep clean/);
    // Nothing to pay with until the terms are agreed to.
    expect(await page.getByLabel("Test card").count()).toBe(0);
    await terms.getByRole("checkbox").click();
    await page.getByLabel("Test card").waitFor();
    await shot(page, `plan-review-${label}`);
    await page.getByRole("button", { name: /^Pay \$120\.00/ }).click();
    await page.getByText("Booking confirmed").waitFor();
    await page.getByRole("region", { name: "Your plan" }).waitFor();
    await shot(page, `plan-confirmed-${label}`);
    await w.settle();
    const { session, plans, permissions } = await plansOf(name);
    expect(plans).toMatchObject([{ state: "active", cadence: "every_14_days", priceCents: 10000 }]);
    expect(permissions).toMatchObject([{ status: "active", maxCents: 10000 }]);
    const jobs = (await records(w.t, shop.companyId)).jobs.filter((j) => j.planId === session.planId);
    expect(jobs.filter((j) => j.serviceType === "Deep clean")).toHaveLength(1);
    expect(jobs.length).toBeGreaterThanOrEqual(2);
  });
});

describe("other ways to pay later", () => {
  it("a monthly plan says its date and that a longer month costs the same", async () => {
    const { page } = await w.open({ viewport: { width: 390, height: 844 } });
    await toOffers(page, "Monthly");
    await page.getByRole("button", { name: /^Choose Monthly plan/ }).click();
    await time(page);
    await forward(page);
    await details(page);
    await forward(page);
    const terms = page.getByRole("region", { name: "Your plan" });
    await terms.getByText(/\$300\.00 on the \d+(st|nd|rd|th) of each month/).first().waitFor();
    expect(await terms.innerText()).toContain("the same whether a month has 2 or 3 visits");
    await shot(page, "plan-monthly-390");
    await terms.getByRole("checkbox").click();
    await page.getByLabel("Test card").waitFor();
    await page.getByRole("button", { name: /^Pay \$150\.00/ }).click();
    await page.getByText("Booking confirmed").waitFor();
    await w.settle();
    expect((await plansOf("Monthly")).plans).toMatchObject([{ billing: { kind: "monthly", cents: 30000, collect: "card" } }]);
  });

  it("one visit's rest is charged later only if its own box is ticked, and paying doesn't wait for it", async () => {
    const { page } = await w.open({ viewport: { width: 390, height: 844 } });
    await toOffers(page, "Rest");
    await page.getByRole("button", { name: /^Choose Home clean/ }).click();
    await page.getByRole("button", { name: "Selected" }).waitFor();
    await time(page);
    await forward(page);
    await details(page);
    await forward(page);
    await page.getByLabel("Test card").waitFor();
    const box = page.getByRole("checkbox", { name: /I allow Alpha Cleaning to save the card/ });
    expect(await box.getAttribute("aria-checked")).toBe("false");
    await shot(page, "rest-box-390");
    await box.click();
    // The open card form saves nothing, so it is replaced by one that does.
    await page.waitForFunction(() => document.querySelector('[role="checkbox"][aria-checked="true"]') !== null);
    await page.getByLabel("Test card").waitFor();
    await expect.poll(async () => (await records(w.t, shop.companyId)).payments.filter((p) => p.authorizationId && p.status === "awaiting_customer").length).toBeGreaterThanOrEqual(1);
    await page.getByRole("button", { name: /^Pay \$/ }).click();
    await page.getByText("Booking confirmed").waitFor();
    await w.settle();
    expect((await plansOf("Rest")).permissions.at(-1)).toMatchObject({ status: "active", scope: { kind: "booking" } });
  });
});
