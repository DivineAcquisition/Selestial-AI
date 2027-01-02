/**
 * The parts of a page that answers one question first (docs/design-system/09-one-answer.md): the answer as the
 * headline, a box for the one thing to act on, and doors to everything else. A door says what is behind it,
 * so nothing is hidden: it is one press away.
 */
import Link from "next/link";
import type { ReactNode } from "react";

import { BIG, PRESS, TRACE } from "@/components/app/glass";
import { OpenButton } from "@/components/app/open-button";
import { PageTitle } from "@/components/app/records/title";
import { ChevronRight, type LucideIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/** The page's answer, in a short sentence, with where the reader is above it. On a list, `page` names it and the answer is said under the name. */
export function Headline({ over, title, actions, heading: Title = "h1", className, page, name }: { over?: ReactNode; /** A list's own address. */ page?: string; name?: string; title: ReactNode; actions?: ReactNode; /** h2 where another title already names the page. */ heading?: "h1" | "h2"; className?: string }) {
  return (
    <header className={cn("mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3", className)}>
      <div className={cn("min-w-0", page ? "flex-1 basis-44" : "flex-[1_1_16rem]")}>
        {page ? (
          <PageTitle path={page} name={name} says={title} heading={Title} />
        ) : (
          <>
            <p className="text-sm font-medium text-muted-foreground">{over}</p>
            <Title className={cn("mt-1", BIG)}>{title}</Title>
          </>
        )}
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export type DoorProps = { icon: LucideIcon; title: string; detail: ReactNode; href?: string; onPress?: () => void; /** A few words when something behind it needs a person. */ flag?: string | null; aside?: ReactNode; expanded?: boolean; current?: boolean };

/** How a door looks, whatever presses it: a link, a button, or a tab (agentic/sections.tsx). */
export const doorClass = (current?: boolean) =>
  cn(
    "group flex h-full w-full min-w-0 items-center gap-3.5 rounded-2xl px-4 py-3.5 text-left",
    PRESS,
    current && TRACE,
  );

export function DoorBody({ icon: Icon, title, detail, flag, aside, expanded }: Pick<DoorProps, "icon" | "title" | "detail" | "flag" | "aside" | "expanded">) {
  return (
    <>
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-500/[.07] text-brand-300 dark:bg-brand-500/20">
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span data-door-title className="block text-base leading-tight font-semibold tracking-[-0.02em] text-strong">{title}</span>
        <span className="mt-0.5 line-clamp-2 text-sm leading-snug text-muted-foreground">{detail}</span>
        {flag ? <span className="mt-1.5 inline-block rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-state-selected-ink sm:hidden">{flag}</span> : null}
      </span>
      {flag ? <span className="hidden shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-state-selected-ink sm:block">{flag}</span> : null}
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
