"use client";

/**
 * A prepared workflow, read top to bottom: "Quote sent → Reminder 1 after 2 days → Reminder 2 five days later →
 * Comes to you". Each step has a plain-language name and, when the backend really lets the owner change it, an Edit
 * button that opens focused controls under the step (timing, message preview, stop conditions, who decides).
 *
 * A step the implementation fixes is shown as an explanation, never as a control: `fixed` says why it is the way it is.
 * Owners never start from an empty canvas; every sequence here is one Selestial already runs.
 *
 * Built on the same vertical rail as RunTrace (src/components/app/run-trace.tsx) so a workflow and a run of it read
 * alike. One step is open at a time, so the page stays short. Status is never colour alone: every step has an icon and
 * words.
 */
import { useId, useState } from "react";

import { CheckCircle2, Clock, Eye, Hand, LightningIcon, MessageSquareText, PenLine, TriangleAlert, X, type LucideIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

export type WorkflowStepKind = "trigger" | "message" | "wait" | "person" | "end";

export type WorkflowStep = {
  id: string;
  kind: WorkflowStepKind;
  /** Plain-language name: "Reminder 1", "Quote sent", "Comes to you". */
  title: string;
  /** One short line under the name: when it happens, what it does. */
  detail?: React.ReactNode;
  /** Something to scan beside the name, such as the permission level that governs the step. */
  tag?: React.ReactNode;
  /** The step is fixed by how Selestial works. The words say why; there is no Edit button. */
  fixed?: string;
  /** Focused controls for the step. Only for what the backend validates and uses. */
  controls?: React.ReactNode;
  /** The button's word: "Edit" when the step has settings, "Preview" when it only shows the message. */
  controlsLabel?: "Edit" | "Preview" | "Details";
  /** What would stop this step from saving, shown on the step so it is found without opening it. */
  problem?: string | null;
};

const MARK: Record<WorkflowStepKind, { icon: LucideIcon; word: string; ring: string }> = {
  trigger: { icon: LightningIcon, word: "Starts when", ring: "border-brand-500/40 bg-brand-500/10 text-brand-300" },
  message: { icon: MessageSquareText, word: "Message", ring: "border-brand-500/40 bg-brand-500/10 text-brand-300" },
  wait: { icon: Clock, word: "Wait", ring: "border-border bg-background text-muted-foreground" },
  person: { icon: Hand, word: "A person decides", ring: "border-warning/50 bg-warning/10 text-warning-foreground" },
  end: { icon: CheckCircle2, word: "Ends", ring: "border-border bg-muted text-muted-foreground" },
};

export function WorkflowSequence({ label, steps, footer, className }: { label: string; steps: readonly WorkflowStep[]; footer?: React.ReactNode; className?: string }) {
  const base = useId();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className={cn("grid gap-3", className)}>
      <ol className="grid" aria-label={label}>
        {steps.map((step, index) => {
          const look = MARK[step.kind];
          const Icon = look.icon;
          const expanded = open === step.id && Boolean(step.controls);
          const panelId = `${base}-${step.id}`;
          const last = index === steps.length - 1;
          return (
            <li key={step.id} className="relative flex gap-3 pb-3 last:pb-0">
              {!last ? <span className="absolute left-[15px] top-8 h-[calc(100%-2rem)] w-px bg-border" aria-hidden /> : null}
              <span className={cn("relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full border", look.ring)}>
                <Icon className="size-4" aria-hidden />
                <span className="sr-only">{look.word}:</span>
              </span>
              <div className={cn("min-w-0 flex-1 rounded-xl border px-3 py-2", expanded ? "border-brand-500/40 bg-card" : step.problem ? "border-warning/50 bg-warning/5" : "border-transparent")}>
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-strong">
                      {step.title}
                      {step.tag}
                    </p>
                    {step.detail ? <p className="text-xs leading-relaxed text-muted-foreground">{step.detail}</p> : null}
                  </div>
                  {step.controls ? (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={panelId}
                      onClick={() => setOpen(expanded ? null : step.id)}
                      className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-brand-300 hover:bg-brand-500/10 focus-visible:outline-2 focus-visible:outline-brand-500"
                    >
                      {expanded ? <X className="size-3.5" aria-hidden /> : (step.controlsLabel ?? "Edit") === "Edit" ? <PenLine className="size-3.5" aria-hidden /> : <Eye className="size-3.5" aria-hidden />}
                      {expanded ? "Done" : (step.controlsLabel ?? "Edit")}
                      <span className="sr-only"> {step.title}</span>
                    </button>
                  ) : null}
                </div>
                {step.problem ? (
                  <p className="mt-1 flex items-start gap-1.5 text-xs font-medium text-warning-foreground">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {step.problem}
                  </p>
                ) : null}
                {step.fixed ? <p className="mt-1 text-xs text-muted-foreground">{step.fixed}</p> : null}
                {step.controls ? (
                  <div id={panelId} hidden={!expanded} className="mt-3 grid gap-3 border-t border-border pt-3">
                    {expanded ? step.controls : null}
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {footer ? <div className="pl-11 text-xs leading-relaxed text-muted-foreground">{footer}</div> : null}
    </div>
  );
}

/** A message exactly as it would go out, for a sample customer. Nothing is sent from a preview. */
export function MessagePreview({ channel, body, note }: { channel: "sms" | "email"; body: string; note?: string }) {
  return (
    <figure className="grid gap-1">
      <figcaption className="text-[11px] font-medium text-muted-foreground">{channel === "sms" ? "Text preview" : "Email preview"} · sample customer · not sent</figcaption>
      <p className="whitespace-pre-line rounded-xl rounded-tl-sm border border-border bg-muted px-3 py-2 text-xs leading-relaxed text-strong">{body}</p>
      {note ? <p className="text-[11px] text-muted-foreground">{note}</p> : null}
    </figure>
  );
}
