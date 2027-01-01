"use client";

/**
 * The parts every Selestial checkout is built from: the order summary, the payment method Autumn will charge, the
 * progress of a submitted purchase, and its result. Each purchase type lays them out with its own words; the parts
 * themselves only show what billing said.
 */
import { useState } from "react";

import { CardForm } from "@/components/app/billing/card-form";
import { useHostedCardPage } from "@/components/app/billing/hosted-card";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { NO_REFUNDS, PLAN_PAYMENT_TERMS } from "@/lib/pricing/payment-terms";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../../convex/_generated/dataModel";
import { expiry, methodName } from "./format";

export type SummaryRow = { label: string; value: string; hint?: string; tone?: "strong" | "muted" | "total" };

/** Label and amount rows. Figures are tabular so they line up; the total row is set apart. */
export function OrderSummary({ rows, label = "Order summary" }: { rows: SummaryRow[]; label?: string }) {
  return (
    <section aria-label={label} className="rounded-xl border border-border">
      <dl className="divide-y divide-border">
        {rows.map((row) => (
          <div key={row.label} className={cn("flex items-baseline justify-between gap-4 px-3.5 py-2.5", row.tone === "total" && "bg-muted/50")}>
            <dt className={cn("min-w-0 text-sm", row.tone === "total" ? "font-semibold text-strong" : "text-muted-foreground")}>
              {row.label}
              {row.hint ? <span className="block text-xs font-normal text-muted-foreground">{row.hint}</span> : null}
            </dt>
            <dd className={cn("shrink-0 text-right tabular-nums", row.tone === "total" ? "text-base font-semibold text-strong" : row.tone === "strong" ? "text-sm font-medium text-strong" : "text-sm text-strong")}>{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Whether a purchase charges anything, today or later (a trial's first charge, a renewal). A free plan doesn't. */
export const willCharge = (preview: { dueNowCents: number; nextCycleCents: number | null }) => preview.dueNowCents > 0 || (preview.nextCycleCents ?? 0) > 0;

/** The refund terms (src/lib/pricing/payment-terms.ts), said right before the button that pays or goes on to payment. */
export function PaymentTerms({ plan }: { plan: boolean }) {
  return <p className="text-sm text-muted-foreground">{plan ? PLAN_PAYMENT_TERMS : NO_REFUNDS}</p>;
}

export type MethodOnFile = { status: "valid" | "expired" | "none" | "unknown"; details: { brand: string; last4: string; expMonth: number; expYear: number } | null } | null;

/** What a card saved here is used for afterwards, said before anyone saves one (convex/billingCardUpdate.ts makes it the default). */
export const DEFAULT_CARD_USES = "renewals, messaging funds, texting fees, automatic reloads and future purchases";

/**
 * The payment method billing charges: the one on file, exactly as Stripe reports it. Changing it goes through Stripe's
 * own Payment Element. Because billing charges the default method, a new card becomes the default, so that is said
 * and agreed to first. With no usable method the card form is open from the start.
 */
export function PaymentMethodRow({ companyId, method, onFallback, disabled = false }: { companyId: Id<"companies">; method: MethodOnFile; onFallback: () => void; disabled?: boolean }) {
  const valid = method?.status === "valid" && method.details ? method.details : null;
  const [step, setStep] = useState<"shown" | "consent" | "form" | "closed">("shown");
  // Nothing usable on file: the form opens straight away. There is no default to replace, so there is nothing to agree to.
  const formOpen = step === "form" || (!valid && method?.status !== "unknown" && step !== "closed");
  return (
    <section aria-label="Payment method" className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-border px-3.5 py-2.5">
        <div className="min-w-0 text-sm">
          <p className="text-xs text-muted-foreground">Payment method</p>
          {valid ? (
            <p className="font-medium text-strong">
              {methodName(valid)}
              {valid.brand !== "link" && valid.brand !== "bank" ? <span className="font-normal text-muted-foreground"> · Expires {expiry(valid)}</span> : null}
            </p>
          ) : method?.status === "unknown" ? (
            <p className="text-strong">Checking the payment method on file…</p>
          ) : method?.status === "expired" && method.details ? (
            <p className="text-strong">{methodName(method.details)} expired {expiry(method.details)}. Add a card to pay.</p>
          ) : (
            <p className="text-strong">No payment method on file. Add a card to pay.</p>
          )}
        </div>
        {!valid && step === "closed" ? (
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => setStep("form")}>
            Add a card
          </Button>
        ) : null}
        {valid && step === "shown" ? (
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setStep("consent")} aria-label={`Change payment method from ${methodName(valid)}`}>
            Change
          </Button>
        ) : null}
      </div>
      {valid && step === "consent" ? (
        <div role="group" aria-label="Change the default payment method" className="grid gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3.5 py-3 text-sm">
          <p className="text-strong">
            Billing charges your default payment method. A card you add here becomes the default for {DEFAULT_CARD_USES}, in place of {methodName(valid)}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => setStep("form")}>
              Make a new card my default
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setStep("shown")}>
              Keep {methodName(valid)}
            </Button>
          </div>
        </div>
      ) : null}
      {formOpen ? (
        <>
          {!valid ? <p className="text-xs text-muted-foreground">The card you save becomes the payment method for {DEFAULT_CARD_USES}.</p> : null}
          <CardForm companyId={companyId} title={valid ? "New default card" : "Add a card"} onClose={() => setStep(valid ? "shown" : "closed")} onFallback={onFallback} />
        </>
      ) : null}
    </section>
  );
}

/** Where a submitted purchase is, said plainly and announced to screen readers. Never a success it can't prove. */
export function CheckoutStatus({ tone, title, children, busy = false }: { tone: "progress" | "success" | "warning" | "danger"; title: string; children?: React.ReactNode; busy?: boolean }) {
  const Icon = tone === "success" ? CheckCircle2 : tone === "progress" ? Loader : AlertTriangle;
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      aria-live={tone === "danger" ? "assertive" : "polite"}
      aria-busy={busy || undefined}
      className={cn(
        "flex gap-3 rounded-xl border px-3.5 py-3 text-sm",
        tone === "success" && "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15",
        tone === "progress" && "border-brand-500/30 bg-brand-500/[0.05]",
        tone === "warning" && "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15",
        tone === "danger" && "border-destructive/40 bg-destructive/8",
      )}
    >
      <Icon aria-hidden className={cn("mt-0.5 size-5 shrink-0", tone === "progress" && "animate-spin text-brand-600 motion-reduce:animate-none", tone === "success" && "text-brand-300", tone === "warning" && "text-brand-300", tone === "danger" && "text-destructive-foreground")} />
      <div className="min-w-0">
        <p className="font-semibold text-strong">{title}</p>
        {children ? <div className="mt-0.5 text-muted-foreground">{children}</div> : null}
      </div>
    </div>
  );
}

/**
 * "Manage billing in Stripe": Stripe's customer portal for this company, opened through Autumn (convex/billing.ts
 * openBillingPortal). What it offers (cards, billing details, invoices, plan controls) is what the portal is set up to
 * allow in Stripe; Selestial adds nothing to it.
 */
export function ManageBillingLink({ companyId, className }: { companyId: Id<"companies">; className?: string }) {
  const portal = useHostedCardPage(companyId, "portal");
  return (
    <div className={cn("grid justify-items-center gap-1 text-center", className)}>
      <Button size="sm" variant="link" loading={portal.waiting} onClick={portal.open}>
        Manage billing in Stripe
        <ExternalLink aria-hidden className="size-3.5" />
      </Button>
      {portal.waiting ? (
        <p role="status" className="text-xs text-muted-foreground">
          Opening Stripe&rsquo;s billing portal…
        </p>
      ) : null}
      {portal.problem ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {portal.problem}
        </p>
      ) : null}
    </div>
  );
}
