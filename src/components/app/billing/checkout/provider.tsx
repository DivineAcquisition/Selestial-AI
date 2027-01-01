"use client";

/**
 * One credit checkout for the whole workspace. Usage, Billing and the low-credit notice all open the same dialog in
 * place, so the Owner never leaves what they were doing to buy credits.
 *
 * The open purchase is kept in the address (?checkout=<id>), so a refresh, a bank's redirect or Back brings the same
 * purchase back, never a second one. A purchase where money may still be moving is shown instead of starting another.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { useQuietly } from "@/lib/app/report-failure";
import { useFrameRead } from "@/lib/app/frame-read";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { CheckoutOrigin } from "../../../../../convex/lib/billing/returns";
import { CreditCheckout } from "./credit-checkout";
import { credits, price } from "./format";

export const CHECKOUT_PARAM = "checkout";

type Host = {
  /** Opens the checkout for a credit pack (the middle one on sale when none is given), or the purchase already in progress. */
  buyCredits: (origin: CheckoutOrigin, pack?: number) => Promise<void>;
  /** Shows a purchase that already exists. */
  show: (intentId: Id<"billingIntents">) => void;
};

const CheckoutContext = createContext<Host | null>(null);

/** The checkout host, or null outside the workspace (a preview, a test): callers then link to Billing instead. */
export function useCreditCheckout(): Host | null {
  return useContext(CheckoutContext);
}

function setParam(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set(CHECKOUT_PARAM, id);
  else url.searchParams.delete(CHECKOUT_PARAM);
  window.history.replaceState(window.history.state, "", url.toString());
}

export function CheckoutProvider({ children }: { children: React.ReactNode }) {
  const { companyId, role } = useCompany();
  const owner = role === "owner";
  // A purchase kept in the address (refresh, Back, a bank's redirect) opens again. The workspace renders on the client only.
  const [intentId, setIntentId] = useState<Id<"billingIntents"> | null>(() => {
    if (typeof window === "undefined") return null;
    const id = new URLSearchParams(window.location.search).get(CHECKOUT_PARAM);
    return id && /^[a-z0-9]{10,64}$/.test(id) ? (id as Id<"billingIntents">) : null;
  });
  const open = useFrameRead(api.billing.openPurchases, owner ? { companyId } : "skip");
  const start = useMutation(api.billing.startTopUp);
  const show = useCallback((id: Id<"billingIntents">) => {
    setIntentId(id);
    setParam(id);
  }, []);
  const buyCredits = useCallback(
    async (origin: CheckoutOrigin, pack?: number) => {
      // A credit purchase may still be charging: show it, never a second one beside it.
      const moving = open?.find((row) => row.kind === "top_up");
      show(moving ? moving.id : await start({ companyId, origin, ...(pack === undefined ? {} : { credits: pack }) }));
    },
    [companyId, open, show, start],
  );
  const host = useMemo<Host | null>(() => (owner ? { buyCredits, show } : null), [owner, buyCredits, show]);
  const close = () => {
    setIntentId(null);
    setParam(null);
  };
  return (
    <CheckoutContext.Provider value={host}>
      {children}
      {owner && intentId ? <CreditCheckout key={intentId} intentId={intentId} onIntentChange={show} onClose={close} /> : null}
    </CheckoutContext.Provider>
  );
}

/**
 * "Buy credits" wherever it appears. In the workspace it opens the checkout in place; anywhere else it is a link to
 * Billing's packs, as before.
 */
export function BuyCreditsButton({ origin, pack, children = "Buy credits", variant = "primary", size = "sm", className }: { origin: CheckoutOrigin; pack?: number; children?: React.ReactNode; variant?: "primary" | "outline" | "ghost"; size?: "sm" | "default"; className?: string }) {
  const host = useCreditCheckout();
  const { busy, error, run } = useRun();
  if (!host)
    return (
      <Button size={size} variant={variant} className={className} render={<Link href="/app/settings/billing?tab=billing#top-ups" />}>
        {children}
      </Button>
    );
  return (
    <>
      <Button size={size} variant={variant} className={className} loading={busy} onClick={() => void run(() => host.buyCredits(origin, pack))}>
        {children}
      </Button>
      {error ? <FormError message={error} /> : null}
    </>
  );
}

const STATE_WORDS: Record<string, string> = { page_open: "Checkout not finished", submitting: "Processing payment", pay_form: "Waiting for your card details", bank_action: "Your bank needs confirmation", checking: "Checking payment", paid_pending: "Payment received, updating" };

/**
 * Purchases where money may be moving, even when their dialog was closed. Shown on Billing and Usage so the Owner checks
 * one instead of buying it again.
 */
export function OpenPurchases() {
  const { companyId, role } = useCompany();
  const rows = useQuery(api.billing.openPurchases, role === "owner" ? { companyId } : "skip");
  const host = useCreditCheckout();
  const refresh = useMutation(api.billing.refresh);
  const quietly = useQuietly();
  const startOver = useMutation(api.billingHosted.startOver);
  const { busy, error, run } = useRun();
  // An open purchase on screen: billing's record is read again once, so one paid since the last read closes here.
  const asked = useRef(false);
  const open = (rows?.length ?? 0) > 0;
  useEffect(() => {
    if (!open || asked.current) return;
    asked.current = true;
    quietly(refresh({ companyId }), "billing.purchases.refresh");
  }, [open, companyId, refresh, quietly]);
  if (!rows?.length) return null;
  return (
    <section aria-label="Open purchases" className="rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-3">
      <p className="text-sm font-semibold text-strong">Open purchases</p>
      <p className="text-xs text-muted-foreground">{rows.every((row) => row.state === "page_open") ? "You haven't paid for these yet. Finish one, or start over to choose something else." : "Billing hasn't finished confirming these. Please don't buy them again."}</p>
      <ul className="mt-2 grid gap-1.5">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="min-w-0 text-strong">
              {row.kind === "top_up" ? `${credits(row.quantity ?? 0)} AI credits` : row.kind === "messaging_top_up" ? "Messaging funds" : (row.planName ?? "Plan change")}
              {row.totalCents !== null ? <span className="tabular-nums text-muted-foreground"> · {price(row.totalCents, row.currency)}</span> : null}
              <span className="text-muted-foreground"> · {STATE_WORDS[row.state] ?? "In progress"} · </span>
              <span className="font-mono text-xs text-muted-foreground">{row.reference}</span>
            </span>
            {row.resumeUrl ? (
              <span className="flex flex-wrap gap-2">
                <Button size="sm" variant="primary" render={<a href={row.resumeUrl} />}>
                  Resume checkout
                </Button>
                {row.canStartOver ? (
                  <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(async () => void (await startOver({ companyId, intentId: row.id })))}>
                    Start over
                  </Button>
                ) : null}
              </span>
            ) : row.kind === "top_up" && host ? (
              <Button size="sm" variant="outline" onClick={() => host.show(row.id)}>
                Check status
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" loading={busy} onClick={() => void run(async () => void (await refresh({ companyId })))}>
          Check again
        </Button>
        <span className="text-xs text-muted-foreground">If one stays here, contact Selestial support with its reference.</span>
      </div>
      {error ? <FormError message={error} /> : null}
    </section>
  );
}
