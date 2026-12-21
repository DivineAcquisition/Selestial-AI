/**
 * Whether this backend may add a row to the Meta outbox (docs/marketing/meta-conversions.md).
 *
 * Production may. Any other backend may only while META_TEST_EVENT_CODE is set, so a sandbox payment
 * or a test application never sits in the outbox waiting to be sent as a live event.
 * The presenter demo never may: nothing that happens there is a real customer.
 */
import { billingState } from "../billing/access";
import { metaConfig } from "../meta/capi";
import { isPresenterDemo, isSandbox } from "../presenter/identity";

export function mayRecordMetaEvent(): boolean {
  if (isPresenterDemo() || isSandbox()) return false;
  const billing = billingState();
  if (!billing.connected) return false;
  return billing.env === "production" || metaConfig().testEventCode !== null;
}
