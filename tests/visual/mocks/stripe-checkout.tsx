/**
 * A stand-in for Stripe's embedded checkout (@stripe/react-stripe-js/checkout) in the screenshot harness. Stripe's real
 * Payment Element needs a sandbox publishable key and a live Checkout Session, which this harness has neither of, so the
 * place it fills is drawn and labelled as a stand-in: the screenshots never pass it off as Stripe's own form.
 */
import type { ReactNode } from "react";

export function CheckoutElementsProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function useCheckoutElements() {
  return { type: "success" as const, checkout: { status: { type: "open" as const }, canConfirm: true, confirm: async () => ({ type: "success" as const }) } };
}

export function PaymentElement() {
  return (
    <div data-testid="stripe-payment-element-stand-in" className="grid min-h-44 place-items-center rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
      Stand-in for Stripe&rsquo;s Payment Element. Stripe draws its card, wallet and bank fields here; it needs Stripe sandbox keys to render.
    </div>
  );
}
