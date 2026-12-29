"use client";

/**
 * How the Agreements pages look: plain white glass, no tint and no glow. One box on a screen may wear the thin violet outline
 * (TRACE): the one to press next. The figure and the main button are violet; red is only for what never arrived, was refused or
 * ran out. (docs/design-system/10-violet-glass-cards.md, "Plain white glass")
 */
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

import { Notice as SharedNotice } from "@/components/app/agreements/shared";
import { FACES } from "@/components/app/glass";
import { OpenButton } from "@/components/app/open-button";
import { ChevronLeft, ChevronRight, type LucideIcon } from "@/components/icons";
import { buttonClasses } from "@/components/ui/button-variants";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { initialsOf } from "@/lib/app/agreement-words";
import { cn } from "@/lib/utils";

export const WHITE = "border border-white bg-white/75 shadow-[0_0_0_1px_rgb(33_26_53/.075),0_14px_26px_-22px_rgb(33_26_53/.34)] backdrop-blur-xl dark:border-white/10 dark:bg-white/[.045] dark:shadow-none";
export const TRACE = "shadow-[0_0_0_1.5px_#6838ef,0_14px_26px_-22px_rgb(33_26_53/.34)] dark:border-transparent dark:shadow-[0_0_0_1.5px_#a88dff]";
export const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";
/** A white box that is itself a press. */
export const PRESS = cn(WHITE, FOCUS, "transition-[transform,background-color] hover:-translate-y-px hover:bg-white motion-reduce:transition-none motion-reduce:hover:translate-y-0 dark:hover:bg-white/[.08]");

export function Glass({ children, className, trace, label }: { children: ReactNode; className?: string; trace?: boolean; label?: string }) {
  return (
    <section aria-label={label} className={cn("rounded-3xl", WHITE, trace && TRACE, className)}>
      {children}
    </section>
  );
}

/** The page's answer, at working size. `over` says where the reader is. */
export function Answer({ over, title, actions, back, className }: { over?: ReactNode; title: ReactNode; actions?: ReactNode; back?: { href: string; label: string }; className?: string }) {
  return (
    <header className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-3", className)}>
      <div className="flex min-w-0 flex-1 basis-36 items-center gap-3">
        {back ? <BackLink {...back} /> : null}
        <div className="min-w-0">
          {over ? <p className="text-sm font-medium text-muted-foreground">{over}</p> : null}
          <h1 className={BIG}>{title}</h1>
        </div>
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
/** A headline's size on these pages: 26px on a phone, 32px on a computer. */
export const BIG = "font-heading text-[1.625rem] leading-[1.08] font-semibold tracking-[-0.04em] text-balance text-strong @2xl/main:text-[2rem]";

export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} aria-label={label} title={label} className={cn("grid size-10 shrink-0 place-items-center rounded-full text-strong", PRESS, "pointer-coarse:size-11")}>
      <ChevronLeft className="size-4.5" aria-hidden />
    </Link>
  );
}

/** A round press with only a picture on it. Its name is always there for a screen reader and on hover. */
export function RoundPress({ icon: Icon, label, onPress, href, disabled }: { icon: LucideIcon; label: string; onPress?: () => void; href?: string; disabled?: boolean }) {
  const className = cn("grid size-10 shrink-0 place-items-center rounded-full text-brand-300 disabled:opacity-50 pointer-coarse:size-11", PRESS);
  if (href)
    return (
      <Link href={href} aria-label={label} title={label} className={className}>
        <Icon className="size-4.5" aria-hidden />
      </Link>
    );
  return (
    <OpenButton onClick={onPress} disabled={disabled} aria-label={label} title={label} className={className}>
      <Icon className="size-4.5" aria-hidden />
    </OpenButton>
  );
}

/** A note on the page. What needs care is violet here, never orange (the owner's rule for cards); only what failed is red. */
export function Notice({ tone, className, ...rest }: ComponentProps<typeof SharedNotice>) {
  return <SharedNotice tone={tone} className={cn(tone === "warning" && "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15", className)} {...rest} />;
}

export const quietLink = (className?: string) => buttonClasses({ variant: "outline", size: "lg", className });

const hash = (text: string) => [...text].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7);
/** Someone's initials, always in the same one of the violet family's tints. */
export function Who({ name, className }: { name: string; className?: string }) {
  return (
    <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full text-[0.8rem] font-semibold tracking-[-0.01em]", FACES[hash(name) % FACES.length], className)}>
      {initialsOf(name)}
    </span>
  );
}

/** An icon in its soft square. */
export function IconTile({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span aria-hidden className={cn("grid size-10 shrink-0 place-items-center rounded-xl bg-brand-500/[.07] text-brand-300 dark:bg-brand-500/20", className)}>
      <Icon className="size-5" />
    </span>
  );
}

/** One thing that can be chosen: a picture, what it is, what it means, and an arrow. A link, or a press that opens or does it. */
export function Choice({ icon, picture, title, detail, trace, href, onPress, disabled, className }: { icon?: LucideIcon; picture?: ReactNode; title: ReactNode; detail?: ReactNode; trace?: boolean; href?: string; onPress?: () => void; disabled?: boolean; className?: string }) {
  const body = (
    <>
      {picture ?? (icon ? <IconTile icon={icon} /> : null)}
      <span className="min-w-0 flex-1">
        <span className="block text-base leading-tight font-semibold tracking-[-0.02em] text-strong">{title}</span>
        {detail ? <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{detail}</span> : null}
      </span>
      <ChevronRight className="size-4 shrink-0 text-brand-300" aria-hidden />
    </>
  );
  const look = cn("flex w-full min-w-0 items-center gap-3.5 rounded-2xl px-4 py-3 text-left disabled:opacity-60", PRESS, trace && TRACE, className);
  return href ? (
    <Link href={href} className={look}>
      {body}
    </Link>
  ) : (
    <button type="button" onClick={onPress} disabled={disabled} className={look}>
      {body}
    </button>
  );
}

/** A line about something on the page, with room for one press at its end. */
export function Line({ icon, picture, title, detail, trace, bad, children, className }: { icon?: LucideIcon; picture?: ReactNode; title: ReactNode; detail?: ReactNode; trace?: boolean; bad?: boolean; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-x-3.5 gap-y-2.5 rounded-2xl px-4 py-3", WHITE, trace && TRACE, className)}>
      {picture ?? (icon ? <IconTile icon={icon} className={bad ? "bg-destructive/10 text-destructive-foreground dark:bg-destructive/15" : undefined} /> : null)}
      <div className="min-w-0 flex-1 basis-40">
        <p className={cn("text-[0.95rem] leading-snug font-semibold tracking-[-0.015em]", bad ? "text-destructive-foreground" : "text-strong")}>{title}</p>
        {detail ? <div className="mt-0.5 text-sm leading-snug text-muted-foreground">{detail}</div> : null}
      </div>
      {children}
    </div>
  );
}

/** Something that opens at the side: one part of an agreement, with its own title and close. */
export function Side({ open, onClose, title, lead, children, wide }: { open: boolean; onClose: () => void; title: string; lead?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetPopup side="right" className={cn("w-full bg-background", wide ? "max-w-2xl" : "max-w-lg")}>
        <div className="flex min-h-0 flex-1 flex-col">
          <header className="shrink-0 border-b border-border px-5 pt-5 pr-14 pb-4 sm:px-6">
            <SheetTitle className="text-xl leading-tight font-semibold tracking-[-0.035em] text-strong">{title}</SheetTitle>
            {lead ? <p className="mt-1 text-sm text-muted-foreground">{lead}</p> : null}
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">{children}</div>
        </div>
      </SheetPopup>
    </Sheet>
  );
}

export type Part = { icon: LucideIcon; label: string; onPress?: () => void; href?: string; /** How many things there need someone. */ count?: number; current?: boolean };
/** The parts of one record, each a small press. They were tabs of their own. */
export function Parts({ label, parts }: { label: string; parts: readonly Part[] }) {
  return (
    <nav aria-label={label} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${parts.length}, minmax(0, 1fr))` }}>
      {parts.map(({ icon: Icon, label: name, onPress, href, count, current }) => {
        const look = cn("relative flex min-h-15 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl px-1 py-2 text-center text-[0.72rem] leading-tight @xs/main:text-[0.8rem] font-semibold tracking-[-0.01em] text-strong", PRESS, current && TRACE);
        const body = (
          <>
            <Icon className="size-5 text-brand-300" aria-hidden />
            <span className="max-w-full">{name}</span>
            {count ? (
              <span className="absolute top-1.5 right-1.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-brand-500 px-1 text-[0.7rem] leading-none font-bold text-white">
                {count}
                <span className="sr-only"> open</span>
              </span>
            ) : null}
          </>
        );
        return href ? (
          <Link key={name} href={href} className={look} aria-current={current ? "page" : undefined}>
            {body}
          </Link>
        ) : (
          <OpenButton key={name} onClick={onPress} className={look}>
            {body}
          </OpenButton>
        );
      })}
    </nav>
  );
}

const STEPS = ["Write", "Read", "Sign", "In force"] as const;
/** Where an agreement is: written, read, signed, in force. `after` replaces the last word while it is signed and not started yet. */
export function StepLine({ at, after, last = "In force", className }: { at: 0 | 1 | 2 | 3; after?: string; /** What the last step says once it is there: an ended one is not in force. */ last?: string; className?: string }) {
  return (
    <ol aria-label="Where this agreement is" className={cn("grid w-full max-w-md grid-cols-4", className)}>
      {STEPS.map((step, index) => {
        const waiting = index === 3 && Boolean(after);
        const done = index < at || (index === at && at === 3 && !waiting);
        const now = index === at && !done;
        return (
          <li key={step} aria-current={now || (index === 3 && at === 3) ? "step" : undefined} className="relative grid justify-items-center gap-1.5 text-center">
            {index > 0 ? <span aria-hidden className={cn("absolute top-[9px] right-1/2 -z-0 h-0 w-full border-t-[3px]", index <= at && !waiting ? "border-solid border-brand-500 dark:border-brand-400" : "border-dotted border-[#b79ff9] dark:border-brand-400/50")} /> : null}
            <span aria-hidden className={cn("relative z-10 grid size-5 place-items-center rounded-full", done ? "bg-brand-500 text-white" : now ? (waiting ? "border-[2.5px] border-dashed border-brand-500 bg-background" : "border-[4.5px] border-brand-500 bg-background") : "scale-60 bg-[#d9cdfb] dark:bg-[#4a3d78]")}>
              {done ? (
                <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2.5 6.3 5 8.7l4.5-5" />
                </svg>
              ) : null}
            </span>
            <span className={cn("text-xs leading-none", now || (index === 3 && at === 3) ? "font-semibold text-strong" : "text-muted-foreground")}>{waiting ? after : index === 3 && at === 3 ? last : step}</span>
          </li>
        );
      })}
    </ol>
  );
}

export const plainText = "text-sm leading-relaxed text-muted-foreground";
