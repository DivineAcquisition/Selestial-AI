"use client";

import { AlertTriangle, CheckCircle2, CircleDollarSign, Clock, Hand, Loader2, Mail, RefreshCw, Users, XCircle } from "@/components/icons";
import { cn } from "@/lib/utils";

// ── Change review ────────────────────────────────────────────────────────────────────────────────

/** Who hears about a change. "none" is a real answer and is shown, so silence is never assumed. */
export type Audience = "none" | "customers" | "cleaners" | "customers_and_cleaners" | "team";

const AUDIENCE_WORDS: Record<Audience, string> = {
  none: "Nobody is messaged by saving this.",
  customers: "Customers may receive messages.",
  cleaners: "Cleaners may receive messages.",
  customers_and_cleaners: "Customers and cleaners may receive messages.",
  team: "Only your team is notified.",
};

export type ChangeLine = { label: React.ReactNode; before?: React.ReactNode; after: React.ReactNode };

/**
 * What a consequential change will do, before it's made: the changes themselves, the records or future work
 * they reach, who gets messages, any cost the system actually knows, and what still needs approval. A cost
 * passed as `null` is shown as unknown, never as zero.
 */
export function ChangeReview({
  title = "Review before saving",
  changes,
  affects,
  audience,
  cost,
  approval,
  className,
}: {
  title?: string;
  changes: ChangeLine[];
  /** Plain sentences: "Visits scheduled after you save use version 4. Visits already scheduled keep version 3." */
  affects?: React.ReactNode[];
  audience: Audience;
  /** Words for a known charge or usage; `null` when the system does not know it. Leave it out when there is none. */
  cost?: React.ReactNode | null;
  /** What still waits for a person after this is saved. */
  approval?: React.ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={cn("grid gap-3 rounded-xl border border-border bg-card p-3.5", className)}>
      <h3 className="text-sm font-semibold text-strong">{title}</h3>
      {changes.length === 0 ? (
        <p className="text-sm text-muted-foreground">No changes yet.</p>
      ) : (
        <ul className="grid gap-1.5">
          {changes.map((line, index) => (
            <li key={index} className="grid gap-0.5 text-sm sm:grid-cols-[minmax(0,12rem)_1fr] sm:gap-3">
              <span className="text-muted-foreground">{line.label}</span>
              <span className="text-strong">
                {line.before !== undefined ? (
                  <>
                    <span className="text-muted-foreground line-through decoration-1">{line.before}</span>
                    <span className="sr-only"> changes to </span>
                    <span aria-hidden> → </span>
                  </>
                ) : null}
                {line.after}
              </span>
            </li>
          ))}
        </ul>
      )}
      <ul className="grid gap-1.5 border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground">
        {(affects ?? []).map((line, index) => (
          <li key={index} className="flex items-start gap-2">
            <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>{line}</span>
          </li>
        ))}
        <li className="flex items-start gap-2">
          {audience === "none" ? <Users className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : <Mail className="mt-0.5 size-3.5 shrink-0 text-brand-300" aria-hidden />}
          <span className={audience === "none" ? "" : "text-strong"}>{AUDIENCE_WORDS[audience]}</span>
        </li>
        {cost !== undefined ? (
          <li className="flex items-start gap-2">
            <CircleDollarSign className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>{cost === null ? "Cost: not known yet. Selestial doesn't treat an unknown cost as zero." : cost}</span>
          </li>
        ) : null}
        {approval ? (
          <li className="flex items-start gap-2">
            <Hand className="mt-0.5 size-3.5 shrink-0 text-warning-foreground" aria-hidden />
            <span>{approval}</span>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

// ── Execution status ─────────────────────────────────────────────────────────────────────────────

/**
 * The state of work that runs in the background, taken from its persisted record. Map a record's own
 * states onto these. Never compute "running" from a timer.
 */
export type RunState = "queued" | "running" | "waiting" | "completed" | "failed" | "partial";

const RUN: Record<RunState, { word: string; icon: typeof CheckCircle2; tone: string; spin?: boolean }> = {
  queued: { word: "Queued", icon: Clock, tone: "border-border bg-muted text-muted-foreground" },
  running: { word: "Running", icon: Loader2, tone: "border-brand-500/40 bg-brand-500/10 text-brand-300", spin: true },
  waiting: { word: "Waiting", icon: Hand, tone: "border-warning/50 bg-warning/10 text-warning-foreground" },
  completed: { word: "Completed", icon: CheckCircle2, tone: "border-success/40 bg-success/10 text-success-foreground" },
  failed: { word: "Failed", icon: XCircle, tone: "border-destructive/40 bg-destructive/10 text-destructive-foreground" },
  partial: { word: "Partly done", icon: AlertTriangle, tone: "border-warning/50 bg-warning/10 text-warning-foreground" },
};

export function RunStatusBadge({ state, label, className }: { state: RunState; label?: string; className?: string }) {
  const look = RUN[state];
  const Icon = look.icon;
  return (
    <span className={cn("inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs font-medium", look.tone, className)}>
      <Icon className={cn("size-3.5", look.spin && "animate-spin motion-reduce:animate-none")} aria-hidden />
      {label ?? look.word}
    </span>
  );
}

/**
 * One piece of background work: its state, what it's waiting on or why it failed, what it produced, and the
 * recovery action. The retry must be idempotent on the server. This only calls it.
 */
export function RunStatus({ state, title, detail, outputs, onRetry, retryLabel = "Try again", retrying, action, className }: { state: RunState; title: React.ReactNode; detail?: React.ReactNode; outputs?: React.ReactNode; onRetry?: () => void; retryLabel?: string; retrying?: boolean; action?: React.ReactNode; className?: string }) {
  return (
    <div role={state === "failed" ? "alert" : "status"} className={cn("grid gap-2 rounded-xl border border-border bg-card px-3.5 py-3", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <RunStatusBadge state={state} />
        <span className="text-sm font-medium text-strong">{title}</span>
      </div>
      {detail ? <p className="text-xs leading-relaxed text-muted-foreground">{detail}</p> : null}
      {outputs ? <div className="text-sm">{outputs}</div> : null}
      {(onRetry && (state === "failed" || state === "partial")) || action ? (
        <div className="flex flex-wrap items-center gap-2">
          {onRetry && (state === "failed" || state === "partial") ? (
            <button type="button" onClick={onRetry} disabled={retrying} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-60">
              <RefreshCw className={cn("size-3.5", retrying && "animate-spin motion-reduce:animate-none")} aria-hidden /> {retryLabel}
            </button>
          ) : null}
          {action}
        </div>
      ) : null}
    </div>
  );
}

// ── Save state ───────────────────────────────────────────────────────────────────────────────────

export type SaveStateValue = "saved" | "unsaved" | "saving" | "stale" | "error";

/**
 * One line about where the owner's edits stand. "stale" means someone else saved since this page loaded:
 * the form must not overwrite that, so it offers to reload.
 */
export function SaveState({ state, message, onReload, className }: { state: SaveStateValue; message?: React.ReactNode; onReload?: () => void; className?: string }) {
  const words: Record<SaveStateValue, string> = {
    saved: "All changes saved",
    unsaved: "Changes not saved yet",
    saving: "Saving…",
    stale: "Someone else saved changes since you opened this. Reload to see them before you save.",
    error: "Not saved",
  };
  const Icon = state === "saved" ? CheckCircle2 : state === "saving" ? Loader2 : state === "unsaved" ? Clock : AlertTriangle;
  return (
    <span role="status" className={cn("inline-flex flex-wrap items-center gap-1.5 text-xs", state === "saved" ? "text-success-foreground" : state === "unsaved" || state === "saving" ? "text-muted-foreground" : "text-warning-foreground", className)}>
      <Icon className={cn("size-3.5 shrink-0", state === "saving" && "animate-spin motion-reduce:animate-none")} aria-hidden />
      {message ?? words[state]}
      {state === "stale" && onReload ? (
        <button type="button" onClick={onReload} className="font-medium text-brand-300 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
          Reload
        </button>
      ) : null}
    </span>
  );
}
