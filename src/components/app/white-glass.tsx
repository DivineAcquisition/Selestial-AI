"use client";

/**
 * Plain white glass (the owner's choice, December 29, 2026): white boxes with a soft grey shadow, no tint and no glow. One box
 * on a screen, two at most, wears the thin violet outline (TRACE): the one to press next. Violet is for the figure, the main
 * button and what needs a person; red only for what failed or can't happen. The box itself is the Agreements pages' own
 * (agreements/look.tsx), so there is one of it; the paper, the figure and the calendar leaf are the pay pages'.
 */
import Link from "next/link";
import type { ReactNode } from "react";

import { BIG, FOCUS, IconTile, PRESS, TRACE, WHITE } from "@/components/app/agreements/look";
import { OpenButton } from "@/components/app/open-button";
import { ChevronLeft, type LucideIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

export { BIG, FOCUS, IconTile, PRESS, TRACE, WHITE };

/** A sheet of paper: solid white, squarer than a box. */
export const PAPER = "rounded-2xl border border-[#e4e0f0] bg-white shadow-[0_22px_40px_-32px_rgb(33_26_53/.42),0_2px_6px_-4px_rgb(33_26_53/.14)] dark:border-white/10 dark:bg-white/[.06] dark:shadow-none";
/** The tear across a paper. */
export const TEAR = "border-t-2 border-dashed border-[#cbbcf6] dark:border-brand-400/40";
/** An amount: what a box is about. */
export const FIGURE = "font-heading font-semibold leading-none tracking-[-0.045em] tabular-nums text-[#4a20c8] dark:text-brand-200";

export function Glass({ children, className, trace, label, ref }: { children: ReactNode; className?: string; trace?: boolean; label?: string; ref?: (el: HTMLElement | null) => void }) {
  return (
    <section ref={ref} aria-label={label} className={cn("rounded-3xl", WHITE, trace && TRACE, className)}>
      {children}
    </section>
  );
}

export function RoundPress({ icon: Icon, label, onPress, href, className }: { icon: LucideIcon; label: string; onPress?: () => void; href?: string; className?: string }) {
  const look = cn("grid size-10 shrink-0 place-items-center rounded-full text-brand-300 pointer-coarse:size-11", PRESS, className);
  if (href) return <Link href={href} aria-label={label} title={label} className={look}><Icon className="size-4.5" aria-hidden /></Link>;
  return <OpenButton onClick={onPress} aria-label={label} title={label} className={look}><Icon className="size-4.5" aria-hidden /></OpenButton>;
}

export const Back = ({ onPress, label }: { onPress: () => void; label: string }) => <RoundPress icon={ChevronLeft} label={label} onPress={onPress} className="text-strong" />;

/** The page's answer in a short sentence, with where the reader is above it and the way back beside it. */
export function Answer({ over, title, back, actions }: { over?: ReactNode; title: ReactNode; back?: { label: string; go: () => void }; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
        {back ? <Back label={back.label} onPress={back.go} /> : null}
        <div className="min-w-0">
          {over ? <div className="text-sm font-medium text-muted-foreground">{over}</div> : null}
          <h1 className={BIG}>{title}</h1>
        </div>
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** A way in: what is behind it right now. */
export function Way({ picture, title, detail, onPress, className }: { picture: ReactNode; title: ReactNode; detail?: ReactNode; onPress: () => void; className?: string }) {
  return (
    <OpenButton onClick={onPress} className={cn("flex min-h-18 w-full min-w-0 items-center gap-3 rounded-2xl px-3.5 py-3 text-left", PRESS, className)}>
      {picture}
      <span className="min-w-0">
        <span className="block text-[0.95rem] leading-tight font-semibold tracking-[-0.02em] text-strong">{title}</span>
        {detail ? <span className="mt-0.5 block text-sm leading-tight text-muted-foreground">{detail}</span> : null}
      </span>
    </OpenButton>
  );
}

/** A day, as a leaf off a calendar. `on`: it is today, or it has happened. */
export function Leaf({ date, on, size = "md", className }: { date: string; on?: boolean; size?: "sm" | "md"; className?: string }) {
  const at = new Date(`${date}T12:00:00Z`), say = (o: Intl.DateTimeFormatOptions) => at.toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
  const small = size === "sm";
  return (
    <span className={cn("flex shrink-0 flex-col overflow-hidden rounded-[0.7rem] border border-[#e4e0f0] bg-white text-center shadow-[0_8px_14px_-11px_rgb(33_26_53/.4)] dark:border-white/15 dark:bg-white/10 dark:shadow-none", small ? "h-11 w-10" : "h-14 w-13", className)}>
      <span className={cn("text-[0.68rem] leading-none font-semibold", small ? "py-[3px]" : "py-1", on ? "bg-brand-500 text-white" : "bg-[#efeafc] text-[#4a20c8] dark:bg-brand-500/25 dark:text-brand-200")}>{say({ month: "short" })}</span>
      <span className={cn("grid flex-1 place-items-center font-semibold tracking-[-0.04em] text-strong tabular-nums", small ? "text-base" : "text-xl")}>{say({ day: "numeric" })}</span>
    </span>
  );
}
