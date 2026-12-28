import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { defaultDefinition } from "../../../convex/lib/booking/definition";
import { Ctx, type BookingCtx } from "./context";
import { CheckoutStep } from "./step-finish";
import { LocationStep } from "./step-start";

const mocks = vi.hoisted(() => ({ attempt: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery: mocks.attempt }));
vi.mock("@/components/address-search", () => ({ AddressSearchInput: () => null }));
vi.mock("@/components/ui/selection", () => ({ Checkbox: () => null, RadioButtonGroup: () => null, Select: () => null, ChoiceChips: () => null }));
vi.mock("@stripe/stripe-js", () => ({ loadStripe: () => Promise.resolve(null) }));
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: ReactNode }) => children,
  PaymentElement: () => <div>Stripe fields</div>, useStripe: () => null, useElements: () => null,
}));

const payment = { required: true, canPayByCard: true, state: "started", paymentId: "attempt" };
function draw(patch: Record<string, unknown>, child: ReactNode = <CheckoutStep />) {
  const value = {
    def: defaultDefinition("residential"), company: { name: "Alpha" }, token: "test", actions: {},
    view: {
      postalCode: "02108", states: {}, blockers: [], payment, selection: { addOns: [{ id: "oven", quantity: 2 }] },
      quote: { serviceKey: "home", dueNowCents: 3500, balanceCents: 10500, grandTotalCents: 14000, lines: [], elapsedMinutes: 120 },
      offers: [{ name: "Home", serviceKey: "home", included: Array.from({ length: 14 }, (_, i) => "Task " + (i + 1)), excluded: ["Roof"], extras: [{ id: "oven", label: "Oven" }] }],
      ...patch,
    },
  } as unknown as BookingCtx;
  return renderToStaticMarkup(<Ctx.Provider value={value}>{child}</Ctx.Provider>);
}

describe("public booking steps", () => {
  it("stops before collecting personal information for an unlisted ZIP", () => {
    const page = draw({ outOfArea: true }, <LocationStep />);
    expect(page).toContain("Online booking is unavailable");
    expect(page).not.toContain("First name");
    expect(page).toContain("Ask about future service");
  });
  it("does not promise coverage before radius verification", () => {
    expect(draw({ areaPending: true }, <LocationStep />)).toContain("full address to check coverage");
  });
  it("shows the entire scope, selected quantities, exclusions and deposit split", () => {
    const page = draw({ payment: { ...payment, state: "pending" } });
    for (const text of ["Task 14", "Oven × 2", "Roof", "$35.00", "$105.00", "$140.00"]) expect(page).toContain(text);
  });
  it("renders the selected Square checkout and never labels it Stripe", () => {
    mocks.attempt.mockReturnValue({ checkoutUrl: "https://square.example/pay", amountCents: 3500 });
    const page = draw({ payment: { ...payment, provider: "square" } });
    expect(page).toContain('href="https://square.example/pay"');
    expect(page).not.toContain("Stripe");
  });
  it("mounts the Stripe element only for a usable attempt", () => {
    vi.stubGlobal("document", { documentElement: {} });
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
    try {
      mocks.attempt.mockReturnValue({ clientSecret: "test", publishableKey: "test", accountId: "test", amountCents: 3500 });
      expect(draw({})).toContain("Stripe fields");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it.each([null, { status: "awaiting_customer", clientSecret: null }])("provides recovery when checkout is missing", (attempt) => {
    mocks.attempt.mockReturnValue(attempt);
    expect(draw({})).toContain("Reload checkout");
  });
  it("withholds a hosted link for the wrong deposit", () => {
    mocks.attempt.mockReturnValue({ checkoutUrl: "https://square.example/old", amountCents: 7000 });
    const page = draw({ payment: { ...payment, provider: "square" } });
    expect(page).not.toContain("https://square.example/old");
    expect(page).toContain("Reload checkout");
  });
  it("never offers a second payment while processing", () => {
    const page = draw({ payment: { ...payment, state: "processing" } });
    expect(page).toContain("Your payment is processing");
    expect(page).not.toContain("Open Stripe checkout");
  });
  it("does not open a payment form for requests or invoice later", () => {
    for (const request of [true, false]) {
      const page = draw({ request, payment: { required: false } });
      expect(page).toContain(request ? "Send request" : "Confirm booking");
      expect(page).not.toContain("Stripe");
    }
  });
});
