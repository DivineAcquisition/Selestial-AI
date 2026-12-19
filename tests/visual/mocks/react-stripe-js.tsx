/**
 * A stand-in for "@stripe/react-stripe-js" in the visual harness. Nothing loads from Stripe: PaymentElement draws
 * plain fields shaped like Stripe's card form so the screenshot shows the paywall's layout. It is not Stripe's UI.
 */
import type { ReactNode } from "react";

export function Elements({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
export const useStripe = () => ({ confirmSetup: async () => ({}) });
export const useElements = () => ({});

const field = "h-11 w-full rounded-[10px] border border-[#e6e6e6] bg-white px-3 text-[15px] text-[#30313d] shadow-[0_1px_1px_rgba(0,0,0,0.03),0_3px_6px_rgba(0,0,0,0.02)] placeholder:text-[#757680]";
const label = "mb-1 block text-[13px] text-[#30313d]";
export function PaymentElement() {
  return (
    <div className="grid gap-3" data-stand-in="stripe-payment-element">
      <div>
        <span className={label}>Card number</span>
        <input className={field} placeholder="1234 1234 1234 1234" readOnly />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <span className={label}>Expiration date</span>
          <input className={field} placeholder="MM / YY" readOnly />
        </div>
        <div>
          <span className={label}>Security code</span>
          <input className={field} placeholder="CVC" readOnly />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <span className={label}>Country</span>
          <input className={field} value="United States" readOnly />
        </div>
        <div>
          <span className={label}>ZIP code</span>
          <input className={field} placeholder="12345" readOnly />
        </div>
      </div>
    </div>
  );
}
