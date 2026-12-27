/**
 * The parts of a page that answers one question first (docs/design-system/09-one-answer.md): the answer as the
 * headline, a violet panel for the one thing to act on, and doors to everything else. A door says what is behind it,
 * so nothing is hidden: it is one press away.
 */
import Link from "next/link";
import type { ReactNode } from "react";

import { OpenButton } from "@/components/app/open-button";
import { ChevronRight, type LucideIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/** The page's answer, in a short sentence, with where the reader is above it. */
export function Headline({ over, title, actions, heading: Title = "h1", className }: { over: ReactNode; title: ReactNode; actions?: ReactNode; /** h2 where another title already names the page. */ heading?: "h1" | "h2"; className?: string }) {
  return (
    <header className={cn("mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3", className)}>
      <div className="min-w-0 flex-[1_1_16rem]">
        <p className="text-sm font-medium text-muted-foreground">{over}</p>
        <Title className="mt-1 font-heading text-[2.1rem] leading-[1.04] font-semibold tracking-[-0.045em] text-balance text-strong @2xl/main:text-[3rem]">{title}</Title>
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** Violet in both themes, dark enough everywhere for white words. The light sits at the lower edge. */
const WASH =
  "radial-gradient(70% 95% at 34% 118%, rgb(150 122 250 / .72), transparent 62%), radial-gradient(52% 120% at 104% -12%, #170a45, transparent 66%), radial-gradient(60% 90% at -6% -10%, rgb(33 13 96 / .85), transparent 64%), linear-gradient(112deg, #4a1fc4, #5a2bdc 46%, #3a1596)";

export function VioletPanel({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <section aria-label={label} data-violet-panel className={cn("relative isolate overflow-hidden rounded-[1.75rem] text-white shadow-[0_30px_50px_-34px_rgb(58_21_150/.8)]", className)} style={{ background: WASH }}>
      {children}
    </section>
  );
}

/** A white press on violet. Buttons of the app's own kind sit on a card; this one sits on the panel. */
export const onViolet =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-[#4f26c6] transition-[transform,background-color] hover:bg-[#f3eeff] active:scale-[.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60 motion-reduce:transition-none";
export const onVioletQuiet =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white/14 px-4 text-sm font-semibold text-white ring-1 ring-white/35 ring-inset transition-colors hover:bg-white/22 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60 motion-reduce:transition-none";

export type DoorProps = { icon: LucideIcon; title: string; detail: ReactNode; href?: string; onPress?: () => void; /** A few words when something behind it needs a person. */ flag?: string | null; aside?: ReactNode; expanded?: boolean; current?: boolean };

/** How a door looks, whatever presses it: a link, a button, or a tab (agentic/sections.tsx). */
export const doorClass = (current?: boolean) =>
  cn(
    "group flex h-full w-full min-w-0 items-center gap-3.5 rounded-[1.35rem] border bg-card p-3.5 text-left shadow-(--elevation-xs) transition-[border-color,box-shadow,transform] hover:-translate-y-px hover:border-brand-500/45 hover:shadow-[0_14px_28px_-20px_rgb(43_24_102/.55)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none motion-reduce:hover:translate-y-0 sm:p-4",
    current ? "border-brand-500" : "border-border",
  );

export function DoorBody({ icon: Icon, title, detail, flag, aside, expanded }: Pick<DoorProps, "icon" | "title" | "detail" | "flag" | "aside" | "expanded">) {
  return (
    <>
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-brand-soft text-brand-300">
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span data-door-title className="block text-base leading-tight font-semibold tracking-[-0.015em] text-strong">{title}</span>
        <span className="mt-0.5 line-clamp-2 text-sm leading-snug text-muted-foreground">{detail}</span>
        {flag ? <span className="mt-1.5 inline-block rounded-full bg-warning/15 px-2 py-0.5 text-xs font-semibold text-warning-foreground sm:hidden">{flag}</span> : null}
      </span>
      {flag ? <span className="hidden shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-xs font-semibold text-warning-foreground sm:block">{flag}</span> : null}
      {aside}
      <ChevronRight className={cn("size-4.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", expanded === undefined ? "group-hover:translate-x-0.5" : expanded && "rotate-90")} aria-hidden />
    </>
  );
}

/** One way in: what it is, what it says right now, and whether something behind it needs a person. */
export function Door({ icon, title, detail, href, onPress, flag, aside, expanded, current }: DoorProps) {
  const className = doorClass(current);
  const body = <DoorBody icon={icon} title={title} detail={detail} flag={flag} aside={aside} expanded={expanded} />;
  if (href)
    return (
      <Link href={href} className={className}>
        {body}
      </Link>
    );
  return (
    <OpenButton onClick={onPress} aria-expanded={expanded} aria-current={current || undefined} className={className}>
      {body}
    </OpenButton>
  );
}

export function Doors({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <nav aria-label={label} className={cn("grid grid-cols-[minmax(0,1fr)] gap-3", className)}>
      {children}
    </nav>
  );
}
