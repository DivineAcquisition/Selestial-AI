/**
 * Payment Protection as a customer meets it, in a real browser on the real website (docs/finance/payment-protection.md): the
 * dollars and the empty box at checkout, the $75 paid and the $225 only held, the card saved with nothing paid, and the private
 * card page a company sends. Each at a phone's, a tablet's and a computer's width, and each read again after a reload. Stripe is
 * a stand-in (./providers.ts): nothing here shows that a real card was held.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { AFTER_VISIT, AFTER_VISIT_HELD } from "../../convex/lib/booking/nextSteps";
import { ALPHA, BETA, bookingCompany, choosePolicy, connectStripe, records, saveRules, type BookingCompany } from "../bookingHarness";
import { mockEmails } from "../../convex/lib/messaging/email";
import { readyMessaging } from "../harness";
import { flatSpec } from "../offerHarness";
import { HOLD, HOUR, ON_FILE, QUARTER } from "../protectionHarness";
import { address, details, enterZip, forward, range, shot, time, world, type World } from "./journey";

let w: World;
/** Sells the $300 clean with $75 today; asks a customer who says no to arrange it with them. A long name, to see it wrap. */
let deposit: BookingCompany;
/** The same clean with nothing today and the card on file. */
let onFile: BookingCompany;
const spec = () => flatSpec({ pricing: { method: "fixed", amountCents: 30000, laborMinutes: 120 } });
const LONG = "Riverside Residential & Commercial Cleaning Partners of Greater Boston";

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  w = await world();
  vi.stubEnv("PAYMENT_HOLDS", "test");
  vi.stubEnv("EMAIL_PROVIDER", "mock");
  vi.stubEnv("MESSAGING_PROVIDER", "mock");
  deposit = await bookingCompany(w.t, { ...ALPHA, name: LONG, cleaners: 12, everyDay: true, spec: spec() });
  onFile = await bookingCompany(w.t, { ...BETA, cleaners: 12, everyDay: true, spec: spec() });
  for (const [c, policy] of [[deposit, { ...QUARTER, hold: { ...HOLD, declined: "ask_us" as const } }], [onFile, { ...ON_FILE, hold: HOLD }]] as const) {
    await connectStripe(c, w.stripe, w.settle);
    await choosePolicy(c, policy);
    await saveRules(c, { capabilities: { holds: true } });
    await readyMessaging(w.t, c.companyId, c.name.slice(0, 20));
  }
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${await w.said()}`);
  for (const context of w.browser.contexts()) await context.close();
  w.bank.answer = "succeeded";
  w.bank.confirmed.length = 0;
  w.stripe.state.holds.answers = [];
  w.backend.loseAnswer.clear();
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
  // A visit ten or so days out, so the hold is planned and not placed on the spot.
  await later(page);
  await forward(page);
  await details(page, `${people} Beacon St`);
  await forward(page);
  await page.getByLabel("Price breakdown").first().waitFor();
}
async function later(page: Page) {
  const day = page.getByRole("button", { name: /^(January|February|March|April|May|June|July|August|September|October|November|December) \d+$/ }).and(page.locator("button:enabled"));
  await day.first().waitFor();
  if ((await day.count()) < 10) await page.getByRole("button", { name: /next month/i }).click();
  await page.waitForTimeout(200);
  await day.nth(Math.min(9, (await day.count()) - 1)).click();
  await page.getByRole("button", { name: /^(Arrives|Starts)/ }).and(page.locator("button:enabled")).first().click();
  await page.locator('button[aria-pressed="true"][aria-label^="Arrives"]').waitFor();
}
void time;

async function mine(c: BookingCompany, name: string) {
  await w.settle();
  const all = await records(w.t, c.companyId);
  const session = all.sessions.find((s) => s.contact?.email === `${name.toLowerCase()}@example.com`)!;
  const holds = await w.t.run((ctx) => ctx.db.query("paymentHolds").collect());
  return { session, invoice: all.invoices.find((i) => i.bookingSessionId === session._id) ?? null, job: all.jobs.find((j) => j._id === session.jobId) ?? null, hold: holds.find((h) => h.jobId === session.jobId) ?? null };
}
/** The server's clock moves on to a moment, and the ten-minute pass runs there. It never goes back. */
async function to(at: number, only: Id<"paymentHolds">) {
  // Earlier checks' visits come due on the way as well. They are set aside, so what the bank is told to answer is for this one.
  await w.t.run(async (ctx) => {
    for (const hold of await ctx.db.query("paymentHolds").collect()) if (hold._id !== only) await ctx.db.patch(hold._id, { nextActionAt: undefined });
  });
  vi.setSystemTime(at);
  await w.t.mutation(internal.paymentHolds.sweep, { before: at });
  for (let i = 0; i < 4; i += 1) await w.settle();
}
async function open(viewport: { width: number; height: number }) {
  const opened = await w.open({ viewport });
  // The browser's clock starts at the server's, which the checks before this one moved on.
  await opened.context.clock.install({ time: Date.now() });
  return opened;
}
/** Days later, and maybe on another device, the customer comes back by the link in their confirmation. */
async function fromTheEmail(viewport: { width: number; height: number }, name: string): Promise<Page> {
  const { page } = await open(viewport);
  const sent = mockEmails.filter((row) => JSON.stringify(row).includes(`${name.toLowerCase()}@example.com`)).map((row) => /\/b\/resume#(bk_[A-Za-z0-9_-]+)/.exec(JSON.stringify(row))?.[1]).filter(Boolean);
  expect(sent.length, `a link emailed to ${name}`).toBeGreaterThan(0);
  await page.goto(`/b/resume#${sent.at(-1)}`);
  await page.getByText("Booking confirmed").waitFor();
  return page;
}
const terms = (page: Page) => page.getByRole("region", { name: "Card hold before your visit" });
const status = (page: Page) => page.getByRole("region", { name: "Card hold", exact: true });
/** What a person can't see but a screen reader hears: the box has the whole sentence for its name. */
const box = (page: Page) => terms(page).getByRole("checkbox");

const SIZES = [["375", { width: 375, height: 812 }], ["768", { width: 768, height: 1024 }], ["1440", { width: 1440, height: 900 }]] as const;
describe.each(SIZES)("at %spx", (label, viewport) => {
  it("pays $75, agrees to the hold by keyboard, and reads the same after a reload at every stage until $300 is paid", async () => {
    const name = `Hold${label}`;
    let { page } = await open(viewport);
    await toReview(page, deposit, name);
    // The whole decision in dollars, and an empty box. Nothing can be paid on these terms until they decide.
    await expect.poll(() => terms(page).innerText()).toMatch(/Total[\s\S]*\$300\.00[\s\S]*Charged today[\s\S]*\$75\.00[\s\S]*Temporary hold[\s\S]*Up to \$225\.00[\s\S]*After your visit is reviewed[\s\S]*The hold is released/);
    expect(await box(page).isChecked()).toBe(false);
    expect(await box(page).getAttribute("aria-label") ?? (await terms(page).locator("label").innerText())).toMatch(/\$225\.00/);
    expect(await page.getByLabel("Test card").count()).toBe(0);
    // Until they agree, the rest is invoiced; once they do, no page says so any more.
    await page.getByText(AFTER_VISIT, { exact: true }).waitFor();
    await shot(page, `protect-terms-${label}`);
    // By keyboard, and it stays ticked through a reload.
    await box(page).focus();
    await page.keyboard.press("Space");
    await page.getByLabel("Test card").waitFor();
    await page.reload();
    await page.getByLabel("Test card").waitFor();
    expect(await box(page).isChecked()).toBe(true);
    const collectedFromIt = async () => {
      await page.getByText(AFTER_VISIT_HELD, { exact: true }).waitFor();
      expect(await page.getByText(AFTER_VISIT, { exact: true }).count()).toBe(0);
    };
    await collectedFromIt();
    await page.getByRole("button", { name: /^Pay \$75\.00/ }).click();
    await page.getByText("Booking confirmed").waitFor();
    const planned = /Planned hold[\s\S]*\$225\.00/i;
    await expect.poll(() => status(page).innerText()).toMatch(planned);
    await collectedFromIt();
    await shot(page, `protect-planned-${label}`);
    await page.reload();
    await expect.poll(() => status(page).innerText()).toMatch(planned);
    const booked = await mine(deposit, name);
    expect(booked.invoice!.totals).toMatchObject({ totalCents: 30000, paidCents: 7500, balanceCents: 22500 });

    // 48 hours before: held, and never written as paid.
    await to(booked.job!.startsAt - 48 * HOUR + 1000, booked.hold!._id);
    // The page left open shows it by itself, and so does the link in the email.
    await expect.poll(() => status(page).innerText()).toMatch(/Temporary hold, not a payment/i);
    page = await fromTheEmail(viewport, name);
    await expect.poll(() => status(page).innerText()).toMatch(/Temporary hold, not a payment[\s\S]*\$225\.00/i);
    const money = () => page.getByRole("region", { name: "Payment" });
    expect(await money().innerText()).toMatch(/Paid[\s\S]*−\$75\.00[\s\S]*Left to pay[\s\S]*\$225\.00/);
    expect(await money().innerText()).not.toMatch(/Paid[^\n]*\n+−?\$300\.00/);
    await collectedFromIt();
    await shot(page, `protect-held-${label}`);
    await page.reload();
    await expect.poll(() => status(page).innerText()).toMatch(/Temporary hold, not a payment/i);

    // The visit is done and a person closes it: collected once, $300 paid.
    await to(booked.job!.endsAt + HOUR, booked.hold!._id);
    await w.t.run((ctx) => ctx.db.patch(booked.job!._id, { status: "in_progress", completionReportedAt: Date.now() }));
    await deposit.as.mutation(api.jobs.reviewCompletion, { companyId: deposit.companyId, jobId: booked.job!._id, decision: "close" });
    for (let i = 0; i < 5; i += 1) await w.settle();
    await expect.poll(() => status(page).innerText()).toMatch(/Collected/i);
    page = await fromTheEmail(viewport, name);
    await expect.poll(() => status(page).innerText()).toMatch(/Collected/i);
    await expect.poll(() => money().innerText()).toMatch(/Paid[\s\S]*−\$300\.00/);
    await shot(page, `protect-collected-${label}`);
    expect((await mine(deposit, name)).invoice).toMatchObject({ status: "paid", totals: { paidCents: 30000, balanceCents: 0 } });
  });

  it("saves a card with nothing paid, survives an abandoned form, and books", async () => {
    const name = `File${label}`;
    const { page } = await open(viewport);
    await toReview(page, onFile, name);
    await expect.poll(() => terms(page).innerText()).toMatch(/Charged today[\s\S]*\$0\.00[\s\S]*Up to \$300\.00/);
    await box(page).click();
    await page.getByRole("button", { name: "Add my card" }).click();
    await page.getByLabel("Test card").waitFor();
    // They leave, come back, and are declined once before it works.
    await page.reload();
    await page.getByRole("button", { name: "Add my card" }).click();
    await page.getByLabel("Test card").waitFor();
    w.bank.answer = "declined";
    await page.getByRole("button", { name: "Save my card and book" }).click();
    await page.getByRole("alert").filter({ hasText: "Your card was declined." }).waitFor();
    await shot(page, `protect-card-declined-${label}`);
    // The answer is lost on its way back, though the card was saved: it still books, once.
    w.bank.answer = "lost";
    await page.getByRole("button", { name: "Save my card and book" }).click();
    await page.getByText("Booking confirmed").waitFor();
    await expect.poll(() => status(page).innerText()).toMatch(/Planned hold/i);
    await shot(page, `protect-on-file-${label}`);
    const got = await mine(onFile, name);
    expect(got.hold).toMatchObject({ state: "scheduled" });
    expect(got.invoice!.totals).toMatchObject({ totalCents: 30000, paidCents: 0 });
    expect([...w.stripe.state.intents.values()].filter((pi) => pi.metadata?.selestial_invoice === got.invoice!._id && pi.status === "succeeded")).toEqual([]);
  });

  it("fixes a refused card on the company's private link, where only they can stop it, and an old link opens nothing", async () => {
    const name = `Link${label}`;
    const { page } = await open(viewport);
    await toReview(page, onFile, name);
    await box(page).click();
    await page.getByRole("button", { name: "Add my card" }).click();
    await page.getByRole("button", { name: "Save my card and book" }).click();
    await page.getByText("Booking confirmed").waitFor();
    const booked = await mine(onFile, name);
    w.stripe.state.holds.answers = [{ decline: "expired_card" }];
    await to(booked.job!.startsAt - 48 * HOUR + 1000, booked.hold!._id);
    await expect.poll(() => status(page).innerText()).toMatch(/Needs you/i);
    await shot(page, `protect-attention-${label}`);
    const first = await onFile.as.mutation(api.paymentHolds.sendLink, { companyId: onFile.companyId, invoiceId: booked.invoice!._id, send: false });
    const second = await onFile.as.mutation(api.paymentHolds.sendLink, { companyId: onFile.companyId, invoiceId: booked.invoice!._id, send: false });
    const card = (await open(viewport)).page;
    await card.goto(new URL(first.url).pathname);
    await card.getByRole("heading", { name: "This link has ended" }).waitFor();
    await card.goto(new URL(second.url).pathname);
    await status(card).getByRole("button", { name: "Use another card" }).click();
    await card.getByLabel("Test card").waitFor();
    await shot(card, `protect-link-${label}`);
    await card.getByRole("button", { name: "Approve the hold" }).click();
    for (let i = 0; i < 4; i += 1) await w.settle();
    await expect.poll(() => status(card).innerText()).toMatch(/Temporary hold, not a payment/i);
    await card.reload();
    await expect.poll(() => status(card).innerText()).toMatch(/Temporary hold, not a payment/i);
    // Taking it back releases the money, and the page says what is still owed.
    await card.getByRole("button", { name: "Take back my permission" }).click();
    await card.getByRole("button", { name: "Take it back" }).click();
    for (let i = 0; i < 4; i += 1) await w.settle();
    // It says so, offers the ordinary way to pay, and a new hold only with a new, empty box.
    await card.getByText("The hold was released").waitFor();
    await card.getByRole("link", { name: "Pay $300.00 now instead" }).waitFor();
    expect(await card.getByRole("checkbox").isChecked()).toBe(false);
    await shot(card, `protect-released-${label}`);
    expect((await mine(onFile, name)).hold).toMatchObject({ state: "released" });
  });
});

describe("the other ways out", () => {
  it("sends a request, with nothing paid or held, when the customer would rather arrange it", async () => {
    const { page } = await open({ width: 375, height: 812 });
    await toReview(page, deposit, "Arrange");
    await page.getByRole("button", { name: "Arrange another way to pay" }).click();
    await page.getByRole("button", { name: "Go back to booking online" }).waitFor();
    await shot(page, "protect-arrange-375");
    // Changing their mind is one press, and the box is still empty.
    await page.getByRole("button", { name: "Go back to booking online" }).click();
    await expect.poll(() => box(page).isChecked()).toBe(false);
    await page.getByRole("button", { name: "Arrange another way to pay" }).click();
    // The button that sends it, by its whole name: the bar at the bottom has "Go to send request", which only scrolls to it.
    await page.getByRole("button", { name: "Send request", exact: true }).click();
    await expect.poll(async () => (await mine(deposit, "Arrange")).session.status).toBe("requested");
    const got = await mine(deposit, "Arrange");
    expect([got.invoice, got.hold]).toEqual([null, null]);
  });

  it("a bank that wants to hear from the customer: they come back by the email and approve the hold themselves", async () => {
    const { page: first } = await open({ width: 375, height: 812 });
    await toReview(first, onFile, "Office");
    await box(first).click();
    await first.getByRole("button", { name: "Add my card" }).click();
    await first.getByRole("button", { name: "Save my card and book" }).click();
    await first.getByText("Booking confirmed").waitFor();
    const got = await mine(onFile, "Office");
    // Their bank wants to hear from them.
    w.stripe.state.holds.answers = ["authentication_required"];
    await to(got.job!.startsAt - 48 * HOUR + 1000, got.hold!._id);
    const page = await fromTheEmail({ width: 375, height: 812 }, "Office");
    await expect.poll(() => status(page).innerText()).toMatch(/Needs you/i);
    await status(page).getByRole("button", { name: "Approve the hold" }).click();
    await page.getByLabel("Test card").waitFor();
    // The form stays while the hold waits for them, and a reload finds the same one.
    await page.reload();
    await status(page).getByRole("button", { name: "Approve the hold" }).click();
    await page.getByLabel("Test card").waitFor();
    await shot(page, "protect-approve-375");
    await page.getByRole("button", { name: "Approve the hold" }).last().click();
    for (let i = 0; i < 4; i += 1) await w.settle();
    await expect.poll(() => status(page).innerText()).toMatch(/Temporary hold, not a payment/i);
    expect(await status(page).innerText()).toMatch(/\$300\.00/);
  });
});
