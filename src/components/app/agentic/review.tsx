"use client";

/**
 * Review before a consequential change, the same way everywhere: what changes, what it affects, who
 * hears about it, what it costs (unknown stays unknown), and what needs approval. It shows what the
 * caller reports from the real system; it decides nothing and adds no approval step of its own.
 */
import { ArrowRight, Bell, CheckCircle2, Hand, Info, Users } from "@/components/icons";
import type { ChangeLine } from "@/lib/app/agentic";
import { costWords } from "@/lib/app/agentic";
import { cn } from "@/lib/utils";

export type ChangeReviewProps = {
  title?: string;
  changes: readonly ChangeLine[];
  /** Records or future work it affects, in words: "Reminders planned from now on". */
  affects?: readonly string[];
  /** Who receives a message because of this change. Empty means nobody is contacted, and it says so. */
  communication?: { who: string; what: string }[];
  /** Who an empty `communication` says is not contacted. Defaults to customers or cleaners. */
  audience?: string;
  /** A charge or usage estimate from the existing system. Null means it is not known; absent means none applies. */
  cost?: { label: string; cents: number | null; note?: string };
  /** What still needs someone's approval after this, by the existing authority rules. */
  approvals?: readonly string[];
  /** How work already in progress is treated. */
  inFlight?: string;
  className?: string;
};

export function ChangeReview({ title = "Review your changes", changes, affects = [], communication, audience = "customers or cleaners", cost, approvals = [], inFlight, className }: ChangeReviewProps) {
  return (
    <section aria-label={title} className={cn("grid gap-3 rounded-2xl border border-brand-500/30 bg-card p-4", className)}>
      <h3 className="text-sm font-semibold text-strong">{title}</h3>
      {changes.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing has changed yet.</p>
      ) : (
        <ul className="grid gap-1.5">
          {changes.map((line) => (
            <li key={line.key} className="grid gap-0.5 text-sm sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3">
              <span className="text-muted-foreground">{line.label}</span>
              <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-strong">
                <span className="text-muted-foreground line-through decoration-1">
                  <span className="sr-only">Was </span>
                  {line.before}
                </span>
                <ArrowRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="font-medium">
                  <span className="sr-only">Now </span>
                  {line.after}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {affects.length || inFlight ? (
        <Row icon={Info} label="Affects">
          {affects.length ? <span>{affects.join("; ")}.</span> : null} {inFlight ? <span className="text-muted-foreground">{inFlight}</span> : null}
        </Row>
      ) : null}
      {communication ? (
        <Row icon={Bell} label="Messages">
          {communication.length === 0 ? `Saving this sends nothing to ${audience}.` : communication.map((row) => `${row.who}: ${row.what}`).join(" · ")}
        </Row>
      ) : null}
      {cost ? (
        <Row icon={Users} label={cost.label}>
          <span className={cost.cents === null ? "text-warning-foreground" : ""}>{costWords(cost.cents)}</span>
          {cost.note ? <span className="text-muted-foreground"> · {cost.note}</span> : null}
        </Row>
      ) : null}
      <Row icon={approvals.length ? Hand : CheckCircle2} label="Approval">
        {approvals.length ? approvals.join(" ") : "No further approval is needed for this change."}
      </Row>
    </section>
  );
}

function Row({ icon: Icon, label, children }: { icon: typeof Info; label: string; children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 border-t border-border pt-2.5 text-sm text-strong">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0">
        <span className="font-medium">{label}: </span>
        {children}
      </span>
    </p>
  );
}
