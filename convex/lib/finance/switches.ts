/** What this deployment allows with customers' saved cards. Read from its settings each time, and off until somebody says otherwise. */

/**
 * Whether saved cards may be charged on this kind of Stripe account at all. Real money waits for Selestial's own check
 * against Stripe (BOOKING_AUTOMATIC_CHARGES=live); test accounts always may.
 */
export function automaticChargesAllowed(livemode: boolean): boolean {
  return !livemode || process.env.BOOKING_AUTOMATIC_CHARGES?.trim() === "live";
}

/**
 * Whether new holds may be placed on this kind of account at all. Off until this deployment says so: `PAYMENT_HOLDS=test` for
 * test accounts, `live` for real ones too, which also need Selestial's own check of saved cards (BOOKING_AUTOMATIC_CHARGES).
 */
export function holdsAllowed(livemode: boolean): boolean {
  const flag = process.env.PAYMENT_HOLDS?.trim();
  return livemode ? flag === "live" && automaticChargesAllowed(true) : flag === "test" || flag === "live";
}
