/**
 * A stand-in for "@stripe/stripe-js" in the visual harness: nothing is loaded from Stripe and no bank window opens.
 * handleNextAction resolves at once, as if the window closed, and is recorded in window.__stripeCalls.
 */
type HarnessWindow = Window & { __stripeCalls?: unknown[] };
export type Stripe = { handleNextAction: (input: { clientSecret: string }) => Promise<{ paymentIntent?: unknown }> };
export async function loadStripe(publishableKey: string): Promise<Stripe> {
  const w = window as HarnessWindow;
  (w.__stripeCalls ??= []).push({ loaded: publishableKey });
  return {
    async handleNextAction(input) {
      (w.__stripeCalls ??= []).push({ handleNextAction: input.clientSecret.slice(0, 3) });
      return {};
    },
  };
}
