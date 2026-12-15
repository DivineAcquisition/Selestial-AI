"use client";

/**
 * The agent's progress beside the conversation: what was asked, each action as it comes back, the one running
 * now and any decision it waits on. Read from the run record only (./execution). Rows that arrive while the page
 * is open enter once (LiveList); nothing replays when the page opens, and reduced motion shows the change still.
 */
import { useState } from "react";

import { AlertTriangle, Check, ChevronDown, Circle, Hand, Loader2, Minus } from "@/components/icons";
import { LiveList, LiveRow, LiveStatus } from "@/components/motion/live";
import { cn } from "@/lib/utils";

import { executionSteps, PHASE, progressWords, type Phase, type PlanStep, type RunLike, type StepState } from "./execution";

const MARK: Record<StepState, { icon: typeof Check; className: string; words: string }> = {
  done: { icon: Check, className: "border-success/30 bg-success/10 text-success", words: "Done" },
  working: { icon: Loader2, className: "border-brand-500/40 bg-brand-500/10 text-brand-300", words: "Working" },
  pending: { icon: Circle, className: "border-border bg-background text-muted-foreground/60", words: "Next" },
  approval: { icon: Hand, className: "border-warning/50 bg-warning/10 text-warning-foreground", words: "Needs your approval" },
  blocked: { icon: AlertTriangle, className: "border-destructive/30 bg-destructive/10 text-destructive", words: "Couldn't do this" },
  skipped: { icon: Minus, className: "border-border bg-muted text-muted-foreground", words: "Skipped" },
};

export const TONE = {
  brand: "bg-brand-500/10 text-brand-300",
  warn: "bg-warning/10 text-warning-foreground",
  good: "bg-success/10 text-success-foreground",
  bad: "bg-destructive/10 text-destructive",
  quiet: "bg-muted text-muted-foreground",
} as const;

/** The phase as a small chip whose words change in place when the run moves on. */
export function PhaseChip({ phase, className }: { phase: Phase; className?: string }) {
  const { words, tone } = PHASE[phase];
  return (
    <LiveStatus value={phase} className={cn("inline-grid", className)}>
      <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONE[tone])} data-phase={phase}>
        {phase === "generating" || phase === "updating" ? <Loader2 aria-hidden className="size-3 motion-safe:animate-spin" /> : null}
        {phase === "reviewing" || phase === "completed" ? <Check aria-hidden className="size-3" /> : null}
        {words}
      </span>
    </LiveStatus>
  );
}

function Mark({ state }: { state: StepState }) {
  const { icon: Icon, className } = MARK[state];
  return (
    <span className={cn("relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border", className)}>
      <Icon aria-hidden className={cn("size-3.5", state === "working" && "motion-safe:animate-spin", state === "pending" && "size-2.5")} />
    </span>
  );
}

function Steps({ steps, label }: { steps: PlanStep[]; label: string }) {
  return (
    <LiveList as="ol" ids={steps.map((step) => step.id)} label={label} className="grid">
      {(arrived) =>
        steps.map((step, index) => (
          <LiveRow key={step.id} arrived={arrived.has(step.id)} className="relative flex gap-3 pb-3 last:pb-0" data-state={step.state}>
            {index < steps.length - 1 ? <span aria-hidden className="absolute top-6 bottom-0 left-3 w-px bg-border" /> : null}
            <Mark state={step.state} />
            <span className="min-w-0 flex-1 pt-0.5">
              <span className={cn("block text-sm leading-snug wrap-anywhere", step.state === "pending" ? "text-muted-foreground" : "font-medium text-strong", step.state === "working" && "live-shimmer-text text-brand-300")}>
                {step.label}
              </span>
              {step.detail ? <span className="mt-0.5 block text-xs leading-snug text-muted-foreground wrap-anywhere">{step.detail}</span> : null}
            </span>
            {step.state !== "done" && step.state !== "pending" ? (
              <span className={cn("mt-0.5 shrink-0 self-start rounded-full px-2 py-0.5 text-2xs font-medium", step.state === "working" ? TONE.brand : step.state === "approval" ? TONE.warn : step.state === "blocked" ? TONE.bad : TONE.quiet)}>
                {MARK[step.state].words}
              </span>
            ) : (
              <span className="sr-only">{MARK[step.state].words}</span>
            )}
          </LiveRow>
        ))
      }
    </LiveList>
  );
}

/**
 * The whole plan, for the preview while the agent prepares work that has no visual output yet: what was asked,
 * the steps, then how it ended. The answer itself stays in the conversation.
 */
export function ExecutionPlan({ run, phase, request, agentName }: { run: RunLike; phase: Phase; request: string | null; agentName: string }) {
  const steps = executionSteps(run);
  const current = steps.find((step) => step.state === "working" || step.state === "approval");
  return (
    <section aria-label={agentName + " progress"} className="grid gap-5">
      <div>
        <p className="text-xs font-medium text-muted-foreground">You asked</p>
        <h3 className="mt-1 text-base leading-snug font-semibold text-strong wrap-anywhere">{request ?? "Your request"}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{progressWords(steps)}</p>
      </div>
      <p role="status" className="sr-only">
        {PHASE[phase].words}. {progressWords(steps)}.{current ? " " + current.label + "." : ""}
      </p>
      {steps.length ? (
        <div className="rounded-xl border border-border bg-card p-4">
          <Steps steps={steps} label={"What " + agentName + " is doing"} />
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> Getting started
        </p>
      )}
      {phase === "awaiting_approval" ? (
        <p className="rounded-xl bg-warning/10 px-4 py-3 text-sm text-warning-foreground">
          {agentName} is waiting for your decision in the conversation. Nothing that needs approval runs before you decide.
        </p>
      ) : null}
      {phase === "completed" ? <p className="text-sm text-muted-foreground">Finished. The answer and anything to review are in the conversation.</p> : null}
      {(phase === "failed" || phase === "stopped") && run.error ? (
        <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/60 px-4 py-3 text-sm text-muted-foreground">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {phase === "stopped" ? "Stopped: " : "Couldn't finish: "}
            {run.error}
          </span>
        </p>
      ) : null}
    </section>
  );
}

/**
 * The same steps folded into one line above an output the agent is changing ("Updating · Adding a question"),
 * opened on demand so the output keeps the space.
 */
export function ExecutionStrip({ run, phase, agentName }: { run: RunLike; phase: Phase; agentName: string }) {
  const [open, setOpen] = useState(phase === "awaiting_approval" || phase === "failed");
  const steps = executionSteps(run);
  if (!steps.length) return null;
  const current = steps.find((step) => step.state === "working" || step.state === "approval" || step.state === "blocked");
  return (
    <div className="border-b border-border px-4 py-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 rounded-md text-left text-xs focus-visible:outline-2 focus-visible:outline-brand-500">
        <PhaseChip phase={phase} />
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{current ? current.label : progressWords(steps)}</span>
        <span className="shrink-0 text-muted-foreground">{progressWords(steps)}</span>
        <ChevronDown aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <div className="mt-3 mb-1">
          <Steps steps={steps} label={"What " + agentName + " is doing"} />
        </div>
      ) : null}
    </div>
  );
}
