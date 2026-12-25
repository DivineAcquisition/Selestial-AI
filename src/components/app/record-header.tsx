import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * The top of a client's or a cleaner's page: who it is and what can be done, then a strip of the few facts that decide
 * the next step. Each fact is a record's own words; one that isn't known says so, and none of them is a score.
 */
export function RecordHeader({ identity, actions, facts }: { identity: ReactNode; actions?: ReactNode; facts?: ReactNode }) {
  return (
    <header className="glass-hero overflow-hidden" data-record-header>
      <div className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-start lg:justify-between">
        {identity}
        {actions ? <div className="lg:max-w-md">{actions}</div> : null}
      </div>
      {facts}
    </header>
  );
}

export type RecordFact = { label: string; value: string; detail?: string | null; attention?: boolean; href?: string | null; onOpen?: () => void };

export function RecordFacts({ facts }: { facts: readonly RecordFact[] }) {
  const cell = "flex min-h-16 min-w-0 flex-col gap-0.5 bg-card px-4 py-3 text-left sm:px-5";
  const pressable = "transition-colors duration-150 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500";
  return (
    <div data-record-facts className={cn("grid gap-px border-t border-(--glass-line,var(--border)) bg-(--glass-line,var(--border)) @xs/main:grid-cols-2", facts.length === 3 ? "@3xl/main:grid-cols-3" : "@3xl/main:grid-cols-4")}>
      {facts.map((fact) => {
        const body = (
          <>
            <span className="text-xs font-semibold text-muted-foreground">{fact.label}</span>
            <span className={cn("text-sm font-medium wrap-anywhere", fact.attention ? "text-warning-foreground" : "text-strong")}>{fact.value}</span>
            {fact.detail ? <span className="line-clamp-2 text-xs text-muted-foreground wrap-anywhere">{fact.detail}</span> : null}
          </>
        );
        if (fact.href)
          return (
            <Link key={fact.label} href={fact.href} className={cn(cell, pressable)}>
              {body}
            </Link>
          );
        return fact.onOpen ? (
          <button key={fact.label} type="button" onClick={fact.onOpen} className={cn(cell, pressable)}>
            {body}
          </button>
        ) : (
          <div key={fact.label} className={cell}>
            {body}
          </div>
        );
      })}
    </div>
  );
}
