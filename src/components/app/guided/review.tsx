"use client";

/**
 * The review before a consequential change: what will change, what it affects, whether customers or cleaners hear
 * about it, any cost the system actually knows, and what still needs approval. Every row is the caller's facts; this
 * component invents none. A cost the system does not know is said to be unknown, never shown as zero.
 *
 * It adds no approval step of its own: the save, approve or publish action stays where it was, under the same rules.
 */
import { Info, MessageSquareText, Users, Wallet, Hand } from "@/components/icons";
import { cn } from "@/lib/utils";

export type ReviewFacts = {
  /** What will change, one short line each. Empty: nothing changed. */
  changes: readonly string[];
  /** Records or future work affected, and how work already in progress is treated. */
  affects?: readonly string[];
  /** Who hears about it. Say "No one is notified." when that is true: silence is a fact worth stating. */
  communication?: string;
  /** A known charge or usage estimate. `null` means the system has no estimate; leave undefined when money is not involved. */
  cost?: string | null;
  /** What still needs someone's approval after this, if anything. */
  approval?: string | null;
};

export function ChangeReview({ facts, title = "Review before saving", className }: { facts: ReviewFacts; title?: string; className?: string }) {
  if (facts.changes.length === 0) return null;
  return (
    <section aria-label={title} className={cn("grid gap-2 rounded-xl border border-border bg-background p-3 text-sm", className)}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      <ul className="grid gap-1">
        {facts.changes.map((line) => (
          <li key={line} className="flex gap-2 text-strong">
            <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-500" />
            <span className="[overflow-wrap:anywhere]">{line}</span>
          </li>
        ))}
      </ul>
      {facts.affects && facts.affects.length > 0 ? <Row icon={Info} label="Affects">{facts.affects.join(" ")}</Row> : null}
      {facts.communication ? <Row icon={MessageSquareText} label="Messages">{facts.communication}</Row> : null}
      {facts.cost !== undefined ? <Row icon={Wallet} label="Cost">{facts.cost ?? "Not known. Nothing is estimated as free."}</Row> : null}
      {facts.approval ? <Row icon={Hand} label="Approval">{facts.approval}</Row> : null}
    </section>
  );
}

function Row({ icon: Icon, label, children }: { icon: typeof Users; label: string; children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>
        <span className="font-medium text-strong">{label}: </span>
        {children}
      </span>
    </p>
  );
}
