/**
 * The pieces of a working page kept small (docs/design-system/09-one-answer.md, "Small pages"), for any area that takes the
 * look. Retention's own rows are in screens/retention/rows.tsx, which passes these on.
 */
import Link from "next/link";
import type { ReactNode } from "react";

import { OpenButton } from "@/components/app/open-button";
import { PageTitle } from "@/components/app/records/title";
import type { LucideIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";
/** A 32px press with the reach of a full-size one on a touch screen. */
export const SMALL = cn("relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-semibold whitespace-nowrap transition-colors pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1.5 pointer-coarse:after:inset-x-0", FOCUS);

/** The page's answer in a short sentence, at working size, with where the reader is above it. */
export function SmallHeadline({ over, title, actions, heading: Title = "h1", page, name }: { over?: ReactNode; /** A list's own address: the navigation names it, and the title is said under the name. */ page?: string; name?: string; title: ReactNode; actions?: ReactNode; /** h2 where another title already names the page. */ heading?: "h1" | "h2" }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        {page ? (
          <PageTitle path={page} name={name} says={title} heading={Title} />
        ) : (
          <>
            <p className="text-[13px] font-medium text-muted-foreground">{over}</p>
        <Title className="mt-0.5 font-heading text-[1.35rem] leading-tight font-semibold tracking-[-0.03em] text-balance text-strong @2xl/main:text-2xl">{title}</Title>
          </>
        )}
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-1.5">{actions}</div> : null}
    </header>
  );
}

export type SmallLink = { icon: LucideIcon; label: string; note?: string | null; /** Something behind it needs a person. */ flag?: boolean; href?: string; onPress?: () => void; expanded?: boolean };
/** The ways to everything else, as small links on a line or two. Each says what is behind it right now. */
export function SmallLinks({ label, links }: { label: string; links: readonly SmallLink[] }) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1.5">
      {links.map(({ icon: Icon, label: name, note, flag, href, onPress, expanded }) => {
        const className = cn(SMALL, "bg-card font-medium text-strong hover:border-brand-500/45", expanded ? "border-brand-500" : "border-border");
        const body = (
          <>
            <Icon aria-hidden className="size-3.5 text-brand-300" />
            {name}
            {note ? <span className={flag ? "font-semibold text-warning-foreground" : "font-normal text-muted-foreground"}>{note}</span> : null}
          </>
        );
        return href ? (
          <Link key={name} href={href} className={className}>
            {body}
          </Link>
        ) : (
          <OpenButton key={name} onClick={onPress} aria-expanded={expanded} className={className}>
            {body}
          </OpenButton>
        );
      })}
    </nav>
  );
}
