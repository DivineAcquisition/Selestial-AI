"use client";

/**
 * Back from a payment page (?billing=returned&purchase=<id>). Coming back proves nothing about the payment, so this
 * shows "Confirming your payment" and asks billing to read Autumn's record again, until the server reports the
 * purchase confirmed (the plan active, or its paid invoice there) or refused. It never shows paid access on the
 * strength of the redirect alone. If confirmation takes long, it offers a safe re-check and a way to support, and
 * says plainly that nothing is bought twice.
 */
import { useQuery } from "convex/react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { HostedProgress, purchaseWords } from "@/components/app/billing/checkout/hosted";
import { useConfirmationPolling } from "@/components/app/billing/use-billing-refresh";
import { useCompany } from "@/components/app/company";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";

const SLOW_MS = 2 * 60_000;

/** The purchase id the payment page returned with, or null when this page wasn't reached from one. */
export function usePurchaseReturn(): string | null {
  const params = useSearchParams();
  // "left" is the payment page's own Back link. Neither says whether anything was paid.
  if (params?.get("billing") !== "returned" && params?.get("billing") !== "left") return null;
  const id = params.get("purchase");
  // A Convex id is short and plain; anything else is ignored rather than sent anywhere.
  return id && /^[a-z0-9]{10,64}$/i.test(id) ? id : null;
}

export function PaymentReturn({ purchase, onConfirmed, confirmedText }: { purchase: string; onConfirmed?: () => void; confirmedText?: string }) {
  const { companyId } = useCompany();
  const left = useSearchParams()?.get("billing") === "left";
  const status = useQuery(api.billing.returning, { companyId, purchase });
  const [hidden, setHidden] = useState(false);
  const told = useRef(false);
  // Read billing again on arrival, then on the shared schedule while it is still confirming. It stops after its
  // checks (src/lib/app/retry-policy.ts) and offers a manual check and support instead of polling forever.
  const polling = useConfirmationPolling(companyId, status === undefined || status?.state === "confirming");
  useEffect(() => {
    if (status?.state === "confirmed" && !told.current) {
      told.current = true;
      onConfirmed?.();
    }
  }, [status?.state, onConfirmed]);

  if (hidden || status === undefined || status === null) return null;
  const hosted = status.hosted;
  if (hosted) {
    const settled = hosted.state === "fulfilled" || hosted.state === "failed" || hosted.state === "refunded";
    return (
      <section aria-label="Your checkout" className="grid gap-2">
        <HostedProgress view={{ ...hosted, what: purchaseWords({ kind: status.kind, quantity: hosted.quantity, planName: status.planName }), plan: status.kind === "plan_change", url: status.url, returned: !left }} />
        {hosted.state === "fulfilled" && confirmedText ? <p className="text-sm text-muted-foreground">{confirmedText}</p> : null}
        {polling.problem ? <p role="alert" className="text-xs text-destructive-foreground">{polling.problem}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          {settled ? (
            <Button size="sm" variant="ghost" onClick={() => setHidden(true)}>
              Dismiss
            </Button>
          ) : (
            <Button size="sm" variant="outline" loading={polling.checking} onClick={() => void polling.checkNow()}>
              Check again
            </Button>
          )}
          {polling.exhausted && !settled && hosted.state !== "page_open" ? (
            <a className="text-sm font-medium text-brand-600 underline-offset-4 hover:underline" href={`mailto:support@selestial.io?subject=${encodeURIComponent(`Payment not confirmed (${hosted.reference})`)}`}>
              Contact support
            </a>
          ) : null}
        </div>
      </section>
    );
  }
  const what = status.planName ? `${status.planName}` : status.kind === "messaging_top_up" ? "your messaging funds" : status.kind === "top_up" ? "your credits" : "your purchase";

  if (status.state === "confirmed")
    return (
      <section role="status" aria-live="polite" className="rounded-2xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-3 sm:px-5">
        <p className="text-sm font-semibold text-strong">Payment confirmed</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{confirmedText ?? `Billing confirmed ${what}. Your receipt and invoice are on the Billing tab.`}</p>
        <Button className="mt-2" size="sm" variant="ghost" onClick={() => setHidden(true)}>
          Dismiss
        </Button>
      </section>
    );
  if (status.state === "failed")
    return (
      <section role="alert" className="rounded-2xl border border-destructive/40 bg-destructive/5 px-4 py-3 sm:px-5">
        <p className="text-sm font-semibold text-strong">The payment didn&apos;t go through</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{status.problem} No access was turned on, and you can try again.</p>
      </section>
    );
  const slow = status.sinceMs > SLOW_MS || polling.exhausted;
  return (
    <section role="status" aria-live="polite" className="rounded-2xl border border-[#e2d9ff] dark:border-border bg-surface-canvas px-4 py-3 sm:px-5">
      <p className="flex items-center gap-2 text-sm font-semibold text-strong">
        <span aria-hidden className="live-pulse size-2 rounded-full bg-[#6838ef]" />
        Confirming your payment
      </p>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {slow
          ? "This is taking longer than usual. Some banks hold a payment for a few minutes. There's no need to pay again: wait for this one to be confirmed before buying anything else."
          : `We're waiting for billing to confirm ${what}. This page updates by itself. Nothing turns on until the payment is confirmed.`}
        {polling.exhausted ? " We've stopped checking automatically. Use Check again, or contact support with the time you paid." : ""}
      </p>
      {polling.problem ? (
        <p role="alert" className="mt-1 text-xs text-destructive-foreground">
          {polling.problem}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {status.url ? (
          <a className="inline-flex h-8 items-center ui-btn-primary rounded-lg bg-[#6838ef] px-3 text-sm font-medium text-white shadow-[var(--primary-shadow,0_0_#0000)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]" href={status.url}>
            Finish paying
          </a>
        ) : null}
        <Button size="sm" variant="outline" loading={polling.checking} onClick={() => void polling.checkNow()}>
          Check again
        </Button>
        {slow ? (
          <a className="text-sm font-medium text-brand-600 underline-offset-4 hover:underline" href="mailto:support@selestial.io?subject=Payment%20not%20confirmed">
            Contact support
          </a>
        ) : null}
      </div>
    </section>
  );
}
