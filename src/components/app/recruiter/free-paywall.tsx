"use client";

/**
 * The Recruiter Free paywall, in the paywall art ("The art of hiring before you're short."), with the checkout laid out
 * the way Selestial's checkouts are: three short lines of what Recruiter does, the order summary ($0.00 due today), the
 * payment method, one line about the $1 authorization, and one button.
 *
 * The plan is Recruiter Free ($0 a month). Recruiter's paid plan ($49 a month) is only ever an upgrade the Owner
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
 * The summary, payment method and status follow the shared checkout parts of the in-place credit checkout
 * (billing/checkout/parts.tsx in that change). Once it is merged these can be built from those parts.
 */
import { useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { CardForm } from "@/components/app/billing/card-form";
import { CardCheckApproval } from "@/components/app/billing/card-check-approval";
import { PaywallArt } from "@/components/app/billing/paywall-art";
import { FormError, useRun } from "@/components/app/form";
import { AlertTriangle, CheckCircle2, Loader, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { trackDemo } from "@/lib/demo/analytics";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export const AUTHORIZATION_LINE = "No charge today. We place a temporary $1 authorization to verify your card and request its release right away.";

/** What a card saved here is used for afterwards, said before anyone saves one (convex/billingCardUpdate.ts makes it the default). */
export const DEFAULT_CARD_USES = "renewals, messaging funds, texting fees, automatic reloads and future purchases";

/** Three short lines of what Recruiter Free does. */
export const value = (credits: number) => ["Screens every applicant and books the interviews", "Prepares your application form and the agreement or offer letter for each role", `${credits.toLocaleString("en-US")} Selestial Credits a month for its AI work`];

/** The card on file as recruiterOffer.state reports it to the Owner: brand, last four and expiry, nothing else. */
export type CardOnFile = { status: "valid" | "expired" | "none" | "unknown"; details: { brand: string; last4: string; expMonth: number; expYear: number } | null } | null;

const dollars = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 }).format(cents / 100);

const BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay" };
/** "Visa •••• 4242" */
export const cardName = (card: { brand: string; last4: string }) => `${BRANDS[card.brand] ?? card.brand.charAt(0).toUpperCase() + card.brand.slice(1)} •••• ${card.last4}`;
const expiry = (card: { expMonth: number; expYear: number }) => `${String(card.expMonth).padStart(2, "0")}/${String(card.expYear % 100).padStart(2, "0")}`;

export function FreeStartPaywall({ companyId, monthlyCents, freeCredits, card = null, resumeIntentId = null }: { companyId: Id<"companies">; monthlyCents: number; freeCredits: number; card?: CardOnFile; resumeIntentId?: Id<"billingIntents"> | null }) {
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
      <PaywallArt subject="recruiter" eyebrow="Recruiter Free" title={`Free, then ${dollars(monthlyCents).replace(".00", "")}/month only if you upgrade`} headingId="free-paywall-title">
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
            { label: "Recruiter upgrade", hint: "Only if you choose it later", value: `${dollars(monthlyCents)}/month` },
            { label: "Total due today (USD)", value: "$0.00", total: true },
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
                <div role="group" aria-label="Change the default payment method" className="grid gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3.5 py-3 text-sm">
                  <p className="text-strong">
                    Billing charges your default payment method. A card you add here becomes the default for {DEFAULT_CARD_USES}, in place of {cardName(onFile)}.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="primary" onClick={() => setMethod("form")}>
                      Make a new card my default
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setMethod("on_file")}>
                      Keep {cardName(onFile)}
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  {card?.status === "expired" && card.details ? `${cardName(card.details)} expired ${expiry(card.details)}. ` : ""}
                  The card you save becomes the payment method for {DEFAULT_CARD_USES}.
                </p>
                <CardForm key={attempt} bare companyId={companyId} title="Card for Recruiter Free" submitLabel="Verify card and start free" note={AUTHORIZATION_LINE} onClose={() => undefined} onSaved={begin} onFallback={beginHosted} />
                {onFile && attempt === 0 ? (
                  <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setMethod("on_file")}>
                    Keep {cardName(onFile)}
                  </Button>
                ) : null}
              </>
            )
          ) : stage === "checking_card" && intent?.cardCheck?.status === "authenticating" ? (
            <CardCheckApproval intentId={intentId} />
          ) : stopped ? (
            <Status tone="danger" title={notFree ? "Nothing was started" : "Your card couldn’t be verified"}>
              <p>{notFree ? "Billing priced this above $0, so nothing was started and nothing was charged. Please contact support@selestial.io." : (intent?.problem ?? "Nothing was charged.")}</p>
              {notFree ? null : (
                <Button size="sm" variant="outline" className="mt-2" onClick={retry}>
                  Try another card
                </Button>
              )}
            </Status>
          ) : stage === "done" ? (
            <Status tone="success" title="Your card is verified">
              Recruiter Free is starting.
            </Status>
          ) : working ? (
            <Status tone="progress" title={hosted && stage === "card_needed" ? "Opening Stripe’s secure card page…" : "Verifying your card…"} busy>
              No charge today. The $1 authorization is released right away.
            </Status>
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

/** Label and amount rows, figures lined up, the total set apart. */
function OrderSummary({ rows }: { rows: { label: string; value: string; hint?: string; total?: boolean }[] }) {
  return (
    <section aria-label="Order summary" className="rounded-xl border border-border bg-card/70">
      <dl className="divide-y divide-border">
        {rows.map((row) => (
          <div key={row.label} className={cn("flex items-baseline justify-between gap-4 px-3.5 py-2.5", row.total && "bg-muted/50")}>
            <dt className={cn("min-w-0 text-sm", row.total ? "font-semibold text-strong" : "text-muted-foreground")}>
              {row.label}
              {row.hint ? <span className="block text-xs font-normal text-muted-foreground">{row.hint}</span> : null}
            </dt>
            <dd className={cn("shrink-0 text-right tabular-nums text-strong", row.total ? "text-base font-semibold" : "text-sm")}>{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The card on file, exactly as Stripe reports it, with Change when changing it is offered. */
function MethodRow({ card, onChange }: { card: NonNullable<NonNullable<CardOnFile>["details"]>; onChange?: () => void }) {
  return (
    <section aria-label="Payment method" className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card/70 px-3.5 py-2.5">
      <div className="min-w-0 text-sm">
        <p className="text-xs text-muted-foreground">Payment method</p>
        <p className="font-medium text-strong">
          {cardName(card)}
          <span className="font-normal text-muted-foreground"> · Expires {expiry(card)}</span>
        </p>
      </div>
      {onChange ? (
        <Button size="sm" variant="ghost" className="shrink-0" onClick={onChange} aria-label={`Change payment method from ${cardName(card)}`}>
          Change
        </Button>
      ) : null}
    </section>
  );
}

/** Where the start is, said plainly and announced to screen readers. Never a success it can't prove. */
function Status({ tone, title, children, busy = false }: { tone: "progress" | "success" | "danger"; title: string; children?: React.ReactNode; busy?: boolean }) {
  const Icon = tone === "success" ? CheckCircle2 : tone === "progress" ? Loader : AlertTriangle;
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      aria-live={tone === "danger" ? "assertive" : "polite"}
      aria-busy={busy || undefined}
      className={cn("flex gap-3 rounded-xl border px-3.5 py-3 text-sm", tone === "success" && "border-success/40 bg-success/10", tone === "progress" && "border-brand-500/30 bg-brand-500/[0.05]", tone === "danger" && "border-destructive/40 bg-destructive/8")}
    >
      <Icon aria-hidden className={cn("mt-0.5 size-5 shrink-0", tone === "progress" && "animate-spin text-brand-600 motion-reduce:animate-none", tone === "success" && "text-success-foreground", tone === "danger" && "text-destructive-foreground")} />
      <div className="min-w-0">
        <p className="font-semibold text-strong">{title}</p>
        {children ? <div className="mt-0.5 text-muted-foreground">{children}</div> : null}
      </div>
    </div>
  );
}
