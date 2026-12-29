"use client";

/**
 * The hold on a customer's card, as they see it (docs/finance/payment-protection.md): what it is and isn't, a card form when
 * one is needed, and stopping it. Shared by the booking page and the private card page, so both say the same. An amount that is
 * held is never drawn like a payment, and nothing is said to have happened because Stripe's form closed: the page waits for what
 * Selestial read from Stripe.
 */
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { useEffect, useRef, useState } from "react";

import { SquareCard, type Buyer, type SquareFormView } from "./square-card";

export type CardFormView = { id: string; kind: "save" | "approve"; status: "open" | "done" | "failed" | "closed"; preparing: boolean; problem: string | null; clientSecret: string | null; publishableKey: string | null; accountId: string | null; saving: boolean; square: SquareFormView | null };
export type CustomerHold = {
  state: string;
  kind: "planned" | "held" | "attention" | "done" | "ended" | "checking";
  title: string;
  body: string;
  method: string | null;
  words: string | null;
  action: "card" | "approve" | null;
  actionLabel: string;
  noAction: string | null;
  canStop: boolean;
  payUrl: string | null;
  askedCents: number;
};
export type HoldLook = { button: string; quiet: string; box: string; muted: string; bad: string };
export type Opened = { ok: true; formId: string } | { ok: false; why: string };

const stripes = new Map<string, Promise<Stripe | null>>();
function stripeFor(publishableKey: string, accountId: string): Promise<Stripe | null> {
  const id = `${publishableKey}:${accountId}`;
  const known = stripes.get(id);
  if (known) return known;
  const loading = loadStripe(publishableKey, { stripeAccount: accountId }).catch(() => null);
  stripes.set(id, loading);
  // A load that failed is forgotten, so trying again really tries.
  void loading.then((stripe) => (stripe ? null : stripes.delete(id)));
  return loading;
}

/** The form a customer came back from when their bank sent them away and returned them. */
export function returnedForm(): string | null {
  if (typeof window === "undefined") return null;
  const search = new URLSearchParams(window.location.search);
  return search.get("redirect_status") ? search.get("card") : null;
}

function Fields({ form, label, look, onReturned }: { form: CardFormView; label: string; look: HoldLook; onReturned: () => Promise<void> }) {
  const stripe = useStripe();
  const elements = useElements();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  if (blocked) return <p role="alert" className={look.bad}>The card form couldn&apos;t load. Nothing was charged. A browser extension or a weak connection can block it. Reload the page to try again.</p>;
  return (
    <form
      className="space-y-3"
      aria-busy={busy || !ready}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!stripe || !elements || busy || !ready) return;
        setBusy(true);
        setError(null);
        // Only this page's own address and which form to look at. Never the private link's secret part of a booking.
        const back = new URL(window.location.pathname, window.location.origin);
        back.searchParams.set("card", form.id);
        const confirmParams = { return_url: back.href };
        const result = await (form.kind === "approve" ? stripe.confirmPayment({ elements, confirmParams, redirect: "if_required" }) : stripe.confirmSetup({ elements, confirmParams, redirect: "if_required" })).catch(() => ({ error: { message: "The connection was lost. Check it here before trying again." } }));
        // Asked either way: an answer lost on the way back may still have been a yes.
        await onReturned();
        if (result.error) setError(result.error.message ?? "The card wasn't accepted. Try another card.");
        setBusy(false);
      }}
    >
      <div className={look.box}>
        {ready ? null : <p role="status" className={look.muted}>Loading the secure card form…</p>}
        <PaymentElement options={{ layout: "tabs", wallets: { applePay: "auto", googlePay: "auto" } }} onReady={() => setReady(true)} onLoadError={() => setBlocked(true)} />
      </div>
      {error || form.problem ? <p role="alert" className={look.bad}>{error ?? form.problem}</p> : null}
      <button type="submit" disabled={!stripe || !elements || !ready || busy} className={look.button}>
        {busy ? "Checking with your bank…" : label}
      </button>
    </form>
  );
}

/** The provider's own card form for one of Selestial's card forms, whichever kind it is, until it is finished. */
export function CardForm({ form, label, look, brand, buyer, onReturned, onSource, onAgain }: { form: CardFormView | null | undefined; label: string; look: HoldLook; brand?: string; buyer?: Buyer; onReturned: () => Promise<void>; /** Square's form gives the page a one-time token for the card. */ onSource: (source: string) => Promise<{ ok: true } | { ok: false; why: string }>; onAgain: () => void }) {
  const [stripe, setStripe] = useState<Stripe | null | undefined>(undefined);
  const key = form?.publishableKey ?? null;
  const account = form?.accountId ?? null;
  useEffect(() => {
    if (!key || !account) return;
    let live = true;
    void stripeFor(key, account).then((loaded) => (live ? setStripe(loaded) : undefined));
    return () => {
      live = false;
    };
  }, [key, account]);
  if (form === undefined || form?.preparing) return <p role="status" className={look.muted}>Preparing the secure card form…</p>;
  if (form?.status === "done") return <p role="status" className={look.muted}>Your card is saved. Finishing up…</p>;
  if (!form || form.status !== "open") {
    return (
      <div className="space-y-2">
        <p role="alert" className={look.bad}>{form?.problem ?? "This card form was closed. Nothing was charged."}</p>
        <button type="button" onClick={onAgain} className={look.quiet}>Open it again</button>
      </div>
    );
  }
  if (form.square) return <SquareCard key={form.id} form={form.square} label={label} look={look} amountCents={0} buyer={buyer} problem={form.problem} working={form.saving} onSource={onSource} />;
  if (stripe === null) return <p role="alert" className={look.bad}>The card form couldn&apos;t load. Nothing was charged. Reload the page to try again.</p>;
  if (!stripe || !form.clientSecret) return <p role="status" className={look.muted}>Loading the secure card form…</p>;
  return (
    <Elements key={form.id} stripe={stripe} options={{ clientSecret: form.clientSecret, appearance: { theme: "stripe", variables: { ...(brand ? { colorPrimary: brand } : {}), borderRadius: "10px" } } }}>
      <Fields form={form} label={label} look={look} onReturned={onReturned} />
    </Elements>
  );
}

const MARK: Record<CustomerHold["kind"], string> = { planned: "Planned hold", held: "Temporary hold, not a payment", attention: "Needs you", done: "Collected", ended: "Ended", checking: "Checking" };

/** Where the hold stands, and what the customer can do about it. */
export function HoldStatus({ hold, look, brand, money, formId, onFormId: setFormId, form, buyer, open, returned, entered, stop }: {
  hold: CustomerHold;
  look: HoldLook;
  brand?: string;
  money: (cents: number) => string;
  /** The form that is open, kept by the page, which reads it with its own link. Starts as `returnedForm`. */
  formId: string | null;
  onFormId: (formId: string | null) => void;
  form: CardFormView | null | undefined;
  open: (clientKey: string) => Promise<Opened>;
  returned: (formId: string) => Promise<void>;
  buyer?: Buyer;
  /** The card typed into Square's form, as its one-time token. */
  entered: (formId: string, source: string) => Promise<{ ok: true } | { ok: false; why: string }>;
  stop: () => Promise<{ ok: true } | { ok: false; why: string }>;
}) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef<string | null>(null);
  // An open form stays until it is finished, whatever the hold says meanwhile.
  const settled = form !== undefined && (form?.status === "done" || (!hold.action && form?.status !== "open"));
  // Back from the bank's own page: Stripe is asked now, once.
  const back = useRef(false);
  useEffect(() => {
    if (back.current || !formId || returnedForm() !== formId) return;
    back.current = true;
    void returned(formId);
  }, [formId, returned]);
  const begin = async () => {
    setBusy(true);
    setError(null);
    // The same key until an answer comes, so a lost one can't open two.
    key.current ??= `hold-${crypto.randomUUID()}`;
    const answer = await open(key.current);
    setBusy(false);
    if (!answer.ok) return setError(answer.why);
    key.current = null;
    setFormId(answer.formId);
  };
  return (
    <section aria-label="Card hold" className="space-y-3">
      <div role="status" aria-live="polite">
        <p className="text-xs font-semibold uppercase tracking-wide">{MARK[hold.kind]}</p>
        <p className="mt-1 font-semibold [overflow-wrap:anywhere]">{hold.title}</p>
        <p className={`mt-1 ${look.muted}`}>{hold.body}</p>
      </div>
      {hold.noAction ? <p className={look.muted}>{hold.noAction}</p> : null}
      {formId && !settled ? (
        <CardForm form={form} look={look} brand={brand} label={form?.kind === "approve" ? "Approve the hold" : "Save this card"} buyer={buyer} onReturned={() => returned(formId)} onSource={(source) => entered(formId, source)} onAgain={() => { setFormId(null); void begin(); }} />
      ) : hold.action ? (
        <button type="button" disabled={busy} onClick={() => void begin()} className={hold.kind === "attention" ? look.button : look.quiet}>
          {busy ? "Opening…" : hold.actionLabel}
        </button>
      ) : null}
      {hold.payUrl ? (
        <a href={hold.payUrl} className={look.quiet}>
          Pay {money(hold.askedCents)} instead
        </a>
      ) : null}
      {hold.words ? (
        <details className={look.muted}>
          <summary className="cursor-pointer">What you agreed to</summary>
          <p className="mt-1 [overflow-wrap:anywhere]">{hold.words}</p>
        </details>
      ) : null}
      {hold.canStop ? (
        asking ? (
          <div className="space-y-2">
            <p className={look.muted}>Take back your permission? Any hold is released and nothing is collected from this card. You still owe the balance, and arrange with the company how to pay it.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} className={look.quiet} onClick={async () => { setBusy(true); setError(null); const answer = await stop(); setBusy(false); if (answer.ok) setAsking(false); else setError(answer.why); }}>
                {busy ? "Stopping…" : "Take it back"}
              </button>
              <button type="button" className={look.quiet} onClick={() => setAsking(false)}>Keep it</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setAsking(true)} className="text-sm underline underline-offset-2">
            Take back my permission
          </button>
        )
      ) : null}
      {error ? <p role="alert" className={look.bad}>{error}</p> : null}
    </section>
  );
}
