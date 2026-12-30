"use client";

/**
 * Home's decisions, one at a time: what happened, who brought it, and two ways on. The agent's line comes in and forks to
 * the choices. Approving still takes a held press, and the ring round the agent closes with it; what a yes authorizes is
 * always on the card, never behind "Why". The reasons, the steps so far and what waiting costs are one press away, and
 * Approvals keeps every decision in full, with deciding several together.
 */
import { useState } from "react";

import { HoldRing } from "@/components/art/hold-ring";
import { THREAD } from "@/components/art/threads";
import type { AgentId } from "@/components/app/agent";
import { agentTint } from "@/components/app/agent-panel";
import { HoldButton } from "@/components/app/hold-button";
import { ReasonPicker, type PickedReason } from "@/components/app/reason-picker";
import { RunTrace } from "@/components/app/run-trace";
import { ArrowLeft, ArrowRight, ChevronDown, Clock } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { until, whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import type { Decision, RecordRef } from "../../../../convex/overview";

type Props = {
  decisions: Decision[];
  now: number;
  timezone: string;
  approving?: ReadonlySet<string>;
  error?: { id: string; message: string } | null;
  onApprove: (decision: Decision) => void;
  onSkip?: (decision: Decision, picked: PickedReason) => Promise<unknown>;
  onOpen: (ref: RecordRef) => void;
};

/** The agent's own first sentence says the point; the rest is under "Why". */
const firstSentence = (text: string) => /^.*?[.!?](?=\s|$)/.exec(text.trim())?.[0] ?? text.trim();

export function DecisionFocus({ decisions, now, timezone, approving, error, onApprove, onSkip, onOpen }: Props) {
  const [at, setAt] = useState(0);
  // One that is decided leaves the list; the next takes its place without the page moving.
  const index = Math.min(at, decisions.length - 1);
  const decision = decisions[index];
  if (!decision) return null;
  const left = decisions.length - 1;
  return (
    <div className="rounded-3xl border border-(--panel-border) bg-card shadow-(--panel-shadow)">
      <Focus key={decision.ref.id} decision={decision} now={now} timezone={timezone} busy={approving?.has(decision.ref.id)} error={error?.id === decision.ref.id ? error.message : null} onApprove={onApprove} onSkip={onSkip} onOpen={onOpen} />
      {left > 0 ? (
        <nav aria-label="Decisions" className="flex items-center justify-center gap-3 border-t border-line-subtle px-4 py-2.5">
          <Button variant="ghost" size="sm" className="min-h-11 min-w-11 sm:min-h-9" aria-label="Previous decision" disabled={index === 0} onClick={() => setAt(index - 1)}>
            <ArrowLeft aria-hidden />
          </Button>
          <span className="flex items-center gap-1.5" aria-hidden>
            {decisions.slice(0, 8).map((row, i) => (
              <span key={row.ref.id} className={cn("h-2 rounded-full transition-all motion-reduce:transition-none", i === index ? "w-6 bg-brand-500" : "w-2 bg-border")} />
            ))}
          </span>
          <span className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
            {index + 1} of {decisions.length}
          </span>
          <Button variant="ghost" size="sm" className="min-h-11 min-w-11 sm:min-h-9" aria-label="Next decision" disabled={index === left} onClick={() => setAt(index + 1)}>
            <ArrowRight aria-hidden />
          </Button>
        </nav>
      ) : null}
    </div>
  );
}

function Focus({ decision, now, timezone, busy, error, onApprove, onSkip, onOpen }: Omit<Props, "decisions" | "approving" | "error"> & { decision: Decision; busy?: boolean; error?: string | null }) {
  const [held, setHeld] = useState(0);
  const due = until(decision.deadline, now);
  const proposal = decision.ref.kind === "approval";
  const agent = decision.agent as AgentId;
  const colour = THREAD[agent];
  const point = decision.recommended ?? firstSentence(decision.situation);
  return (
    <article data-decision={decision.ref.id} className="live-enter grid justify-items-center px-4 pt-6 pb-5 text-center sm:px-8 sm:pt-8 sm:pb-7">
      <Badge variant={due.late ? "error" : "outline"} size="sm" style={due.soon && !due.late ? agentTint(decision.agent, true) : undefined}>
        <Clock aria-hidden />
        {due.late ? due.text : `Decide ${whenLabel(decision.deadline, now, timezone)}`}
      </Badge>
      <h3 className="mt-3 max-w-xl font-heading text-2xl leading-tight font-semibold tracking-tight text-balance text-strong sm:text-[1.9rem]">{decision.title}</h3>
      {decision.context.length ? (
        <p className="mt-2 flex max-w-xl flex-wrap justify-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
          {decision.context.slice(0, 3).map((fact) => (
            <span key={`${fact.label}:${fact.value}`}>
              <span className="sr-only">{fact.label}: </span>
              {fact.ref ? (
                <button type="button" onClick={() => onOpen(fact.ref!)} className="rounded underline decoration-line-default underline-offset-2 hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
                  {fact.value}
                </button>
              ) : (
                fact.value
              )}
            </span>
          ))}
        </p>
      ) : null}

      {/* The agent's line in from the edge, and out to the two choices. */}
      <div className="relative mt-5 grid w-full justify-items-center">
        <span aria-hidden className="absolute top-1/2 -left-4 h-1.5 w-[calc(50%-2.5rem)] -translate-y-1/2 rounded-r-full sm:-left-8 sm:w-[calc(50%-1.5rem)]" style={{ backgroundColor: colour }} />
        <HoldRing agent={agent} progress={held} className="size-24 sm:size-28" />
      </div>
      <p className="mt-3 max-w-lg text-[15px] leading-relaxed text-pretty text-foreground">
        <span className="font-semibold text-strong">{decision.agentName}:</span> {point}
      </p>
      <svg viewBox="0 0 400 44" preserveAspectRatio="none" aria-hidden focusable="false" className="mt-1 hidden h-10 w-full max-w-lg sm:block">
        <path d="M200 0C200 34 100 6 100 44" fill="none" stroke={colour} strokeWidth="4" vectorEffect="non-scaling-stroke" />
        <path d="M200 0C200 34 300 6 300 44" fill="none" stroke="var(--muted-foreground)" opacity=".5" strokeWidth="3" strokeDasharray="1 9" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>

      <div className="mt-5 grid w-full max-w-lg gap-3 sm:mt-0 sm:grid-cols-2">
        {proposal ? (
          <HoldButton label="Hold to approve" holdingLabel="Keep holding" busy={busy} onConfirm={() => onApprove(decision)} onProgress={setHeld} className="h-14 w-full rounded-2xl text-base font-semibold sm:h-14" />
        ) : (
          <Button variant="primary" className="h-14 w-full rounded-2xl text-base font-semibold sm:h-14" onClick={() => onOpen(decision.ref)}>
            Decide
            <ArrowRight aria-hidden />
          </Button>
        )}
        {proposal ? (
          <Button variant="outline" className="h-14 w-full rounded-2xl text-base font-semibold sm:h-14" onClick={() => onOpen(decision.ref)}>
            Something else
          </Button>
        ) : null}
      </div>
      {proposal ? (
        <p data-authorizes className="mt-3 max-w-lg whitespace-pre-line [overflow-wrap:anywhere] text-sm text-pretty text-muted-foreground">
          <span className="font-medium text-strong">A yes means:</span> {decision.authorizes ?? `${decision.agentName} carries out this proposal, and nothing else.`}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 w-full max-w-lg rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}

      <div className="mt-2 flex w-full max-w-lg flex-wrap items-center justify-center gap-x-1 [&_[data-slot=button]]:min-h-11">
        <details className="group min-w-0 open:basis-full">
          <summary className="mx-auto flex min-h-11 w-fit cursor-pointer list-none items-center gap-1 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
            Why
            <ChevronDown className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
          </summary>
          <div className="grid gap-3 rounded-2xl bg-muted/50 p-4 text-left text-sm leading-relaxed text-foreground">
            <p>{decision.situation}</p>
            {decision.run.length ? <RunTrace steps={decision.run} compact /> : null}
            {proposal ? (
              <p className="text-muted-foreground">
                <span className="font-semibold">If you wait: </span>
                {decision.ifWaiting ?? "the proposal expires at the deadline. It is never treated as approved."}
              </p>
            ) : null}
          </div>
        </details>
        {proposal && onSkip && decision.reasons ? (
          <ReasonPicker label="Skip" question="Why skip it? Optional, but it tells the agent what to avoid." reasons={decision.reasons.skip} confirm="Skip" required={false} variant="ghost" onSubmit={(picked) => onSkip(decision, picked)} />
        ) : null}
      </div>
    </article>
  );
}
