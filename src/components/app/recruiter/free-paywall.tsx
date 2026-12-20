"use client";

/**
 * The Recruiter Free paywall, in the paywall art ("The art of hiring before you're short."): three short lines of what
 * Recruiter does, then Stripe's card form, one line about the $1 authorization, and one button.
 *
 * The plan is Recruiter Free ($0 a month). Recruiter's paid plan ($49 a month) is only ever an upgrade the Owner
 * chooses later: nothing here starts a paid plan or schedules one.
 *
 * Order, so the card check has a card to check:
 *   1. Stripe's Payment Element saves the card (convex/billingCardUpdate.ts). The number never reaches Selestial.
 *   2. The free start is created (recruiterOffer.startFree) and, once billing has priced it at $0, confirmed: the
 *      Owner's click on the form is the confirmation. A price above $0 is never confirmed from here.
 *   3. The $1 manual authorization runs (convex/billingCardCheck.ts), with the bank's approval in the page when the
 *      bank asks for it. Recruiter Free starts only after the check passes; the page moves on by itself.
 * A company with no Stripe customer yet can't use the in-page form: the same start goes to Stripe's hosted card page.
 */
import { useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { CardForm } from "@/components/app/billing/card-form";
import { PaywallArt } from "@/components/app/billing/paywall-art";
import { CardCheckApproval } from "@/components/app/billing/card-check-approval";
import { FormError, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { trackDemo } from "@/lib/demo/analytics";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export const AUTHORIZATION_LINE =
  "No charge today. We place a temporary $1 authorization to verify your card and request its release right away.";

/** Three short lines of what Recruiter Free does. */
export const value = (credits: number) => [
  "Screens every applicant and books the interviews",
  "Prepares your application form and the agreement or offer letter for each role",
  `${credits.toLocaleString("en-US")} Selestial Credits a month for its AI work`,
];

export function FreeStartPaywall({
  companyId,
  monthlyCents,
  freeCredits,
  resumeIntentId = null,
}: {
  companyId: Id<"companies">;
  monthlyCents: number;
  freeCredits: number;
  resumeIntentId?: Id<"billingIntents"> | null;
}) {
  const startFree = useMutation(api.recruiterOffer.startFree);
  const confirm = useMutation(api.billing.confirmIntent);
  const { error, run } = useRun();
  const [intentId, setIntentId] = useState<Id<"billingIntents"> | null>(
    resumeIntentId,
  );
  // Stripe's hosted card page, for a company with no Stripe customer yet.
  const [hosted, setHosted] = useState(false);
  // A new form after a failed check: a fresh card setup, never the old one.
  const [attempt, setAttempt] = useState(0);
  const intent = useQuery(
    api.billing.intent,
    intentId ? { companyId, intentId } : "skip",
  );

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
    if (
      !intent ||
      intent.stage !== "awaiting_confirmation" ||
      !free ||
      confirmedFor.current === intent.id
    )
      return;
    confirmedFor.current = intent.id;
    void run(() => confirm({ companyId, intentId: intent.id }));
  }, [intent, free, run, confirm, companyId]);

  // No card billing can read yet (the hosted path, or a card that billing hasn't seen): Stripe's own page collects it.
  const redirected = useRef(false);
  useEffect(() => {
    if (
      !hosted ||
      intent?.stage !== "card_needed" ||
      !intent.url ||
      redirected.current
    )
      return;
    redirected.current = true;
    window.location.assign(intent.url);
  }, [hosted, intent?.stage, intent?.url]);

  const retry = () => {
    setIntentId(null);
    setHosted(false);
    confirmedFor.current = null;
    redirected.current = false;
    setAttempt((value) => value + 1);
  };

  const stage = intent?.stage ?? null;
  const notFree =
    stage === "awaiting_confirmation" && preview !== null && !free;
  const stopped =
    stage === "failed" ||
    stage === "payment_needed" ||
    notFree ||
    (stage === "card_needed" && !hosted);
  const working = intentId !== null && !stopped && stage !== "done";

  return (
    <section aria-labelledby="free-paywall-title">
      <PaywallArt
        subject="recruiter"
        eyebrow="Recruiter Free"
        title={`Free, then $${Math.round(monthlyCents / 100)}/month only if you upgrade`}
        headingId="free-paywall-title"
      >
        {/* The value, briefly: what Recruiter does, never a promised figure. */}
        <ul className="grid gap-1.5 text-sm text-[#3D3852] dark:text-white/80">
          {value(freeCredits).map((line) => (
            <li key={line} className="flex gap-2">
              <span
                aria-hidden
                className="mt-[0.45rem] size-1.5 shrink-0 rounded-[2px] bg-[#7B57FA]"
              />
              {line}
            </li>
          ))}
        </ul>
        <div className="mt-2">
          {intentId === null ? (
            <CardForm
              key={attempt}
              bare
              companyId={companyId}
              title="Card for Recruiter Free"
              submitLabel="Verify card and start free"
              note={AUTHORIZATION_LINE}
              onClose={() => undefined}
              onSaved={begin}
              onFallback={beginHosted}
            />
          ) : stage === "checking_card" &&
            intent?.cardCheck?.status === "authenticating" ? (
            <CardCheckApproval intentId={intentId} />
          ) : stopped ? (
            <div className="grid gap-3">
              <p role="alert" className="text-sm text-destructive-foreground">
                {notFree
                  ? "Billing priced this above $0, so nothing was started and nothing was charged. Please contact support@selestial.io."
                  : (intent?.problem ??
                    "Your card couldn’t be verified. Nothing was charged.")}
              </p>
              {notFree ? null : (
                <div>
                  <Button variant="outline" onClick={retry}>
                    Try another card
                  </Button>
                </div>
              )}
            </div>
          ) : stage === "done" ? (
            <p role="status" className="text-sm text-strong">
              Your card is verified. Recruiter Free is starting.
            </p>
          ) : working ? (
            <p role="status" className="text-sm text-strong">
              {hosted && stage === "card_needed"
                ? "Opening Stripe’s secure card page…"
                : "Verifying your card…"}
            </p>
          ) : null}
        </div>
        <FormError message={error} />
      </PaywallArt>
    </section>
  );
}
