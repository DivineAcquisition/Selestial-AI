/**
 * Payment Protection for a company on Square, in a real browser on the real website (docs/finance/payment-protection.md, "Square"):
 * Square's card form on the booking page pays $75 and keeps the card in one press, the card is kept with nothing to pay, a declined
 * one is said plainly, and the private link takes another. Square is a stand-in (./providers.ts); its own form and Sandbox are used
 * by tests/sandbox/squareBooking.sandbox.ts.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { ALPHA, BETA, bookingCompany, choosePolicy, connectSquare, records, saveRules, type BookingCompany } from "../bookingHarness";
import { flatSpec } from "../offerHarness";
import { HOLD, HOUR, ON_FILE, QUARTER } from "../protectionHarness";
import { address, details, enterZip, forward, range, shot, world, type World } from "./journey";

let w: World;
let deposit: BookingCompany;
let onFile: BookingCompany;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  w = await world();
  vi.stubEnv("PAYMENT_HOLDS", "test");
  const spec = () => flatSpec({ pricing: { method: "fixed", amountCents: 30000, laborMinutes: 120 } });
  deposit = await bookingCompany(w.t, { ...ALPHA, cleaners: 10, everyDay: true, spec: spec() });
  onFile = await bookingCompany(w.t, { ...BETA, cleaners: 10, everyDay: true, spec: spec() });
  for (const [c, policy, merchant] of [[deposit, { ...QUARTER, hold: HOLD }, "MERCHANT-A"], [onFile, { ...ON_FILE, hold: HOLD }, "MERCHANT-B"]] as const) {
    await connectSquare(w.t, c, w.square, w.settle, merchant);
    await choosePolicy(c, policy);
    await saveRules(c, { capabilities: { holds: true } });
  }
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${await w.said()}`);
  for (const context of w.browser.contexts()) await context.close();
  w.square.state.holds.answers = [];
  expect(w.problems.splice(0)).toEqual([]);
});
afterAll(async () => {
  await w?.close();
  vi.useRealTimers();
});

let people = 0;
async function toReview(page: Page, c: BookingCompany, name: string) {
  people += 1;
  await page.goto(address(c));
  await enterZip(page, "02108");
  await page.getByLabel("First name").fill(name);
  await page.getByLabel("Last name").fill("Vale");
  await page.getByLabel("Email").fill(`${name.toLowerCase()}@example.com`);
  await page.getByLabel("Phone number").fill(`+1 (617) 555-01${String(people + 10)}`);
  await page.getByRole("button", { name: "See my price" }).click();
  await range(page);
  await page.getByRole("button", { name: /^Choose Flat clean/ }).click();
  await page.getByRole("button", { name: "Selected" }).waitFor();
  const day = page.getByRole("button", { name: /^(January|February|March|April|May|June|July|August|September|October|November|December) \d+$/ }).and(page.locator("button:enabled"));
  await day.first().waitFor();
  if ((await day.count()) < 10) await page.getByRole("button", { name: /next month/i }).click();
  await page.waitForTimeout(200);
  await day.nth(Math.min(9, (await day.count()) - 1)).click();
  await page.getByRole("button", { name: /^(Arrives|Starts)/ }).and(page.locator("button:enabled")).first().click();
  await page.locator('button[aria-pressed="true"][aria-label^="Arrives"]').waitFor();
  await forward(page);
  await details(page, `${people} Beacon St`);
  await forward(page);
  await page.getByLabel("Price breakdown").first().waitFor();
}
async function mine(c: BookingCompany, name: string) {
  await w.settle();
  const all = await records(w.t, c.companyId);
  const session = all.sessions.find((s) => s.contact?.email === `${name.toLowerCase()}@example.com`)!;
  const holds = await w.t.run((ctx) => ctx.db.query("paymentHolds").collect());
  return { session, invoice: all.invoices.find((i) => i.bookingSessionId === session._id && i.status !== "void")!, job: all.jobs.find((j) => j._id === session.jobId)!, hold: holds.find((h) => h.jobId === session.jobId)! };
}
async function to(at: number, only: Id<"paymentHolds">) {
  await w.t.run(async (ctx) => {
    for (const hold of await ctx.db.query("paymentHolds").collect()) if (hold._id !== only) await ctx.db.patch(hold._id, { nextActionAt: undefined });
  });
  vi.setSystemTime(at);
  await w.t.mutation(internal.paymentHolds.sweep, { before: at });
  for (let i = 0; i < 4; i += 1) await w.settle();
}
async function open(viewport: { width: number; height: number }) {
  const opened = await w.open({ viewport });
  await opened.context.clock.install({ time: Date.now() });
  return opened.page;
}
const box = (page: Page) => page.getByRole("region", { name: "Card hold before your visit" }).getByRole("checkbox");
const status = (page: Page) => page.getByRole("region", { name: "Card hold", exact: true });
const card = (page: Page) => page.getByLabel("Square test card");

describe.each([["375", { width: 375, height: 812 }], ["768", { width: 768, height: 1024 }], ["1440", { width: 1440, height: 900 }]] as const)("at %spx", (label, viewport) => {
  it("offers Square's checkout until the box is ticked, then its own form: $75 paid, $225 held, $300 at the end", async () => {
    const name = `Sqdep${label}`;
    const page = await open(viewport);
    await toReview(page, deposit, name);
    await page.getByRole("button", { name: "Continue to Square to pay $75.00" }).waitFor();
    await box(page).click();
    await card(page).waitFor();
    // A mistyped number is said by the form, and nothing is asked of anybody. Then the bank says no. Then it works.
    await card(page).fill("4111 1111");
    const pay = page.getByRole("button", { name: "Pay $75.00" });
    await pay.click();
    await page.getByRole("alert").filter({ hasText: "Credit card number is not valid" }).waitFor();
    await card(page).fill("4000 0000 0000 0002");
    await pay.click();
    await page.getByRole("alert").filter({ hasText: "Your card was declined. Nothing was charged." }).waitFor();
    await shot(page, `protect-square-declined-${label}`);
    await page.reload();
    await card(page).waitFor();
    expect(await box(page).isChecked()).toBe(true);
    await pay.click();
    await page.getByText("Booking confirmed").waitFor();
    await expect.poll(() => status(page).innerText()).toMatch(/Planned hold[\s\S]*\$225\.00[\s\S]*Visa ending 1111/i);
    const asked = await page.evaluate(() => (window as unknown as { __squareForm: { asked: { intent: string; amount: string }[] } }).__squareForm.asked.at(-1)!);
    expect(asked).toMatchObject({ intent: "CHARGE_AND_STORE", amount: "75.00" });
    const got = await mine(deposit, name);
    expect(got.invoice.totals).toMatchObject({ totalCents: 30000, paidCents: 7500 });
    await to(got.job.startsAt - 48 * HOUR + 1000, got.hold._id);
    await expect.poll(() => status(page).innerText()).toMatch(/Temporary hold, not a payment[\s\S]*\$225\.00/i);
    await shot(page, `protect-square-held-${label}`);
    await to(got.job.endsAt + HOUR, got.hold._id);
    await w.t.run((ctx) => ctx.db.patch(got.job._id, { status: "in_progress", completionReportedAt: Date.now() }));
    await deposit.as.mutation(api.jobs.reviewCompletion, { companyId: deposit.companyId, jobId: got.job._id, decision: "close" });
    for (let i = 0; i < 5; i += 1) await w.settle();
    await expect.poll(() => status(page).innerText()).toMatch(/Collected/i);
    expect((await mine(deposit, name)).invoice).toMatchObject({ status: "paid", totals: { paidCents: 30000, balanceCents: 0 } });
  });

  it("keeps a card with nothing to pay, and takes another on the private link when the bank says no", async () => {
    const name = `Sqfile${label}`;
    const page = await open(viewport);
    await toReview(page, onFile, name);
    await box(page).click();
    await page.getByRole("button", { name: "Add my card" }).click();
    await card(page).waitFor();
    await page.getByRole("button", { name: "Save my card and book" }).click();
    await page.getByText("Booking confirmed").waitFor();
    const got = await mine(onFile, name);
    expect(got.invoice.totals).toMatchObject({ totalCents: 30000, paidCents: 0 });
    w.square.state.holds.answers = ["CARD_EXPIRED"];
    await to(got.job.startsAt - 48 * HOUR + 1000, got.hold._id);
    await expect.poll(() => status(page).innerText()).toMatch(/Needs you/i);
    const { url } = await onFile.as.mutation(api.paymentHolds.sendLink, { companyId: onFile.companyId, invoiceId: got.invoice._id, send: false });
    const link = await open(viewport);
    await link.goto(new URL(url).pathname);
    await link.getByText("Your card is typed into Square's form.").waitFor();
    await status(link).getByRole("button", { name: "Use another card" }).click();
    await card(link).fill("5105 1051 0510 5100");
    await shot(link, `protect-square-link-${label}`);
    await link.getByRole("button", { name: "Save this card" }).click();
    for (let i = 0; i < 4; i += 1) await w.settle();
    await expect.poll(() => status(link).innerText()).toMatch(/Temporary hold, not a payment[\s\S]*\$300\.00/i);
    expect((await mine(onFile, name)).hold).toMatchObject({ state: "authorized", attempts: 2 });
  });
});
