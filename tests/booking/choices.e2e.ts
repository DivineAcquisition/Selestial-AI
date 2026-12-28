/**
 * The choices an Owner can put on one form, on a phone and wider (docs/booking/00-architecture.md, section 11): a focused
 * clean paid in full beside a whole home with a deposit, quick taps while an answer is slow, a studio, a home too large to
 * price, a policy to accept, a link to one offer, and the waitlist.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";

import { ALPHA, bookingCompany, cleanSpec, connectStripe, editForm, records, saveRules, type BookingCompany } from "../bookingHarness";
import { flatSpec, HALF, offerToo } from "../offerHarness";
import { address, contact, details, enterZip, forward, heading, shot, size, time, world, type World } from "./journey";

let w: World;
let shop: BookingCompany;
let focused: string;
const FULL = { id: "full", label: "Paid when booking", kind: "full" as const, balanceTerms: "" };

beforeAll(async () => {
  w = await world();
  shop = await bookingCompany(w.t, { ...ALPHA, cleaners: 8, everyDay: true, spec: cleanSpec({ pricing: { method: "bed_bath", baseCents: 20000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 4000, perBathroomCents: 5000, perHalfBathCents: 2000, baseLaborMinutes: 90, perBedroomMinutes: 15, perBathroomMinutes: 15, perHalfBathMinutes: 10 } }) });
  await connectStripe(shop, w.stripe, w.settle);
  await saveRules(shop, { paymentPolicies: [HALF, FULL] });
  focused = await offerToo(
    shop,
    flatSpec({
      name: "Focused clean",
      summary: "Only the rooms you choose.",
      included: [["Kitchen", "Wipe counters"], ["Kitchen", "Clean the sink"], ["Bathrooms", "Scrub the shower"], ["Bedrooms", "Make beds"]].map(([section, label], i) => ({ id: `f${i}`, section, label: label!, requiresPhoto: false })),
      pricing: { method: "spaces", spaces: [{ id: "kitchen", label: "Kitchen", unitCents: 4500, laborMinutes: 45, maxQuantity: 1, section: "Kitchen", conditionApplies: true }, { id: "bathroom", label: "Bathroom", unitCents: 4000, laborMinutes: 30, maxQuantity: 4, section: "Bathrooms", conditionApplies: true }, { id: "bedroom", label: "Bedroom", unitCents: 2500, laborMinutes: 20, maxQuantity: 6, section: "Bedrooms", conditionApplies: true }] },
    }),
  );
  await editForm(shop, (def) => {
    def.behavior.paymentPolicyId = "half";
    def.services.offered.find((o) => o.serviceKey === focused)!.paymentPolicyId = "full";
    def.behavior.customQuoteAboveArea = null;
    def.behavior.waitlist = true;
    def.content.policies = [{ id: "cancel", label: "Cancellation policy", url: "https://alpha.example/cancellation", acknowledge: true }];
  });
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${await w.said()}`);
  for (const context of w.browser.contexts()) await context.close();
  w.backend.hold.clear();
  expect(w.problems.splice(0)).toEqual([]);
});
afterAll(() => w?.close());

const mine = async (name: string) => {
  await w.settle();
  const all = await records(w.t, shop.companyId);
  const sessions = all.sessions.filter((s) => s.contact?.email === `${name.toLowerCase()}@example.com`);
  return { session: sessions.at(-1)!, jobs: all.jobs.filter((j) => sessions.some((s) => s.jobId === j._id)), invoices: all.invoices.filter((i) => sessions.some((s) => s._id === i.bookingSessionId)), tasks: all.tasks.filter((t) => sessions.some((s) => t.key?.endsWith(s._id))) };
};
async function toServices(page: Page, name: string, query = "") {
  await page.goto(address(shop, query));
  await enterZip(page, "02108");
  await contact(page, [name, "Vale"]);
}
const card = (page: Page) => page.getByRole("group", { name: /What should we clean/ });

describe.each([["360", { width: 360, height: 740 }], ["820", { width: 820, height: 1180 }]] as const)("a focused clean at %spx", (label, viewport) => {
  it("is chosen by the space, paid in full, and booked for only those rooms", async () => {
    const { page } = await w.open({ viewport });
    const name = `Focus${label}`;
    await toServices(page, name);
    await size(page);
    await shot(page, `offers-${label}`);
    // The whole home beside it keeps the form's half: $240, $120 of it today.
    await page.getByText("$240").first().waitFor();
    await page.getByText("$120.00").first().waitFor();
    await page.getByRole("button", { name: /^Choose Focused clean/ }).click();
    // Its own choice comes into view and has the keyboard, before the calendar.
    await page.waitForFunction(() => document.activeElement?.closest("#bk-choice-spaces") !== null);
    await card(page).getByRole("checkbox", { name: /Kitchen/ }).click();

    // Three taps while the first answer is held back: three bedrooms, not one.
    let release = () => {};
    w.backend.hold.set("bookingSessions:selectService", new Promise<void>((resolve) => (release = resolve)));
    await card(page).getByRole("checkbox", { name: /Bedroom/ }).click();
    const more = page.getByRole("button", { name: "More Bedroom" });
    await more.click();
    await more.click();
    await page.getByRole("group", { name: "Bedroom" }).getByText("3", { exact: true }).waitFor();
    w.backend.hold.clear();
    release();
    await page.locator('[data-selected="true"]').getByText("$120", { exact: true }).waitFor();
    expect((await mine(name)).session.selection).toMatchObject({ serviceKey: focused, spaces: expect.arrayContaining([{ id: "kitchen", quantity: 1 }, { id: "bedroom", quantity: 3 }]) });
    await shot(page, `focused-${label}`);

    await time(page);
    await forward(page);
    await details(page);
    await page.getByRole("button", { name: /^(Continue|Save|Review)/ }).first().click();
    await page.getByLabel("Price breakdown").first().waitFor();
    const review = await page.locator("main").innerText();
    for (const words of ["Kitchen", "Bedrooms × 3", "Make beds"]) expect(review).toContain(words);
    expect(review).not.toContain("Scrub the shower");
    // The policy comes first, then the money.
    expect(await page.getByRole("button", { name: "Pay $120.00 with Stripe" }).isDisabled()).toBe(true);
    await page.getByRole("checkbox", { name: /Cancellation policy/ }).click();
    await page.getByRole("button", { name: "Pay $120.00 with Stripe" }).and(page.locator("button:enabled")).click();
    await page.getByLabel("Test card").waitFor();
    await shot(page, `focused-checkout-${label}`);
    await page.getByRole("button", { name: /^Pay \$120\.00/ }).click();
    await page.getByText("Booking confirmed").waitFor();
    await shot(page, `focused-confirmed-${label}`);
    const got = await mine(name);
    expect(got.jobs).toHaveLength(1);
    expect(got.jobs[0]!.scope).not.toContain("shower");
    expect(got.invoices).toMatchObject([{ totals: { totalCents: 12000, paidCents: 12000 } }]);
  });
});

describe("the size of the home", () => {
  it("takes a studio, and an exact count past the buttons, and shows both again after a reload", async () => {
    const { page } = await w.open();
    await toServices(page, "Studio");
    const beds = page.getByRole("radiogroup", { name: "Bedrooms" });
    await beds.getByRole("radio", { name: "Studio" }).click();
    await page.getByRole("radiogroup", { name: "Bathrooms" }).getByRole("radio", { name: "1.5", exact: true }).click();
    await forward(page);
    await heading(page, "Choose a clean.");
    expect((await mine("Studio")).session.home).toMatchObject({ bedrooms: 0, bathrooms: 1, halfBaths: 1 });
    await page.getByRole("button", { name: "Go back" }).click();
    expect(await beds.getByRole("radio", { name: "Studio" }).getAttribute("aria-checked")).toBe("true");
    expect(await page.getByRole("radiogroup", { name: "Bathrooms" }).getByRole("radio", { name: "1.5" }).getAttribute("aria-checked")).toBe("true");
    await beds.getByRole("radio", { name: "More" }).click();
    await page.getByLabel("How many bedrooms?").fill("8");
    await shot(page, "rooms-exact-390");
    await forward(page);
    await heading(page, "Choose a clean.");
    expect((await mine("Studio")).session.home).toMatchObject({ bedrooms: 8 });
  });
});

describe("a link and the waitlist", () => {
  it("opens with the service it names, after the ZIP code and the size", async () => {
    const { page } = await w.open();
    await toServices(page, "Linked", `?service=${focused}&utm_campaign=january&price=1`);
    await size(page);
    await page.getByRole("button", { name: "Selected" }).waitFor();
    await card(page).waitFor();
    expect((await mine("Linked")).session).toMatchObject({ selection: { serviceKey: focused }, attribution: { campaign: "january" } });
  });
  it("lets somebody outside the area leave an email, and nothing more", async () => {
    const { page } = await w.open();
    await page.goto(address(shop));
    await enterZip(page, "02111");
    await page.getByLabel("Hear when 02111 is served").fill("quinn@example.com");
    await shot(page, "waitlist-390");
    await page.getByRole("button", { name: "Join the waitlist" }).click();
    await page.getByText("You're on the list").waitFor();
    expect(await w.t.run((ctx) => ctx.db.query("bookingWaitlist").collect())).toMatchObject([{ email: "quinn@example.com", postalCode: "02111" }]);
    expect((await records(w.t, shop.companyId)).tasks.filter((t) => t.title.includes("Out-of-area"))).toHaveLength(0);
  });
});
