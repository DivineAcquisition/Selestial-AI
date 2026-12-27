"use client";

/**
 * A workflow as a readable vertical sequence: each step has a plain-language name and a one-line summary,
 * and opens to focused controls (when it runs, what it does, the message, timing, what stops it, and who
 * is involved). Steps that the implementation fixes are shown as explanations, never as editable controls.
 *
 * It renders what the caller says the backend does. It never invents a step, and it sends nothing: a
 * message preview is a preview.
 */
import { useId, useState } from "react";

import { ChevronDown, Clock, Hand, Lock, Mail, MessageSquareText, Sparkles, XCircle, Zap } from "@/components/icons";
import type { StepKind } from "@/lib/app/workflow-graph";
import { cn } from "@/lib/utils";

export type { StepKind };

export type WorkflowStep = {
  id: string;
  kind: StepKind;
  /** Plain words: "Quote sent", "Reminder 1", "Comes to you". */
  title: string;
  /** When it happens, in two or three words, over the title on a timeline: "After 2 days". */
  when?: string;
  /** One line shown while closed: "2 days after the quote", "Only if the customer hasn't answered". */
  summary?: React.ReactNode;
  /** Set when the implementation decides this step; the text says why, in the owner's terms. */
  fixed?: string;
  /** A marker beside the title, e.g. "Changed" or "Needs a decision". Words, not colour alone. */
  flag?: { label: string; tone: "changed" | "attention" | "info" };
  /** The step's focused controls and explanations, shown when it is open. */
  details?: React.ReactNode;
};

export const KIND_ICON: Record<StepKind, typeof Zap> = {
  trigger: Zap,
  message: MessageSquareText,
  wait: Clock,
  person: Hand,
  agent: Sparkles,
  end: XCircle,
};

export const KIND_WORDS: Record<StepKind, string> = {
  trigger: "Starts when",
  message: "Message",
  wait: "Wait",
  person: "A person decides",
  agent: "Selestial does",
  end: "Ends",
};

const FLAG_CLASS = {
  changed: "border-brand-500/40 bg-brand-500/10 text-brand-300",
  attention: "border-warning/50 bg-warning/10 text-warning-foreground",
  info: "border-border bg-muted text-muted-foreground",
} as const;

/** One vertical sequence. At most one step is open at a time, so the page stays short. */
export function WorkflowSteps({ steps, label, defaultOpen = null, className }: { steps: readonly WorkflowStep[]; label: string; defaultOpen?: string | null; className?: string }) {
  const [open, setOpen] = useState<string | null>(defaultOpen);
  const base = useId();
  return (
    <ol aria-label={label} className={cn("relative grid gap-0", className)}>
      {steps.map((step, index) => {
        const Icon = KIND_ICON[step.kind];
        const isOpen = open === step.id;
        const panelId = `${base}-${step.id}`;
        const last = index === steps.length - 1;
        const expandable = Boolean(step.details || step.fixed);
        return (
          <li key={step.id} className="relative grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3">
            {/* The line between steps is decoration; the list order carries the sequence. */}
            {!last ? <span aria-hidden className="absolute top-9 bottom-0 left-[1.0625rem] w-px bg-border" /> : null}
            <span aria-hidden className={cn("relative z-[1] mt-1 flex size-9 items-center justify-center rounded-full border bg-card", step.kind === "person" ? "border-brand-500/50 text-brand-300" : step.kind === "end" ? "border-border text-muted-foreground" : "border-border text-strong")}>
              <Icon className="size-4" aria-hidden />
            </span>
            <div className={cn("min-w-0", last ? "pb-0" : "pb-3")}>
              {expandable ? (
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => setOpen(isOpen ? null : step.id)}
                  className={cn("flex w-full items-start gap-2 rounded-xl px-3 py-2 text-left transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-brand-500 motion-reduce:transition-none", isOpen ? "bg-muted/60" : "")}
                >
                  <StepHeading step={step} />
                  <ChevronDown aria-hidden className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none", isOpen ? "rotate-180" : "")} />
                </button>
              ) : (
                <div className="flex items-start gap-2 px-3 py-2">
                  <StepHeading step={step} />
                </div>
              )}
              {expandable && isOpen ? (
                <div id={panelId} className="mx-3 mt-1 mb-1 grid gap-3 rounded-xl border border-border bg-background p-3.5">
                  {step.fixed ? (
                    <p className="flex items-start gap-2 text-xs text-muted-foreground">
                      <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                      <span>{step.fixed}</span>
                    </p>
                  ) : null}
                  {step.details}
                </div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function StepHeading({ step }: { step: WorkflowStep }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="sr-only">{KIND_WORDS[step.kind]}: </span>
        <span className="text-sm font-semibold text-strong">{step.title}</span>
        {step.fixed ? (
          <span className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 text-2xs text-muted-foreground">
            <Lock aria-hidden className="size-3" /> Fixed
          </span>
        ) : null}
        {step.flag ? <span className={cn("rounded-md border px-1.5 text-2xs font-medium", FLAG_CLASS[step.flag.tone])}>{step.flag.label}</span> : null}
      </span>
      {step.summary ? <span className="mt-0.5 block text-xs text-muted-foreground">{step.summary}</span> : null}
    </span>
  );
}

/** A labeled row inside an open step: "Runs when", "Stops when", "Who is involved". */
export function StepFact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:gap-3">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="min-w-0 text-sm text-strong">{children}</div>
    </div>
  );
}

/** What ends a step early, as the backend enforces it. */
export function StopConditions({ conditions }: { conditions: readonly string[] }) {
  return (
    <StepFact label="Stops early when">
      <ul className="grid list-disc gap-0.5 pl-4 text-sm">
        {conditions.map((condition) => (
          <li key={condition}>{condition}</li>
        ))}
      </ul>
    </StepFact>
  );
}

/**
 * The words a customer or cleaner would receive, drawn from the real template. `{link}` is shown as a
 * labelled link chip. It is labelled a preview, and nothing here can send it.
 */
export function MessagePreview({ body, channel, note, linkLabel = "link" }: { body: string; channel: "sms" | "email"; note?: string; /** What the `{link}` opens, in words: "quote link", "feedback link". */ linkLabel?: string }) {
  const parts = body.split(/(\{link\}|\{qualityLink\})/g);
  return (
    <figure className="grid gap-1.5">
      <figcaption className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {channel === "sms" ? <MessageSquareText aria-hidden className="size-3.5" /> : <Mail aria-hidden className="size-3.5" />}
        Preview of the {channel === "sms" ? "text" : "email"} · nothing is sent from here
      </figcaption>
      <blockquote className={cn("max-w-md rounded-2xl border border-border bg-card px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-line text-strong", channel === "sms" ? "rounded-bl-md" : "")}>
        {parts.map((part, index) =>
          part === "{link}" || part === "{qualityLink}" ? (
            <span key={index} className="mx-0.5 inline-flex items-center rounded-md bg-brand-500/10 px-1.5 text-xs font-medium text-brand-300">
              {linkLabel}
            </span>
          ) : (
            <span key={index}>{part}</span>
          ),
        )}
      </blockquote>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </figure>
  );
}
