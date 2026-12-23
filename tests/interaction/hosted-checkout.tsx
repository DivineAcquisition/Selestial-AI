/**
 * Purchases paid on the provider's own page, over made-up answers: the synthetic company, Visa 4242 and the amounts the
 * visual fixture uses. Checked by ./run.mjs: when the browser leaves, when it doesn't, and that no card form is shown.
 */
import { CreditCheckout } from "@/components/app/billing/checkout/credit-checkout";
import { PaymentReturn } from "@/components/app/billing/payment-return";
import { IntentDialog } from "@/components/app/settings/billing";

import { hostedScreens } from "../visual/app-fixture";

export { hostedScreens };

export function HostedDemo({ screen }: { screen: string }) {
  if (screen.startsWith("hosted-back")) return <PaymentReturn purchase="intent0upgrade" />;
  if (screen.startsWith("hosted-credits")) return <CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} />;
  return <IntentDialog intentId={"intent_upgrade" as never} onClose={() => undefined} />;
}
