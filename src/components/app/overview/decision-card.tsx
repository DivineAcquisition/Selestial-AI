"use client";

import Link from "next/link";

import { AgentAvatar } from "@/components/app/agent";
import { agentTint } from "@/components/app/agent-panel";
import { EmptyState } from "@/components/app/agentic/empty";
import { HoldButton } from "@/components/app/hold-button";
import { ReasonPicker, type PickedReason } from "@/components/app/reason-picker";
import { RunTrace } from "@/components/app/run-trace";
import { Clock, LightningIcon, ShieldCheck } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { until, whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import type { Decision, RecordRef } from "../../../../convex/overview";

/** The agent's reason, one sentence to a line, so it reads as the steps it took. */
function steps(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * One decision brought to a person: the problem, the proposed response, what approving authorizes, and
 * what waiting costs. Approving takes a held press.
 */
export function DecisionCard({
  decision,
  now,
  timezone,
  busy,
  error,
  onApprove,
  onSkip,
  onOpen,
  selected,
  onSelect,
  focused,
  skipRequest = 0,
  compact = false,
}: {
  decision: Decision;
  now: number;
  timezone: string;
  busy?: boolean;
  error?: string | null;
  onApprove: (decision: Decision) => void;
  onSkip?: (decision: Decision, picked: PickedReason) => Promise<unknown>;
  onOpen: (ref: RecordRef) => void;
  /** Set on the Approvals page, where proposals can be decided together. */
  selected?: boolean;
  onSelect?: (selected: boolean) => void;
  /** The card the keyboard is on. */
  focused?: boolean;
  /** Raised to open Skip from outside the card (the "s" shortcut). */
  skipRequest?: number;
  /** Home's decision column: the same facts and actions, set tighter, with the reasoning as one short paragraph. */
  compact?: boolean;
}) {
  const due = until(decision.deadline, now);
  const proposal = decision.ref.kind === "approval";
  return (
    <article
      data-decision={decision.ref.id}
      aria-current={focused || undefined}
      className={cn(
        "live-enter relative overflow-hidden rounded-2xl border bg-card shadow-(--panel-shadow)",
        compact ? "p-4" : "p-4 sm:p-5",
        // Urgency is the deadline badge's words. Only a missed deadline repeats it on the edge; a coming one is the badge
        // alone, so a page of decisions isn't a page of orange frames.
        due.late ? "border-destructive/50" : "border-(--panel-border)",
        focused ? "ring-2 ring-brand-500/60 ring-offset-2 ring-offset-background" : null,
        selected ? "bg-brand-500/[0.03]" : null,
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2.5 text-xs text-muted-foreground">
          {onSelect && proposal ? <Checkbox checked={Boolean(selected)} onCheckedChange={onSelect} aria-label={`Select "${decision.title}"`} /> : null}
          <AgentAvatar agent={decision.agent} state="needs_you" size="sm" />
          <span>
            <span className="block text-sm font-semibold text-strong">
              {decision.agentName} {proposal ? "proposes" : "handed this to you"}
            </span>
            <span className="block">{decision.department} · waiting on you</span>
          </span>
        </span>
        <Badge variant={due.late ? "error" : "outline"} size="sm" style={due.soon && !due.late ? agentTint(decision.agent, true) : undefined}>
          <Clock aria-hidden />
          {due.late ? due.text : `Decide ${whenLabel(decision.deadline, now, timezone)}`}
        </Badge>
      </header>

      <h3 className={cn("font-semibold leading-snug text-strong", compact ? "mt-2.5 text-[0.9375rem]" : "mt-3 text-base")}>{decision.title}</h3>

      {decision.objective ? (
        <p className="mt-1 text-xs text-muted-foreground">
          For your objective{" "}
          <Link href={`/app/objectives/${decision.objective.id}`} className="font-medium text-brand-600 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
            {decision.objective.title}
          </Link>
        </p>
      ) : null}

      {decision.context.length > 0 ? (
        // The facts read as one line of label and value, not a row of boxes; a fact that opens its record is a link.
        <dl className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {decision.context.map((fact) => {
            const ref = fact.ref;
            return (
              <div key={`${fact.label}:${fact.value}`} className="inline-flex min-w-0 items-baseline gap-1">
                <dt className="text-muted-foreground">{fact.label}</dt>
                <dd className="min-w-0 font-medium text-strong">
                  {ref ? (
                    <button type="button" onClick={() => onOpen(ref)} className="rounded-sm text-left underline decoration-line-default underline-offset-2 transition-colors duration-(--duration-fast) ease-standard hover:text-brand-pressed dark:hover:text-brand-200 hover:decoration-brand-500 focus-visible:outline-2 focus-visible:outline-brand-500">
                      {fact.value}
                    </button>
                  ) : (
                    fact.value
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : null}

      {/* The decision itself first: what a yes does. Then why, then what waiting costs. */}
      {proposal ? (
        <div className={cn("mt-3 rounded-xl bg-brand-subtle px-3", compact ? "py-2" : "py-2.5")} data-authorizes>
          <p className="flex items-center gap-1.5 text-xs font-semibold text-brand-pressed dark:text-brand-200">
            <ShieldCheck className="size-3.5" aria-hidden />
            Approving authorizes
          </p>
          <p className="mt-1 text-sm leading-relaxed whitespace-pre-line [overflow-wrap:anywhere] text-strong">{decision.authorizes ?? `${decision.agentName} to carry out the proposal above. Nothing else.`}</p>
        </div>
      ) : null}

      <div className={compact ? "mt-2.5" : "mt-3"}>
        <p className="text-xs font-semibold text-muted-foreground">{proposal ? `${decision.agentName}’s reasoning` : "Why this is with you"}</p>
        {compact ? (
          <p className="mt-1 border-l-2 border-brand-500/30 pl-3 text-sm leading-relaxed text-foreground">{decision.situation}</p>
        ) : (
          <ol className="mt-1.5 grid gap-1.5 border-l-2 border-brand-500/30 pl-3">
            {steps(decision.situation).map((step) => (
              <li key={step} className="text-sm leading-relaxed text-foreground">
                {step}
              </li>
            ))}
          </ol>
        )}
      </div>

      {decision.run.length > 0 ? (
        <div className="mt-4 rounded-xl border border-border bg-muted/60 px-3 py-3">
          <p className="mb-2 text-xs font-semibold text-muted-foreground">What {decision.agentName} did, and where it stopped</p>
          <RunTrace steps={decision.run} compact />
        </div>
      ) : null}

      {proposal ? (
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          <span className="font-semibold">If you wait: </span>
          {decision.ifWaiting ?? "the proposal expires at the deadline. It is never treated as approved."}
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}

      <footer className={cn("-mx-4 flex flex-wrap items-center gap-2 border-t border-line-subtle px-4 pt-3 max-sm:[&_[data-slot=button]]:min-h-11", compact ? "mt-3" : "mt-4 sm:-mx-5 sm:px-5")}>
        {proposal ? (
          <>
            <HoldButton label="Hold to approve" holdingLabel="Keep holding" busy={busy} onConfirm={() => onApprove(decision)} />
            {onSkip && decision.reasons ? (
              <ReasonPicker
                key={skipRequest}
                startOpen={skipRequest > 0}
                label="Skip"
                question="Why skip it? Optional, but it tells the agent what to avoid."
                reasons={decision.reasons.skip}
                confirm="Skip"
                required={false}
                variant="outline"
                onSubmit={(picked) => onSkip(decision, picked)}
              />
            ) : null}
            <Button variant="ghost" size="sm" className={compact ? "-ms-2" : "max-sm:-ms-2 sm:ms-auto"} onClick={() => onOpen(decision.ref)}>
              Alternatives or handle myself
            </Button>
          </>
        ) : (
          <Button variant="primary" size="sm" className="max-sm:px-4" onClick={() => onOpen(decision.ref)}>
            <LightningIcon aria-hidden />
            Decide
          </Button>
        )}
      </footer>
    </article>
  );
}

export function NoDecisions() {
  return <EmptyState caughtUp title="No approvals are waiting for you." detail="When an agent needs your judgment, it appears here with its reason and a deadline." />;
}
