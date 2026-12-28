import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { defaultDefinition } from "../../../convex/lib/booking/definition";
import { bookingSummary } from "../../../convex/lib/booking/summary";
import { cleanSpec } from "../../../tests/bookingHarness";
import { Ctx, type BookingCtx } from "./context";
import { CheckoutStep, ConfirmationStep } from "./step-finish";
import { SchedulePicker } from "./step-service";
import { formatPhone, LocationStep } from "./step-start";

/** What each state of a booking says, drawn once from fixed answers. The working forms are checked in a browser (tests/booking/customer.e2e.ts). */
const mocks = vi.hoisted(() => ({ attempt: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery: mocks.attempt }));
vi.mock("@/components/address-search", () => ({ AddressSearchInput: () => null }));
vi.mock("@/components/ui/selection", () => ({ Checkbox: () => null, RadioButtonGroup: () => null, Select: () => null, ChoiceChips: () => null }));
vi.mock("@stripe/stripe-js", () => ({ loadStripe: () => Promise.resolve(null) }));
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: ReactNode }) => children,
  PaymentElement: () => <div>Stripe fields</div>, useStripe: () => null, useElements: () => null,
}));

const payment = { required: true, canPayByCard: true, state: "started", paymentId: "attempt", provider: "stripe", belowMinimum: false, paidCents: 0 };
const selection = { serviceKey: "home", addOns: [{ id: "oven", quantity: 2 }], answers: {} };
const summary = bookingSummary(cleanSpec(), { home: { bedrooms: 2, bathrooms: 1 }, selection });
function draw(patch: Record<string, unknown>, child: ReactNode = <CheckoutStep />, behavior: Record<string, unknown> = {}) {
  const def = defaultDefinition("residential");
  const value = {
    def: { ...def, behavior: { ...def.behavior, ...behavior } }, company: { name: "Alpha", phone: "(617) 555-0100", email: null }, token: "test", actions: {}, persistent: true,
    view: {
      status: "active", postalCode: "02108", states: {}, blockers: [], payment, selection, summary, eligible: { ok: true }, outOfArea: false, confirmation: { reference: "ABCD1234" },
      quote: { serviceKey: "home", dueNowCents: 3500, balanceCents: 10500, grandTotalCents: 14000, lines: [], elapsedMinutes: 120 }, offers: [],
      ...patch,
    },
  } as unknown as BookingCtx;
  return renderToStaticMarkup(<Ctx.Provider value={value}>{child}</Ctx.Provider>).replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
}

describe("the calendar", () => {
  const month = (days: { date: string; available: boolean }[], schedule: { date: string } | null = null) => {
    mocks.attempt.mockReturnValueOnce({ days, capacity: true }).mockReturnValue(undefined);
    const page = draw({ schedule, scheduling: { horizonDays: 60 } }, <SchedulePicker onContinue={() => {}} continueLabel="Continue" busy={false} />);
    mocks.attempt.mockReset();
    return page;
  };
  it("opens on the first month that has a day to book, so the end of a month never looks full", () => {
    expect(month([{ date: "2026-12-30", available: false }, { date: "2026-12-31", available: false }, { date: "2027-01-04", available: true }])).toContain("January 2027");
    expect(month([{ date: "2026-12-30", available: false }, { date: "2026-12-31", available: true }, { date: "2027-01-04", available: true }])).toContain("December 2026");
  });
  it("stays on the month of a time the customer already holds, though the day is now full", () => {
    expect(month([{ date: "2026-12-31", available: false }, { date: "2027-01-04", available: true }], { date: "2026-12-31" })).toContain("December 2026");
  });
});

describe("the ZIP code", () => {
  it("says which ZIP code isn't served and offers another one first, before asking for anything personal", () => {
    const page = draw({ outOfArea: true, postalCode: "02111" }, <LocationStep />);
    expect(page).toContain("We don't currently serve 02111");
    expect(page).not.toMatch(/First name|Email|Phone number|\$/);
    expect(page.indexOf("Change ZIP code")).toBeGreaterThan(-1);
    expect(page.indexOf("Change ZIP code")).toBeLessThan(page.indexOf("Ask about future service"));
  });
  it("offers no question when the Owner takes none", () => {
    const page = draw({ outOfArea: true }, <LocationStep />, { outOfArea: "contact_only" });
    expect(page).not.toMatch(/Ask about future service|First name/);
    expect(page).toContain("Call (617) 555-0100");
  });
  it("promises nothing while an address still has to be checked", () => {
    const page = draw({ areaPending: true }, <LocationStep />);
    expect(page).toContain("Nothing is booked or charged until we know we serve your address");
    expect(page).not.toContain("we serve 02108");
  });
  it("keeps the whole phone number a phone fills in", () => {
    expect(formatPhone("+1 (617) 555-0199")).toBe("(617) 555-0199");
    expect(formatPhone("16175550199")).toBe("(617) 555-0199");
    expect(formatPhone("617555")).toBe("(617) 555");
    expect(formatPhone("+44 20 7946 0958")).toBe("+442079460958");
  });
});

describe("the review before paying", () => {
  it("shows every task under its room, the extras with quantities, what is left out, and both amounts", () => {
    const page = draw({ payment: { ...payment, state: "pending", paymentId: null } });
    for (const text of ["Kitchen", "Living areas", "Empty the trash", "Mop hard floors", "Inside the oven × 2", "Exterior windows", "Bedrooms", "$35.00", "$105.00", "$140.00", "(14)"]) expect(page).toContain(text);
    // The form loads by itself, with nothing to press first.
    expect(page).toContain("Loading Stripe's card form");
    expect(page).not.toContain("with Stripe");
  });
  it("asks again when only the amount due today changed, and says what it was", () => {
    const page = draw({ states: { quote: "changed" }, accepted: { grandTotalCents: 14000, dueNowCents: 3500 }, quote: { serviceKey: "home", dueNowCents: 7000, balanceCents: 7000, grandTotalCents: 14000, lines: [], elapsedMinutes: 120 }, payment: { ...payment, state: "pending", paymentId: null } });
    expect(page).toContain("The amount due today is now $70.00");
    expect(page).toContain("It was $35.00");
    expect(page).toContain("Accept $70.00 due today");
  });
  it("sends a Square booking to Square, and never calls it Stripe", () => {
    mocks.attempt.mockReturnValue({ status: "awaiting_customer", checkoutUrl: "https://square.example/pay", amountCents: 3500 });
    const page = draw({ payment: { ...payment, provider: "square" } });
    expect(page).toContain("Continue to Square to pay $35.00");
    expect(page).not.toContain("Stripe");
  });
  it.each([null, { status: "awaiting_customer", clientSecret: null, amountCents: 3500 }])("offers a way on when the checkout can't be found or used", (attempt) => {
    mocks.attempt.mockReturnValue(attempt);
    const page = draw({});
    expect(page).toContain("Reload checkout");
    expect(page).toContain("don't pay again");
  });
  it("doesn't open a checkout made for another amount", () => {
    mocks.attempt.mockReturnValue({ status: "awaiting_customer", checkoutUrl: "https://square.example/old", amountCents: 7000 });
    const page = draw({ payment: { ...payment, provider: "square" } });
    expect(page).toContain("Preparing Square checkout");
    expect(page).not.toContain("Continue to Square");
  });
  it("never offers a second payment once one is processing or received", () => {
    mocks.attempt.mockReturnValue(undefined);
    for (const [state, words] of [["processing", "Payment processing"], ["succeeded", "Payment received"]] as const) {
      const page = draw({ payment: { ...payment, state } });
      expect(page).toContain(words);
      expect(page).not.toMatch(/<button[^>]*>Pay \$/);
    }
  });
  it("says why it can't take a payment, instead of switching provider or terms", () => {
    const down = draw({ payment: { ...payment, provider: "square", state: "pending", paymentId: null, canPayByCard: false } });
    expect(down).toContain("Alpha can't take online payments right now");
    expect(down).toContain("Call (617) 555-0100");
    expect(draw({ payment: { ...payment, state: "pending", paymentId: null, belowMinimum: true } })).toContain("too small to pay online");
    const gone = draw({ eligible: { ok: false, why: "The payment terms for this page are unavailable. Please contact the company." }, payment: { ...payment, state: "pending", paymentId: null } });
    expect(gone).toContain("payment terms for this page are unavailable");
    expect(gone).not.toMatch(/Pay \$35.00 with/);
  });
  it("opens no payment for a request or for a booking invoiced later, and says why", () => {
    const request = draw({ request: true, requestWords: "You chose a preferred time.", payment: { ...payment, required: false, paymentId: null } });
    expect(request).toContain("This sends a request, not a booking");
    expect(request).toContain("Send request");
    const later = draw({ payment: { ...payment, required: false, paymentId: null } });
    expect(later).toContain("Nothing is charged now");
    for (const page of [request, later]) expect(page).not.toContain("Stripe");
  });
  it("waits for the address check before sending anything", () => {
    const page = draw({ request: true, areaLookup: { state: "pending" }, payment: { ...payment, required: false, paymentId: null } });
    expect(page).toContain("Checking your address");
    expect(page).toMatch(/disabled=""[^>]*>Checking your address…/);
  });
  it("marks a test booking's payment as pretend", () => {
    const page = draw({ test: true, payment: { ...payment, state: "pending", paymentId: null } });
    expect(page).toContain("Test booking: nothing is charged");
    expect(page).toContain("Simulate paying $35.00");
  });
});

describe("after it is sent", () => {
  const states: [string, Record<string, unknown>, string, string][] = [
    ["a request", { status: "requested", payment: { ...payment, required: false, state: "not_required" } }, "Request received", "No time is reserved until"],
    ["a question from outside the area", { status: "requested", outOfArea: true, postalCode: "02111", quote: null, summary: null, payment: { ...payment, required: false, state: "not_required" } }, "Question sent", "This isn't a booking"],
    ["a payment still clearing", { payment: { ...payment, state: "processing" } }, "Payment processing", "Please don't pay again"],
    ["a payment waiting for details", { payment: { ...payment, state: "succeeded", paidCents: 3500 } }, "Payment received — details needed", "You won't be asked to pay again"],
    ["a confirmed booking", { status: "confirmed", payment: { ...payment, state: "succeeded", paidCents: 3500 } }, "Booking confirmed", "Due later"],
    ["a paid booking that needs a person", { status: "needs_attention", payment: { ...payment, state: "succeeded", paidCents: 3500 } }, "Needs attention", "Please don't pay or book again"],
  ];
  it.each(states)("%s is named for what it is", (_name, patch, label, words) => {
    const page = draw(patch, <ConfirmationStep />);
    expect(page).toContain(label);
    expect(page).toContain(words);
    for (const other of states.map((row) => row[2]).filter((other) => other !== label)) expect(page).not.toContain(`>${other}<`);
  });
  it("lists the same scope and amounts as the review", () => {
    const page = draw({ status: "confirmed", payment: { ...payment, state: "succeeded", paidCents: 3500 } }, <ConfirmationStep />);
    for (const text of ["Standard clean", "Mop hard floors", "Inside the oven × 2", "Exterior windows", "$140.00", "$35.00", "$105.00"]) expect(page).toContain(text);
  });
});
