"use client";

/**
 * How every list of records is laid out, so what was learned on one holds on the next (docs/ux/layout-system.md): where the
 * reader is and the page's name, what can be made here at the upper right, the ways to look at the list with their counts,
 * search and filters, then the rows. What a page calls things, what it asks the server and what its presses do stay its own.
 *
 * Everything is sized by the room the list has (`@container/records`), never by the screen: an open record beside it takes some.
 */
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Who } from "@/components/app/agreements/look";
import { ActionMenu, type MenuAction } from "@/components/app/clients/menu";
import { BIG, FOCUS, PRESS, WHITE, VIEW_TRAY, viewPill } from "@/components/app/glass";
import { OpenButton } from "@/components/app/open-button";
import { CheckCircle2, ChevronRight, CircleDashed, FunnelIcon, Hand, MoreHorizontal, Search, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { breadcrumbsFor } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

const HAIR = "border-[rgb(33_26_53/.08)] dark:border-white/10";

/**
 * Where the reader is and the page's name, both as the navigation has them, with what can be made here at the end of the row.
 * `more` is everything else the page offers, behind one menu in the same place on every page.
 */
export function RecordHeading({ path, more, action }: { path: string; more?: MenuAction[]; action?: ReactNode }) {
  const trail = breadcrumbsFor(path);
  const title = trail.at(-1)?.label ?? "";
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1 basis-44">
        <nav aria-label="Breadcrumb">
          <ol className="flex flex-wrap items-center gap-x-1.5 text-sm font-medium text-muted-foreground">
            {trail.slice(0, -1).map((crumb, index) => (
              <li key={crumb.label} className="flex items-center gap-1.5">
                {index > 0 ? <ChevronRight aria-hidden className="size-3" /> : null}
                {crumb.href ? (
                  <Link href={crumb.href} className={cn("rounded hover:text-strong hover:underline", FOCUS)}>
                    {crumb.label}
                  </Link>
                ) : (
                  crumb.label
                )}
              </li>
            ))}
          </ol>
        </nav>
        <h1 className={BIG}>{title}</h1>
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-2">
        {more?.length ? (
          <ActionMenu label={`More for ${title.toLowerCase()}`} actions={more} className={cn("grid size-10 shrink-0 place-items-center rounded-full px-0 text-brand-300 hover:text-brand-300 pointer-coarse:size-11", PRESS)} trigger={<MoreHorizontal aria-hidden className="size-4.5" />} />
        ) : null}
        {action}
      </div>
    </header>
  );
}

export type RecordView = { id: string; label: string; /** Left out while it isn't known, and never guessed. */ count?: number | string; hint?: string };

/** The ways to look at the same list, each with how many it holds: what needs a person, all of it, then its parts. On a narrow page they slide, and the one in use is in sight. */
export function RecordViews({ label, views, at, onPick, children }: { label: string; views: readonly RecordView[]; at: string | null; onPick: (id: string) => void; /** What belongs at the end of the row, such as keeping a list. */ children?: ReactNode }) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const [row, on] = [strip.current, strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]')];
    if (!row || !on || row.scrollWidth <= row.clientWidth) return;
    if (on.offsetLeft < row.scrollLeft || on.offsetLeft + on.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = on.offsetLeft - 12;
  }, [at]);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div ref={strip} role="group" aria-label={label} data-testid="record-views" className={cn("relative min-w-0", VIEW_TRAY)}>
        {views.map((view) => {
          const on = view.id === at;
          return (
            <OpenButton
              key={view.id}
              aria-pressed={on}
              title={view.hint}
              onClick={() => onPick(view.id)}
              className={viewPill(on)}
            >
              {view.label}
              {view.count !== undefined ? <span className="ml-1.5 text-xs font-normal tabular-nums">{view.count}</span> : null}
            </OpenButton>
          );
        })}
      </div>
      {children}
    </div>
  );
}

const TEXT_MAX = 100;

/**
 * The list's search, always in view and always in the same place. `wait` holds back a search the server answers until the person
 * stops typing. What is typed is the page's to keep: a name never goes into an address unless the page already did that.
 */
export function RecordSearch({ label, placeholder, value, onChange, wait = 0, focus }: { label: string; placeholder: string; value: string; onChange: (value: string) => void; wait?: number; /** A link asked for the search itself. */ focus?: boolean }) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setText(value);
  }
  useEffect(() => {
    if (!wait || text === value) return;
    const timer = setTimeout(() => onChange(text.trim()), wait);
    return () => clearTimeout(timer);
  }, [text, value, wait, onChange]);
  return (
    <div className="relative min-w-0 flex-1 basis-52 @2xl/records:max-w-96">
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4.5 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        data-record-search
        autoFocus={focus}
        aria-label={label}
        placeholder={placeholder}
        maxLength={TEXT_MAX}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          if (!wait) onChange(event.target.value);
        }}
        className={cn("h-10 w-full rounded-xl border border-field bg-(--field-bg) pr-3 pl-10 text-base text-strong placeholder:text-placeholder pointer-coarse:h-11 @2xl/records:text-sm", FOCUS)}
      />
    </div>
  );
}

/** Search, then filters with how many are on, then what else decides what is shown: a day, the order, a list or a board. */
export function RecordTools({ search, filters, onFilters, children }: { search: ReactNode; /** How many filters are on that the views don't already say. */ filters: number; onFilters: () => void; children?: ReactNode }) {
  return (
    <div data-testid="list-toolbar" className="flex flex-wrap items-center gap-2 px-3 py-3 @2xl/records:px-4">
      {search}
      <Button variant="outline" onClick={onFilters} aria-haspopup="dialog" className="h-10 gap-2 pointer-coarse:h-11">
        <FunnelIcon aria-hidden className="size-4" />
        Filters
        {filters ? (
          <span className="grid h-5 min-w-5 place-items-center rounded-md bg-brand-500 px-1 text-xs leading-none font-semibold text-white tabular-nums">
            {filters}
            <span className="sr-only"> on</span>
          </span>
        ) : null}
      </Button>
      {children ? <div className="flex max-w-full flex-wrap items-center gap-2 @2xl/records:ml-auto">{children}</div> : null}
    </div>
  );
}

/** What is hiding rows, each with a press to take it off, and one that takes them all off. */
export function RecordFilters({ on, onClear }: { on: readonly { label: string; clear: () => void }[]; onClear: () => void }) {
  if (!on.length) return null;
  return (
    <div role="group" aria-label="Filters on" className={cn("flex flex-wrap items-center gap-1.5 border-t px-3 py-2.5 @2xl/records:px-4", HAIR)}>
      {on.map((chip) => (
        <button key={chip.label} type="button" onClick={chip.clear} className={cn("inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full bg-brand-500/[.08] px-3 text-left text-sm font-medium text-strong hover:bg-brand-500/15 pointer-coarse:min-h-10 dark:bg-brand-500/20", FOCUS)}>
          <span className="min-w-0 truncate">{chip.label}</span>
          <X aria-hidden className="size-3.5 shrink-0" />
          <span className="sr-only">Take this off</span>
        </button>
      ))}
      <button type="button" onClick={onClear} className={cn("min-h-8 rounded px-2 text-sm font-medium text-brand-700 underline-offset-4 hover:underline pointer-coarse:min-h-10 dark:text-brand-300", FOCUS)}>
        Clear filters
      </button>
    </div>
  );
}

/** One white box for the whole list: how to find, the rows, and what is on the page out of how many. */
export function RecordBox({ label, tools, children, className }: { label: string; tools: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={label} className={cn("@container/records min-w-0 overflow-hidden rounded-3xl", WHITE, className)}>
      {tools}
      {children}
    </section>
  );
}

/** The second cell shows from 36rem of room, the third from 48rem. Who it is and how it stands are always there. */
const COLUMNS = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 @xl/records:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)_9.75rem_1rem] @3xl/records:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)_minmax(0,1fr)_9.75rem_1rem]";
const SECOND = "hidden min-w-0 @xl/records:block";
const THIRD = "hidden min-w-0 @3xl/records:block";

/** The rows, under the names of their columns. The names are for the eye; each cell says its own to a screen reader. */
export function RecordRows({ label, columns, choosing, children }: { label: string; columns: readonly [string, string, string, string]; choosing?: boolean; children: ReactNode }) {
  return (
    <>
      <div aria-hidden className={cn(COLUMNS, "hidden min-h-9 border-y bg-brand-500/[.025] px-4 text-xs font-medium text-muted-foreground @xl/records:grid dark:bg-white/[.03]", HAIR, choosing && "pl-13")}>
        <span>{columns[0]}</span>
        <span className={SECOND}>{columns[1]}</span>
        <span className={THIRD}>{columns[2]}</span>
        <span>{columns[3]}</span>
        <span />
      </div>
      <ul aria-label={label} className={cn("border-t @xl/records:border-t-0", HAIR)}>{children}</ul>
    </>
  );
}

export type RecordCell = { label: string; value: ReactNode };

/**
 * One record on one line: who it is with one thing about it, two things this list is for, and how it stands. The whole line
 * opens it. A link keeps its own address, so it opens in a new tab as links do; `onOpen` is what a plain press does.
 */
export function RecordRow({ id, name, detail, brief, cells, status, note, on, href, onOpen, lead, testId, marks }: { id: string; name: string; detail: ReactNode; /** Said under the name where the cells have no room. */ brief?: ReactNode; cells: readonly [RecordCell, RecordCell]; status: ReactNode; /** Why it needs a person, under its name wherever it is shown. */ note?: ReactNode; on: boolean; href?: string; onOpen: () => void; /** Before the line: a box to choose it with. */ lead?: ReactNode; testId?: string; /** Names the page's own code finds the row by. */ marks?: Record<`data-${string}`, string> }) {
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-3">
        <Who name={name} />
        <span className="min-w-0">
          <span className="block truncate text-[0.95rem] leading-snug font-semibold tracking-[-0.02em] text-strong" title={name}>
            {name}
          </span>
          <span className="block truncate text-sm leading-snug text-muted-foreground">{detail}</span>
          {note ? <span className="mt-0.5 line-clamp-2 hidden text-sm leading-snug font-medium text-brand-700 @xl/records:[display:-webkit-box] dark:text-brand-300">{note}</span> : null}
        </span>
      </span>
      {cells.map((cell, index) => (
        <span key={cell.label} className={cn(index ? THIRD : SECOND, "text-sm leading-snug text-strong")}>
          <span className="sr-only">{cell.label}: </span>
          {cell.value}
        </span>
      ))}
      <span className="justify-self-end @xl/records:justify-self-start">{status}</span>
      <ChevronRight aria-hidden className={cn("hidden size-4 @xl/records:block", on ? "text-brand-500" : "text-brand-300")} />
      {brief || note ? (
        // Where the cells have no room, what they say goes under the name, the whole width of the line.
        <span className="col-span-full mt-0.5 block pl-12 text-sm leading-snug text-muted-foreground @xl/records:hidden">
          {brief ? <span className="line-clamp-2">{brief}</span> : null}
          {note ? <span className="line-clamp-2 font-medium text-brand-700 dark:text-brand-300">{note}</span> : null}
        </span>
      ) : null}
    </>
  );
  const look = cn(COLUMNS, "min-h-17 w-full flex-1 cursor-pointer px-4 py-2.5 text-left", FOCUS, "focus-visible:-outline-offset-2");
  return (
    <li data-testid={testId} className={cn("relative flex min-w-0 items-center border-t first:border-t-0", HAIR, on ? "bg-brand-500/[.09] before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-brand-500 dark:bg-brand-500/25" : "hover:bg-brand-500/[.045]")}>
      {lead ? <span className="grid min-h-11 w-9 shrink-0 place-items-center pl-3">{lead}</span> : null}
      {href ? (
        <Link
          href={href}
          scroll={false}
          data-record={id}
          {...marks}
          aria-current={on || undefined}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onOpen();
          }}
          className={look}
        >
          {body}
        </Link>
      ) : (
        <button type="button" data-record={id} {...marks} aria-pressed={on} onClick={onOpen} className={look}>
          {body}
        </button>
      )}
    </li>
  );
}

export type RecordTone = "yours" | "going" | "done" | "quiet";
const STATUS: Record<RecordTone, { icon: typeof Hand; look: string }> = {
  yours: { icon: Hand, look: "border-brand-500/25 bg-brand-500/10 text-brand-700 dark:bg-brand-500/25 dark:text-brand-200" },
  going: { icon: CircleDashed, look: "border-[rgb(33_26_53/.1)] bg-white/70 text-strong dark:border-white/15 dark:bg-white/5" },
  done: { icon: CheckCircle2, look: "border-[rgb(33_26_53/.1)] bg-white/70 text-strong dark:border-white/15 dark:bg-white/5" },
  quiet: { icon: CircleDashed, look: "border-transparent bg-[rgb(33_26_53/.05)] text-muted-foreground dark:bg-white/5" },
};
/** Where a record stands: an icon and words. Violet is a person's turn, as it is on the rest of the white glass; nothing else is coloured. */
export function RecordStatus({ tone, label, title }: { tone: RecordTone; label: string; title?: string }) {
  const { icon: Icon, look } = STATUS[tone];
  return (
    <span title={title} className={cn("inline-flex min-h-6 max-w-full items-center gap-1.5 rounded-full border px-2 text-[0.8rem] leading-none font-medium whitespace-nowrap", look)}>
      <Icon aria-hidden className={cn("size-3.5 shrink-0", tone === "done" && "text-brand-500")} />
      <span className="truncate">{label}</span>
    </span>
  );
}

/** How many are on the page and out of how many, said aloud when it changes. What isn't loaded is never counted as if it were. */
export function RecordCount({ children, action, testId, slim }: { children: ReactNode; action?: ReactNode; testId?: string; /** Nothing but the count is under the tools: what it counts is drawn below the box. */ slim?: boolean }) {
  return (
    <footer className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 text-sm text-muted-foreground", slim ? "-mt-1 pb-3" : cn("min-h-12 border-t py-2", HAIR))}>
      <p aria-live="polite" data-testid={testId}>
        {children}
      </p>
      {action}
    </footer>
  );
}
