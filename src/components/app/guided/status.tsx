"use client";

/**
 * Two small status vocabularies shared by every guided screen.
 *
 * DraftState: where an edit stands against what is saved. "Changed elsewhere" is the stale state: the record moved
 * since this person loaded it, so their save was refused rather than overwriting someone else's work.
 *
 * WorkStatus: what persisted backend work is doing. It only ever shows a state the caller read from a record; it
 * never animates progress it cannot see, and "Completed" is shown only for work the record says completed.
 */
import { Check, CircleDashed, Clock, Hand, Loader2, RotateCcw, TriangleAlert, XCircle, type LucideIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

export type DraftStateKind = "saved" | "unsaved" | "saving" | "stale" | "invalid";

const DRAFT: Record<DraftStateKind, { icon: LucideIcon; words: string; tone: string }> = {
  saved: { icon: Check, words: "Saved", tone: "text-success-foreground" },
  unsaved: { icon: CircleDashed, words: "Changes not saved yet", tone: "text-muted-foreground" },
  saving: { icon: Loader2, words: "Saving…", tone: "text-muted-foreground" },
  stale: { icon: RotateCcw, words: "Changed elsewhere. Reload to see the latest before saving again.", tone: "text-warning-foreground" },
  invalid: { icon: TriangleAlert, words: "Fix the marked items to save", tone: "text-warning-foreground" },
};

export function DraftState({ state, words, className }: { state: DraftStateKind; words?: string; className?: string }) {
  const look = DRAFT[state];
  const Icon = look.icon;
  return (
    <span role="status" className={cn("inline-flex items-center gap-1.5 text-sm", look.tone, className)}>
      <Icon className={cn("size-4 shrink-0", state === "saving" && "motion-safe:animate-spin")} aria-hidden />
      {words ?? look.words}
    </span>
  );
}

export type WorkStatusKind = "queued" | "running" | "waiting_info" | "waiting_approval" | "completed" | "failed" | "partial";

const WORK: Record<WorkStatusKind, { icon: LucideIcon; words: string; tone: string }> = {
  queued: { icon: Clock, words: "Queued", tone: "border-border bg-muted/60 text-muted-foreground" },
  running: { icon: Loader2, words: "Running", tone: "border-brand-500/30 bg-brand-500/10 text-strong" },
  waiting_info: { icon: Hand, words: "Waiting on information", tone: "border-warning/40 bg-warning/8 text-warning-foreground" },
  waiting_approval: { icon: Hand, words: "Waiting on approval", tone: "border-warning/40 bg-warning/8 text-warning-foreground" },
  completed: { icon: Check, words: "Completed", tone: "border-success/40 bg-success/8 text-success-foreground" },
  failed: { icon: XCircle, words: "Failed", tone: "border-destructive/40 bg-destructive/8 text-destructive-foreground" },
  partial: { icon: TriangleAlert, words: "Partly completed", tone: "border-warning/40 bg-warning/8 text-warning-foreground" },
};

export function WorkStatus({ status, words, className }: { status: WorkStatusKind; words?: string; className?: string }) {
  const look = WORK[status];
  const Icon = look.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", look.tone, className)}>
      <Icon className={cn("size-3", status === "running" && "motion-safe:animate-spin")} aria-hidden />
      {words ?? look.words}
    </span>
  );
}
