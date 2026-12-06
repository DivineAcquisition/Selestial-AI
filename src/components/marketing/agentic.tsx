"use client";

/**
 * The public site's small set of agent-work pieces, used the same way on the homepage and the agent pages:
 * task progress, evidence chips, the handoff trail, the output frame, the owner-decision card, the business
 * context preview and an agent's availability. They draw what they are given and call nothing.
 *
 * Colour: violet marks the active step and selection; green, amber and red mean status only.
 */
import { useId, useState, type ReactNode } from "react";

import { ArrowRight, CalendarIcon as CalendarGlyph, CheckCircle2, Circle, Clock, Hand, Loader2, MapPin, PriceTagIcon, ScrollTextIcon, Users, type LucideIcon } from "@/components/icons";
import { AgentMark, AgentName } from "@/components/marketing/agent-mark";
import { Badge } from "@/components/ui/badge";
import type { Availability, AgentId } from "@/lib/marketing/catalog";
import type { StepStatus } from "@/lib/marketing/demo-state";
import type { Tone } from "@/lib/marketing/scenarios";
import { cn } from "@/lib/utils";

export const panelLabel = "text-[11px] font-semibold tracking-[0.14em] text-[#5126c7] uppercase";

const STATUS: Record<StepStatus, { label: string; icon: LucideIcon; tone: string }> = {
  done: { label: "Done", icon: CheckCircle2, tone: "text-success" },
  working: { label: "Working", icon: Loader2, tone: "text-[#5126c7]" },
  waiting: { label: "Waiting", icon: Clock, tone: "text-warning-foreground" },
  owner: { label: "Needs you", icon: Hand, tone: "text-warning-foreground" },
  pending: { label: "Not started", icon: Circle, tone: "text-muted-foreground/60" },
};

export type ProgressStep = { id: string; label: string; status: StepStatus; agent?: AgentId; note?: string; doneLabel?: string };

/** A task's steps, each with a plain state. Every step is always drawn, so the list never changes height. */
export function TaskProgress({ steps, animate = true, className }: { steps: ProgressStep[]; animate?: boolean; className?: string }) {
  return (
    <ol className={cn("grid gap-1.5", className)}>
      {steps.map((step) => {
        const status = STATUS[step.status];
        const Icon = status.icon;
        const current = step.status === "working" || step.status === "waiting" || step.status === "owner";
        return (
          <li
            key={step.id}
            aria-current={current ? "step" : undefined}
            className={cn(
              "flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm leading-snug transition-colors duration-300 motion-reduce:transition-none",
              step.status === "owner" ? "border-warning/50 bg-warning/[0.07]" : current ? "border-brand-500/40 bg-[#eee8ff]" : "border-transparent",
              step.status === "pending" ? "text-muted-foreground" : "text-strong",
            )}
          >
            <Icon className={cn("mt-px size-4 shrink-0", status.tone, step.status === "working" && animate && "motion-safe:animate-spin")} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block">{step.label}</span>
              {step.note && (current || step.status === "done") ? <span className="mt-0.5 block text-xs text-muted-foreground">{step.note}</span> : null}
            </span>
            {step.agent ? <AgentMark id={step.agent} size="sm" /> : null}
            <span className={cn("shrink-0 text-[11px] font-medium", current ? status.tone : "sr-only")}>{step.status === "done" && step.doneLabel ? step.doneLabel : status.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export type Evidence = { id: string; label: string; detail: string };

/**
 * The business information an agent used. Each chip opens to its detail on click or Enter, never on hover.
 * `active` marks the chips the current step is using.
 */
export function EvidenceChips({ items, active = [], className }: { items: Evidence[]; active?: string[]; className?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const base = useId();
  const shown = items.find((item) => item.id === open);
  return (
    <div className={className}>
      <ul className="flex flex-wrap gap-1.5">
        {items.map((item) => {
          const on = active.includes(item.id);
          const expanded = open === item.id;
          return (
            <li key={item.id}>
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={`${base}-detail`}
                onClick={() => setOpen(expanded ? null : item.id)}
                className={cn(
                  "inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 py-1 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500",
                  expanded ? "border-brand-500 bg-[#e2d9ff] text-[#3f1d9e]" : on ? "border-brand-500/50 bg-[#eee8ff] text-[#3f1d9e]" : "border-border bg-card text-strong hover:border-brand-500/40",
                )}
              >
                <CheckCircle2 className={cn("size-3.5 shrink-0", on || expanded ? "text-[#5126c7]" : "text-muted-foreground")} aria-hidden />
                {item.label}
              </button>
            </li>
          );
        })}
      </ul>
      <p id={`${base}-detail`} aria-live="polite" className={cn("mt-2 min-h-[2.5rem] rounded-md text-xs leading-relaxed", shown ? "border border-border bg-background px-2.5 py-2 text-strong" : "text-muted-foreground")}>
        {shown ? shown.detail : "Open any item to see what it was."}
      </p>
    </div>
  );
}

export type Handoff = { agent: AgentId; label: string; detail?: string };

/**
 * One responsibility passed from agent to agent. Only the connector into the active step moves; with reduced
 * motion, nothing moves and the active step is marked by colour and text alone.
 */
export function HandoffTrail({ steps, active, animate = true, orientation = "responsive", className }: { steps: Handoff[]; active: number; animate?: boolean; orientation?: "responsive" | "vertical"; className?: string }) {
  const horizontal = orientation === "responsive";
  return (
    <ol className={cn("grid gap-2", horizontal && "lg:auto-cols-fr lg:grid-flow-col lg:gap-0", className)}>
      {steps.map((step, index) => {
        const state = index < active ? "done" : index === active ? "active" : "next";
        return (
          <li key={`${step.agent}-${index}`} aria-current={state === "active" ? "step" : undefined} className={cn("relative flex gap-3", horizontal && "lg:flex-col lg:gap-2 lg:pr-4")}>
            {index > 0 ? (
              <span aria-hidden className={cn("absolute -top-2 left-[17px] h-2 w-px bg-border", horizontal && "lg:top-[17px] lg:-left-4 lg:h-px lg:w-4")}>
                <span className={cn("absolute inset-0 origin-top bg-brand-500", horizontal && "lg:origin-left", state === "next" ? "scale-0" : "scale-100", state === "active" && animate && "motion-safe:animate-[handoff_0.6s_ease-out]")} />
              </span>
            ) : null}
            <span className={cn("relative grid size-9 shrink-0 place-items-center rounded-full border bg-card transition-colors duration-300 motion-reduce:transition-none", state === "active" ? "border-brand-500 ring-4 ring-brand-500/15" : state === "done" ? "border-brand-500/40" : "border-border")}>
              <AgentMark id={step.agent} size="sm" />
            </span>
            <span className="min-w-0 pt-0.5">
              <span className="flex flex-wrap items-center gap-x-2 text-xs">
                <AgentName id={step.agent} className="text-xs" />
                <span className={cn("font-medium", state === "active" ? "text-[#5126c7]" : state === "done" ? "text-success-foreground" : "text-muted-foreground")}>{state === "active" ? "Now" : state === "done" ? "Done" : "Next"}</span>
              </span>
              <span className={cn("mt-0.5 block text-sm leading-snug", state === "next" ? "text-muted-foreground" : "text-strong")}>{step.label}</span>
              {step.detail ? <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{step.detail}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const TONE: Record<Tone, "info" | "success" | "warning"> = { info: "info", success: "success", warning: "warning" };

/** The useful thing the work produced, in a frame that keeps its size while the work is still going. */
export function OutputFrame({ title, status, ready, placeholder, minHeight = "min-h-[22rem]", children }: { title: string; status?: { label: string; tone: Tone } | null; ready: boolean; placeholder: string; minHeight?: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col", minHeight)}>
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-2">
        <p className={panelLabel}>{title}</p>
        {status ? (
          <Badge variant={TONE[status.tone]} size="sm" aria-live="polite">
            {status.label}
          </Badge>
        ) : null}
      </div>
      <div className="mt-3 flex-1">
        {ready ? (
          <div className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">{children}</div>
        ) : (
          <div className="flex h-full min-h-48 items-center justify-center rounded-xl border border-dashed border-border bg-background/60 px-6 text-center text-sm text-muted-foreground">{placeholder}</div>
        )}
      </div>
    </div>
  );
}

/** A decision the agent brought to a person, and why. A picture: the real one is in Approvals. */
export function OwnerDecisionCard({ agent, title, why, decided, decidedLabel = "Approved by you" }: { agent: AgentId; title: string; why: string; decided: boolean; decidedLabel?: string }) {
  return (
    <div className={cn("rounded-xl border p-3.5 transition-colors duration-300 motion-reduce:transition-none", decided ? "border-success/40 bg-success/[0.06]" : "border-warning/50 bg-warning/[0.07]")}>
      <div className="flex items-start gap-3">
        <AgentMark id={agent} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-strong">{title}</p>
            <Badge variant={decided ? "success" : "warning"} size="sm">
              {decided ? <CheckCircle2 aria-hidden /> : <Hand aria-hidden />}
              {decided ? decidedLabel : "Needs you"}
            </Badge>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            <span className="font-medium text-strong">Why you: </span>
            {why}
          </p>
        </div>
      </div>
    </div>
  );
}

const CONTEXT_ICON = { services: PriceTagIcon, availability: CalendarGlyph, area: MapPin, policies: ScrollTextIcon, history: Users } as const;
export type ContextRow = { id: keyof typeof CONTEXT_ICON; label: string; value: string; feeds: AgentId[] };

/** The records an agent reads before it acts, and which agents read each one. */
export function BusinessContextPreview({ rows, className }: { rows: ContextRow[]; className?: string }) {
  return (
    <ul className={cn("grid gap-2", className)}>
      {rows.map((row) => {
        const Icon = CONTEXT_ICON[row.id];
        return (
          <li key={row.id} className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-md border border-border bg-background text-[#5126c7]" aria-hidden>
              <Icon className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-muted-foreground">{row.label}</span>
              <span className="block truncate text-sm font-medium text-strong">{row.value}</span>
            </span>
            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex shrink-0 -space-x-1.5" aria-label={`Read by ${row.feeds.length} agents`}>
              {row.feeds.map((agent) => (
                <AgentMark key={agent} id={agent} size="sm" />
              ))}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Whether an agent is included, a bonus, or not available, in the same words everywhere. */
export function AvailabilityBadge({ availability, className }: { availability: Availability; className?: string }) {
  const variant = availability.kind === "included" ? "success" : "outline";
  return (
    <Badge variant={variant} size="sm" className={cn(availability.kind === "early_bonus" && "border-[#6838ef]/35 text-[#5126c7]", className)}>
      {availability.label}
    </Badge>
  );
}
