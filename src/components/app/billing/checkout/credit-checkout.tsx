"use client";

/**
 * Buy AI credits, in place: a dialog on desktop and a full-height sheet on a phone. The Owner sees the exact total
 * billing will charge, the payment method it will be charged to, and what the balance will be, then pays once.
 *
 * Every state after "Pay" comes from evidence the server holds (convex/lib/billing/checkout.ts): "credits added" only
 * once Autumn's invoice is matched to this purchase and the credits are in the balance; until then it says it is
 * checking. Closing it never cancels or hides a purchase in progress: it stays under Open purchases in Billing.
 */
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useHostedCardPage } from "@/components/app/billing/hosted-card";
import { PayInvoice } from "@/components/app/billing/pay-invoice";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ShieldCheck, XIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { DialogBackdrop, DialogPortal, DialogViewport } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuietly } from "@/lib/app/report-failure";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { continueLabel, HostedProgress, NextStepNote, purchaseWords, useGoOnce } from "./hosted";
import { credits, day, methodName, ORIGIN_LABEL, price } from "./format";
import { CheckoutStatus, DEFAULT_CARD_USES, ManageBillingLink, OrderSummary, PaymentMethodRow, PaymentTerms, type SummaryRow } from "./parts";
import { CheckoutSessionForm } from "./session-form";

type Intent = NonNullable<ReturnType<typeof useQuery<typeof api.billing.intent>>>;
type Checkout = Intent["checkout"];

/** States in which money may be moving: closing then keeps the purchase listed, it is never dismissed. */
const MOVING = new Set<Checkout["state"]>(["submitting", "pay_form", "page_open", "bank_action", "checking", "paid_pending"]);

/**
 * The dialog for one credit purchase. Picking another pack before paying replaces the purchase being reviewed with a
 * new one (`onIntentChange`), which is never sent until the Owner pays.
 */
export function CreditCheckout({ intentId, onClose, onIntentChange }: { intentId: Id<"billingIntents">; onClose: () => void; onIntentChange?: (id: Id<"billingIntents">) => void }) {
  const { companyId } = useCompany();
  // Without `onIntentChange` the dialog follows its own pack changes.
  const [ownId, setOwnId] = useState(intentId);
  const id = onIntentChange ? intentId : ownId;
  const intent = useQuery(api.billing.intent, { companyId, intentId: id });
  const dismiss = useMutation(api.billing.dismissIntent);
  const quietly = useQuietly();
  const switchTo = (next: Id<"billingIntents">) => (onIntentChange ? onIntentChange(next) : setOwnId(next));
  const close = () => {
    // A purchase that may be charging is never put away: it stays in Open purchases and reopens on Billing.
    // eslint-disable-next-line selestial/no-silent-failure -- closing worked; one not put away is still listed in Open purchases, with Start over
    if (intent && !MOVING.has(intent.checkout.state)) quietly(dismiss({ companyId, intentId: id }), "billing.checkout.dismiss");
    onClose();
  };
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => (open ? undefined : close())}>
      <DialogPortal>
        <DialogBackdrop />
        <DialogViewport className="max-sm:grid-rows-[1fr] max-sm:p-0">
          <DialogPrimitive.Popup
            data-slot="dialog-popup"
            data-testid="credit-checkout"
            className={cn(
              "relative row-start-2 flex max-h-full min-h-0 w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card text-strong shadow-[0_32px_80px_-24px_var(--shadow-deep)] outline-none transition-[scale,opacity] duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none sm:max-w-[32rem]",
              // A phone: the whole screen, clear of the notch and the home indicator.
              "max-sm:row-start-1 max-sm:h-dvh max-sm:max-h-dvh max-sm:rounded-none max-sm:border-0 max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[env(safe-area-inset-bottom)]",
            )}
          >
            <header className="flex items-start justify-between gap-3 border-b border-border px-5 pt-5 pb-4 sm:px-6">
              <div className="min-w-0">
                <DialogPrimitive.Title className="font-heading text-xl leading-tight text-strong">Buy AI credits</DialogPrimitive.Title>
                <DialogPrimitive.Description className="mt-1 text-sm text-muted-foreground">
                  {intent ? `${intent.checkout.companyName} · One-time purchase` : "One-time purchase"}
                </DialogPrimitive.Description>
              </div>
              <DialogPrimitive.Close aria-label="Close" render={<Button size="icon" variant="ghost" className="-mt-1 -mr-2 shrink-0" />}>
                <XIcon />
              </DialogPrimitive.Close>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
              {intent === undefined ? <Skeleton className="h-72 rounded-xl" aria-label="Getting your total" /> : intent === null ? <p className="text-sm text-strong">This purchase wasn&apos;t found. Close this and start again.</p> : <Body key={intent.id} intent={intent} onSwitch={switchTo} onDone={close} />}
            </div>
          </DialogPrimitive.Popup>
        </DialogViewport>
      </DialogPortal>
    </DialogPrimitive.Root>
  );
}

function Body({ intent, onSwitch, onDone }: { intent: Intent; onSwitch: (id: Id<"billingIntents">) => void; onDone: () => void }) {
  const { companyId } = useCompany();
  const checkout = intent.checkout;
  const state = checkout.state;
  const preview = intent.preview;
  const confirm = useMutation(api.billing.confirmIntent);
  const switchTopUp = useMutation(api.billing.switchTopUp);
  const note = useMutation(api.billing.noteCheckout);
  const quietly = useQuietly();
  const hostedCard = useHostedCardPage(companyId);
  // No card on file and Stripe's embedded form is available: the card is entered in Stripe's form for Autumn's own
  // Checkout Session, unless the Owner chooses to save a card first. A saved card is always charged as it is.
  const [saveFirst, setSaveFirst] = useState(false);
  // Paid on the provider's own page: no card is entered or charged here.
  const hosted = checkout.hosted;
  const [asked, setAsked] = useState(false);
  useGoOnce(state === "page_open" ? intent.url : null, asked);
  const inForm = !hosted && checkout.formAvailable && checkout.methodKey === "none" && !saveFirst;
  const pay = useRun();
  const pick = useRun();
  const quantity = intent.quantity ?? 0;
  const origin = checkout.origin ? ORIGIN_LABEL[checkout.origin] : null;
  // The checkout's own funnel steps, once per purchase (the server keeps them apart for sandbox and live, without amounts).
  const noted = useRef<Set<string>>(new Set());
  const methodNeeded = state === "ready" && !hosted && checkout.methodKey === "none";
  useEffect(() => {
    const steps: ("opened" | "method_needed")[] = methodNeeded ? ["opened", "method_needed"] : ["opened"];
    for (const name of steps) {
      if (noted.current.has(name)) continue;
      noted.current.add(name);
      quietly(note({ companyId, intentId: intent.id, step: name }), "billing.checkout.note");
    }
  }, [methodNeeded, companyId, intent.id, note, quietly]);

  // A payment whose outcome isn't known yet is "checking", never "failed" (checkoutState), so a failed one can be retried.
  const editable = state === "preparing" || state === "ready" || state === "failed";
  const choose = (amount: number) => void pick.run(async () => onSwitch(await switchTopUp({ companyId, intentId: intent.id, credits: amount })));
  const refresh = () => choose(quantity);

  if (state === "fulfilled") return <Receipt intent={intent} origin={origin} onDone={onDone} />;

  const available = checkout.credits?.available ?? null;
  const pack = checkout.packs.find((row) => row.credits === quantity);
  const rows: SummaryRow[] = [
    { label: "Available now", value: available === null ? "Updating…" : `${credits(available)} credits` },
    { label: "Selected pack", value: `${credits(quantity)} credits`, hint: pack?.bonusPercent ? `Includes the ${pack.bonusPercent}% pack bonus` : undefined, tone: "strong" },
    { label: "Estimated available after purchase", value: available === null ? "—" : `${credits(available + quantity)} credits`, hint: "Work running now can use some before the purchase lands." },
  ];
  if (preview) {
    const subtotal = preview.subtotalCents ?? preview.lines.reduce((sum, line) => sum + line.cents, 0);
    rows.push({ label: "Subtotal", value: price(subtotal, preview.currency) });
    rows.push(preview.taxCents !== undefined ? { label: "Tax", value: price(preview.taxCents, preview.currency) } : { label: "Tax", value: "Not calculated", hint: hosted ? "If tax applies, the payment page works it out from your billing address and shows the final total before you pay." : "Billing didn’t return a tax amount. If tax applies, the invoice shows it." });
    rows.push({ label: `Total due today (${preview.currency.toUpperCase()})`, value: price(preview.dueNowCents, preview.currency), tone: "total" });
  }

  return (
    <div className="grid gap-4">
      {checkout.packs.length > 1 && editable ? (
        <fieldset disabled={pick.busy || pay.busy} className="grid gap-2">
          <legend className="mb-2 text-sm font-medium text-strong">Choose a pack</legend>
          <div role="group" aria-label="Credit pack" className="grid grid-cols-2 gap-2">
            {checkout.packs.map((row) => {
              const selected = row.credits === quantity;
              return (
                <button
                  key={row.credits}
                  type="button"
                  // Toggle buttons, not radios: each choice asks billing for a new total, so arrow keys must not move it.
                  aria-pressed={selected}
                  onClick={() => (selected ? undefined : choose(row.credits))}
                  className={cn(
                    "rounded-xl border px-3 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none disabled:opacity-60",
                    selected ? "border-brand-500 bg-brand-500/[0.06] ring-1 ring-brand-500" : "border-border hover:border-brand-500/50",
                  )}
                >
                  <span className="block font-medium tabular-nums text-strong">{credits(row.credits)} credits</span>
                  <span className="block tabular-nums text-muted-foreground">{price(row.priceCents)}</span>
                </button>
              );
            })}
          </div>
        </fieldset>
      ) : null}

      {intent.problem && state === "ready" ? <CheckoutStatus tone="warning" title="Check the new total">{intent.problem}</CheckoutStatus> : null}
      {state === "preparing" ? <CheckoutStatus tone="progress" busy title="Getting your total…" /> : null}

      {state === "preparing" && !preview ? <Skeleton className="h-48 rounded-xl" aria-hidden /> : <OrderSummary rows={rows} />}

      {state === "ready" || state === "card_needed" ? (
        <>
          {hosted ? null : inForm ? (
            <section aria-labelledby="pay-in-form" className="grid gap-1 rounded-xl border border-border p-4 text-sm">
              <h3 id="pay-in-form" className="font-medium text-strong">
                Payment method
              </h3>
              <p className="text-muted-foreground">No card is saved yet. You&rsquo;ll enter one in Stripe&rsquo;s secure payment form next; it is saved as your default for {DEFAULT_CARD_USES}.</p>
              <Button size="sm" variant="link" className="justify-self-start px-0" onClick={() => setSaveFirst(true)}>
                Save a card first instead
              </Button>
            </section>
          ) : (
            <PaymentMethodRow companyId={companyId} method={intent.card} onFallback={hostedCard.open} disabled={pay.busy} />
          )}
          {hostedCard.waiting ? <p role="status" className="text-sm text-muted-foreground">Opening Stripe&rsquo;s secure card page…</p> : null}
          {hostedCard.problem ? <p role="alert" className="text-sm text-destructive-foreground">{hostedCard.problem}</p> : null}
          <PaymentTerms plan={false} />
          <div className="grid gap-2">
            <Button
              size="lg"
              variant="primary"
              className="w-full"
              loading={pay.busy}
              disabled={!preview || (!hosted && checkout.methodKey === "none" && !inForm) || pick.busy}
              onClick={() =>
                void pay.run(async () => {
                  if (!preview) return;
                  // What the Owner sees is what they agree to: a total or method that changed since is refused, nothing charged.
                  if (hosted) {
                    setAsked(true);
                    await confirm({ companyId, intentId: intent.id, expectedTotalCents: preview.dueNowCents });
                    return;
                  }
                  await confirm({ companyId, intentId: intent.id, expectedTotalCents: preview.dueNowCents, expectedMethod: checkout.methodKey, ...(inForm ? { payInForm: true } : {}) });
                })
              }
            >
              {hosted ? continueLabel(hosted.page) : inForm ? "Continue to payment" : preview ? `Pay ${price(preview.dueNowCents, preview.currency)}` : "Pay"}
            </Button>
            {!hosted && checkout.methodKey === "none" && !inForm ? <p className="text-center text-xs text-muted-foreground">Add a card above to pay.</p> : null}
            {hosted ? <NextStepNote page={hosted.page} cardFirst={false} purchase="pack" /> : <p className="text-center text-xs text-muted-foreground">One-time purchase. Your plan stays the same.</p>}
            <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck aria-hidden className="size-3.5" />
              Payments securely processed by Stripe
            </p>
          </div>
          {pay.error ? (
            <div className="grid gap-2">
              <FormError message={pay.error} />
              <Button size="sm" variant="outline" onClick={refresh} loading={pick.busy}>
                Get a fresh total
              </Button>
            </div>
          ) : null}
        </>
      ) : null}

      {hosted && state !== "ready" && state !== "preparing" ? (
        <HostedProgress view={{ intentId: intent.id, what: purchaseWords({ kind: intent.kind, quantity, planName: null }), plan: false, state, stage: intent.stage, url: intent.url, page: hosted.page, closed: hosted.closed, reference: checkout.reference, planActive: false, withSupport: checkout.withSupport, authenticating: false, note: intent.problem }} />
      ) : null}
      {!hosted && state === "submitting" ? (
        <CheckoutStatus tone="progress" busy title="Processing payment…">
          You can close this. The purchase stays under Open purchases in Billing until billing confirms it.
        </CheckoutStatus>
      ) : null}
      {state === "pay_form" && intent.form ? (
        <section aria-labelledby="stripe-form" className="grid gap-3">
          <h3 id="stripe-form" className="text-sm font-medium text-strong">
            Pay with a card
          </h3>
          <CheckoutSessionForm intentId={intent.id} clientSecret={intent.form.clientSecret} publishableKey={intent.form.publishableKey} payLabel={preview ? `Pay ${price(preview.dueNowCents, preview.currency)}` : "Pay"} />
          <p className="text-xs text-muted-foreground">You can close this and finish later from Open purchases in Billing. Nothing is charged until you pay here.</p>
        </section>
      ) : state === "pay_form" ? (
        <CheckoutStatus tone="progress" busy title="Opening Stripe’s secure payment form…" />
      ) : null}
      {!hosted && state === "bank_action" ? (
        <CheckoutStatus tone="warning" title="Your bank needs confirmation">
          <p>{intent.problem ?? "Approve the payment with your bank to finish. You won’t be charged twice."}</p>
          <div className="mt-2">
            {intent.payInvoiceId ? (
              <PayInvoice invoiceId={intent.payInvoiceId} label={preview ? `Confirm ${price(preview.dueNowCents, preview.currency)}` : "Confirm payment"} />
            ) : intent.url ? (
              <Button size="sm" variant="primary" render={<a href={intent.url} />}>
                Continue to confirm with your bank
              </Button>
            ) : null}
          </div>
        </CheckoutStatus>
      ) : null}
      {!hosted && state === "checking" ? (
        <CheckoutStatus tone="warning" busy title="Checking your payment. Please don’t buy again.">
          <p>{checkout.reconciling ? "Two purchases could match one payment, so support is matching it by hand. You won’t be charged twice." : (intent.problem ?? "Billing hasn’t confirmed this payment yet. This updates by itself.")}</p>
          <p className="mt-1">
            Support reference <span className="font-mono text-strong">{checkout.reference}</span>
          </p>
        </CheckoutStatus>
      ) : null}
      {!hosted && state === "paid_pending" ? <CheckoutStatus tone="progress" busy title="Payment received. Updating your credits…">{credits(quantity)} credits are being added to your balance.</CheckoutStatus> : null}
      {state === "failed" ? (
        <>
          {hosted ? null : (
            <CheckoutStatus tone="danger" title="Payment didn’t go through">
              {intent.problem ?? "Nothing was charged."}
            </CheckoutStatus>
          )}
          <Button size="sm" variant="outline" onClick={refresh} loading={pick.busy}>
            {hosted?.closed ? "Review again" : "Try again"}
          </Button>
        </>
      ) : null}
      {!hosted && state === "refunded" ? <CheckoutStatus tone="warning" title="Refunded">This purchase was refunded. The refund shows on the invoice in Billing.</CheckoutStatus> : null}
      {MOVING.has(state) ? (
        <Button size="sm" variant="ghost" onClick={onDone}>
          {origin ? `Return to ${origin}` : "Close"}
        </Button>
      ) : null}
      <FormError message={pick.error} />
      {state !== "preparing" ? <ManageBillingLink companyId={companyId} /> : null}
    </div>
  );
}

/** Credits are in the balance and the invoice is this purchase's: what was bought, what it cost, and where the invoice is. */
function Receipt({ intent, origin, onDone }: { intent: Intent; origin: string | null; onDone: () => void }) {
  const checkout = intent.checkout;
  const invoice = checkout.invoice;
  const quantity = intent.quantity ?? 0;
  const rows: SummaryRow[] = [{ label: "Credits added", value: credits(quantity), tone: "strong" }];
  if (checkout.credits) rows.push({ label: "Available now", value: `${credits(checkout.credits.available)} credits`, hint: `Updated ${new Date(checkout.credits.syncedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` });
  if (invoice) rows.push({ label: "Amount paid", value: price(invoice.cents, invoice.currency) });
  if (checkout.paidWith) rows.push({ label: "Payment method", value: methodName(checkout.paidWith) });
  if (checkout.paidAt) rows.push({ label: "Date", value: day(checkout.paidAt) });
  rows.push({ label: "Purchase reference", value: checkout.reference });
  const invoiceHref = invoice?.stripeId ? `/app/settings/billing?tab=billing&invoice=${encodeURIComponent(invoice.stripeId)}` : null;
  const auto = checkout.autoReload;
  return (
    <div className="grid gap-4">
      <CheckoutStatus tone="success" title={`${credits(quantity)} credits added`}>
        Billing confirmed the payment and the credits are in your balance.
      </CheckoutStatus>
      <OrderSummary label="Receipt" rows={rows} />
      <p className="text-xs text-muted-foreground">
        {auto?.enabled && auto.credits && auto.belowCredits
          ? `Automatic reload is on: ${credits(auto.credits)} credits when the balance falls below ${credits(auto.belowCredits)}.`
          : "Automatic reload is off. Buying credits never turns it on; you can set it up under Usage."}
      </p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {invoiceHref ? (
          <Button size="sm" variant="outline" render={<Link href={invoiceHref} onClick={onDone} />}>
            View paid invoice
          </Button>
        ) : invoice?.url ? (
          <Button size="sm" variant="outline" render={<a href={invoice.url} target="_blank" rel="noreferrer" />}>
            View paid invoice
          </Button>
        ) : null}
        <Button size="sm" variant="primary" onClick={onDone}>
          {origin ? `Return to ${origin}` : "Done"}
        </Button>
      </div>
    </div>
  );
}
