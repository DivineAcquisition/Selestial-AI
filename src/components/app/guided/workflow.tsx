"use client";

import { useId, useState } from "react";

import { CheckCircle2, ChevronDown, Clock, Hand, Lock, MessageSquareText, Sparkles, X, Zap } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * A readable workflow: what starts it, what happens, when, and where a person comes in. Steps run top to
 * bottom. Each step has a plain name and a one-line summary, and it opens into its own focused controls.
 *
 * Every editable step maps to a setting the backend already validates. A step whose behavior the code fixes
 * is marked "Set by Selestial" and opens into an explanation, never into controls that would pretend to change it.
 */
export type StepKind = "trigger" | "message" | "wait" | "action" | "person" | "stop";

const KIND: Record<StepKind, { word: string; icon: typeof Zap; mark: string }> = {
  trigger: { word: "Starts when", icon: Zap, mark: "border-brand-500/40 bg-brand-500/10 text-brand-300" },
  message: { word: "Message", icon: MessageSquareText, mark: "border-brand-500/40 bg-card text-brand-300" },
  wait: { word: "Wait", icon: Clock, mark: "border-border bg-card text-muted-foreground" },
  action: { word: "Selestial does", icon: Sparkles, mark: "border-brand-500/40 bg-card text-brand-300" },
  person: { word: "You decide", icon: Hand, mark: "border-warning/60 bg-warning/10 text-warning-foreground" },
  stop: { word: "Stops when", icon: X, mark: "border-border bg-muted text-muted-foreground" },
};

export type WorkflowStepSpec = {
  id: string;
  kind: StepKind;
  title: React.ReactNode;
  /** One line under the title: the step as it is set now ("2 days after the quote is sent"). */
  summary?: React.ReactNode;
  /** A short chip on the right: timing or a count. */
  meta?: React.ReactNode;
  /** The focused controls for this step. Leave it out for a step that only explains. */
  controls?: React.ReactNode;
  /** For a step the code fixes: why it can't be changed here. */
  fixed?: React.ReactNode;
  /** The step differs from what is saved. */
  changed?: boolean;
};

export function Workflow({ label, steps, footer, className, defaultOpen }: { label: string; steps: WorkflowStepSpec[]; footer?: React.ReactNode; className?: string; defaultOpen?: string }) {
  const [open, setOpen] = useState<string | null>(defaultOpen ?? null);
  return (
    <div className={cn("grid gap-0", className)}>
      <ol aria-label={label} className="grid">
        {steps.map((step, index) => (
          <WorkflowStep key={step.id} step={step} last={index === steps.length - 1} open={open === step.id} onToggle={() => setOpen(open === step.id ? null : step.id)} />
        ))}
      </ol>
      {footer ? <div className="mt-2 pl-11 text-xs text-muted-foreground">{footer}</div> : null}
    </div>
  );
}

function WorkflowStep({ step, last, open, onToggle }: { step: WorkflowStepSpec; last: boolean; open: boolean; onToggle: () => void }) {
  const kind = KIND[step.kind];
  const Icon = kind.icon;
  const panel = useId();
  const expandable = Boolean(step.controls || step.fixed);
  return (
    <li className="relative flex gap-3 pb-3 last:pb-0">
      {!last ? <span className="absolute top-9 left-[15px] h-[calc(100%-2.25rem)] w-px bg-border" aria-hidden /> : null}
      <span className={cn("relative z-10 mt-1 flex size-8 shrink-0 items-center justify-center rounded-full border", kind.mark)} aria-hidden>
        <Icon className="size-4" />
      </span>
      <div className={cn("min-w-0 flex-1 rounded-xl border bg-card", open ? "border-brand-500/50 shadow-[0_10px_30px_-22px_rgba(81,38,199,0.6)]" : "border-border")}>
        {expandable ? (
          <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={panel} className="flex w-full items-start gap-3 rounded-xl px-3.5 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
            <StepText step={step} kindWord={kind.word} />
            <ChevronDown className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
          </button>
        ) : (
          <div className="flex items-start gap-3 px-3.5 py-2.5">
            <StepText step={step} kindWord={kind.word} />
          </div>
        )}
        {open && expandable ? (
          <div id={panel} className="border-t border-border px-3.5 py-3">
            {step.fixed ? (
              <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
                <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span>{step.fixed}</span>
              </p>
            ) : null}
            {step.controls ? <div className={cn("grid gap-3", step.fixed && "mt-3")}>{step.controls}</div> : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

function StepText({ step, kindWord }: { step: WorkflowStepSpec; kindWord: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">{kindWord}</span>
        {step.fixed && !step.controls ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Lock className="size-3" aria-hidden /> Set by Selestial
          </span>
        ) : null}
        {step.changed ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-300">
            <CheckCircle2 className="size-3" aria-hidden /> Changed, not saved
          </span>
        ) : null}
      </span>
      <span className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="text-sm font-medium text-strong">{step.title}</span>
        {step.meta ? <span className="text-xs font-medium text-muted-foreground tabular-nums">{step.meta}</span> : null}
      </span>
      {step.summary ? <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{step.summary}</span> : null}
    </span>
  );
}

// ── Timing words, shared by every workflow ──────────────────────────────────────────────────────

/** "3 hours", "2 days", "1 day 6 hours". Hours in, words out. */
export function hoursWords(hours: number): string {
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  const dayWords = `${days} ${days === 1 ? "day" : "days"}`;
  return rest ? `${dayWords} ${rest} ${rest === 1 ? "hour" : "hours"}` : dayWords;
}

/** "15 minutes", "2 hours", "1 hour 30 minutes". */
export function minutesWords(minutes: number): string {
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const hourWords = `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return rest ? `${hourWords} ${rest} ${rest === 1 ? "minute" : "minutes"}` : hourWords;
}
