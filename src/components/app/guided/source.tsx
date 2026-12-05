"use client";

/**
 * Where a value came from, drawn as a small chip, using the selection system's one vocabulary (`Source` in
 * src/components/ui/selection/assist.tsx). `FieldSource` is the quiet line under a field; `SourceTag` is the same
 * words as a chip beside a heading or a list row. For shared values:
 *
 * - company: from company settings (one authoritative place, linked rather than copied)
 * - service / agreement: from an approved service or agreement
 * - agent: suggested; nothing uses it until someone approves it
 * - custom: customized for this workflow; it overrides the shared value until restored
 *
 * `RestoreShared` is the one way back from an override: it names the shared value it restores.
 */
import { Building2, CircleHelp, FileText, Globe, ListChecks, PenLine, PriceTagIcon, RotateCcw, ScrollTextIcon, Sparkles, UserCheckIcon, type LucideIcon } from "@/components/icons";
import { sourceWords, type Source, type SourceKind } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

const ICON: Record<SourceKind, LucideIcon> = {
  agent: Sparkles,
  onboarding: ListChecks,
  import: FileText,
  website: Globe,
  "needs-confirmation": CircleHelp,
  confirmed: UserCheckIcon,
  company: Building2,
  service: PriceTagIcon,
  agreement: ScrollTextIcon,
  custom: PenLine,
};

const LOOK: Partial<Record<SourceKind, string>> = {
  agent: "border-brand-500/30 bg-brand-950 text-brand-300",
  custom: "border-brand-500/40 bg-brand-500/10 text-strong",
  "needs-confirmation": "border-warning/40 bg-warning/8 text-warning-foreground",
};

/** A small label: icon plus words, never colour alone. */
export function SourceTag({ source, title, className }: { source: Source; title?: string; className?: string }) {
  const Icon = ICON[source.kind];
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", LOOK[source.kind] ?? "border-border bg-muted/60 text-muted-foreground", className)} title={title}>
      <Icon className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{sourceWords(source)}</span>
    </span>
  );
}

/** The way back from an override. Its words say what the shared value is, so nobody restores blind. */
export function RestoreShared({ onRestore, label, disabled, busy }: { onRestore: () => void; label: string; disabled?: boolean; busy?: boolean }) {
  return (
    <button
      type="button"
      onClick={onRestore}
      disabled={disabled || busy}
      className="inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-brand-300 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
    >
      <RotateCcw className="size-3.5" aria-hidden />
      {busy ? "Restoring…" : label}
    </button>
  );
}
