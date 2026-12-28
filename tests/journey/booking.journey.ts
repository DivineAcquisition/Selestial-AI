/**
 * An Owner setting up online booking and checking what customers get: ZIP codes, the provider, the payment policy, the
 * published form, and the builder's preview. The customer's side runs on the real site in tests/booking.
 */
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { api } from "../../convex/_generated/api";
import { ALPHA, BOOKING_ENV, bookingCompany, connectStripe, choosePolicy, type BookingCompany } from "../bookingHarness";
import { begin, SHOTS, type Journey } from "./journey";

let j: Journey;
let c: BookingCompany;
beforeEach(async () => {
  j = await begin();
  for (const [name, value] of Object.entries(BOOKING_ENV)) if (!name.startsWith("STRIPE_")) vi.stubEnv(name, value);
  c = await bookingCompany(j.t, { ...ALPHA, everyDay: true });
  await connectStripe(c, j.stripe, async () => {
    for (let i = 0; i < 4; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      await j.t.finishInProgressScheduledFunctions();
    }
  });
  await choosePolicy(c, { id: "deposit", label: "Deposit", kind: "deposit_percent", percent: 25, balanceTerms: "Invoiced after the visit" });
  // Past setup: this Owner opens Settings directly.
  await j.t.run(async (ctx) => {
    for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
  });
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") for (const context of j.browser.contexts()) for (const page of context.pages()) console.log(page.url(), (await page.locator("body").innerText().catch(() => "?")).slice(0, 3500));
  await j.close();
});
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
};

describe("the Owner's side of online booking", () => {
  it("saves ZIP codes, sees the rule customers get, and finds them again after a reload", async () => {
    const { page } = await j.open("owner-alpha", { viewport: { width: 1440, height: 900 } });
    await page.goto("/app/settings/business");
    await page.getByText("only the ZIP codes on your list can book").waitFor();
    await page.getByLabel("Add ZIP codes you serve").fill("02115, 02116-1234, 2118");
    await page.getByRole("button", { name: "Review entries" }).click();
    await page.getByText("2 to add").waitFor();
    await page.getByText("Too short: a ZIP code has 5 digits.").waitFor();
    await page.getByRole("button", { name: "Add 2 ZIP codes" }).click();
    // The answer a customer would get, before saving.
    await page.getByLabel("ZIP code", { exact: true }).fill("02111");
    await page.getByText("stopped at the ZIP code.").waitFor();
    await page.getByLabel("ZIP code", { exact: true }).fill("02116");
    await page.getByText("Online booking: can book.").waitFor();
    await page.getByRole("button", { name: "Save coverage" }).click();
    await page.getByText("Coverage saved.").waitFor();
    await page.reload();
    await page.getByRole("radio", { name: "Served (4)" }).or(page.getByText("Served (4)")).first().waitFor();
    await shot(page, "owner-coverage-1440");
    expect((await c.as.query(api.coverage.view, { companyId: c.companyId })).serviceAreas).toEqual(["02108", "02109", "02115", "02116"]);
  });

  it("shows the provider, the policy, where it is live, and asks before a change customers feel", async () => {
    const { page } = await j.open("owner-alpha", { viewport: { width: 1440, height: 1100 } });
    await page.goto("/app/agents/sales/booking-forms?panel=rules");
    for (const words of ["Stripe's card form", "Ready to take payments", "Test mode: no real money moves", "Only your 2 saved ZIP codes can book online.", "1 ZIP code is never served.", "Counted from your ready cleaners' working hours.", "on a $140.00 booking: $35.00 when they book, $105.00 later", "Customers pay this way now on Home cleaning (version 2)."]) await page.getByText(words).first().waitFor();
    await shot(page, "owner-rules-1440");
    await page.getByLabel("Deposit", { exact: true }).fill("50");
    await page.getByText("Saving this changes what customers pay right away").waitFor();
    await page.getByRole("button", { name: "Remove Deposit" }).click();
    await page.getByRole("button", { name: "Save booking rules" }).click();
    await page.getByText('Customers pay with "Deposit" on your published form "Home cleaning"').waitFor();
    expect(j.bridge.refusals.map((r) => r.name)).toContain("bookingExperiences:saveRules");
  });

  it("tries the form in the preview: an unserved ZIP stops there, and the payment step says it is a test", async () => {
    const { page } = await j.open("owner-alpha", { viewport: { width: 1440, height: 1100 } });
    await page.goto(`/app/agents/sales/booking-forms/${c.experienceId}`);
    const preview = page.getByRole("region", { name: "Customer preview" });
    await preview.getByText("nothing is charged or sent").waitFor();
    await preview.getByLabel("Your ZIP code").fill("02111");
    await preview.getByLabel("Your ZIP code").press("Enter");
    await preview.getByText("We don't currently serve 02111").waitFor();
    await preview.getByRole("button", { name: "Change ZIP code" }).click();
    await preview.getByLabel("Your ZIP code").fill("02108");
    await preview.getByLabel("Your ZIP code").press("Enter");
    await preview.getByText("Good news: we serve 02108.").waitFor();
    await page.getByRole("button", { name: "Booking behavior" }).click();
    await page.getByText("Paid through your Stripe account, in test mode").waitFor();
    await shot(page, "owner-builder-1440");
    expect((await j.t.run(async (ctx) => ctx.db.query("invoices").collect())).length).toBe(0);
  });
});
