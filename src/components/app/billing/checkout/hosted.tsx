"use client";

/**
 * A purchase paid on the provider's own page (convex/lib/billing/hosted.ts): what the Owner reads before going there,
 * and where the purchase is afterwards. The plan dialog, the credit checkout and the page they come back to all show
 * these parts, so one purchase never reads two ways.
 *
 * Nothing here says "paid", "added" or "active" on its own account: `state` is the server's, from Autumn's record
 * (convex/lib/billing/checkout.ts). The browser goes to a payment page only right after the Owner chose to, once; coming
 * back, refreshing or pressing Back shows a link instead, and never starts anything.
 */
import { useMutation } from "convex/react";
import { useEffect, useRef } from "react";

import { CardCheckApproval } from "@/components/app/billing/card-check-approval";
import { useHostedCardPage } from "@/components/app/billing/hosted-card";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { CheckoutState } from "../../../../../convex/lib/billing/checkout";
import { credits, day } from "./format";
import { CheckoutStatus } from "./parts";

export type HostedPageKind = "stripe_checkout" | "stripe_invoice" | "autumn_checkout" | null;

/** The button before the page, or the one that starts a free trial on the card on file. It names Stripe only when Stripe's page is the next thing the Owner sees. */
export function continueLabel(page: HostedPageKind, cardFirst = false, startsHere = false): string {
  if (startsHere && !cardFirst && page === null) return "Start free trial";
  return cardFirst || page === "stripe_checkout" || page === "stripe_invoice" ? "Continue to Stripe" : "Continue to secure checkout";
}

/** Goes to the payment page in the same tab, once, and only after the Owner chose to in this visit. */
export function useGoOnce(url: string | null, asked: boolean) {
  const went = useRef(false);
  useEffect(() => {
    if (!url || !asked || went.current) return;
    went.current = true;
    window.location.assign(url);
  }, [url, asked]);
}

/** The $1.00 check, apart from the price: what it is, that it isn't a payment, and no promise about the bank. */
export function CardCheckNote({ cardFirst }: { cardFirst: boolean }) {
  return (
    <section aria-label="Card check" className="rounded-xl border border-border px-3.5 py-3 text-sm">
      <p className="font-medium text-strong">Before your plan starts: a $1.00 card check</p>
      <p className="mt-0.5 text-muted-foreground">
        {cardFirst ? "You'll add a card on Stripe's page first. Then we" : "We"} place a temporary $1.00 authorization on your card and ask for its release right away. It isn&apos;t a payment and isn&apos;t part of the amount due. Your bank decides when a pending authorization disappears, and may ask you to approve it. If you pay with a different card, that card gets the same check.
      </p>
    </section>
  );
}

/** What happens next, said before the button. */
export function NextStepNote({ page, cardFirst, startsHere = false, purchase }: { page: HostedPageKind; cardFirst: boolean; startsHere?: boolean; purchase: "plan" | "pack" | "funds" }) {
  return (
    <p className="text-xs text-muted-foreground">
      {startsHere
        ? cardFirst
          ? "Next: add your card on Stripe's secure page. Once it passes the check, your free trial starts and you come back here. Nothing is due today."
          : "Your free trial starts once your card on file passes the check. Nothing is due today."
        : cardFirst
        ? "Next: add your card on Stripe's secure page. Once it passes the check, you'll come back here and confirm the plan on a secure page. Nothing is charged before you confirm there."
        : page === "stripe_checkout"
          ? "Next: enter your payment details on Stripe's secure page. Nothing is charged before you pay there."
          : "Next: review and confirm on our billing partner's secure page. Your saved payment method isn't charged before you confirm there."}
      {purchase === "plan" ? "" : " One-time purchase. Your plan stays the same."}
    </p>
  );
}

export type HostedView = {
  intentId: Id<"billingIntents">;
  /** "Operate", "1,000 AI credits", "$75.00 in messaging funds": what was bought. */
  what: string;
  plan: boolean;
  state: CheckoutState;
  stage: string;
  url: string | null;
  page: HostedPageKind;
  /** A free trial that starts on the checked card, with no page to confirm on. */
  startsHere?: boolean;
  closed: "expired" | "timed_out" | "started_over" | null;
  reference: string;
  planActive: boolean;
  withSupport: boolean;
  authenticating: boolean;
  note: string | null;
  trialEndsAt?: number | null;
  /** Just back from the page itself, so a payment made there may be moments from showing. */
  returned?: boolean;
};

/** "1,000 AI credits", "$75.00 in messaging funds" or the plan's name. */
export function purchaseWords(row: { kind: string; quantity: number | null; planName: string | null }): string {
  if (row.kind === "top_up") return `${credits(row.quantity ?? 0)} AI credits`;
  if (row.kind === "messaging_top_up") return `${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((row.quantity ?? 0) / 10_000)} in messaging funds`;
  return row.planName ?? "your plan";
}

/** Where a hosted purchase is, and the one thing to do about it. */
export function HostedProgress({ view }: { view: HostedView }) {
  const { companyId } = useCompany();
  const startOver = useMutation(api.billingHosted.startOver);
  const over = useRun();
  const card = useHostedCardPage(companyId);
  const support = (
    <p className="mt-1">
      Support reference <span className="font-mono text-strong">{view.reference}</span>
    </p>
  );

  if (view.stage === "checking_card" && view.authenticating) return <CardCheckApproval intentId={view.intentId} />;
  if (view.stage === "checking_card")
    return (
      <CheckoutStatus tone="progress" busy title="Checking your card…">
        A temporary $1.00 authorization. It isn&apos;t a payment, and we ask for its release right away. {view.startsHere ? `Your ${view.what} trial starts once it passes.` : `Next, you'll confirm ${view.what} on a secure page.`}
      </CheckoutStatus>
    );
  if (view.stage === "card_needed")
    return (
      <CheckoutStatus tone="warning" title="Add a card to go on">
        <p>{view.note ?? "Your plan needs a card on file. Nothing has been charged."}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {view.url ? (
            <Button size="sm" variant="primary" render={<a href={view.url} />}>
              Continue to Stripe
            </Button>
          ) : (
            <Button size="sm" variant="primary" loading={card.waiting} onClick={card.open}>
              Open Stripe&rsquo;s card page
            </Button>
          )}
          <Button size="sm" variant="ghost" loading={over.busy} onClick={() => void over.run(async () => void (await startOver({ companyId, intentId: view.intentId })))}>
            Cancel this
          </Button>
        </div>
        <FormError message={over.error ?? card.problem} />
      </CheckoutStatus>
    );

  if (view.startsHere && !view.withSupport && !view.note && (view.state === "submitting" || (view.state === "checking" && view.stage === "done")))
    return (
      <CheckoutStatus tone="progress" busy title={`Starting your ${view.what} trial…`}>
        Nothing is due today. This updates by itself.
      </CheckoutStatus>
    );

  switch (view.state) {
    case "submitting":
      return (
        <CheckoutStatus tone="progress" busy title="Opening secure checkout…">
          Nothing has been charged.
        </CheckoutStatus>
      );
    case "page_open":
      return (
        <CheckoutStatus tone="warning" title={view.returned ? "We don't see a payment yet" : "Your checkout is open"}>
          <p>{view.returned ? `If you just paid, this updates by itself in a moment. If you haven't, ${view.what} is waiting where you left it.` : `You haven't paid for ${view.what} yet. Nothing changes until you do.`}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {view.url ? (
              <Button size="sm" variant="primary" render={<a href={view.url} />}>
                {view.returned ? "Resume checkout" : continueLabel(view.page)}
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" loading={over.busy} onClick={() => void over.run(async () => void (await startOver({ companyId, intentId: view.intentId })))}>
              Start over
            </Button>
          </div>
          <FormError message={over.error} />
        </CheckoutStatus>
      );
    case "paid_pending":
      return (
        <CheckoutStatus tone="progress" busy title={view.plan ? "Payment received, updating your plan" : "Payment received, updating your balance"}>
          <p>{view.withSupport ? "This is taking longer than it should, so our team is finishing it by hand. Please don't pay again." : view.plan ? "You keep your current access until it's done. There's nothing more to pay." : "There's nothing more to pay."}</p>
          {view.withSupport ? support : null}
        </CheckoutStatus>
      );
    case "checking":
      return (
        <CheckoutStatus tone="warning" busy={!view.withSupport} title={view.planActive ? `${view.what} is active. We're matching the payment to its receipt` : "Checking your payment. Please don't pay again."}>
          <p>{view.note ?? (view.withSupport ? "Our team is checking this payment by hand. You won't be charged twice." : "Billing hasn't confirmed this payment yet. This updates by itself.")}</p>
          {support}
        </CheckoutStatus>
      );
    case "fulfilled":
      return (
        <CheckoutStatus tone="success" title={view.plan ? (view.trialEndsAt ? `Your ${view.what} trial has started` : `You're on ${view.what}`) : `${view.what} added`}>
          {view.plan ? (view.trialEndsAt ? `It's free until ${day(view.trialEndsAt)}. Cancel before then in Plan & Usage and you won't be charged.` : "Billing confirmed the payment and your plan is active.") : "Billing confirmed the payment and it's in your balance."}
        </CheckoutStatus>
      );
    case "refunded":
      return <CheckoutStatus tone="warning" title="Refunded">This purchase was refunded. The refund shows on the invoice in Billing.</CheckoutStatus>;
    default:
      return (
        <CheckoutStatus tone={view.closed ? "warning" : "danger"} title={view.closed ? "This checkout closed" : "That didn't go through"}>
          {view.note ?? "Nothing was charged."}
        </CheckoutStatus>
      );
  }
}
