"use client";

import { useState } from "react";

import { publicMessage } from "../../../convex/lib/publicMessage";

type Result = { error?: { type?: string; code?: string; message?: string } };
const DECLINED = "The card wasn’t accepted. Check the details or use another card.";

/** Stripe writes card_error messages for the cardholder ("Your card has insufficient funds."), so they are shown as written.
 * They still pass the same check as any other copy, and anything that fails it gets the plain line. */
export function declineWords(message: unknown): string {
  const words = publicMessage(message);
  return words && words.length <= 300 ? words : DECLINED;
}
type State = { busy: boolean; checkOnly: boolean; problem: string | null };
const initial: State = { busy: false, checkOnly: false, problem: null };

/** Once confirmation could have reached the bank, only refresh the same attempt.
 * A new attempt needs a fresh form. Never replay a payment on a transport failure. */
export function paymentConfirmation(update: (state: State) => void) {
  let busy = false;
  let checkOnly = false;
  return async (confirm: () => Promise<Result>, check: () => Promise<unknown>) => {
    if (busy) return;
    busy = true;
    update({ busy, checkOnly, problem: null });
    let problem: string | null = null;
    try {
      if (!checkOnly) {
        checkOnly = true;
        const { error } = await confirm();
        if (error?.type === "validation_error" || error?.type === "card_error") {
          checkOnly = false;
          problem = error.type === "validation_error"
            ? "Check the highlighted payment details and try again."
            : declineWords(error.message);
          return;
        }
        if (error) {
          problem = "We couldn’t confirm the result. Check the status before trying again.";
          return;
        }
      }
      const result = await check();
      if (result && typeof result === "object" && "ok" in result && result.ok === false) {
        problem = "Status is unavailable. Wait a moment and check again. If this continues, contact support.";
      }
    } catch {
      problem = "We couldn’t confirm the result. Check the status before trying again.";
    } finally {
      busy = false;
      update({ busy, checkOnly, problem });
    }
  };
}

export function usePaymentConfirmation() {
  const [state, setState] = useState(initial);
  const [submit] = useState(() => paymentConfirmation(setState));
  return { ...state, submit };
}
