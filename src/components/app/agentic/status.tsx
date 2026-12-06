"use client";

/**
 * The state of real background work, read from its stored record: queued, running, waiting, done, partly
 * done, didn't finish or stopped. Each state has an icon and words, never colour alone. It never animates
 * progress it cannot measure, and offers "Try again" only when the caller's retry is safe to repeat.
 */
import { CheckCircle2, CircleDashed, Hand, LoaderCircle, RefreshCw, TriangleAlert, XCircle } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { RUN_WORDS, type RunState } from "@/lib/app/agentic";
import { cn } from "@/lib/utils";

const ICON: Record<RunState, typeof CircleDashed> = {
  queued: CircleDashed,
  running: LoaderCircle,
  waiting: Hand,
  completed: CheckCircle2,
  partial: TriangleAlert,
  failed: XCircle,
  cancelled: XCircle,
};

const TONE: Record<RunState, string> = {
  queued: "border-border text-muted-foreground",
  running: "border-brand-500/40 text-brand-300",
  waiting: "border-warning/50 text-warning-foreground",
  completed: "border-success/40 text-success-foreground",
  partial: "border-warning/50 text-warning-foreground",
  failed: "border-destructive/40 text-destructive-foreground",
  cancelled: "border-border text-muted-foreground",
};

export function RunBadge({ state, label, className }: { state: RunState; label?: string; className?: string }) {
  const Icon = ICON[state];
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md border bg-card px-1.5 py-0.5 text-[11px] font-medium", TONE[state], className)}>
      <Icon aria-hidden className={cn("size-3.5", state === "running" ? "animate-spin motion-reduce:animate-none" : "")} />
      {label ?? RUN_WORDS[state].label}
    </span>
  );
}

/**
 * One piece of work: its state, what it produced, what went wrong in plain words, and the next action.
 * Technical detail goes in `diagnostics`, behind a disclosure.
 */
export function RunCard({
  title,
  state,
  stateLabel,
  detail,
  outputs,
  problem,
  onRetry,
  retrying,
  retryLabel = "Try again",
  retryNote,
  action,
  diagnostics,
}: {
  title: string;
  state: RunState;
  stateLabel?: string;
  detail?: React.ReactNode;
  outputs?: React.ReactNode;
  problem?: string | null;
  /** Only pass when the backend's retry is safe to repeat (it will not send, book or charge twice). */
  onRetry?: () => void;
  retrying?: boolean;
  retryLabel?: string;
  retryNote?: string;
  action?: React.ReactNode;
  diagnostics?: React.ReactNode;
}) {
  return (
    <article className="grid gap-2 rounded-xl border border-border bg-card p-3.5" aria-busy={state === "running" || undefined}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 text-sm font-semibold text-strong">{title}</h3>
        <RunBadge state={state} label={stateLabel} />
      </div>
      {detail ? <div className="text-sm text-muted-foreground">{detail}</div> : null}
      {problem ? (
        <p role={state === "failed" ? "alert" : undefined} className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-strong">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive-foreground" />
          {problem}
        </p>
      ) : null}
      {outputs}
      {onRetry || action ? (
        <div className="flex flex-wrap items-center gap-2">
          {onRetry ? (
            <Button type="button" size="sm" variant="secondary" loading={retrying} onClick={onRetry}>
              <RefreshCw aria-hidden /> {retryLabel}
            </Button>
          ) : null}
          {action}
          {retryNote ? <span className="text-xs text-muted-foreground">{retryNote}</span> : null}
        </div>
      ) : null}
      {diagnostics ? (
        <details className="group text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none font-medium focus-visible:outline-2 focus-visible:outline-brand-500">Technical details</summary>
          <div className="mt-1.5">{diagnostics}</div>
        </details>
      ) : null}
    </article>
  );
}
