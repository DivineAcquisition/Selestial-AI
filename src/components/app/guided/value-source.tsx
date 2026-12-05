"use client";

import { Building2, CheckCircle2, PenLine, RotateCcw, ShieldCheck, Sparkles } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * Where a configured value comes from. Each kind names a fact the record holds:
 *
 *   company   the company's own settings (business hours, coverage, the company default standard)
 *   approved  an approved or published record (a service, an agreement, a published standard)
 *   suggested Selestial prepared it and nobody has approved it yet
 *   custom    a person changed it for this workflow, overriding the shared value
 *
 * A value with no source the record can name gets no chip. There is no generic "AI" label.
 */
export type ValueOrigin = "company" | "approved" | "suggested" | "custom";

const ORIGIN: Record<ValueOrigin, { word: string; icon: typeof Building2; tone: string }> = {
  company: { word: "From company settings", icon: Building2, tone: "text-muted-foreground" },
  approved: { word: "From an approved record", icon: ShieldCheck, tone: "text-success-foreground" },
  suggested: { word: "Suggested by Selestial", icon: Sparkles, tone: "text-brand-300" },
  custom: { word: "Customized here", icon: PenLine, tone: "text-warning-foreground" },
};

export function originWords(origin: ValueOrigin, label?: string): string {
  return label ?? ORIGIN[origin].word;
}

/** A quiet chip: an icon and words, so the origin never depends on color alone. */
export function ValueSource({ origin, label, className }: { origin: ValueOrigin; label?: string; className?: string }) {
  const look = ORIGIN[origin];
  const Icon = look.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs", look.tone, className)}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {originWords(origin, label)}
    </span>
  );
}

/**
 * A value that is shared by default and can be overridden on purpose. While it inherits, it shows the shared
 * value and where that lives, plus "Customize". Once it's overridden, it shows the custom value and the shared
 * value it replaces, plus "Restore". Both buttons only change the form's draft. The form's own save stores it.
 */
export function InheritedValue({
  label,
  shared,
  sharedFrom,
  overridden,
  onCustomize,
  onRestore,
  disabled,
  children,
  className,
}: {
  label: React.ReactNode;
  /** The shared value, in words. */
  shared: React.ReactNode;
  /** Where the shared value lives: "Company default standard v3". */
  sharedFrom: string;
  overridden: boolean;
  onCustomize: () => void;
  onRestore: () => void;
  disabled?: boolean;
  /** The controls for the custom value, shown only while overridden. */
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-2 rounded-xl border px-3.5 py-3", overridden ? "border-warning/50 bg-warning/[0.04]" : "border-border bg-card", className)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-strong">{label}</p>
          {overridden ? <ValueSource origin="custom" label="Customized here" /> : <ValueSource origin="company" label={`Inherited from ${sharedFrom}`} />}
        </div>
        {disabled ? null : overridden ? (
          <button type="button" onClick={onRestore} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
            <RotateCcw className="size-3.5" aria-hidden /> Restore shared value
          </button>
        ) : (
          <button type="button" onClick={onCustomize} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
            <PenLine className="size-3.5" aria-hidden /> Customize
          </button>
        )}
      </div>
      {overridden ? (
        <>
          {children}
          <p className="text-xs text-muted-foreground">
            Replaces the shared value: <span className="text-strong">{shared}</span>. Later changes to {sharedFrom} won&rsquo;t apply here until you restore it.
          </p>
        </>
      ) : (
        <p className="flex items-start gap-1.5 text-sm text-foreground">
          <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success-foreground" aria-hidden />
          <span>{shared}</span>
        </p>
      )}
    </div>
  );
}
