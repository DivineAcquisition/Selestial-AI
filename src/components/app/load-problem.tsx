"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** How long something may load before the person is told it is taking too long, instead of being shown a skeleton for good. */
export const WAIT_MS = 8000;

/** Loads the page again: every read is asked for afresh, which a read that has failed never does by itself. */
const again = () => window.location.reload();

/**
 * Something didn't load, said where it would have been, with the way to try again. `card` stands in for the whole page or
 * panel; without it, it is a line above whatever did load.
 */
export function LoadProblem({ title, children, card = false, busy, onRetry = again, className }: { title: string; children?: React.ReactNode; card?: boolean; busy?: boolean; onRetry?: () => void; className?: string }) {
  return (
    <div
      role="alert"
      className={cn(card ? "mx-auto grid w-full max-w-lg gap-3 rounded-2xl white-box px-5 py-8 text-center" : "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-3", className)}
    >
      <div className="min-w-0">
        <p className={cn("font-semibold text-strong", card ? "text-base" : "text-sm")}>{title}</p>
        {children ? <p className={cn("text-sm leading-relaxed text-muted-foreground", card && "mt-2")}>{children}</p> : null}
      </div>
      <div>
        <Button type="button" variant={card ? "primary" : "outline"} loading={busy} onClick={onRetry}>
          Retry
        </Button>
      </div>
    </div>
  );
}

/**
 * What shows while something loads, and what says so when it never does. It stands where the skeleton would: a read that
 * fails outright throws, or comes back as an Error from useQueries; this is for the one that never answers.
 */
export function Loading({ title, children }: { title: string; children: React.ReactNode }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return slow ? (
    <LoadProblem card title={title}>
      It is taking longer than usual. Try again.
    </LoadProblem>
  ) : (
    children
  );
}
