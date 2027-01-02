"use client";

/**
 * The Recruiter Free paywall, in the paywall art ("The art of hiring before you're short."), with the checkout laid out
 * the way Selestial's checkouts are: three short lines of what Recruiter does, the order summary ($0.00 due today), the
 * payment method, one line about the $1 authorization, and one button.
 *
 * The plan is Recruiter Free ($0 a month). Recruiter's paid plan ($69 a month) is only ever an upgrade the Owner
 * chooses later: nothing here starts a paid plan or schedules one.
 *
 * The payment method:
 *   - a valid card on file is shown (brand, last four, expiry) and checked as it is. Billing charges the default card,
 *     so a new card would replace it: that is said and agreed to before the form opens, never done silently.
 *   - with no usable card, Stripe's card form is open from the start, saying what the card becomes the default for.
 *
 * Order, so the card check has a card to check:
 *   1. The card is on file, or Stripe's Payment Element saves it (convex/billingCardUpdate.ts). The number never
 *      reaches Selestial.
 *   2. The free start is created (recruiterOffer.startFree) and, once billing has priced it at $0, confirmed: the
 *      Owner's click is the confirmation. A price above $0 is never confirmed from here.
 *   3. The $1 manual authorization runs (convex/billingCardCheck.ts), with the bank's approval in the page when the
 *      bank asks for it. Recruiter Free starts only after the check passes; the page moves on by itself.
 * A company with no Stripe customer yet can't use the in-page form: the same start goes to Stripe's hosted card page.
 *
 * The order summary, status and wording are the shared checkout parts (billing/checkout/parts.tsx). The payment
 * method step is its own: here a saved card goes straight on to the free start and its card check.
 */
import { useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { CardForm } from "@/components/app/billing/card-form";
import { CardCheckApproval } from "@/components/app/billing/card-check-approval";
import { expiry, methodName, price } from "@/components/app/billing/checkout/format";
import { CheckoutStatus, DEFAULT_CARD_USES, OrderSummary, type MethodOnFile } from "@/components/app/billing/checkout/parts";
import { PaywallArt } from "@/components/app/billing/paywall-art";
import { FormError, useRun } from "@/components/app/form";
import { ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { trackDemo } from "@/lib/demo/analytics";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export const AUTHORIZATION_LINE = "No charge today. We place a temporary $1 authorization to verify your card and request its release right away.";

/** Three short lines of what Recruiter Free does. */
export const value = (credits: number) => ["Screens every applicant and books the interviews", "Prepares your application form and the agreement or offer letter for each role", `${credits.toLocaleString("en-US")} Selestial Credits a month for its AI work`];

export function FreeStartPaywall({ companyId, monthlyCents, freeCredits, card = null, resumeIntentId = null }: { companyId: Id<"companies">; monthlyCents: number; freeCredits: number; card?: MethodOnFile; resumeIntentId?: Id<"billingIntents"> | null }) {
  const startFree = useMutation(api.recruiterOffer.startFree);
  const confirm = useMutation(api.billing.confirmIntent);
  const { error, run } = useRun();
  const [intentId, setIntentId] = useState<Id<"billingIntents"> | null>(resumeIntentId);
  // Stripe's hosted card page, for a company with no Stripe customer yet.
  const [hosted, setHosted] = useState(false);
  // A new form after a failed check: a fresh card setup, never the old one.
  const [attempt, setAttempt] = useState(0);
  // The card on file is used unless the Owner agrees to replace it ("consent"), then adds one ("form").
  const onFile = card?.status === "valid" && card.details ? card.details : null;
  const [method, setMethod] = useState<"on_file" | "consent" | "form">(onFile ? "on_file" : "form");
  const intent = useQuery(api.billing.intent, intentId ? { companyId, intentId } : "skip");

  const begin = useCallback(
    () =>
      void run(async () => {
        const id = await startFree({ companyId });
        trackDemo("recruiter_checkout_started", { price: "free" });
        setIntentId(id);
      }),
    [run, startFree, companyId],
  );
  const beginHosted = useCallback(() => {
    setHosted(true);
    begin();
  }, [begin]);

  // Priced by billing at $0: confirmed once. Anything else stays unconfirmed and is shown as a problem.
  const confirmedFor = useRef<string | null>(null);
  const preview = intent?.preview ?? null;
  const free = preview !== null && preview.dueNowCents === 0;
  useEffect(() => {
    if (!intent || intent.stage !== "awaiting_confirmation" || !free || confirmedFor.current === intent.id) return;
    confirmedFor.current = intent.id;
    void run(() => confirm({ companyId, intentId: intent.id }));
  }, [intent, free, run, confirm, companyId]);

  // No card billing can read yet (the hosted path, or a card that billing hasn't seen): Stripe's own page collects it.
  const redirected = useRef(false);
  useEffect(() => {
    if (!hosted || intent?.stage !== "card_needed" || !intent.url || redirected.current) return;
    redirected.current = true;
    window.location.assign(intent.url);
  }, [hosted, intent?.stage, intent?.url]);

  // After a failed check, another card: the card on file is the one that just failed, so the form opens.
  const retry = () => {
    setIntentId(null);
    setHosted(false);
    confirmedFor.current = null;
    redirected.current = false;
    setMethod("form");
    setAttempt((count) => count + 1);
  };

  const stage = intent?.stage ?? null;
  const notFree = stage === "awaiting_confirmation" && preview !== null && !free;
  const stopped = stage === "failed" || stage === "payment_needed" || notFree || (stage === "card_needed" && !hosted);
  const working = intentId !== null && !stopped && stage !== "done";

  return (
    <section aria-labelledby="free-paywall-title">
      <PaywallArt subject="recruiter" eyebrow="Recruiter Free" title={`Free, then ${price(monthlyCents).replace(".00", "")}/month only if you upgrade`} headingId="free-paywall-title">
        <ul className="grid gap-1.5 text-sm text-[#3D3852] dark:text-white/80">
          {value(freeCredits).map((line) => (
            <li key={line} className="flex gap-2">
              <span aria-hidden className="mt-[0.45rem] size-1.5 shrink-0 rounded-[2px] bg-[#7B57FA]" />
              {line}
            </li>
          ))}
        </ul>

        <OrderSummary
          rows={[
            { label: "Recruiter Free", value: "$0.00/month" },
            { label: "Recruiter upgrade", hint: "Only if you choose it later", value: `${price(monthlyCents)}/month` },
            { label: "Total due today (USD)", value: price(0), tone: "total" },
          ]}
        />

        <div className="grid gap-2">
          {intentId === null ? (
            method === "on_file" && onFile ? (
              <>
                <MethodRow card={onFile} onChange={() => setMethod("consent")} />
                <p className="mt-1 text-sm text-muted-foreground">{AUTHORIZATION_LINE}</p>
                <Button variant="primary" className="mt-2 h-11 w-full text-[15px]" onClick={begin}>
                  Verify card and start free
                </Button>
              </>
            ) : method === "consent" && onFile ? (
              <>
                <MethodRow card={onFile} />
                <div role="group" aria-label="Change the default payment method" className="grid gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3.5 py-3 text-sm">
                  <p className="text-strong">
                    Billing charges your default payment method. A card you add here becomes the default for {DEFAULT_CARD_USES}, in place of {methodName(onFile)}.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="primary" onClick={() => setMethod("form")}>
                      Make a new card my default
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setMethod("on_file")}>
                      Keep {methodName(onFile)}
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  {card?.status === "expired" && card.details ? `${methodName(card.details)} expired ${expiry(card.details)}. ` : ""}
                  The card you save becomes the payment method for {DEFAULT_CARD_USES}.
                </p>
                <CardForm key={attempt} bare companyId={companyId} title="Card for Recruiter Free" submitLabel="Verify card and start free" note={AUTHORIZATION_LINE} onClose={() => undefined} onSaved={begin} onFallback={beginHosted} />
                {onFile && attempt === 0 ? (
                  <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setMethod("on_file")}>
                    Keep {methodName(onFile)}
                  </Button>
                ) : null}
              </>
            )
          ) : stage === "checking_card" && intent?.cardCheck?.status === "authenticating" ? (
            <CardCheckApproval intentId={intentId} />
          ) : stopped ? (
            <CheckoutStatus tone="danger" title={notFree ? "Nothing was started" : "Your card couldn’t be verified"}>
              <p>{notFree ? "Billing priced this above $0, so nothing was started and nothing was charged. Please contact support@selestial.io." : (intent?.problem ?? "Nothing was charged.")}</p>
              {notFree ? null : (
                <Button size="sm" variant="outline" className="mt-2" onClick={retry}>
                  Try another card
                </Button>
              )}
            </CheckoutStatus>
          ) : stage === "done" ? (
            <CheckoutStatus tone="success" title="Your card is verified">
              Recruiter Free is starting.
            </CheckoutStatus>
          ) : working ? (
            <CheckoutStatus tone="progress" title={hosted && stage === "card_needed" ? "Opening Stripe’s secure card page…" : "Verifying your card…"} busy>
              No charge today. The $1 authorization is released right away.
            </CheckoutStatus>
          ) : null}
          <FormError message={error} />
          <p className="mt-1 inline-flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck aria-hidden className="size-3.5" />
            Payments securely processed by Stripe
          </p>
        </div>
      </PaywallArt>
    </section>
  );
}

/** The card on file, exactly as Stripe reports it, with Change when changing it is offered. */
function MethodRow({ card, onChange }: { card: NonNullable<NonNullable<MethodOnFile>["details"]>; onChange?: () => void }) {
  return (
    <section aria-label="Payment method" className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card/70 px-3.5 py-2.5">
      <div className="min-w-0 text-sm">
        <p className="text-xs text-muted-foreground">Payment method</p>
        <p className="font-medium text-strong">
          {methodName(card)}
          <span className="font-normal text-muted-foreground"> · Expires {expiry(card)}</span>
        </p>
      </div>
      {onChange ? (
        <Button size="sm" variant="ghost" className="shrink-0" onClick={onChange} aria-label={`Change payment method from ${methodName(card)}`}>
          Change
        </Button>
      ) : null}
    </section>
  );
}
