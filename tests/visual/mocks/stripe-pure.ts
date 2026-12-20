/** The screenshot harness never fetches Stripe.js: a payment form here is drawn by ./stripe-checkout.tsx as a stand-in. */
export const loadStripe = () => Promise.resolve(null);
