"use client";

/**
 * What Recruiter's pages add to the white-glass look (components/app/agreements/look.tsx): the line people move along, a
 * requirement as one mark, points as a bar, and a sentence whose words can be changed. Violet is the figure, the main button
 * and what needs a person. Red is only what was refused, failed or is late.
 */
import { Popover } from "@base-ui/react/popover";
import Link from "next/link";
import type { ReactNode } from "react";

import { FOCUS, PRESS, TRACE, Who } from "@/components/app/agreements/look";
import { Check, X, type LucideIcon } from "@/components/icons";
import { overlayCollisionPadding } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

/** A few people, their marks overlapping. Decoration: whoever they are is said beside it. */
export function Faces({ names, max = 3, className }: { names: readonly string[]; max?: number; className?: string }) {
  if (!names.length) return null;
  return (
    <span aria-hidden className="flex shrink-0 justify-center">
      {names.slice(0, max).map((name, index) => (
        <Who key={`${name}${index}`} name={name} className={cn("ring-2 ring-white dark:ring-[#1d1a2a]", index > 0 && "-ml-2", className)} />
      ))}
    </span>
  );
}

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

export type Stop = {
  key: string;
  name: string;
  /** Null: still counting. */
  count: number | null;
  /** Not finished counting: at least this many. */
  atLeast?: boolean;
  detail: string;
  /** Someone here waits for the person looking. */
  yours?: boolean;
  names: readonly string[];
  href: string;
};

/** Where everyone is, left to right on a computer and top to bottom on a phone. A stop that waits for you is outlined. */
export function PeopleLine({ stops, label }: { stops: readonly Stop[]; label: string }) {
  return (
    <ol aria-label={label} className="grid @2xl/main:grid-cols-5">
      {stops.map((stop, index) => (
        <li key={stop.key} className="relative min-w-0">
          {index > 0 ? (
            <span aria-hidden className={cn("absolute -top-2.5 left-6.5 h-5 w-[3px] @2xl/main:top-[2.4rem] @2xl/main:right-[calc(50%+2.5rem)] @2xl/main:left-[calc(-50%+2.5rem)] @2xl/main:h-[3px] @2xl/main:w-auto", index < stops.length - 1 ? "bg-brand-500" : "bg-brand-500/20")} />
          ) : null}
          <Link
            href={stop.href}
            className={cn("relative flex min-w-0 items-center gap-3.5 rounded-2xl py-2.5 @2xl/main:flex-col @2xl/main:gap-0 @2xl/main:px-1 @2xl/main:py-0 @2xl/main:text-center", FOCUS)}
          >
            <span
              className={cn(
                "grid size-14 shrink-0 place-items-center rounded-full bg-white text-[1.35rem] leading-none font-semibold tracking-[-0.04em] tabular-nums @2xl/main:size-20 @2xl/main:text-[1.75rem] dark:bg-[#211d31]",
                stop.yours ? "text-brand-300 shadow-[0_0_0_2px_#6838ef] dark:shadow-[0_0_0_2px_#a88dff]" : "text-strong shadow-[0_0_0_1px_rgb(33_26_53/.1),0_10px_20px_-16px_rgb(33_26_53/.5)] dark:shadow-[0_0_0_1px_rgb(255_255_255/.14)]",
                stop.count !== null && stop.count > 999 && "text-lg @2xl/main:text-xl",
              )}
            >
              {stop.count === null ? "…" : `${stop.count.toLocaleString("en-US")}${stop.atLeast ? "+" : ""}`}
            </span>
            <span className="min-w-0 flex-1 @2xl/main:mt-3.5 @2xl/main:flex-none">
              <span className="block text-lg leading-tight font-semibold tracking-[-0.03em] text-strong @2xl/main:text-base">{stop.name}</span>
              <span className={cn("mt-0.5 block text-sm leading-snug", stop.yours ? "font-medium text-brand-300" : "text-muted-foreground")}>{stop.detail}</span>
            </span>
            <span className="min-h-9 @2xl/main:mt-3.5">
              <Faces names={stop.names} max={3} className="@max-2xl/main:[&:nth-child(3)]:hidden" />
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

/** A way in to something else: a picture and its name. */
export function Door({ icon: Icon, title, detail, href }: { icon: LucideIcon; title: string; detail?: string; href: string }) {
  return (
    <Link href={href} className={cn("flex min-h-18 min-w-0 flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-3 text-center", PRESS)}>
      <Icon className="size-5 text-brand-300" aria-hidden />
      <span className="max-w-full text-sm leading-tight font-semibold tracking-[-0.015em] text-strong">{title}</span>
      {detail ? <span className="max-w-full text-xs leading-tight text-muted-foreground">{detail}</span> : null}
    </Link>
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
