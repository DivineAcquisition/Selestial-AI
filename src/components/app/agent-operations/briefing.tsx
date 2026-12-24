/**
 * The short state-of-things at the top of an agent's Overview: what its records say (a few lines), and the one next
 * step with its record. No avatar and no status badge: both are in the page header (layout.tsx), once.
 */
import type { StatusTone } from "@/components/app/agentic/status";
import { cn } from "@/lib/utils";

export type BriefingChip = { key: string; label: string; ok: boolean | null; detail?: string };

export function OperationsBriefing({ lines, next, action, chips, children, className }: { lines: string[]; next?: React.ReactNode; action?: React.ReactNode; chips?: BriefingChip[]; children?: React.ReactNode; className?: string }) {
  return (
    <section aria-label="Where things stand" className={cn("divide-y divide-border rounded-2xl border border-border bg-card", className)}>
      <div className="grid gap-1 px-4 py-3 sm:px-5">
        {lines.map((line) => (
          <p key={line} className="text-sm leading-relaxed text-foreground">
            {line}
          </p>
        ))}
        {children}
        {chips?.length ? (
          <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Connections">
            {chips.map((chip) => (
              <li key={chip.key} className="inline-flex items-center gap-1.5" title={chip.detail}>
                <span aria-hidden className={cn("size-1.5 rounded-full", chip.ok === true ? "bg-success" : chip.ok === false ? "bg-warning" : "bg-muted-foreground/50")} />
                {chip.label}
                {chip.detail ? <span className="sr-only">: {chip.detail}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {next ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 sm:px-5">
          <p className="min-w-0 flex-1 text-sm text-strong">
            <span className="font-semibold">Next: </span>
            {next}
          </p>
          {action}
        </div>
      ) : null}
    </section>
  );
}

/** The old badge variants the overviews computed, as the header's status tones. */
export function toneOfBadge(variant: string): StatusTone {
  return variant === "warning" ? "attention" : variant === "error" ? "failed" : variant === "success" ? "done" : variant === "info" ? "info" : "neutral";
}
