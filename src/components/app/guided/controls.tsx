"use client";

import { useId, useState } from "react";

import { ChevronDown, Clock, GearIcon, HistoryIcon, Plug, ShieldCheck, Split, WrenchIcon } from "@/components/icons";
import { SegmentedControl, SelectionCards } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

// ── Detailed controls ───────────────────────────────────────────────────────────────────────────

/** The six kinds of detail, named the same way on every screen. */
export type DetailKind = "timing" | "conditions" | "permissions" | "overrides" | "versions" | "diagnostics";

const DETAIL: Record<DetailKind, { title: string; icon: typeof Clock }> = {
  timing: { title: "Timing and limits", icon: Clock },
  conditions: { title: "Conditions and exceptions", icon: Split },
  permissions: { title: "Permissions", icon: ShieldCheck },
  overrides: { title: "Per-workflow overrides", icon: WrenchIcon },
  versions: { title: "Version history", icon: HistoryIcon },
  diagnostics: { title: "Connection diagnostics", icon: Plug },
};

/**
 * The secondary layer of a screen. It's labeled in words (never only an icon) and closed by default, so the
 * everyday view stays short while every control remains one click away.
 */
export function DetailedControls({ children, title = "Detailed controls", lead, className }: { children: React.ReactNode; title?: string; lead?: React.ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn("grid gap-2", className)}>
      <div className="flex items-center gap-2 pt-2">
        <GearIcon className="size-4 text-muted-foreground" aria-hidden />
        <h2 className="font-heading text-base tracking-tight text-strong">{title}</h2>
      </div>
      {lead ? <p className="-mt-1 text-xs text-muted-foreground">{lead}</p> : null}
      <div className="grid gap-2">{children}</div>
    </section>
  );
}

/** One detailed section. `id` lets a link elsewhere ("Change timing") open and scroll to it. */
export function DetailSection({ kind, title, summary, children, id, defaultOpen = false }: { kind: DetailKind; title?: string; summary?: React.ReactNode; children: React.ReactNode; id?: string; defaultOpen?: boolean }) {
  const look = DETAIL[kind];
  const Icon = look.icon;
  const [open, setOpen] = useState(defaultOpen || (typeof window !== "undefined" && Boolean(id) && window.location.hash === `#${id}`));
  const panel = useId();
  return (
    <div id={id} className="scroll-mt-24 rounded-xl border border-border bg-card">
      <h3>
        <button type="button" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-strong">{title ?? look.title}</span>
            {summary ? <span className="block text-xs text-muted-foreground">{summary}</span> : null}
          </span>
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
        </button>
      </h3>
      {/* Kept mounted while closed, so unsaved edits inside survive closing it. `hidden` removes it from view and from assistive technology. */}
      <div id={panel} hidden={!open} className="border-t border-border p-3.5">
        {children}
      </div>
    </div>
  );
}

// ── Focused questions ────────────────────────────────────────────────────────────────────────────

export const DECIDE_LATER = "__later" as const;

/**
 * One essential question. Cards for a few rich choices, a segmented control for short ones. An optional
 * question can offer "Decide later". A required one says what an empty answer blocks, so the owner knows why
 * it's asked.
 */
export function FocusedQuestion<V extends string>({
  question,
  hint,
  options,
  value,
  onChange,
  variant = "cards",
  required,
  blocks,
  allowLater,
  disabled,
  columns = 2,
}: {
  question: string;
  hint?: React.ReactNode;
  options: readonly { value: V; label: string; description?: string }[];
  value: V | typeof DECIDE_LATER | null;
  onChange: (value: V | typeof DECIDE_LATER) => void;
  variant?: "cards" | "segmented";
  required?: boolean;
  /** For a required question: what can't happen until it's answered. */
  blocks?: string;
  allowLater?: boolean;
  disabled?: boolean;
  columns?: 1 | 2 | 3;
}) {
  const id = useId();
  const all = allowLater && !required ? [...options, { value: DECIDE_LATER as V | typeof DECIDE_LATER, label: "Decide later", description: "Selestial leaves this open and won't guess." }] : options;
  const empty = value === null;
  return (
    <fieldset className="grid gap-2" aria-describedby={hint || (required && empty && blocks) ? `${id}-hint` : undefined}>
      <legend className="text-sm font-medium text-strong">
        {question}
        {required ? <span className="ml-1 text-xs font-normal text-muted-foreground">(needed)</span> : null}
      </legend>
      {hint || (required && empty && blocks) ? (
        <p id={`${id}-hint`} className={cn("text-xs", required && empty && blocks ? "text-warning-foreground" : "text-muted-foreground")}>
          {required && empty && blocks ? `Until this is answered, ${blocks}.` : hint}
        </p>
      ) : null}
      {variant === "segmented" ? (
        <SegmentedControl hideLabel label={question} value={value ?? ""} onChange={(next) => onChange(next)} options={all.map((o) => ({ id: o.value, label: o.label, hint: o.description }))} disabled={disabled} />
      ) : (
        <SelectionCards type="single" aria-label={question} value={value} onValueChange={(next) => onChange(next)} options={all.map((o) => ({ value: o.value, label: o.label, description: o.description }))} columns={columns} disabled={disabled} />
      )}
    </fieldset>
  );
}
