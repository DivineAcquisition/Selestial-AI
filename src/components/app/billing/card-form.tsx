"use client";

import { usePaymentConfirmation } from "@/lib/app/payment-confirmation";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
// The pure entry loads Stripe.js on the first loadStripe call, not when this module is imported: every app page imports
// the checkout, and only the pages that show a payment form should fetch Stripe.js.
import type { Stripe } from "@stripe/stripe-js";
import { loadStripe } from "@stripe/stripe-js/pure";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { useDarkTheme } from "@/components/theme/preferences";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/** The query parameter Stripe brings the Owner back with, on the rare card that needs a redirect to verify. */
export const CARD_SETUP_PARAM = "card_setup";

const stripes = new Map<string, Promise<Stripe | null>>();
function stripeFor(publishableKey: string) {
  if (!stripes.has(publishableKey)) stripes.set(publishableKey, loadStripe(publishableKey));
  return stripes.get(publishableKey)!;
}

const variables = { colorPrimary: "#6838ef", borderRadius: "10px", fontFamily: "Inter, system-ui, sans-serif" };
/* Stripe's card fields follow the workspace theme: its night theme in dark, so they don't sit as a white box. */
const appearance = { theme: "stripe" as const, variables };
const darkAppearance = { theme: "night" as const, variables };
/** The same look for every Stripe form in the app: the card form here and the checkout's payment form. */
export const stripeAppearance = (dark: boolean) => (dark ? darkAppearance : appearance);

/**
 * Changes the card on file inside Selestial (convex/billingCardUpdate.ts). Stripe's Payment Element collects the card
 * with the publishable key, so the number never reaches Selestial. The server makes it the default only after Stripe
 * confirms the SetupIntent. Where the form can't be used (no Stripe customer yet, Stripe not set up), `onFallback`
 * sends the Owner to the hosted page instead, as before.
 */
export function CardForm({ companyId, resume, onClose, onFallback, makeDefault = true, title = "Update your card", bare = false, submitLabel = "Save card", note, onSaved }: {
  companyId: Id<"companies">;
  resume?: Id<"billingCardSetups"> | null;
  onClose: () => void;
  onFallback: () => void;
  makeDefault?: boolean;
  title?: string;
  /** The form alone, without the heading and Close button (a paywall that is just the card form). */
  bare?: boolean;
  submitLabel?: string;
  /** One line under the card fields, above the button. */
  note?: React.ReactNode;
  /** Called once, when Stripe has confirmed the card and the server has saved it. */
  onSaved?: () => void;
}) {
  const start = useMutation(api.billingCardUpdate.start);
  const confirmed = useMutation(api.billingCardUpdate.confirmed);
  const { error, run } = useRun();
  const dark = useDarkTheme();
  const [setupId, setSetupId] = useState<Id<"billingCardSetups"> | null>(resume ?? null);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    // Back from a card that needed a redirect to verify: ask the server to check with Stripe. Otherwise start a new form.
    if (resume) void run(() => confirmed({ companyId, setupId: resume }));
    else void run(async () => setSetupId(await start({ companyId, ...(makeDefault ? {} : { makeDefault: false }) })));
  }, [companyId, confirmed, resume, run, start, makeDefault]);
  const setup = useQuery(api.billingCardUpdate.setup, setupId ? { companyId, setupId } : "skip");
  const fellBack = useRef(false);
  useEffect(() => {
    if (setup?.status === "fallback" && !fellBack.current) {
      fellBack.current = true;
      onFallback();
    }
  }, [setup?.status, onFallback]);
  const saved = useRef(false);
  useEffect(() => {
    if (setup?.status === "saved" && onSaved && !saved.current) {
      saved.current = true;
      onSaved();
    }
  }, [setup?.status, onSaved]);
  const publishableKey = setup?.publishableKey ?? null;
  const stripe = useMemo(() => (publishableKey ? stripeFor(publishableKey) : null), [publishableKey]);
  const restart = () => {
    setSetupId(null);
    void run(async () => setSetupId(await start({ companyId, ...(makeDefault ? {} : { makeDefault: false }) })));
  };

  return (
    <div role={bare ? undefined : "dialog"} aria-label={title} className={bare ? undefined : "rounded-2xl border border-brand-500/40 bg-card p-4"}>
      {bare ? null : (
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium text-strong">{title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Entered securely with Stripe. Selestial never sees the full card number.</p>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      )}
      <div className={bare ? undefined : "mt-4"}>
        {!setup && error ? (
          <Button size="sm" variant="outline" onClick={restart}>Try opening the card form again</Button>
        ) : !setup || setup.status === "creating" || setup.status === "fallback" ? (
          <div className="h-40 animate-pulse rounded-xl bg-muted" aria-label="Opening the card form" />
        ) : setup.status === "ready" && stripe && setup.clientSecret ? (
          <Elements stripe={stripe} options={{ clientSecret: setup.clientSecret, appearance: dark ? darkAppearance : appearance }}>
            <SaveCard key={setupId} companyId={companyId} setupId={setupId!} locked={setup.locked} submitLabel={submitLabel} note={note} wide={bare} />
          </Elements>
        ) : setup.status === "saving" ? (
          <p role="status" className="text-sm text-strong">
            Checking the card with Stripe…
          </p>
        ) : setup.status === "saved" && onSaved ? null : setup.status === "saved" ? (
          <div role="status" className="grid gap-3">
            <p className="text-sm text-strong">{makeDefault ? "Your card is saved. Plans, top-ups and texting fees are charged to it from now on." : "Your card is saved. Make it the default whenever you want charges to go to it."}{setup.locked ? " Your unpaid invoice was sent to it; the app reopens as soon as Stripe reports the payment." : ""}</p>
            <div>
              <Button size="sm" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-3">
            <p role="alert" className="text-sm text-destructive-foreground">
              {setup.problem ?? "The card form couldn't be opened. Nothing was changed."}
            </p>
            <div>
              <Button size="sm" variant="outline" onClick={restart}>
                Try again
              </Button>
            </div>
          </div>
        )}
      </div>
      <FormError message={error} />
    </div>
  );
}

function SaveCard({ companyId, setupId, locked, submitLabel, note, wide }: { companyId: Id<"companies">; setupId: Id<"billingCardSetups">; locked: boolean; submitLabel: string; note?: React.ReactNode; wide: boolean }) {
  const stripe = useStripe();
  const elements = useElements();
  const confirmed = useMutation(api.billingCardUpdate.confirmed);
  const { busy, problem, checkOnly, submit } = usePaymentConfirmation();
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (!stripe || !elements) return;
        await submit(() => {
          const url = new URL(window.location.href);
          // Carry the setup reference back, never an earlier bank confirmation secret.
          url.searchParams.delete("setup_intent_client_secret");
          url.searchParams.delete("payment_intent_client_secret");
          url.searchParams.set(CARD_SETUP_PARAM, setupId);
          return stripe.confirmSetup({ elements, confirmParams: { return_url: url.toString() }, redirect: "if_required" });
        }, () => confirmed({ companyId, setupId }));
      }}
    >
      <PaymentElement options={{ layout: "tabs", wallets: { applePay: "never", googlePay: "never" } }} />
      {locked ? <p className="mt-3 text-xs text-muted-foreground">Your unpaid plan invoice will be charged to this card once it is saved.</p> : null}
      {note ? <p className="mt-3 text-sm text-muted-foreground">{note}</p> : null}
      {checkOnly && !busy && !problem ? <p role="status" className="my-2 text-sm">Waiting for confirmation. Checking status won’t submit again.</p> : null}
      {problem ? (
        <p role="alert" className="mt-3 rounded-xl border border-destructive/40 bg-destructive/8 px-3 py-2 text-sm text-destructive-foreground">
          {problem}
        </p>
      ) : null}
      <Button className={wide ? "mt-4 h-11 w-full text-[15px]" : "mt-4"} size={wide ? undefined : "sm"} variant={wide ? "primary" : undefined} type="submit" loading={busy} disabled={!stripe}>
        {checkOnly ? "Check card status" : submitLabel}
      </Button>
    </form>
  );
}
