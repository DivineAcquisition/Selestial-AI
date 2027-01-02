"use client";

/**
 * Stripe's embedded payment form for the Checkout Session Autumn created for a credit pack (convex/billingCheckoutForm.ts).
 * Stripe's Payment Element collects the card with the publishable key the server handed out; the number never reaches
 * Selestial. Stripe asks the bank itself when the card needs approving (3-D Secure), and a declined card can be changed
 * here and paid again. Pay in this form only tells the server to ask Stripe: the checkout says "paid" only from
 * Stripe's and Autumn's own records.
 */
import { CheckoutElementsProvider, PaymentElement, useCheckoutElements } from "@stripe/react-stripe-js/checkout";
import { useMutation } from "convex/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { stripeAppearance } from "@/components/app/billing/card-form";
import { platformStripe } from "@/components/app/billing/pay-invoice";
import { useCompany } from "@/components/app/company";
import { ShieldCheck } from "@/components/icons";
import { useDarkTheme } from "@/components/theme/preferences";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuietly } from "@/lib/app/report-failure";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";

export function CheckoutSessionForm({ intentId, clientSecret, publishableKey, payLabel }: { intentId: Id<"billingIntents">; clientSecret: string; publishableKey: string; payLabel: string }) {
  const dark = useDarkTheme();
  const stripe = useMemo(() => platformStripe(publishableKey), [publishableKey]);
  // The appearance is fixed when the form mounts: Stripe's provider takes its options once.
  const [appearance] = useState(() => stripeAppearance(dark));
  return (
    <CheckoutElementsProvider stripe={stripe} options={{ clientSecret, elementsOptions: { appearance } }}>
      <SessionForm intentId={intentId} payLabel={payLabel} />
    </CheckoutElementsProvider>
  );
}

function SessionForm({ intentId, payLabel }: { intentId: Id<"billingIntents">; payLabel: string }) {
  const { companyId } = useCompany();
  const result = useCheckoutElements();
  const submitted = useMutation(api.billingCheckoutForm.submitted);
  const quietly = useQuietly();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const told = useRef(false);
  const tell = () => {
    if (told.current) return;
    told.current = true;
    // eslint-disable-next-line selestial/no-silent-failure -- the payment is already with Stripe, whose own notice tells the server; this only makes it look sooner
    quietly(submitted({ companyId, intentId }), "billing.checkout.form_submitted");
  };
  // Back from a bank page, or a second tab: a session Stripe already completed is reported once, then checked by the server.
  const complete = result.type === "success" && result.checkout.status.type === "complete";
  useEffect(() => {
    if (complete) tell();
  });
  if (result.type === "loading") return <Skeleton className="h-56 rounded-xl" aria-label="Loading Stripe’s secure payment form" />;
  if (result.type === "error") {
    return (
      <p role="alert" className="text-sm text-destructive-foreground">
        Stripe&rsquo;s payment form couldn&rsquo;t load: {result.error.message} Nothing was charged.
      </p>
    );
  }
  const checkout = result.checkout;
  const pay = async () => {
    setBusy(true);
    setProblem(null);
    // Stripe asks the bank itself if the card needs approving. A refused card is said here and can be changed above.
    const answer = await checkout.confirm({ redirect: "if_required" });
    setBusy(false);
    if (answer.type === "error") return setProblem(answer.error.message);
    tell();
  };
  return (
    <div className="grid gap-3">
      <PaymentElement options={{ layout: "tabs" }} />
      {problem ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {problem} Nothing was charged. Check the details or use another card.
        </p>
      ) : null}
      <Button size="lg" variant="primary" className="w-full" loading={busy} disabled={!checkout.canConfirm || complete} onClick={() => void pay()}>
        {payLabel}
      </Button>
      <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck aria-hidden className="size-3.5" />
        Secure payment form by Stripe. Selestial never sees your card number.
      </p>
    </div>
  );
}
