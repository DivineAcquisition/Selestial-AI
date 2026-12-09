"use client";

/**
 * The state of real background work, read from its stored record: queued, running, waiting, done, partly
 * done, didn't finish or stopped. Each state has an icon and words, never colour alone. It never animates
 * progress it cannot measure, and offers "Try again" only when the caller's retry is safe to repeat.
 */
import { CheckCircle2, CircleDashed, Hand, LoaderCircle, RefreshCw, TriangleAlert, XCircle } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RUN_WORDS, type RunState } from "@/lib/app/agentic";

const ICON: Record<RunState, typeof CircleDashed> = {
  queued: CircleDashed,
  running: LoaderCircle,
  waiting: Hand,
  completed: CheckCircle2,
  partial: TriangleAlert,
  failed: XCircle,
  cancelled: XCircle,
};

/**
 * One status, one look, everywhere: an icon and words on the design system's badge, never colour alone.
 * `working` spins only when the caller knows work is running now; reduced motion stops it.
 */
export type StatusTone = "neutral" | "working" | "info" | "attention" | "done" | "failed";

const TONE_VARIANT: Record<StatusTone, "outline" | "info" | "warning" | "success" | "error"> = { neutral: "outline", working: "info", info: "info", attention: "warning", done: "success", failed: "error" };
const TONE_ICON: Record<StatusTone, typeof CircleDashed> = { neutral: CircleDashed, working: LoaderCircle, info: CircleDashed, attention: Hand, done: CheckCircle2, failed: XCircle };

export function StatusPill({
  tone,
  label,
  icon: Icon = TONE_ICON[tone],
  title,
  size = "sm",
  className,
}: {
  tone: StatusTone;
  label: React.ReactNode;
  icon?: typeof CircleDashed;
  /** What the status means, shown on hover. The label alone must still say it. */
  title?: string;
  size?: "sm" | "default";
  className?: string;
}) {
  return (
    <Badge variant={TONE_VARIANT[tone]} size={size} title={title} className={className}>
      <Icon aria-hidden className={tone === "working" ? "animate-spin motion-reduce:animate-none" : undefined} />
      {label}
    </Badge>
  );
}

/** For records that already word their state as a badge variant: the same meaning as a StatusPill tone. */
export const VARIANT_TONE = { outline: "neutral", secondary: "neutral", info: "info", warning: "attention", success: "done", error: "failed" } as const satisfies Record<string, StatusTone>;

const RUN_TONE: Record<RunState, StatusTone> = { queued: "neutral", running: "working", waiting: "attention", completed: "done", partial: "attention", failed: "failed", cancelled: "neutral" };

export function RunBadge({ state, label, className }: { state: RunState; label?: string; className?: string }) {
  return <StatusPill tone={RUN_TONE[state]} icon={ICON[state]} label={label ?? RUN_WORDS[state].label} className={className} />;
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
