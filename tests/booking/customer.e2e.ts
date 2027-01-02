/**
 * Customers of two companies booking from a phone and a computer, on the real website. Alpha Cleaning takes a 25%
 * deposit through Stripe's form; Beta Bright takes $40 on Square's page. Both providers are stand-ins (./providers.ts).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { ALPHA, BETA, bookingCompany, connectSquare, connectStripe, editForm, records, saveCoverage, saveRules, choosePolicy, deepSpec, type BookingCompany } from "../bookingHarness";
import { api } from "../../convex/_generated/api";
import { address, contact, DESKTOP, details, enterZip, focused, forward, oneBar, PHONE, pressable, service, shot, SITE, size, time, world, type World } from "./journey";

let w: World;
let alpha: BookingCompany;
let beta: BookingCompany;
let account: string;
const DEPOSIT = { id: "deposit", label: "Deposit", kind: "deposit_percent" as const, percent: 25, balanceTerms: "Invoiced after the visit" };
const FORTY = { id: "forty", label: "Deposit", kind: "deposit_fixed" as const, cents: 4000, balanceTerms: "Invoiced after the visit" };

beforeAll(async () => {
  w = await world();
  // Enough cleaners that one check's bookings never use up another's times.
  alpha = await bookingCompany(w.t, { ...ALPHA, cleaners: 12, everyDay: true });
  beta = await bookingCompany(w.t, { ...BETA, cleaners: 6, everyDay: true });
  account = await connectStripe(alpha, w.stripe, w.settle);
  await choosePolicy(alpha, DEPOSIT);
  await connectSquare(w.t, beta, w.square, w.settle);
  await choosePolicy(beta, FORTY);
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${await w.said()}`);
  for (const context of w.browser.contexts()) await context.close();
  w.bank.answer = "succeeded";
  w.bank.notice = "now";
  w.bank.confirmed.length = 0;
  w.backend.hold.clear();
  w.backend.loseAnswer.clear();
  vi.unstubAllGlobals();
  expect(w.problems.splice(0)).toEqual([]);
});
afterAll(() => w?.close());

/** ZIP to accepted price. */
async function toDetails(page: Page, c: BookingCompany, options: { zip?: string; person?: [string, string] } = {}) {
  await page.goto(address(c));
  await enterZip(page, options.zip ?? "02108");
  await contact(page, options.person);
  await size(page);
  await service(page);
  await time(page);
  await forward(page);
}
async function toCheckout(page: Page, c: BookingCompany, options: Parameters<typeof toDetails>[2] = {}) {
  await toDetails(page, c, options);
  await details(page);
  await page.getByRole("button", { name: /^(Continue|Save|Review)/ }).first().click();
  await page.getByText("Price breakdown").or(page.getByLabel("Price breakdown")).first().waitFor();
}
/** What the company holds for one customer, by the email the journey typed. */
async function mine(c: BookingCompany, email: string) {
  await w.settle();
  const all = await records(w.t, c.companyId);
  const sessions = all.sessions.filter((s) => s.contact?.email === email);
  const invoices = all.invoices.filter((i) => sessions.some((s) => s._id === i.bookingSessionId));
  return { sessions, invoices, jobs: all.jobs.filter((j) => sessions.some((s) => s.jobId === j._id)), payments: all.payments.filter((p) => invoices.some((i) => i._id === p.invoiceId)), tasks: all.tasks.filter((t) => sessions.some((s) => t.key?.endsWith(s._id))) };
}

describe("the ZIP code", () => {
  it("stops an unlisted or excluded ZIP before anything personal, and Change ZIP carries on", async () => {
    const { page } = await w.open();
    await page.goto(address(alpha));
    await enterZip(page, "2108");
    await page.getByText("Enter a 5-digit ZIP code").waitFor();
    await focused(page, "bk-zip");
    for (const zip of ["02110", "02111"]) {
      await enterZip(page, zip);
      await page.getByRole("alert").filter({ hasText: `We don't currently serve ${zip}` }).waitFor();
      expect(await page.getByLabel("First name").count()).toBe(0);
      expect(await page.locator("main").innerText()).not.toMatch(/\$\d/);
      await shot(page, "zip-not-served-390");
      await (await pressable(page, "Change ZIP code")).click();
    }
    await enterZip(page, "02108-1234");
    await page.getByText("Good news: we serve 02108.").waitFor();
    // Everything the visitor could have learned about the company's list: nothing.
    expect(await page.content()).not.toContain("02109");
    // Reloading keeps the answer; so does the phone's back button.
    await page.reload();
    await page.getByText("Good news: we serve 02108.").waitFor();
  });

  it("asks about a link's own ZIP code instead of quietly keeping an older booking's", async () => {
    const { page, context } = await w.open();
    await page.goto(address(alpha));
    await enterZip(page, "02108");
    await page.getByText("Good news: we serve 02108.").waitFor();
    await page.goto(address(alpha, "?zip=02111"));
    expect(await page.getByLabel("Your ZIP code").inputValue()).toBe("02111");
    await page.getByRole("button", { name: /^(Continue|Check|Get started|See)/ }).first().click();
    await page.getByText("We don't currently serve 02111").waitFor();
    // The website's ZIP box sends a checked ZIP code on, and says so when it can't.
    const box = await context.newPage();
    await box.goto(address(alpha, "/embed"));
    await box.getByLabel("Your ZIP code").fill("0210");
    await box.getByRole("button").click();
    await box.getByRole("alert").filter({ hasText: "5-digit ZIP code" }).waitFor();
    await box.getByLabel("Your ZIP code").fill("02109-4321");
    const [opened] = await Promise.all([context.waitForEvent("page"), box.getByRole("button").click()]);
    await opened.waitForLoadState();
    expect(new URL(opened.url()).searchParams.get("zip")).toBe("02109");
  });

  it("takes a question about future service as a question", async () => {
    const { page } = await w.open();
    await page.goto(address(beta));
    await enterZip(page, "02111");
    await page.getByRole("button", { name: "Ask about future service" }).click();
    await page.getByText("This is a question, not a booking").waitFor();
    await page.getByRole("button", { name: "Send my question" }).click();
    await page.getByText("Enter your first name.").waitFor();
    await focused(page, "bk-first");
    await page.getByLabel("First name").fill("Quinn");
    await page.getByLabel("Last name").fill("Ash");
    await page.getByLabel("Email").fill("quinn@example.com");
    await page.getByLabel("Phone number").fill("16175550177");
    expect(await page.getByLabel("Phone number").inputValue()).toBe("(617) 555-0177");
    await page.getByRole("button", { name: "Send my question" }).click();
    await page.getByText("Question sent").waitFor();
    await page.getByText("This isn't a booking").waitFor();
    await shot(page, "question-sent-390");
    const got = await mine(beta, "quinn@example.com");
    expect([got.jobs, got.invoices, got.payments].map((r) => r.length)).toEqual([0, 0, 0]);
    expect(got.sessions[0]!.contact!.phone).toBe("+16175550177");
  });

  it("lets go of the time, the address and the open checkout when the ZIP changes after them", async () => {
    const { page } = await w.open();
    await toCheckout(page, alpha, { person: ["Robin", "Vale"] });
    await page.getByLabel("Test card").waitFor();
    const before = await mine(alpha, "robin@example.com");
    for (let i = 0; i < 6 && !(await page.getByRole("button", { name: /Change ZIP code/ }).count()); i += 1) await page.getByRole("button", { name: "Go back" }).click();
    await page.getByRole("button", { name: /Change ZIP code/ }).click();
    await enterZip(page, "02111");
    await page.getByText("We don't currently serve 02111").waitFor();
    const after = await mine(alpha, "robin@example.com");
    expect(after.sessions[0]).toMatchObject({ inArea: false, postalCode: "02111" });
    expect([after.sessions[0]!.schedule, after.sessions[0]!.address, after.sessions[0]!.accepted, after.sessions[0]!.paymentId]).toEqual([undefined, undefined, undefined, undefined]);
    expect(after.invoices[0]!.status).toBe("void");
    expect(w.stripe.state.intents.get(before.payments[0]!.stripe!.paymentIntentId!)!.status).toBe("canceled");
  });
});

describe("paying Alpha Cleaning by Stripe", () => {
  for (const [label, viewport] of [["390", PHONE], ["1440", DESKTOP]] as const) {
    it(`books once for $35 now and $105 later at ${label}px, and the same scope is shown before and after`, async () => {
      const email = `dana${label === "390" ? "a" : "b"}@example.com`;
      const person: [string, string] = [label === "390" ? "Danaa" : "Danab", "Whitfield"];
      const { page } = await w.open({ viewport });
      await page.goto(address(alpha));
      expect(await page.title()).toBe("Alpha Cleaning · Book online");
      await shot(page, `1-zip-${label}`);
      await enterZip(page, "02108");
      await contact(page, person);
      await shot(page, `2-size-${label}`);
      await size(page);
      await service(page);
      await time(page);
      await shot(page, `3-service-${label}`);
      await forward(page);
      // Pressed with nothing filled in: says what is missing and goes there.
      await page.getByRole("button", { name: /^(Continue|Save|Review)/ }).first().click();
      await page.getByText(/Please add: Street address, City, State/).waitFor();
      await focused(page, "bk-line1");
      await details(page);
      await shot(page, `4-details-${label}`);
      await page.getByRole("button", { name: /^(Continue|Save|Review)/ }).first().click();
      const breakdown = page.getByLabel("Price breakdown");
      await breakdown.waitFor();
      expect(await breakdown.innerText()).toContain("$140.00");
      const review = await page.locator("main").innerText();
      for (const text of ["Pay now", "$35.00", "$105.00", "Invoiced after the visit", "Kitchen", "Exterior windows"]) expect(review).toContain(text);
      await shot(page, `5-review-${label}`);
      // The card form is there by itself: nothing to press to load it.
      await page.getByLabel("Test card").waitFor();
      expect(await page.getByRole("button", { name: /with Stripe/ }).count()).toBe(0);
      expect(await page.evaluate(() => (window as unknown as { __stripe: { key: string; account: string }[] }).__stripe)).toEqual([{ key: "pk_test_fake", account }]);
      await shot(page, `6-card-${label}`);
      await (await pressable(page, "Pay $35.00")).dblclick();
      await page.getByText("Booking confirmed").waitFor();
      const done = await page.locator("main").innerText();
      for (const text of ["$140.00", "$35.00", "$105.00", "Mop hard floors", "Exterior windows"].filter((x) => x !== "Mop hard floors")) expect(done).toContain(text);
      expect(done).not.toContain("4471");
      await shot(page, `7-confirmed-${label}`);
      const got = await mine(alpha, email);
      expect([got.jobs.length, got.payments.filter((p) => p.status === "succeeded").length, got.invoices.length]).toEqual([1, 1, 1]);
      expect(got.invoices[0]!.totals).toMatchObject({ totalCents: 14000, paidCents: 3500, balanceCents: 10500 });
      expect(w.bank.confirmed).toHaveLength(1);
      expect(w.bank.confirmed[0]!.returnUrl).toBe(`${SITE}${address(alpha)}?payment=${got.payments[0]!._id}`);
      // Refreshed: still the confirmation, and a way to book again.
      await page.reload();
      await page.getByText("Booking confirmed").waitFor();
      await page.getByRole("button", { name: "Book another visit" }).click();
      await page.getByLabel("Your ZIP code").waitFor();
    });
  }

  it("shows a long scope by room and the exclusion, with the keyboard alone", async () => {
    const { page } = await w.open({ viewport: DESKTOP });
    await toCheckout(page, alpha, { person: ["Kai", "Moss"] });
    const included = page.getByRole("region", { name: "What's included" });
    expect(await included.locator("summary").allInnerTexts()).toEqual([expect.stringContaining("Kitchen"), expect.stringContaining("Bathrooms"), expect.stringContaining("Bedrooms"), expect.stringContaining("Living areas")]);
    expect(await included.getByText("Mop hard floors").isVisible()).toBe(false);
    await included.locator("summary").last().focus();
    await page.keyboard.press("Enter");
    expect(await included.getByText("Mop hard floors").isVisible()).toBe(true);
    expect(await included.getByRole("listitem", { includeHidden: true }).count()).toBe(14);
    const page1 = await page.locator("main").innerText();
    for (const text of ["$140.00", "$35.00", "$105.00", "Exterior windows"]) expect(page1).toContain(text);
    await shot(page, "scope-1440");
  });

  it("a declined card can be tried again on the same checkout, and pays once", async () => {
    const { page } = await w.open();
    await toCheckout(page, alpha, { person: ["Drew", "Penn"] });
    await page.getByLabel("Test card").waitFor();
    w.bank.answer = "declined";
    await (await pressable(page, "Pay $35.00")).click();
    await page.getByRole("alert").filter({ hasText: "Your card was declined." }).waitFor();
    await shot(page, "declined-390");
    w.bank.answer = "succeeded";
    await (await pressable(page, "Pay $35.00")).click();
    await page.getByText("Booking confirmed").waitFor();
    const got = await mine(alpha, "drew@example.com");
    expect([got.jobs.length, got.payments.length]).toEqual([1, 1]);
  });

  it("when the bank's answer is lost and the notice is late, checks the same payment and never charges again", async () => {
    const { page } = await w.open();
    await toCheckout(page, alpha, { person: ["Lou", "Reyes"] });
    await page.getByLabel("Test card").waitFor();
    w.bank.answer = "lost";
    w.bank.notice = "never";
    await (await pressable(page, "Pay $35.00")).click();
    await page.getByText("We couldn’t confirm the result").waitFor();
    await (await pressable(page, "Check payment status")).click();
    await page.getByText("Booking confirmed").waitFor();
    const got = await mine(alpha, "lou@example.com");
    // The notice arrives after all.
    await w.notify(got.payments[0]!.stripe!.paymentIntentId!);
    const after = await mine(alpha, "lou@example.com");
    expect([after.jobs.length, after.payments.length, w.bank.confirmed.length]).toEqual([1, 1, 1]);
  });

  it("says so when the card form is blocked, and offers a way back", async () => {
    const { page } = await w.open({ stripeJs: "blocked" });
    await toCheckout(page, alpha, { person: ["Noor", "Haddad"] });
    await page.getByText("We couldn't load the card form").waitFor();
    await page.getByText("Nothing was charged.").waitFor();
    await pressable(page, "Try again");
    await shot(page, "card-form-blocked-390");
  });

  it("doesn't blame the customer's connection when Stripe refuses to open the form", async () => {
    const { page } = await w.open({ stripeJs: "refused" });
    await toCheckout(page, alpha, { person: ["Remy", "Olsen"] });
    await page.getByText("The card form isn't working right now").waitFor();
    await page.getByText("which the company has to fix").waitFor();
    expect(await page.getByText(/browser extension|weak connection/).count()).toBe(0);
    expect((await mine(alpha, "remy@example.com")).jobs).toHaveLength(0);
    await shot(page, "card-form-refused-390");
  });

  it("doesn't wait forever for a card form or a checkout that never comes", async () => {
    const { page } = await w.open({ stripeJs: "never_ready" });
    // Stripe's answer to the first two requests is lost.
    w.stripe.state.losses.push({ path: /^POST \/v1\/payment_intents$/, when: "before", times: 2 });
    await toCheckout(page, alpha, { person: ["Ira", "Cole"] });
    await page.getByText("Stripe is taking longer than usual").waitFor({ timeout: 25_000 });
    // Asked again under the same request: one checkout, and then a form that says it is slow too.
    await page.getByRole("button", { name: "Check again" }).click();
    await page.getByText("The card form is taking longer than usual").waitFor({ timeout: 25_000 });
    const got = await mine(alpha, "ira@example.com");
    expect(got.payments).toHaveLength(1);
  }, 90_000);

  it("shows the same checkout in a second tab, and one charge between them", async () => {
    const { page, context } = await w.open();
    await toCheckout(page, alpha, { person: ["Sam", "Ortiz"] });
    await page.getByLabel("Test card").waitFor();
    const second = await context.newPage();
    await second.goto(address(alpha));
    await second.getByLabel("Test card").waitFor();
    await (await pressable(second, "Pay $35.00")).click();
    await second.getByText("Booking confirmed").waitFor();
    await page.getByText("Booking confirmed").waitFor();
    const got = await mine(alpha, "sam@example.com");
    expect([got.jobs.length, got.payments.length, w.bank.confirmed.length]).toEqual([1, 1, 1]);
  });

  it("stops a card from being charged after the deposit, the time or the area changed under an open form", async () => {
    const { page } = await w.open();
    await toCheckout(page, alpha, { person: ["Pat", "Lin"] });
    await page.getByLabel("Test card").waitFor();
    await saveRules(alpha, { paymentPolicies: [{ ...DEPOSIT, percent: 50 }] });
    try {
      await (await pressable(page, "Pay $35.00")).click();
      await page.getByText("The amount due today is now $70.00").waitFor();
      await page.getByText(/It was \$35\.00/).waitFor();
      expect(w.bank.confirmed).toHaveLength(0);
      await shot(page, "deposit-changed-390");
      await (await pressable(page, "Accept $70.00 due today")).click();
      await page.getByLabel("Test card").waitFor();
      await (await pressable(page, "Pay $70.00")).click();
      await page.getByText("Booking confirmed").waitFor();
      const got = await mine(alpha, "pat@example.com");
      expect(got.payments.filter((p) => p.status === "succeeded").map((p) => p.amountCents)).toEqual([7000]);
      expect(got.jobs).toHaveLength(1);
    } finally {
      await saveRules(alpha, { paymentPolicies: [DEPOSIT] });
    }
  });

  it("pays first and asks for the details after, without a second payment", async () => {
    await editForm(alpha, (def) => void (def.behavior.detailsTiming = "after_payment"));
    try {
      const { page } = await w.open();
      await toDetails(page, alpha, { person: ["Jules", "Hart"] });
      await page.getByLabel("Test card").waitFor();
      await (await pressable(page, "Pay $35.00")).click();
      await page.getByText(/Payment received\. Your time is held/).waitFor();
      await shot(page, "paid-details-needed-390");
      await page.reload();
      await page.getByText(/Payment received\. Your time is held/).waitFor();
      expect(await page.getByRole("button", { name: /Pay \$/ }).count()).toBe(0);
      expect((await mine(alpha, "jules@example.com")).jobs).toHaveLength(0);
      await details(page);
      await (await pressable(page, "Finish my booking")).click();
      await page.getByText("Booking confirmed").waitFor();
      const got = await mine(alpha, "jules@example.com");
      expect([got.jobs.length, got.payments.length]).toEqual([1, 1]);
    } finally {
      await editForm(alpha, (def) => void (def.behavior.detailsTiming = "before_payment"));
    }
  });

  it("says so when the company refunds someone who hasn't finished, and books no visit", async () => {
    await editForm(alpha, (def) => void (def.behavior.detailsTiming = "after_payment"));
    try {
      const { page } = await w.open();
      await toDetails(page, alpha, { person: ["Reba", "Back"] });
      await page.getByLabel("Test card").waitFor();
      await (await pressable(page, "Pay $35.00")).click();
      await page.getByText(/Payment received\. Your time is held/).waitFor();
      const payment = (await mine(alpha, "reba@example.com")).payments[0]!;
      const back = { companyId: alpha.companyId, paymentId: payment._id, amountCents: payment.amountCents, alsoCredit: false };
      const { bindsTo } = await alpha.as.query(api.finance.refundPreview, back);
      await alpha.as.mutation(api.finance.requestRefund, { ...back, reason: "We can't cover that day", bindsTo, clientKey: "refund-reba-0000" });
      // The page they left open changes by itself.
      await page.getByText("This booking was closed.").waitFor({ timeout: 20_000 });
      const words = await page.locator("main").innerText();
      expect(words).toContain(`${alpha.name} refunded your payment, and no visit is booked.`);
      expect(words).not.toMatch(/Finish my booking|Due later|time is held|don't pay or book again/i);
      await page.getByRole("button", { name: "Book another visit" }).waitFor();
      await shot(page, "refunded-before-visit-390");
      expect((await mine(alpha, "reba@example.com")).jobs).toHaveLength(0);
    } finally {
      await editForm(alpha, (def) => void (def.behavior.detailsTiming = "before_payment"));
    }
  });

  it("recovers when the held time ended before paying", async () => {
    const { page } = await w.open();
    await toCheckout(page, alpha, { person: ["Max", "Bell"] });
    const { sessions } = await mine(alpha, "max@example.com");
    await w.t.run(async (ctx) => {
      await ctx.db.patch(sessions[0]!.schedule!.holdId!, { status: "expired", expiresAt: Date.now() - 1 });
      await ctx.db.patch(sessions[0]!._id, { capacityState: "expired", blockers: ["The reserved time expired."] });
    });
    await page.getByText("Your held time ended").waitFor();
    await (await pressable(page, "Choose a time")).click();
    await time(page);
    await forward(page);
    // Their details are still there: one press goes on, and the access note they gave stays saved.
    await page.locator("#bk-line1").waitFor();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByLabel("Test card").waitFor();
    expect((await mine(alpha, "max@example.com")).sessions[0]!.accessNotes).toContain("4471");
  });
});

describe("paying Beta Bright by Square", () => {
  it("a canceled return stays unpaid, and paying books once on Beta's own location", async () => {
    const { page } = await w.open();
    await toCheckout(page, beta, { person: ["Ana", "Silva"] });
    expect(await page.locator("body").innerText()).not.toContain("Alpha");
    await (await pressable(page, "Continue to Square to pay $40.00")).click();
    await page.waitForURL(/square\.link/);
    expect(await page.locator("#total").innerText()).toBe("$40.00");
    await page.locator("#cancel").click();
    await page.waitForURL((url) => url.pathname === address(beta));
    await page.getByText("Checking with Square").waitFor();
    await page.getByText("Square hasn't received a payment").waitFor({ timeout: 20_000 });
    await shot(page, "square-canceled-390");
    let got = await mine(beta, "ana@example.com");
    expect([got.jobs.length, got.payments.filter((p) => p.status === "succeeded").length]).toEqual([0, 0]);
    // The browser's own Back button, then again.
    await (await pressable(page, "Continue to Square to pay $40.00")).click();
    await page.waitForURL(/square\.link/);
    await page.goBack();
    await page.getByRole("button", { name: "Continue to Square to pay $40.00" }).waitFor({ timeout: 20_000 });
    await (await pressable(page, "Continue to Square to pay $40.00")).click();
    await page.waitForURL(/square\.link/);
    await page.locator("#pay").click();
    await page.getByText("Booking confirmed").waitFor({ timeout: 20_000 });
    await shot(page, "square-confirmed-390");
    got = await mine(beta, "ana@example.com");
    expect(got.payments).toHaveLength(1);
    expect(got.payments[0]).toMatchObject({ status: "succeeded", amountCents: 4000, square: { merchantId: "MERCHANT-BETA", locationId: "MERCHANT-BETA-LOC1" } });
    expect(got.invoices[0]!.totals).toMatchObject({ totalCents: 14000, paidCents: 4000, balanceCents: 10000 });
    expect(got.jobs).toHaveLength(1);
    // Another visit starts at the ZIP code, not at "you are back from paying in another tab".
    await page.getByRole("button", { name: "Book another visit" }).click();
    await page.getByLabel("Your ZIP code").waitFor();
    expect(new URL(page.url()).search).toBe("");
  });

  it("finishes in a browser that keeps nothing: Square opens beside the booking, and a lost page explains itself", async () => {
    const { page, context } = await w.open({ noStorage: true });
    await toCheckout(page, beta, { person: ["Eve", "Noll"] });
    // Reloading still finds the booking, from this tab's own address.
    await page.reload();
    await page.getByText("Square opens in a new tab").waitFor();
    const [square] = await Promise.all([context.waitForEvent("page"), (await pressable(page, "Continue to Square to pay $40.00")).click()]);
    await square.locator("#pay").click();
    await square.getByRole("heading", { name: "Your booking is open in another tab" }).waitFor();
    expect(await square.locator("body").innerText()).toMatch(/don't pay again/);
    expect(await square.locator("body").innerText()).not.toMatch(/Eve|eve@/);
    await shot(square, "returned-without-link-390");
    // Neither Square nor its return address ever held the private link.
    expect(square.url()).not.toContain("bk_");
    expect([...w.square.state.links.values()].every((l) => !l.redirect_url.includes("bk_"))).toBe(true);
    const got = await mine(beta, "eve@example.com");
    // Square's own notice, or the sweep, tells Selestial; the page left open follows.
    const { internal } = await import("../../convex/_generated/api");
    await w.t.action(internal.financeSquarePay.syncPayment, { paymentId: got.payments[0]!._id });
    await page.getByText("Booking confirmed").waitFor();
    expect((await mine(beta, "eve@example.com")).jobs).toHaveLength(1);
  });

  it("says Square is down, and doesn't offer Stripe instead", async () => {
    const { page } = await w.open();
    await toCheckout(page, beta, { person: ["Gil", "Tran"] });
    const was = await w.t.run(async (ctx) => (await ctx.db.query("squareConnections").first())!);
    await w.t.run(async (ctx) => ctx.db.patch(was._id, { status: "needs_reconnect" } as never));
    try {
      await page.getByText("Beta Bright can't take online payments right now").waitFor();
      expect(await page.locator("main").innerText()).not.toContain("Stripe");
      expect(await page.locator("main").innerText()).toContain("(617) 555-0200");
      await shot(page, "provider-down-390");
    } finally {
      await w.t.run(async (ctx) => ctx.db.patch(was._id, { status: was.status }));
    }
    await pressable(page, "Continue to Square to pay $40.00");
  });
});

describe("a phone", () => {
  // The builder shows the page inside a frame of its own that scrolls; customers get the whole screen.
  it.each(["the whole screen", "the builder's frame"])("keeps one bar of buttons at the bottom of %s, and one way to continue", async (where) => {
    const { page } = await w.open({ viewport: PHONE });
    await page.goto(address(alpha));
    await page.getByLabel("Your ZIP code").waitFor();
    if (where !== "the whole screen") {
      await page.evaluate(() => {
        const frame = document.querySelector(".bk")!.parentElement!;
        frame.dataset.testFrame = "1";
        Object.assign(frame.style, { height: "600px", overflowY: "auto", overflowX: "hidden", transform: "translateZ(0)" });
      });
    }
    await enterZip(page, "02108");
    await contact(page, ["Bar", where === "the whole screen" ? "Whole" : "Framed"]);
    await page.getByRole("radiogroup", { name: "Bedrooms" }).waitFor();
    await oneBar(page, "size");
    await size(page);
    await service(page);
    await oneBar(page, "service");
    await time(page);
    await shot(page, `one-bar-service-${where === "the whole screen" ? "page" : "frame"}-390`);
    await oneBar(page, "service, with a time");
    await forward(page);
    await page.locator("#bk-line1").waitFor();
    await oneBar(page, "details");
    await details(page);
    await page.getByRole("button", { name: /^(Continue|Save|Review)/ }).first().click();
    await page.getByLabel("Test card").waitFor();
    await oneBar(page, "checkout");
    await page.getByRole("button", { name: "Go to payment" }).click();
    await page.getByRole("button", { name: "Go to payment" }).waitFor({ state: "detached" });
    await (await pressable(page, "Pay $35.00")).click();
    await page.getByText("Booking confirmed").waitFor();
  });
});

describe("a test booking", () => {
  it("shows Stripe's own form for the company's account, charges nothing, and makes nothing", async () => {
    const { token } = await alpha.as.mutation(api.bookingExperiences.startTest, { companyId: alpha.companyId, experienceId: alpha.experienceId });
    const { page } = await w.open();
    await page.goto(`${SITE}/b/resume#${token}`);
    await enterZip(page, "02108");
    await contact(page, ["Tess", "Trial"]);
    await size(page);
    await service(page);
    await time(page);
    await forward(page);
    await details(page);
    await page.getByRole("button", { name: /^(Continue|Save|Review)/ }).first().click();
    await page.getByText("Test booking: nothing is charged").waitFor();
    await page.getByLabel("Test card").waitFor();
    const [opened] = await page.evaluate(() => (window as unknown as { __stripe: { key: string; account: string }[] }).__stripe);
    expect(opened).toMatchObject({ key: "pk_test_fake", account: expect.stringMatching(/^acct_/) });
    await shot(page, "test-booking-stripe-390");
    await (await pressable(page, "Simulate paying $35.00")).click();
    await page.getByText("Test confirmed").waitFor();
    const got = await mine(alpha, "tess@example.com");
    expect([got.jobs.length, got.invoices.length, got.payments.length, w.bank.confirmed.length]).toEqual([0, 0, 0, 0]);
  });
});

describe("a service that needs more cleaners than the company has, and asks the size again", () => {
  it("goes from the service to a date, a time and the deposit, with nothing else to fill in", async () => {
    const c = await bookingCompany(w.t, { owner: "owner-deep", account: "Harbor Fresh LLC", name: "Harbor Fresh", handle: "harbor-fresh", color: "#0f5f7a", phone: "(617) 555-0144", cleaners: 1, everyDay: true, spec: deepSpec() });
    await connectStripe(c, w.stripe, w.settle);
    await choosePolicy(c, { ...DEPOSIT, percent: 50 });
    for (const [viewport, first] of [[PHONE, "Nova"], [DESKTOP, "Vera"]] as const) {
      const { page } = await w.open({ viewport });
      await page.goto(address(c));
      await enterZip(page, "02108");
      await contact(page, [first, "Deep"]);
      await page.getByRole("radio", { name: /Under 1,000 sq ft/ }).click();
      await service(page, "Deep clean");
      await shot(page, `deep-service-${viewport.width}`);
      await time(page);
      if (viewport === PHONE) await oneBar(page, "a chosen service");
      await forward(page);
      // Only the address and the form's own questions: no size, and the way in only once.
      const text = await page.locator("main").innerText();
      expect(text).not.toMatch(/sq ft|How will the crew get in/i);
      await details(page);
      await page.getByRole("button", { name: /^(Continue|Save|Review)/ }).and(page.locator(":visible")).first().click();
      await page.getByLabel("Test card").waitFor();
      await (await pressable(page, "Pay $110.00")).click();
      await page.getByText("Booking confirmed").waitFor({ timeout: 20_000 });
      expect((await mine(c, `${first.toLowerCase()}@example.com`)).jobs).toHaveLength(1);
    }
  });
});

describe("a company with no active cleaner", () => {
  it("still takes the payment and confirms the time by itself, on Stripe's form and on Square's page, when the Owner chose that", async () => {
    const scheduling = { mode: "capacity" as const, noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 };
    for (const [c, first, amount] of [[alpha, "Paya", "$35.00"], [beta, "Payb", "$40.00"]] as const) {
      const status = (to: "paused" | "ready") => w.t.run(async (ctx) => {
        for (const row of await ctx.db.query("cleaners").collect()) if (row.companyId === c.companyId) await ctx.db.patch(row._id, { status: to });
      });
      await status("paused");
      await saveRules(c, { scheduling: { ...scheduling, payForPreferred: true } });
      try {
        const { page } = await w.open();
        await toCheckout(page, c, { person: [first, "First"] });
        expect(await page.getByRole("button", { name: "Send request" }).count()).toBe(0);
        expect(await page.locator("main").innerText()).toMatch(/Your time is held for/);
        if (c === alpha) {
          await page.getByLabel("Test card").waitFor();
          await (await pressable(page, `Pay ${amount}`)).click();
        } else {
          await (await pressable(page, `Continue to Square to pay ${amount}`)).click();
          await page.locator("#pay").click();
        }
        await page.getByText("Booking confirmed").waitFor({ timeout: 20_000 });
        const words = await page.locator("main").innerText();
        expect(words).toMatch(/Arrives \d+:\d\d [AP]M/);
        expect(words).toContain(amount);
        await shot(page, `no-cleaner-confirmed-${c.handle}-390`);
        const got = await mine(c, `${first.toLowerCase()}@example.com`);
        expect([got.jobs.length, got.payments.filter((p) => p.status === "succeeded").length, got.sessions[0]?.status]).toEqual([1, 1, "confirmed"]);
      } finally {
        await saveRules(c, { scheduling });
        await status("ready");
      }
    }
  });
});

describe("bookings that take no payment", () => {
  it("a preferred time is sent as a request, and says so at every step", async () => {
    const rules = { mode: "request" as const, noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 };
    await saveRules(beta, { scheduling: rules });
    try {
      const { page } = await w.open();
      await page.goto(address(beta));
      await enterZip(page, "02108");
      await contact(page, ["Rue", "Tate"]);
      await size(page);
      await service(page);
      await page.getByText("It isn't reserved: the team confirms it with you").waitFor();
      await time(page);
      await forward(page);
      await details(page);
      await page.getByRole("button", { name: /^(Continue|Save|Review)/ }).first().click();
      await page.getByText("This sends a request, not a booking").waitFor();
      expect(await page.getByRole("button", { name: /Pay \$/ }).count()).toBe(0);
      await (await pressable(page, "Send request")).click();
      await page.getByText("Request received").waitFor();
      expect(await page.locator("main").innerText()).toContain("No time is reserved until Beta Bright confirms it");
      await shot(page, "request-received-390");
      const got = await mine(beta, "rue@example.com");
      expect([got.jobs.length, got.invoices.length]).toEqual([0, 0]);
    } finally {
      await saveRules(beta, { scheduling: { ...rules, mode: "capacity" } });
    }
  });

  it("a company with only a distance checks the address first, and refuses one beyond it", async () => {
    await saveCoverage(alpha, { radii: [{ id: "main-office", label: "Main office", lat: 42.3584, lng: -71.0636, miles: 5 }] });
    const place = { near: { x: -71.0637, y: 42.3585 }, far: { x: -118.24, y: 34.05 } };
    let answer: { x: number; y: number } | null = null;
    let release = () => {};
    let gate = new Promise<void>((resolve) => (release = resolve));
    vi.stubGlobal("fetch", async () => {
      await gate;
      return new Response(JSON.stringify({ result: { addressMatches: answer ? [{ matchedAddress: "X", coordinates: answer }] : [] } }));
    });
    try {
      const { page } = await w.open();
      await page.goto(address(alpha));
      await enterZip(page, "02108");
      await page.getByText("We'll check your exact address in a moment").waitFor();
      await contact(page, ["Uma", "Fry"]);
      await size(page);
      await service(page);
      await time(page);
      await forward(page);
      await details(page);
      await page.getByRole("button", { name: /^(Continue|Save|Review)/ }).first().click();
      await page.getByText("Checking your address", { exact: true }).waitFor();
      expect(await page.getByRole("button", { name: /Pay \$/ }).count()).toBe(0);
      answer = place.near;
      release();
      await page.getByLabel("Test card").waitFor();
      gate = Promise.resolve();
      // One the map doesn't know: the customer is asked to check it, and can still pay.
      answer = null;
      await page.getByRole("button", { name: "Go back" }).click();
      await page.locator("#bk-line1").fill("9 Unmapped Way");
      await page.getByRole("button", { name: /^(Continue|Save|Review)$/ }).first().click();
      await page.getByText("Is this address right?").waitFor();
      await page.getByLabel("Test card").waitFor();
      expect(await page.getByRole("button", { name: "Send request" }).count()).toBe(0);
      await shot(page, "address-unknown-390");
      // Another address, beyond the distance.
      answer = place.far;
      await page.getByRole("button", { name: "Go back" }).click();
      await page.locator("#bk-line1").fill("900 Faraway Blvd");
      await page.getByRole("button", { name: /^(Continue|Save|Review)$/ }).first().click();
      await page.getByText("We don't currently serve that address").waitFor();
      expect((await mine(alpha, "uma@example.com")).jobs).toHaveLength(0);
    } finally {
      release();
      await w.settle();
      await saveCoverage(alpha, { serviceAreas: ["02108", "02109"], excludedAreas: ["02110"] });
    }
  });

  it("a removed payment policy stops checkout instead of becoming invoice later", async () => {
    const { page } = await w.open();
    await toCheckout(page, alpha, { person: ["Zed", "Okoro"] });
    const row = await w.t.run(async (ctx) => (await ctx.db.query("bookingSettings").collect()).find((r) => r.companyId === alpha.companyId)!);
    await w.t.run(async (ctx) => ctx.db.patch(row._id, { paymentPolicies: [] }));
    try {
      await page.getByText("The payment terms for this page are unavailable").waitFor();
      expect(await page.getByRole("button", { name: /Pay \$|Confirm booking/ }).count()).toBe(0);
      expect((await mine(alpha, "zed@example.com")).jobs).toHaveLength(0);
    } finally {
      await w.t.run(async (ctx) => ctx.db.patch(row._id, { paymentPolicies: row.paymentPolicies }));
    }
  });
});

describe("a lost connection", () => {
  it("while choosing keeps every answer, and carries on when it is back", async () => {
    const { page, context } = await w.open();
    await page.goto(address(alpha));
    await enterZip(page, "02108");
    await contact(page, ["Ned", "Ward"]);
    await size(page);
    await page.getByRole("button", { name: /^Choose Standard clean/ }).waitFor();
    w.backend.loseAnswer.add("bookingSessions:selectService");
    await page.getByRole("button", { name: /^Choose Standard clean/ }).click();
    await page.getByRole("button", { name: "Selected" }).waitFor({ timeout: 20_000 });
    await time(page);
    await page.reload();
    await page.getByRole("button", { name: "Selected" }).or(page.getByRole("button", { name: /^(Continue)/ })).first().waitFor();
    void context;
    expect((await mine(alpha, "ned@example.com")).sessions).toHaveLength(1);
  });
});

describe("a shared link", () => {
  const CRAWLER = { headers: { "user-agent": "Twitterbot/1.0" } };
  const meta = (html: string, name: string) => new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`).exec(html)?.[1]?.replaceAll("&#x27;", "'").replaceAll("&amp;", "&");

  it("shows each company's own name, words and picture to a preview program, and follows a republish", async () => {
    const { page } = await w.open();
    const read = async (path: string) => (await page.request.get(`${SITE}${path}`, CRAWLER)).text();
    const cards: Record<string, string> = {};
    for (const c of [alpha, beta]) {
      const html = await read(address(c));
      const head = html.slice(0, html.indexOf("</head>"));
      expect(meta(head, "og:title")).toBe(`${c.name} · Book online`);
      expect(meta(head, "og:site_name")).toBe(c.name);
      expect(meta(head, "twitter:card")).toBe("summary_large_image");
      expect(meta(head, "og:url")).toBe(`${SITE}${address(c)}`);
      const image = meta(head, "og:image")!;
      expect(image).toMatch(new RegExp(`^${SITE}/b/${c.handle}/${c.slug}/share\\?v=[0-9a-f]{12}$`));
      expect(meta(head, "twitter:image")).toBe(image);
      // The company's words only: not Selestial's, not the other company's, not the account's legal name.
      for (const other of ["Selestial ·", "opengraph-image", "Holdings", c === alpha ? "Beta" : "Alpha"]) expect(head).not.toContain(other);
      const picture = await page.request.get(image, CRAWLER);
      expect([picture.status(), picture.headers()["content-type"]]).toEqual([200, "image/png"]);
      const bytes = await picture.body();
      expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, 630]);
      cards[c.handle] = image;
      if (process.env.BOOKING_SHOTS) (await import("node:fs")).writeFileSync(`${process.env.BOOKING_SHOTS}/share-${c.handle}.png`, bytes);
    }
    expect((await (await page.request.get(cards["alpha-clean"]!)).body()).equals(await (await page.request.get(cards["beta-bright"]!)).body())).toBe(false);

    // A saved draft changes nothing a stranger sees; publishing does, at a new picture address.
    await editForm(beta, (def) => void (def.steps[0]!.copy.title = "A brighter home, on your schedule."), false);
    expect(await read(address(beta))).not.toContain("A brighter home");
    await editForm(beta, () => undefined);
    const after = await read(address(beta));
    expect(after).toContain("A brighter home, on your schedule.");
    expect(meta(after, "og:image")).not.toBe(cards["beta-bright"]);
  });

  it("uses the published photo, and says nothing about an unpublished form or a private booking", async () => {
    const { page } = await w.open();
    const read = async (path: string) => (await page.request.get(`${SITE}${path}`, CRAWLER)).text();
    const photo = await w.t.run(async (ctx) => ctx.storage.store(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3])], { type: "image/png" })));
    await alpha.as.mutation(api.bookingExperiences.checkUpload, { companyId: alpha.companyId, storageId: photo });
    await (await import("../harness")).finishFileChecks(w.t);
    await editForm(alpha, (def) => void (def.theme.heroImage = photo));
    const image = meta(await read(address(alpha)), "og:image")!;
    expect(image).toContain("/api/storage/");
    expect((await page.request.get(image, CRAWLER)).status()).toBe(200);
    await editForm(alpha, (def) => void delete def.theme.heroImage);

    const hidden = await beta.as.mutation(api.bookingExperiences.create, { companyId: beta.companyId, kind: "residential", name: "Secret spring offer" });
    const slug = (await beta.as.query(api.bookingExperiences.get, { companyId: beta.companyId, experienceId: hidden })).experience.slug;
    for (const path of [`/b/${beta.handle}/${slug}`, "/b/resume", "/b/unsubscribe", "/b/nobody-here/home"]) {
      const html = await read(path);
      const head = html.slice(0, html.indexOf("</head>"));
      expect(meta(head, "og:image"), path).toBeUndefined();
      expect(meta(head, "twitter:image"), path).toBeUndefined();
      expect(meta(head, "og:title"), path).toBe("Online booking");
      expect(head, path).not.toMatch(/Beta Bright|Secret spring|Selestial ·/);
    }
    expect((await page.request.get(`${SITE}/b/${beta.handle}/${slug}/share`, CRAWLER)).status()).toBe(404);
    const robots = await (await page.request.get(`${SITE}/robots.txt`)).text();
    expect(robots).toMatch(/User-Agent: Twitterbot[\s\S]*Allow: \/b\//i);
    expect(robots).toContain("Disallow: /b/resume");
  });
});
