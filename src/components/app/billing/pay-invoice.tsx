"use client";

/**
 * Pays an open Selestial invoice from inside Selestial (convex/billingWorkspace.ts payInvoice). The server charges a saved
 * payment method for Autumn's own invoice, so Autumn records the payment exactly as it would on Stripe's page. When the
 * bank asks the Owner to approve it (3-D Secure), Stripe.js shows the bank's step here with the publishable key, then the
 * server reads the invoice again. What the browser says is never taken as proof of payment.
 *
 * "Paid" is shown only when Stripe's invoice says paid. A payment Stripe is still settling (a bank debit) shows
 * "Your payment is processing", and one whose answer was lost shows "We couldn't confirm this payment yet". Both
 * offer "Check payment status", which only reads Stripe again: neither ever starts another payment.
 */
// The pure entry loads Stripe.js on the first loadStripe call, not when this module is imported: every app page imports
// the checkout, and only the pages that show a payment form should fetch Stripe.js.
import type { Stripe } from "@stripe/stripe-js";
import { loadStripe } from "@stripe/stripe-js/pure";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const stripes = new Map<string, Promise<Stripe | null>>();
export function platformStripe(publishableKey: string) {
  if (!stripes.has(publishableKey)) stripes.set(publishableKey, loadStripe(publishableKey));
  return stripes.get(publishableKey)!;
}

/** A pay button and what happened, for one invoice. `methodId` pays with that saved method instead of the default. */
export function PayInvoice({ invoiceId, label, methodId, onPaid, size = "sm", variant = "primary" }: { invoiceId: string; label: string; methodId?: string; onPaid?: () => void; size?: "sm" | "default" | "lg"; variant?: "primary" | "outline" | "gradient" }) {
  const { companyId } = useCompany();
  const pay = useMutation(api.billingWorkspace.payInvoice);
  const authenticated = useMutation(api.billingWorkspace.authenticated);
  const checkPayment = useMutation(api.billingWorkspace.checkPayment);
  const { busy, error, run } = useRun();
  const [requestId, setRequestId] = useState<Id<"billingRequests"> | null>(null);
  const request = useQuery(api.billingWorkspace.request, requestId ? { companyId, requestId } : "skip");
  const [bankProblem, setBankProblem] = useState<string | null>(null);
  const handled = useRef<string | null>(null);
  const told = useRef(false);

  // The bank's approval step, once per secret: Stripe.js opens it, then the server checks the invoice again.
  useEffect(() => {
    const secret = request?.clientSecret;
    const key = request?.publishableKey;
    if (request?.status !== "needs_action" || !secret || !key || !requestId || handled.current === secret) return;
    handled.current = secret;
    void (async () => {
      try {
        const stripe = await platformStripe(key);
        if (!stripe) {
          stripes.delete(key);
          setBankProblem("The secure payment window couldn't load. Check the invoice status before trying again.");
          return;
        }
        await stripe.handleNextAction({ clientSecret: secret });
        // The server checks the existing invoice even if the bank declined.
        await authenticated({ companyId, requestId });
      } catch {
        stripes.delete(key);
        setBankProblem("We couldn’t confirm the bank’s response. Check the invoice status before trying again.");
      }
    })();
  }, [request?.status, request?.clientSecret, request?.publishableKey, requestId, authenticated, companyId]);

  useEffect(() => {
    if (request?.status === "done" && !told.current) {
      told.current = true;
      onPaid?.();
    }
  }, [request?.status, onPaid]);

  const needsCheck = Boolean(bankProblem && requestId && request?.status === "needs_action");
  const working = busy || (requestId !== null && request === undefined) || request?.status === "pending" || (request?.status === "needs_action" && !needsCheck);
  // Money may be moving: the Owner sees where it stands and can ask Stripe again, never pay again.
  const waiting = request?.status === "processing" || request?.status === "unconfirmed";
  return (
    <span className="inline-grid gap-1">
      {request?.status === "done" ? (
        <span role="status" className="text-sm font-medium text-success-foreground">
          Paid. Thank you.
        </span>
      ) : waiting && requestId ? (
        <span role="status" aria-live="polite" className="inline-grid max-w-sm gap-1 rounded-xl border border-[#e2d9ff] dark:border-border bg-surface-canvas px-3 py-2">
          <span className="flex items-center gap-2 text-sm font-medium text-strong">
            <span aria-hidden className="live-pulse size-2 rounded-full bg-[#6838ef]" />
            {request.status === "processing" ? "Your payment is processing" : "We couldn’t confirm this payment yet"}
          </span>
          {request.problem ? <span className="text-xs text-muted-foreground">{request.problem}</span> : null}
          <span className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => checkPayment({ companyId, requestId }))}>
              Check payment status
            </Button>
            {request.checkedAt ? <span className="text-xs text-muted-foreground">Last checked {new Date(request.checkedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span> : null}
          </span>
        </span>
      ) : (
        <Button
          size={size}
          variant={variant}
          loading={working}
          onClick={() =>
            void run(async () => {
              if (needsCheck && requestId) {
                await authenticated({ companyId, requestId });
                setBankProblem(null);
                return;
              }
              setBankProblem(null);
              told.current = false;
              setRequestId(await pay({ companyId, invoiceId, ...(methodId ? { methodId } : {}) }));
            })
          }
        >
          {needsCheck ? "Check invoice status" : request?.status === "needs_action" ? "Waiting for your bank…" : label}
        </Button>
      )}
      {request?.status === "failed" && request.problem ? (
        <span role="alert" className="text-xs text-destructive-foreground">
          {request.problem}
        </span>
      ) : null}
      {needsCheck ? (
        <span role="alert" className="text-xs text-destructive-foreground">
          {bankProblem}
        </span>
      ) : null}
      {error ? (
        <span role="alert" className="text-xs text-destructive-foreground">
          {error}
        </span>
      ) : null}
    </span>
  );
}
