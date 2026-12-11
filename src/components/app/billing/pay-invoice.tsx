"use client";

/**
 * Pays an open Selestial invoice from inside Selestial (convex/billingWorkspace.ts payInvoice). The server charges a saved
 * payment method for Autumn's own invoice, so Autumn records the payment exactly as it would on Stripe's page. When the
 * bank asks the Owner to approve it (3-D Secure), Stripe.js shows the bank's step here with the publishable key, then the
 * server reads the invoice again. What the browser says is never taken as proof of payment.
 */
import { loadStripe, type Stripe } from "@stripe/stripe-js";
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
      const stripe = await platformStripe(key);
      if (!stripe) {
        setBankProblem("The secure payment window couldn't load. Check your connection and try again.");
        return;
      }
      const result = await stripe.handleNextAction({ clientSecret: secret });
      if (result.error) setBankProblem(result.error.message ?? "The bank didn't approve the payment.");
      await authenticated({ companyId, requestId }).catch(() => undefined);
    })();
  }, [request?.status, request?.clientSecret, request?.publishableKey, requestId, authenticated, companyId]);

  useEffect(() => {
    if (request?.status === "done" && !told.current) {
      told.current = true;
      onPaid?.();
    }
  }, [request?.status, onPaid]);

  const working = busy || request?.status === "pending" || request?.status === "needs_action";
  return (
    <span className="inline-grid gap-1">
      {request?.status === "done" ? (
        <span role="status" className="text-sm font-medium text-success-foreground">
          Paid. Thank you.
        </span>
      ) : (
        <Button
          size={size}
          variant={variant}
          loading={working}
          onClick={() =>
            void run(async () => {
              setBankProblem(null);
              told.current = false;
              setRequestId(await pay({ companyId, invoiceId, ...(methodId ? { methodId } : {}) }));
            })
          }
        >
          {request?.status === "needs_action" ? "Waiting for your bank…" : label}
        </Button>
      )}
      {request?.status === "failed" && request.problem ? (
        <span role="alert" className="text-xs text-destructive-foreground">
          {request.problem}
        </span>
      ) : null}
      {bankProblem ? (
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
