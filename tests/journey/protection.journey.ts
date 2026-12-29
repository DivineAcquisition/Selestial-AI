/**
 * Payment Protection as the company's own people meet it, in a real browser over the app's real server functions
 * (docs/finance/payment-protection.md): the Owner chooses it and it is still chosen after a reload, the $300 booking reads the
 * same in Finance, the visit's record, the Dispatch Board, the Calendar and the client's record at every stage, and neither the
 * office nor the cleaner sees money they shouldn't. Stripe is a stand-in; nothing leaves this machine.
 *
 * JOURNEY_SHOTS keeps the screenshots, at 1440, 768 and 375 wide.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { api, internal } from "../../convex/_generated/api";
import { setSquareTransportForTests } from "../../convex/lib/finance/square";
import { BOOKING_ENV, connectSquare } from "../bookingHarness";
import { flush, linkFor, PHONES } from "../dispatchHarness";
import { fakeSquare } from "../fakeSquare";
import { addMember, NOW, readyMessaging } from "../harness";
import { flatSpec, shopWith } from "../offerHarness";
import { sync } from "../onboardingHarness";
import { bookProtected, HOUR, PROTECT_ENV, settleAll } from "../protectionHarness";
import { billing } from "../setupBilling";
import { begin, shot, sound, type Journey } from "./journey";

type Booked = Awaited<ReturnType<typeof bookProtected>>;
const OWNER = "owner-alpha";
const SIZES = [["375", { width: 375, height: 812 }], ["768", { width: 768, height: 1024 }], ["1440", { width: 1440, height: 900 }]] as const;

describe("a protected booking in the company's own app", () => {
  let j: Journey;
  let b: Booked;
  let jobToken: string;

  /** Everything the server does on its own runs with the clock held; the browser then reads a day that stands still. */
  async function server(work: () => Promise<unknown>) {
    const at = Date.now();
    vi.useFakeTimers();
    vi.setSystemTime(at);
    await work();
    const after = Date.now();
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(after);
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    j = await begin();
    for (const [name, value] of Object.entries({ ...BOOKING_ENV, ...PROTECT_ENV, AGENT_PLAN_REQUIRED: "off", MESSAGING_PROVIDER: "mock", LINK_ORIGIN: "https://link.test" })) vi.stubEnv(name, value);
    await server(async () => {
      b = await bookProtected(j.stripe);
      await readyMessaging(b.t, b.c.companyId, "Alpha Cleaning");
      const lena = (await b.t.run((ctx) => ctx.db.query("cleaners").collect()))[0]!;
      await b.c.as.mutation(api.cleaners.update, { companyId: b.c.companyId, cleanerId: lena._id, name: "Lena", phone: PHONES.Lena });
      await b.c.as.mutation(api.assignments.offer, { companyId: b.c.companyId, jobId: b.jobId, cleanerId: lena._id, respondBy: b.startsAt - 72 * HOUR, payCents: 9000 });
      await flush(b.t);
      jobToken = (await b.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") })).jobToken!;
      await flush(b.t);
      await addMember(b.t, b.c.as, b.c.companyId, "office-1", "office");
      await b.t.run(async (ctx) => {
        for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
      });
    });
    j.bridge.t = b.t;
    billing.seed(b.c.companyId, { plan: "operate", grant: 1000, cardOnFile: true });
    await sync(b.t, b.c.companyId);
  }, 90_000);
  afterEach(async ({ task }) => {
    if (task.result?.state === "fail")
      for (const context of j.browser.contexts()) for (const page of context.pages()) console.log(`${page.url()}\n${(await page.locator("body").innerText({ timeout: 1000 }).catch(() => "?")).slice(0, 3500)}`);
    const problems = j.problems.splice(0);
    await j.close();
    vi.useRealTimers();
    expect(problems).toEqual([]);
  });

  async function open(who: string, address: string, viewport: { width: number; height: number }): Promise<Page> {
    const { page } = await j.open(who, { viewport });
    // The browser reads the held date; time inside it still runs.
    await page.addInitScript((shift) => {
      const Real = Date;
      const now = () => Real.now() + shift;
      window.Date = new Proxy(Real, { construct: (target, args) => (args.length ? new target(...(args as [])) : new target(now())), apply: () => new Real(now()).toString(), get: (target, key) => (key === "now" ? now : Reflect.get(target, key)) });
    }, Date.now() - Math.round(performance.timeOrigin + performance.now()));
    await page.goto(address);
    return page;
  }
  const local = (at: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(at);
  const panel = (page: Page) => page.getByRole("region", { name: "Payment Protection" });
  const invoice = () => `/app/finance?tab=invoices&invoice=${b.invoiceId}`;
  // Past the ten-minute pass's own margin: the alarm set for the exact moment belongs to the clock the setup ran on.
  const held = () => server(() => b.to(b.startsAt - 48 * HOUR + 2 * 60_000));

  it.each(SIZES)("the Owner reads one booking the same way at every stage, at %spx", async (label, viewport) => {
    const page = await open(OWNER, invoice(), viewport);
    await expect.poll(() => panel(page).innerText()).toMatch(/Hold scheduled[\s\S]*Paid[\s\S]*\$75\.00[\s\S]*Held, not received[\s\S]*\$0\.00[\s\S]*Still owed[\s\S]*\$225\.00/);
    await sound(page, `invoice ${label}`);
    await shot(page, `protect-invoice-scheduled-${label}`, false);

    await held();
    const day = await open(OWNER, invoice(), viewport);
    await expect.poll(() => panel(day).innerText()).toMatch(/Paid[\s\S]*\$75\.00[\s\S]*Held, not received[\s\S]*\$225\.00[\s\S]*Still owed[\s\S]*\$225\.00/);
    await panel(day).scrollIntoViewIfNeeded();
    await shot(day, `protect-invoice-held-${label}`, false);
    // Every action says what it does before it does it, and there is a way back.
    await panel(day).getByRole("button", { name: "Release the hold" }).click();
    await panel(day).getByRole("group", { name: "Confirm" }).getByText(/\$225\.00 goes back to the customer/).waitFor();
    expect(await panel(day).getByRole("button", { name: "Release it" }).isDisabled()).toBe(true);
    await panel(day).getByRole("button", { name: "Back" }).click();

    // The visit's record, the board, the calendar and the client say the same word.
    const board = await open(OWNER, `/app/agents/dispatch/dispatch-board?day=${local(b.startsAt)}`, viewport);
    await board.getByRole("button", { name: "Board", exact: true }).or(board.getByRole("tab", { name: "Board", exact: true })).or(board.getByRole("radio", { name: "Board", exact: true })).first().click({ timeout: 30_000 });
    await board.getByText("Payment protected").first().waitFor();
    await sound(board, `board ${label}`);
    await shot(board, `protect-board-${label}`, false);
    const agenda = await open(OWNER, `/app/calendar?view=agenda&date=${local(b.startsAt)}`, viewport);
    await agenda.getByText("Payment protected").first().waitFor({ timeout: 30_000 });
    await sound(agenda, `calendar ${label}`);
    await shot(agenda, `protect-calendar-${label}`, false);
    const customerId = (await b.invoice()).customerId;
    const client = await open(OWNER, `/app/clients/${customerId}/billing`, viewport);
    await client.getByText("Payment protected").first().waitFor({ timeout: 30_000 });
    await sound(client, `client ${label}`);
    await shot(client, `protect-client-${label}`, false);

    // A person closes the finished visit: collected once, and $300 is paid.
    await server(async () => {
      await b.to(b.endsAt + HOUR);
      await b.t.run((ctx) => ctx.db.patch(b.jobId, { status: "in_progress", completionReportedAt: Date.now() }));
      await b.c.as.mutation(api.jobs.reviewCompletion, { companyId: b.c.companyId, jobId: b.jobId, decision: "close" });
      await b.soon();
    });
    const paid = await open(OWNER, invoice(), viewport);
    await expect.poll(() => panel(paid).innerText()).toMatch(/Paid[\s\S]*\$300\.00[\s\S]*Still owed[\s\S]*\$0\.00/);
    await paid.reload();
    await expect.poll(() => panel(paid).innerText()).toMatch(/Paid[\s\S]*\$300\.00[\s\S]*Still owed[\s\S]*\$0\.00/);
    await sound(paid, `paid ${label}`);
    await shot(paid, `protect-invoice-paid-${label}`, false);
    expect(j.stripe.holdBooks()).toEqual({ reserved: [], taken: [22500], released: 0 });
  });

  it.each(SIZES)("the Owner chooses the rules, saves, and finds them after a reload; Traditional Billing turns it off, at %spx", async (label, viewport) => {
    const page = await open(OWNER, "/app/agents/sales/booking-forms?panel=rules", viewport);
    const box = page.getByRole("region", { name: "Payment Protection" });
    await box.waitFor({ timeout: 30_000 });
    await box.getByRole("radio", { name: /Protected Booking/ }).waitFor();
    expect(await box.getByRole("radio", { name: /Protected Booking/ }).getAttribute("aria-checked") ?? String(await box.getByRole("radio", { name: /Protected Booking/ }).isChecked())).toBe("true");
    const example = () => box.getByLabel("What a customer pays on this visit").innerText();
    expect(await example()).toMatch(/\$75\.00[\s\S]*48 hours[\s\S]*Up to \$225\.00/);
    await box.scrollIntoViewIfNeeded();
    await shot(page, `protect-rules-${label}`);
    await sound(page, `rules ${label}`);
    await box.getByRole("radio", { name: /72 hours before/ }).click();
    expect(await example()).toMatch(/72 hours/);
    await page.getByRole("button", { name: "Save booking rules" }).click();
    await page.getByText("Saved.").waitFor();
    await page.reload();
    await box.waitFor({ timeout: 30_000 });
    await expect.poll(example).toMatch(/72 hours/);
    // Off again by keyboard. The booking already made keeps its terms.
    await box.getByRole("radio", { name: /Protected Booking/ }).focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect.poll(example).not.toMatch(/hours before/);
    await page.getByRole("button", { name: "Save booking rules" }).click();
    await page.getByText("Saved.").waitFor();
    expect((await b.c.as.query(api.bookingExperiences.rules, { companyId: b.c.companyId })).capabilities).not.toMatchObject({ holds: true });
    expect(await b.hold()).toMatchObject({ state: "scheduled", leadHours: 48 });
  });

  it.each([SIZES[0], SIZES[2]])("Dispatch sees whether a visit's payment is ready and no amount, and the cleaner sees nothing of it, at %spx", async (label, viewport) => {
    j.stripe.state.holds.answers = [{ decline: "stolen_card" }];
    await held();
    const page = await open("office-1", `/app/calendar?view=agenda&date=${local(b.startsAt)}`, viewport);
    await page.getByText("Card needs attention").first().waitFor({ timeout: 30_000 });
    await shot(page, `protect-office-${label}`, false);
    expect(await page.locator("main").innerText()).not.toMatch(/\$225|\$75|\$300/);
    // The crew stays on, whatever the card did.
    const cleaner = await open("nobody", `/c/job/${jobToken}`, viewport);
    await cleaner.getByText("Alpha Cleaning").first().waitFor();
    const said = await cleaner.locator("body").innerText();
    expect(said).not.toMatch(/deposit|\bholds?\b|payment|declined|\$225|\$75|\$300/i);
    await sound(cleaner, `cleaner ${label}`);
    await shot(cleaner, `protect-cleaner-${label}`);
    const row = await b.t.run((ctx) => ctx.db.get(b.jobId));
    expect(row).toMatchObject({ status: "scheduled" });
  });
  void internal;
});

describe("a company that connected Square before card holds", () => {
  it.each([SIZES[0], SIZES[2]])("is told in Booking rules and in payment setup to connect it once more, and can still save its rules, at %spx", async (label, viewport) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const j = await begin();
    const square = fakeSquare();
    square.state.scopes = square.state.scopes.filter((scope) => !scope.startsWith("CUSTOMERS"));
    setSquareTransportForTests(square.fetch);
    for (const [name, value] of Object.entries({ ...BOOKING_ENV, ...PROTECT_ENV, AGENT_PLAN_REQUIRED: "off", LINK_ORIGIN: "https://link.test" })) vi.stubEnv(name, value);
    try {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const { t, c } = await shopWith(flatSpec());
      await connectSquare(t, c, square, () => settleAll(t));
      await t.run(async (ctx) => {
        for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
      });
      const at = Date.now();
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(at);
      j.bridge.t = t;
      billing.seed(c.companyId, { plan: "operate", grant: 1000, cardOnFile: true });
      await sync(t, c.companyId);
      const { page } = await j.open(OWNER, { viewport });
      await page.goto("/app/agents/sales/booking-forms?panel=rules");
      const box = page.getByRole("region", { name: "Payment Protection" });
      await box.getByText("Connect Square again to use this").waitFor({ timeout: 30_000 });
      expect(await box.getByRole("radio", { name: /Protected Booking/ }).isDisabled()).toBe(true);
      expect(await box.getByRole("radio", { name: /Traditional Billing/ }).isDisabled()).toBe(false);
      await box.scrollIntoViewIfNeeded();
      await shot(page, `protect-square-rules-${label}`, false);
      await box.getByRole("link", { name: "Open payment setup" }).click();
      await page.getByText("Connect Square again to hold customers' cards").waitFor({ timeout: 30_000 });
      await page.getByRole("button", { name: "Connect Square again" }).scrollIntoViewIfNeeded();
      await sound(page, `payment setup ${label}`);
      await shot(page, `protect-square-setup-${label}`, false);
      expect(j.problems.splice(0)).toEqual([]);
    } finally {
      setSquareTransportForTests(null);
      await j.close();
      vi.useRealTimers();
    }
  });
});
