"use client";

/**
 * What Recruiter's pages add to the white-glass look (components/app/agreements/look.tsx): the line people move along, a
 * requirement as one mark, points as a bar, and a sentence whose words can be changed. Violet is the figure, the main button
 * and what needs a person. Red is only what was refused, failed or is late.
 */
import { Popover } from "@base-ui/react/popover";
import type { ReactNode } from "react";

import { FOCUS, TRACE } from "@/components/app/agreements/look";
import { Check, X } from "@/components/icons";
import { overlayCollisionPadding } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

export { Door, Faces, StopLine as PeopleLine, type Stop } from "@/components/app/agent-home/line";

export type MarkState = "met" | "unmet" | "unknown" | "conflicting" | "review" | "not_applicable";
const MARK_WORDS: Record<MarkState, string> = { met: "Met", unmet: "Not met", unknown: "Not answered", conflicting: "Two answers disagree", review: "A person checks this", not_applicable: "Doesn't apply" };

/** One requirement, as a mark: met, not met, or still open. `label` says which, for whoever can't see it. */
export function Mark({ state, label, className }: { state: MarkState; label?: string; className?: string }) {
  const words = label ? `${label}: ${MARK_WORDS[state].toLowerCase()}` : MARK_WORDS[state];
  const box = cn("grid size-5.5 shrink-0 place-items-center rounded-full", className);
  if (state === "met")
    return (
      <span role="img" aria-label={words} title={words} className={cn(box, "bg-brand-500 text-white")}>
        <Check className="size-3.5" aria-hidden />
      </span>
    );
  if (state === "unmet")
    return (
      <span role="img" aria-label={words} title={words} className={cn(box, "bg-destructive/12 text-destructive-foreground dark:bg-destructive/20")}>
        <X className="size-3" aria-hidden />
      </span>
    );
  return (
    <span role="img" aria-label={words} title={words} className={cn(box, "border-[1.5px] border-dashed border-brand-500/60 text-[0.72rem] leading-none font-bold text-brand-300")}>
      {state === "not_applicable" ? "–" : "?"}
    </span>
  );
}

/** Points: what is certain, then in stripes what missing answers could still add. The number beside it says the same. */
export function Points({ low, high, className }: { low: number; high: number; className?: string }) {
  return (
    <span aria-hidden className={cn("relative block h-1.5 w-full overflow-hidden rounded-full bg-brand-500/12 dark:bg-white/12", className)}>
      {high > low ? <span className="absolute inset-y-0 left-0 bg-[repeating-linear-gradient(135deg,rgb(104_56_239/.55)_0_3px,rgb(104_56_239/.12)_3px_7px)]" style={{ width: `${high}%` }} /> : null}
      <span className="absolute inset-y-0 left-0 rounded-full bg-brand-500" style={{ width: `${low}%` }} />
    </span>
  );
}

/** Words in a sentence that can be changed: pressed, they open what they can be. */
export function Blank({ label, value, children, disabled, wide }: { /** What the words are, for a screen reader and the little window. */ label: string; value: ReactNode; children: ReactNode; disabled?: boolean; wide?: boolean }) {
  const look = "ml-0.5 inline-block max-w-full rounded-lg bg-brand-500/[.09] px-2 py-1 align-baseline leading-snug font-semibold text-brand-300 dark:bg-brand-500/20 pointer-coarse:py-1.5";
  if (disabled) return <span className={look}>{value}</span>;
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={`${label}: ${typeof value === "string" ? value : "change"}`} className={cn(look, "cursor-pointer text-left transition-colors hover:bg-brand-500/15", FOCUS)}>
        {value}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={8} collisionPadding={overlayCollisionPadding()} className="z-popover">
          <Popover.Popup className={cn("max-h-[min(26rem,70dvh)] max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border border-border bg-popover p-4 text-sm text-popover-foreground shadow-[0_24px_50px_-24px_rgb(33_26_53/.45)] outline-none", wide ? "w-[28rem]" : "w-72")}>
            <Popover.Title className="mb-3 text-sm font-semibold tracking-[-0.015em] text-strong">{label}</Popover.Title>
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A box with a heading of its own. One on a page may be `trace`d: the one to act on next. */
export function Box({ over, title, children, trace, className, label, action, testId }: { over?: ReactNode; title?: ReactNode; children?: ReactNode; trace?: boolean; className?: string; label?: string; action?: ReactNode; testId?: string }) {
  return (
    <section
      aria-label={label}
      data-testid={testId}
      className={cn(
        "flex min-w-0 flex-col rounded-3xl border border-white bg-white/75 p-5 shadow-[0_0_0_1px_rgb(33_26_53/.075),0_14px_26px_-22px_rgb(33_26_53/.34)] backdrop-blur-xl @2xl/main:p-6 dark:border-white/10 dark:bg-white/[.045] dark:shadow-none",
        trace && TRACE,
        className,
      )}
    >
      {over || action ? (
        <div className="flex min-h-7 items-center justify-between gap-3">
          <p className="text-sm font-medium text-muted-foreground">{over}</p>
          {action}
        </div>
      ) : null}
      {title ? <h2 className="text-xl leading-tight font-semibold tracking-[-0.035em] text-balance text-strong">{title}</h2> : null}
      {children}
    </section>
  );
}

/** What a yes does, beside the button that is held. */
export const YesMeans = ({ children, className }: { children: ReactNode; className?: string }) => (
  <p className={cn("text-sm leading-relaxed text-muted-foreground", className)}>
    <span className="font-semibold text-strong">A yes means:</span> {children}
  </p>
);
