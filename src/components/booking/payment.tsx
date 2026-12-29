"use client";

/**
 * Taking the payment on the booking page, through whichever provider the company chose: Stripe's own form for the
 * company's connected account, Square's hosted page, or Square's own card form when the card is also kept for a hold. No card detail ever reaches Selestial.
 *
 * Every wait ends in something the customer can do. An attempt whose result isn't known is asked about again and
 * never replaced: only a failed or closed attempt offers a new one. Whether money arrived is the server's answer
 * (a verified webhook, or the provider asked directly); coming back to this page proves nothing.
 */
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { useQuery } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { blankTab } from "@/lib/app/new-tab";
import { usePaymentConfirmation } from "@/lib/app/payment-confirmation";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { SquareCard } from "@/components/pay/square-card";

import { buyerOf, useBooking } from "./context";
import { Notice } from "./parts";
import { useSlow } from "./summary";
import { moneyExact } from "./theme";

const CARD_LOOK = { button: "bk-btn h-14 w-full text-lg", box: "rounded-lg border border-[color:var(--bk-hairline)] bg-white p-4", muted: "text-sm text-[color:var(--bk-muted-text)]", bad: "text-sm text-red-700" };
const NOT_PAID = "The payment hasn't been received.";

const stripes = new Map<string, Promise<Stripe | null>>();
/** Stripe's script for this company's account, once. A load that failed is forgotten, so trying again really tries. */
function stripeFor(publishableKey: string, accountId: string): Promise<Stripe | null> {
  const id = `${publishableKey}:${accountId}`;
  const known = stripes.get(id);
  if (known) return known;
  const loading = loadStripe(publishableKey, { stripeAccount: accountId }).catch(() => null);
  stripes.set(id, loading);
  void loading.then((stripe) => {
    if (!stripe) stripes.delete(id);
  });
  return loading;
}

/** Stripe draws its form. The company's color and rounder corners are all the page asks for. */
function appearance() {
  const brand = getComputedStyle(document.querySelector(".bk") ?? document.documentElement).getPropertyValue("--bk-brand").trim() || "#6838ef";
  return { theme: "stripe" as const, variables: { colorPrimary: brand, borderRadius: "10px" } };
}

function ContactLine() {
  const { company } = useBooking();
  return <>{company.phone ? `Call ${company.phone}` : company.email ? `Email ${company.email}` : `Contact ${company.name}`}</>;
}

/** Something didn't load. What to do, without ever suggesting a second payment. */
function Stuck({ title, children, onRetry, retry = "Try again" }: { title: string; children: React.ReactNode; onRetry?: () => void; retry?: string }) {
  return (
    <Notice tone="warn" title={title}>
      <p>{children}</p>
      <div className="mt-3 grid gap-2">
        {onRetry ? (
          <button type="button" className="bk-btn h-11 w-full" onClick={onRetry}>
            {retry}
          </button>
        ) : null}
        <button type="button" className="bk-btn-outline h-11 w-full" onClick={() => window.location.reload()}>
          Reload checkout
        </button>
      </div>
      <p className="mt-3 text-xs">
        If you already paid, don&apos;t pay again. <ContactLine /> with any question.
      </p>
    </Notice>
  );
}

function StripeForm({ paymentId, amountCents }: { paymentId: string; amountCents: number }) {
  const stripe = useStripe();
  const elements = useElements();
  const { actions } = useBooking();
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState<"connection" | "setup" | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const slow = useSlow(!loaded && !failed);
  const { busy, problem, checkOnly, submit } = usePaymentConfirmation();
  const working = busy || checking;
  // Stripe answered and refused: reloading or another browser won't help the customer, only the company can fix it.
  if (failed === "setup") return <Stuck title="The card form isn't working right now">Nothing was charged and your booking isn&apos;t confirmed. Stripe refused to open the form, which the company has to fix. <ContactLine /> to finish your booking.</Stuck>;
  if (failed) return <Stuck title="We couldn't load the card form">Nothing was charged. A browser extension or a weak connection can block Stripe&apos;s form.</Stuck>;
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (!loaded || !stripe || !elements || working) return;
        setRefused(null);
        // Another tab, the company or the clock may have changed this booking since the form was drawn.
        if (!checkOnly) {
          setChecking(true);
          const answer = await actions.checkPayment(paymentId);
          setChecking(false);
          if (!answer.ok) return setRefused(answer.why);
        }
        await submit(
          () => {
            // Never the private link: only this page's own address and which payment to look at.
            const back = new URL(window.location.pathname, window.location.origin);
            back.searchParams.set("payment", paymentId);
            return stripe.confirmPayment({ elements, confirmParams: { return_url: back.href }, redirect: "if_required" });
          },
          () => actions.paymentReturned(paymentId),
        );
      }}
      className="space-y-4"
      aria-busy={working || !loaded}
    >
      <div className="rounded-lg border border-[color:var(--bk-hairline)] bg-white p-4">
        {!loaded ? <p role="status" className="text-sm text-[color:var(--bk-muted-text)]">Loading Stripe&apos;s card form…</p> : null}
        <PaymentElement options={{ layout: "tabs" }} onReady={() => setLoaded(true)} onLoadError={({ error }) => setFailed(error.type === "api_connection_error" ? "connection" : "setup")} />
      </div>
      {slow ? <Stuck title="The card form is taking longer than usual">Nothing was charged. Keep waiting, or reload to load it again.</Stuck> : null}
      {checkOnly && !busy && !problem ? <p role="status" className="text-sm">Waiting for the bank&apos;s answer. Checking the status won&apos;t charge you again.</p> : null}
      {problem ? <Notice tone="bad" title={problem} /> : null}
      {refused ? <Notice tone="bad" title={refused} /> : null}
      <button type="submit" disabled={!stripe || !elements || !loaded || working} className="bk-btn h-14 w-full text-lg">
        {checkOnly ? (busy ? "Checking…" : "Check payment status") : working ? "Paying…" : `Pay ${moneyExact(amountCents)}`}
      </button>
    </form>
  );
}

function StripeCheckout({ paymentId, amountCents, clientSecret, publishableKey, accountId }: { paymentId: string; amountCents: number; clientSecret: string; publishableKey: string; accountId: string }) {
  const [tries, setTries] = useState(0);
  const [loaded, setLoaded] = useState<{ tries: number; stripe: Stripe | null } | null>(null);
  useEffect(() => {
    let live = true;
    void stripeFor(publishableKey, accountId).then((stripe) => {
      if (live) setLoaded({ tries, stripe });
    });
    return () => {
      live = false;
    };
  }, [publishableKey, accountId, tries]);
  const waiting = loaded?.tries !== tries;
  const slow = useSlow(waiting);
  if (!waiting && !loaded!.stripe) {
    return (
      <Stuck title="We couldn't load the card form" onRetry={() => setTries((n) => n + 1)}>
        Nothing was charged. A browser extension or a weak connection can block Stripe&apos;s form.
      </Stuck>
    );
  }
  if (slow) return <Stuck title="The card form is taking longer than usual">Nothing was charged. Reload to load it again.</Stuck>;
  if (waiting) return <Preparing words="Loading Stripe's card form…" />;
  return (
    <Elements key={paymentId} stripe={loaded!.stripe} options={{ clientSecret, appearance: appearance() }}>
      <StripeForm key={paymentId} paymentId={paymentId} amountCents={amountCents} />
    </Elements>
  );
}

/** Square's own page takes the card. The customer comes back here, or to the tab they left when it can't be reopened. */
function SquareCheckout({ paymentId, amountCents, checkoutUrl, problem, back }: { paymentId: string; amountCents: number; checkoutUrl: string; problem: string | null; back: boolean }) {
  const { actions, persistent } = useBooking();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  // Back from Square without an answer yet: asked for a short while, then said plainly.
  const [waited, setWaited] = useState(false);
  const checking = back && !problem && !waited;
  useEffect(() => {
    if (!back || problem) return;
    const again = window.setTimeout(() => void actions.paymentReturned(paymentId), 4_000);
    const enough = window.setTimeout(() => setWaited(true), 8_000);
    return () => {
      window.clearTimeout(again);
      window.clearTimeout(enough);
    };
  }, [back, problem, paymentId, actions]);
  const open = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    // This browser forgets the booking when the page closes, so Square opens beside it instead of replacing it.
    const beside = persistent ? null : blankTab();
    const answer = await actions.checkPayment(paymentId);
    if (!answer.ok) {
      beside?.close();
      setBusy(false);
      return setError(answer.why);
    }
    // Ready again before leaving: the browser's Back button can bring this very page back.
    setBusy(false);
    if (persistent) return window.location.assign(checkoutUrl);
    setOpened(true);
    // Never in this tab: it is the only place the booking still is.
    if (beside?.opened) beside.go(checkoutUrl);
    else setError("Your browser blocked the new tab. Allow pop-ups for this page, then press the button again.");
  };
  if (checking) {
    return (
      <Notice tone="info" title="Checking with Square">
        <p>We&apos;re asking Square whether your payment completed. This page updates on its own. Please don&apos;t pay again.</p>
      </Notice>
    );
  }
  return (
    <div className="space-y-3">
      {problem ? (
        <Notice tone="bad" title="Square declined the payment">{problem}</Notice>
      ) : back ? (
        <Notice tone="warn" title="Square hasn't received a payment">Nothing was charged and your booking isn&apos;t confirmed yet. If you did pay, wait a moment: this page updates when Square confirms it.</Notice>
      ) : null}
      {opened && !error ? <Notice tone="info" title="Square is open in another tab">Keep this page open. It updates here once you&apos;ve paid.</Notice> : null}
      {error ? <Notice tone="bad" title={error} /> : null}
      <button type="button" disabled={busy} onClick={() => void open()} className="bk-btn h-14 w-full text-lg">
        {busy ? "Opening Square…" : problem ? "Try another card on Square" : `Continue to Square to pay ${moneyExact(amountCents)}`}
      </button>
      <p className="text-center text-xs text-[color:var(--bk-muted-text)]">
        {persistent ? "You'll pay on Square's secure page, then come back here to finish." : "Square opens in a new tab. Keep this page open to finish your booking."}
      </p>
    </div>
  );
}

function Preparing({ words }: { words: string }) {
  return (
    <div className="space-y-3 py-2" aria-busy="true">
      <div className="h-12 animate-pulse rounded-lg bg-[var(--bk-muted)] motion-reduce:animate-none" />
      <div className="h-12 animate-pulse rounded-lg bg-[var(--bk-muted)] motion-reduce:animate-none" />
      <p role="status" className="text-center text-sm text-[color:var(--bk-muted-text)]">{words}</p>
    </div>
  );
}

/** Stripe's own form in a test booking, exactly as customers get it. It is only shown: nothing typed in it is ever submitted. */
function TestStripeForm({ publishableKey, accountId, amountCents }: { publishableKey: string; accountId: string; amountCents: number }) {
  const [stripe, setStripe] = useState<Stripe | null | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  const [refused, setRefused] = useState<{ code: string } | null>(null);
  useEffect(() => {
    let live = true;
    void stripeFor(publishableKey, accountId).then((found) => {
      if (live) setStripe(found);
    });
    return () => {
      live = false;
    };
  }, [publishableKey, accountId]);
  if (stripe === null || refused) {
    return (
      <Notice tone="bad" title="Stripe's form didn't load">
        {refused && refused.code !== "api_connection_error" ? `Stripe refused to open it for your account (${refused.code}). Check Stripe in Revenue. Customers would be asked to contact you.` : "A browser extension or a weak connection can block it. Reload to try again."}
      </Notice>
    );
  }
  if (stripe === undefined) return <Preparing words="Loading Stripe's card form…" />;
  return (
    <Elements key={amountCents} stripe={stripe} options={{ mode: "payment", amount: amountCents, currency: "usd", appearance: appearance() }}>
      <div className="rounded-lg border border-[color:var(--bk-hairline)] bg-white p-4">
        {!loaded ? <p role="status" className="text-sm text-[color:var(--bk-muted-text)]">Loading Stripe&apos;s card form…</p> : null}
        <PaymentElement options={{ layout: "tabs" }} onReady={() => setLoaded(true)} onLoadError={({ error }) => setRefused({ code: error.code ?? error.type })} />
      </div>
    </Elements>
  );
}

function TestPayment({ ready }: { ready: boolean }) {
  const { view, actions, company } = useBooking();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const provider = view!.payment.provider === "square" ? "Square" : "Stripe";
  const due = view!.quote?.dueNowCents ?? 0;
  const form = view!.payment.testForm;
  return (
    <div className="space-y-3">
      <Notice tone="warn" title="Test booking: nothing is charged">
        {form ? "This is the Stripe form your customers get. It isn't connected to a payment here, so you don't need to enter a card." : `Customers pay here on ${provider}.`} No invoice is made and no message is sent.
      </Notice>
      {!view!.payment.canPayByCard ? <Notice tone="bad" title={`${company.name} can't take online payments right now`}>Customers can&apos;t finish booking until {provider} is ready in Revenue.</Notice> : null}
      {form && !view!.payment.belowMinimum && due > 0 ? <TestStripeForm publishableKey={form.publishableKey} accountId={form.accountId} amountCents={due} /> : null}
      <button
        type="button"
        disabled={!ready || busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const result = await actions.simulatePayment();
          setBusy(false);
          if (!result.ok) setError(result.why);
        }}
        className="bk-btn h-14 w-full text-lg"
      >
        {busy ? "Working…" : `Simulate paying ${moneyExact(due)}`}
      </button>
      {error ? <Notice tone="bad" title={error} /> : null}
    </div>
  );
}

const OPEN = new Set(["started", "processing", "succeeded", "failed"]);

export function Payment() {
  const { token, view, actions, company } = useBooking();
  const params = typeof window === "undefined" ? null : new URLSearchParams(window.location.search);
  const squareBack = params?.get("square") ?? null;
  const stripeBack = params?.get("redirect_status") ? params.get("payment") : null;
  const [asked, setAsked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const begun = useRef<string | null>(null);
  const [tried, setTried] = useState<string | null>(null);
  const state = view?.payment.state ?? "not_required";
  // The attempt is the booking's own, so a second tab shows the same one instead of starting another.
  const current = view?.payment.paymentId && OPEN.has(state) ? view.payment.paymentId : null;
  const paymentId = current ?? (state === "pending" ? asked : null);
  const attempt = useQuery(api.bookingSessions.paymentAttempt, token && paymentId && !view?.test ? { token, paymentId: paymentId as Id<"payments"> } : "skip");
  const over = attempt?.status === "failed" || attempt?.status === "canceled";
  const waiting = Boolean(paymentId && !over && (attempt === undefined || attempt?.preparing || attempt?.status === "checking"));
  const slow = useSlow(waiting);

  // Back from the provider: ask it now rather than wait for its notice. Never taken as proof.
  useEffect(() => {
    if (paymentId && (squareBack === paymentId || stripeBack === paymentId)) void actions.paymentReturned(paymentId);
  }, [paymentId, squareBack, stripeBack, actions]);
  // The provider was asked for a checkout and none came: ask again once, under the same request, before saying so.
  useEffect(() => {
    if (!waiting || !paymentId) return;
    const timer = window.setTimeout(() => void actions.paymentReturned(paymentId), 11_000);
    return () => window.clearTimeout(timer);
  }, [waiting, paymentId, actions]);

  const others = (view?.blockers ?? []).filter((blocker) => blocker !== NOT_PAID);
  const ready = view != null && others.length === 0;
  const start = useCallback(async (key: string | null) => {
    setBusy(true);
    setError(null);
    const result = await actions.startPayment();
    setBusy(false);
    setTried(key);
    if (!result.ok) setError(result.why);
    else if (result.paymentId) setAsked(result.paymentId);
  }, [actions]);
  const changed = Boolean(attempt && !over && !waiting && attempt.amountCents !== view?.quote?.dueNowCents);
  // Closed because the booking changed, not because a card failed.
  const closed = attempt?.status === "canceled" ? paymentId : null;
  // The payment form is there when they arrive: nothing to press to load it. Asked for once for each price they
  // accepted and each checkout a change closed, so a refusal or a declined card is theirs to try again.
  const wanted = ready && !view.test && state !== "succeeded" && state !== "processing" && view.payment.canPayByCard && !view.payment.belowMinimum && (!paymentId || changed || closed) ? `${view.quote?.inputHash}:${view.quote?.dueNowCents}:${closed ?? ""}` : null;
  useEffect(() => {
    if (!wanted || begun.current === wanted) return;
    begun.current = wanted;
    void start(wanted);
  }, [wanted, start]);

  if (!view) return null;
  if (view.test) return <TestPayment ready={ready} />;
  if (state === "succeeded" || attempt?.status === "succeeded") return <Notice tone="good" title="Payment received">Finishing your booking…</Notice>;
  if (state === "processing" || attempt?.status === "processing") return <Notice tone="info" title="Payment processing">Your bank is confirming the payment. This page updates when it clears. Please don&apos;t pay again.</Notice>;
  const provider = view.payment.provider === "square" ? "Square" : "Stripe";
  if (!view.payment.canPayByCard) {
    return (
      <Notice tone="warn" title={`${company.name} can't take online payments right now`}>
        <p>Nothing was charged and your booking isn&apos;t confirmed. <ContactLine /> to finish it. Your answers are saved here.</p>
      </Notice>
    );
  }
  if (view.payment.belowMinimum) {
    return (
      <Notice tone="warn" title={`${moneyExact(view.quote?.dueNowCents ?? 0)} is too small to pay online`}>
        <p>Nothing was charged. <ContactLine /> to finish your booking.</p>
      </Notice>
    );
  }
  if (!paymentId || over || changed) {
    // On its way by itself: drawn as loading from the first moment, so no button flashes past.
    if (busy || (wanted && tried !== wanted)) return <Preparing words={provider === "Square" ? "Preparing Square checkout…" : "Loading Stripe's card form…"} />;
    return (
      <div className="space-y-3">
        {attempt?.status === "failed" ? (
          <Notice tone="bad" title="That payment didn't go through">{attempt.problem ?? "Nothing was charged. You can try again."}</Notice>
        ) : attempt?.status === "canceled" ? (
          <Notice tone="info" title="That checkout was closed">Nothing was charged. Start again to pay {moneyExact(view.quote?.dueNowCents ?? 0)}.</Notice>
        ) : changed ? (
          <Notice tone="warn" title="The amount due today changed">The earlier checkout can&apos;t be used any more. Nothing was charged.</Notice>
        ) : null}
        {!ready ? <Notice tone="info" title="Before you can pay">{others.join(" ")}</Notice> : null}
        {error ? <Notice tone="bad" title={error} /> : null}
        <button type="button" disabled={!ready || busy} onClick={() => void start(wanted)} className="bk-btn h-14 w-full text-lg">
          {busy ? "Preparing…" : `Pay ${moneyExact(view.quote?.dueNowCents ?? 0)} with ${provider}`}
        </button>
      </div>
    );
  }
  if (attempt === null) return <Stuck title="We couldn't find this checkout">Reload to see where your payment stands.</Stuck>;
  if (waiting) {
    return slow ? (
      <Stuck title={`${provider} is taking longer than usual`} onRetry={() => void actions.paymentReturned(paymentId)} retry="Check again">
        Nothing has been charged. We&apos;re still asking {provider} for your checkout, and this page updates when it&apos;s ready.
      </Stuck>
    ) : (
      <Preparing words={`Preparing ${provider} checkout…`} />
    );
  }
  if (attempt?.squareForm) {
    // Their card is also kept for the hold they ticked, so it is typed here instead of on Square's page.
    return <SquareCard key={paymentId} form={attempt.squareForm} label={`Pay ${moneyExact(attempt.amountCents)}`} look={CARD_LOOK} amountCents={attempt.amountCents} buyer={buyerOf(view)} problem={attempt.problem} working={false} onSource={(source) => actions.paySquareCard(paymentId, source)} />;
  }
  if (attempt?.checkoutUrl) return <SquareCheckout key={paymentId} paymentId={paymentId} amountCents={attempt.amountCents} checkoutUrl={attempt.checkoutUrl} problem={attempt.problem} back={squareBack === paymentId} />;
  if (attempt?.clientSecret && attempt.publishableKey && attempt.accountId) return <StripeCheckout key={paymentId} paymentId={paymentId} amountCents={attempt.amountCents} clientSecret={attempt.clientSecret} publishableKey={attempt.publishableKey} accountId={attempt.accountId} />;
  return <Stuck title="We couldn't load your secure checkout">Nothing was charged. Reload to load it again.</Stuck>;
}
