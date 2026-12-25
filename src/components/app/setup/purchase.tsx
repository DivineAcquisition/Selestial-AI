"use client";

/**
 * Where a plan bought from setup stands, from the purchase's own record on the server (setup.purchase). "Payment received"
 * appears only once billing accepted the charge; coming back from a payment page, or a reload with nothing stored, reads
 * the same answer. While something is being confirmed nothing else can be bought from here, and there is always a way on.
 */
import Link from "next/link";
import { useEffect, useRef } from "react";

import { CheckCircle2, CircleAlertIcon, LoaderCircle, RefreshCw } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../../convex/_generated/api";

export type Purchase = NonNullable<FunctionReturnType<typeof api.setup.purchase>>;

/** The purchase is under way: starting another would risk a second one. */
export const PENDING: readonly Purchase["state"][] = ["card", "payment", "checking", "confirming", "building"];

export function PurchaseStatus({ purchase, checking, exhausted, problem, busy, onCheck, onBuild, onOpen, onReview, onDismiss }: { purchase: Purchase; checking: boolean; exhausted: boolean; problem: string | null; busy: boolean; onCheck: () => void; onBuild: () => void; /** Back to the purchase itself, where it was closed or is on another step. */ onOpen: () => void; onReview: () => void; onDismiss: () => void }) {
  // What it says changed: it is brought into view, because the form that was here is gone and the page has moved.
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: "nearest" });
  }, [purchase.state]);
  if (purchase.state === "built" || purchase.state === "review") return null;
  const waiting = purchase.state === "checking" || purchase.state === "confirming" || purchase.state === "building";
  const failed = purchase.state === "failed";
  const Icon = failed ? CircleAlertIcon : purchase.state === "resume" ? CheckCircle2 : waiting && !exhausted ? LoaderCircle : CircleAlertIcon;
  return (
    <section ref={box} className={cn("scroll-my-28 grid gap-3 rounded-2xl border px-4 py-3.5 text-sm", failed ? "border-destructive/30 bg-destructive/5" : "border-brand-500/30 bg-brand-subtle")} aria-label={`Your ${purchase.planName} plan`} data-purchase={purchase.state}>
      <div className="flex items-start gap-2.5">
        <Icon className={cn("mt-0.5 size-4 shrink-0", failed ? "text-destructive-foreground" : "text-brand-700", waiting && !exhausted && "animate-spin motion-reduce:animate-none")} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-strong" role="status" aria-live="polite">
            {purchase.words}
          </p>
          <p className="mt-0.5 text-muted-foreground">
            {purchase.state === "building"
              ? "You can leave this page: it keeps going, and results are on Home when you’re back."
              : purchase.state === "resume"
                ? "There’s nothing more to pay."
                : failed
                  ? "Your answers and preview are saved."
                  : exhausted
                    ? "This is taking longer than usual. Your answers are saved, and we keep checking even if you close this page. Please don’t buy it again."
                    : waiting
                      ? "This usually takes under a minute. You won’t be charged twice, and you can close this page."
                      : "It’s still open. Nothing changes until you finish it and billing confirms it."}
          </p>
          {problem ? <p className="mt-1 text-destructive-foreground" role="alert">{problem}</p> : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {purchase.state === "card" || purchase.state === "payment" || purchase.approval ? (
          <Button variant="primary" size="sm" className="min-h-11 sm:min-h-8" onClick={onOpen}>
            Finish starting {purchase.planName}
          </Button>
        ) : null}
        {purchase.state === "resume" ? (
          <Button variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy} disabled={busy} onClick={onBuild}>
            {/Retry setup/.test(purchase.words) ? "Retry setup" : "Build my workspace"}
          </Button>
        ) : null}
        {failed ? (
          <Button variant="primary" size="sm" className="min-h-11 sm:min-h-8" disabled={busy} onClick={onReview}>
            Try again
          </Button>
        ) : null}
        {purchase.state === "checking" || purchase.state === "confirming" || purchase.state === "payment" || purchase.state === "card" ? (
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" loading={checking} onClick={onCheck}>
            <RefreshCw aria-hidden className="size-3.5" />
            Check again
          </Button>
        ) : null}
        {failed ? (
          <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={onDismiss}>
            Dismiss
          </Button>
        ) : null}
        {exhausted || failed ? (
          <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" render={<Link href="/app/settings/billing?tab=billing" />}>
            See your billing
          </Button>
        ) : null}
      </div>
    </section>
  );
}
