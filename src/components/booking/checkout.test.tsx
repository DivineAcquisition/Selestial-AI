import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { defaultDefinition, type Definition } from "../../../convex/lib/booking/definition";
import { describeOutcome } from "../../../convex/lib/booking/outcome";
import { bookingSummary } from "../../../convex/lib/booking/summary";
import { cleanSpec } from "../../../tests/bookingHarness";
import { Ctx, type BookingCtx } from "./context";
import { CheckoutStep, ConfirmationStep } from "./step-finish";
import { SchedulePicker, ServiceStep, useSchedule } from "./step-service";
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
function draw(patch: Record<string, unknown>, child: ReactNode = <CheckoutStep />, behavior: Record<string, unknown> = {}, change: (def: Definition) => void = () => {}) {
  const def = defaultDefinition("residential");
  change(def);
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

function Calendar() {
  return <SchedulePicker schedule={useSchedule()} onContinue={() => {}} continueLabel="Continue" busy={false} />;
}

describe("the calendar", () => {
  const month = (days: { date: string; available: boolean }[], schedule: { date: string } | null = null) => {
    mocks.attempt.mockReturnValueOnce({ days, capacity: true }).mockReturnValue(undefined);
    const page = draw({ schedule, scheduling: { horizonDays: 60 } }, <Calendar />);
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

describe("one booking says one thing", () => {
  const money = { grandTotalCents: 22000, dueNowCents: 11000, balanceCents: 11000 };
  const split = describeOutcome({ reason: null, pendingDate: false, reserves: true, quote: { outcome: "firm", ...money, balanceTerms: "Invoiced after the visit" } });
  const offer = { id: "home", pair: null, plan: null, firsts: [], serviceKey: "home", serviceName: "Standard clean", name: "Standard clean", summary: "", blurb: "", benefits: [], badge: "", featured: false, included: [], excluded: [], per: "visit", outcome: "firm", ...money, fromCents: null, reasons: [], missing: [], pendingDate: false, outcomeFor: split, request: null, extras: [], conditions: [], frequencies: [], questions: [], unitWord: null, spaces: [], needs: [], savings: null as { cents: number; wasCents: number; label: string } | null };
  const reserved = { date: "2027-01-04", startsAt: Date.UTC(2027, 0, 4, 15), windowMinutes: 60, preferredOnly: false, label: "Monday, January 4", windowLabel: "Arrives 10:00 AM–11:00 AM" };
  const step = (patch: Record<string, unknown>) => {
    mocks.attempt.mockReturnValue(undefined);
    const page = draw({ offers: [offer], quote: { serviceKey: "home", outcome: "firm", ...money, lines: [], elapsedMinutes: 120 }, outcome: split, schedule: reserved, scheduling: { horizonDays: 60 }, ...patch }, <ServiceStep />, {}, (def) => { def.services.offered = [{ serviceKey: "home", displayName: "", blurb: "", benefits: [], badge: "", hidden: false }]; });
    mocks.attempt.mockReset();
    return page;
  };

  it("shows the same total, amount due today and rest on the card and the picker", () => {
    const page = step({});
    // The phone's bar draws outside the page, so the browser tests check its words (tests/booking/offers.e2e.ts).
    expect(page.match(/\$220(\.00)?/g)!.length).toBeGreaterThanOrEqual(2);
    expect(page.match(/\$110\.00/g)!.length).toBeGreaterThanOrEqual(3);
    expect(page).toContain("$110.00 due today");
    expect(page).toContain("$110.00 later");
    expect(page).toContain("Invoiced after the visit");
    expect(page).not.toContain("once your time is held");
  });
  it("shows no deposit and no later payment for a request, on any of them", () => {
    const request = describeOutcome({ reason: "preferred_time", pendingDate: false, reserves: false, quote: { outcome: "firm", ...money, balanceTerms: "" } });
    const page = step({ request: true, requestWords: request.why, outcome: request, offers: [{ ...offer, outcomeFor: request, request: request.why, dueNowCents: 0 }], schedule: { ...reserved, preferredOnly: true } });
    expect(page).toContain("Request a time");
    expect(page).toContain("Nothing due today");
    expect(page).not.toMatch(/\$110|Deposit|Invoiced after/);
  });
  it("says a price and its split still wait for a date", () => {
    const waits = describeOutcome({ reason: null, pendingDate: true, reserves: false, quote: { outcome: "estimate", grandTotalCents: 20000, dueNowCents: 10000, balanceCents: 10000, balanceTerms: "" } });
    const page = step({ schedule: null, selection: null, quote: null, outcome: null, offers: [{ ...offer, outcome: "estimate", grandTotalCents: 20000, pendingDate: true, outcomeFor: waits }] });
    expect(page).toContain("About $200");
    expect(page).toContain("until you choose a date");
    expect(page).toContain("About $100.00");
    expect(page).toContain("depend on your date");
  });
  it("names a plan's visits and price separately, and never calls it one time", () => {
    const plan = cleanSpec({ pricing: { method: "recurring_package", monthlyCents: 30000, basis: "schedule", schedule: "every_14_days", includedVisits: 0, extraVisitCents: null, laborMinutesPerVisit: 120 } });
    const summary = bookingSummary(plan, { home: {}, selection: { serviceKey: "home", addOns: [], answers: {} } });
    for (const page of [draw({ summary, request: true }), draw({ summary, status: "requested", request: true }, <ConfirmationStep />)]) {
      expect(page).toContain("Every 14 days");
      expect(page).toContain("per calendar month");
      expect(page).toContain("whether it has 2 or 3 visits");
      expect(page).not.toContain("One time");
    }
  });
  it("shows a saving beside the price it was really taken from, and nothing without one", () => {
    expect(step({ offers: [{ ...offer, savings: { cents: 2000, wasCents: 24000, label: "Spring offer" } }] })).toMatch(/<s[^>]*>\$240<\/s>.*You save \$20\.00: Spring offer/);
    expect(step({})).not.toMatch(/<s |You save/);
  });
  it("asks for the spaces of a focused clean, with each one's price", () => {
    const page = step({ selection: { serviceKey: "home", addOns: [], answers: {}, spaces: [] }, offers: [{ ...offer, outcome: "incomplete", grandTotalCents: null, needs: ["spaces"], missing: ["At least one space to clean"], spaces: [{ id: "kitchen", label: "Kitchen", priceCents: 6000, max: 1 }, { id: "bedroom", label: "Bedroom", priceCents: 2500, max: 6 }] }] });
    expect(page).toContain('id="bk-choice-spaces"');
    expect(page).toContain("Choose at least one");
    expect(page).toContain("$25 each");
  });
  it("asks to accept a time that moved, and a booking that changed at the same price", () => {
    const states = { quote: "changed" };
    expect(draw({ states, changed: "time", schedule: reserved, accepted: { grandTotalCents: 14000, dueNowCents: 3500 } })).toContain("Your arrival time is now Monday, January 4");
    const service = draw({ states, changed: "service", accepted: { grandTotalCents: 14000, dueNowCents: 3500 } });
    expect(service).toContain("Your booking changed");
    expect(service).toContain("Accept these changes");
  });
});
