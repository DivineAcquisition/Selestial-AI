/**
 * One area layout for every checklist (docs/field/01-checklists.md): the cleaner's visit, the office's drawer and
 * editor, the customer's page and the public lists. These parts only draw what they are given. Who may see or do what
 * is decided by the server and by the small wrapper each audience has.
 *
 * Scope is drawn with a plain dot, never a tick: a list of what is included says nothing about what was done.
 */
import { createElement, type ReactNode } from "react";

import { BathtubIcon, Bed, BroomIcon, Building2, CameraIcon, Check, CheckCircle2, CoffeeIcon, CookingPotIcon, CouchIcon, Home, KeyIcon, MinusIcon, Plus, Sparkles, StairsIcon, Store, ToiletIcon, Warehouse, X, type LucideIcon } from "@/components/icons";
import { reviewedWords, totalsWords, type Totals } from "@/lib/app/areas";
import { cn } from "@/lib/utils";

const ROOMS: [RegExp, LucideIcon][] = [
  [/restroom|toilet|washroom/i, ToiletIcon],
  [/bath|shower|ensuite/i, BathtubIcon],
  [/break ?(room|area)|coffee|lounge/i, CoffeeIcon],
  [/kitchen|oven|pantry/i, CookingPotIcon],
  [/bed|linen|guest/i, Bed],
  [/stair|hallway|corridor|landing/i, StairsIcon],
  [/living|family|den\b/i, CouchIcon],
  [/before you leave|lock|entry|entrance|door|access/i, KeyIcon],
  [/shop|retail|sales floor|fitting/i, Store],
  [/warehouse|storage|garage|dock/i, Warehouse],
  [/office|lobby|reception|work area|conference|desk|suite|site/i, Building2],
  [/floor|every visit|general/i, BroomIcon],
  [/check|detail|deep/i, Sparkles],
];

/** The picture an area's name suggests. The name is always written beside it. */
function RoomIcon({ name, className }: { name: string; className?: string }) {
  return createElement(ROOMS.find(([rule]) => rule.test(name))?.[1] ?? Home, { className });
}

/** The app's own violet, or the public site's blue. brand-300 is the violet that reads as text in both themes (globals.css flips the scale). */
export type Look = "app" | "site";
const LOOKS = {
  app: { tile: "bg-brand-500 text-white", over: "text-brand-300", band: "border-brand-500/15 bg-gradient-to-r from-brand-500/[0.09] to-brand-500/[0.02]", pill: "bg-brand-500/10 text-brand-300", row: "bg-brand-500/[0.045]", dot: "bg-brand-500/60" },
  site: { tile: "bg-[#0b62a8] text-white", over: "text-[#0b62a8]", band: "border-[#0c3a5c]/12 bg-gradient-to-r from-[#e7f5ff] to-white", pill: "bg-[#0b62a8]/10 text-[#0b4a7c]", row: "bg-[#eef7ff]", dot: "bg-[#0b62a8]/60" },
} as const;

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** An area's title row: its picture, which area it is, its name and how much is in it. */
export function AreaHeader({ name, over, count, countLabel, settled, look = "app", heading: Title = "h3", id, className }: { name: string; over?: string; count: ReactNode; /** What the count is of, for a screen reader. */ countLabel: string; /** Said in place of the count once nothing here is left to answer. */ settled?: string; look?: Look; heading?: "h2" | "h3" | "h4" | "p"; id?: string; className?: string }) {
  const style = LOOKS[look];
  return (
    <div className={cn("flex items-center gap-3 border-b px-4 py-3", style.band, className)}>
      <span aria-hidden className={cn("grid size-11 shrink-0 place-items-center rounded-[0.8rem]", style.tile)}>
        <RoomIcon name={name} className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        {over ? <p className={cn("text-xs font-semibold", style.over)}>{over}</p> : null}
        <Title id={id} className="text-base leading-snug font-semibold tracking-tight break-words text-strong">
          {name}
        </Title>
      </div>
      {settled ? (
        <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-success-foreground">
          <CheckCircle2 aria-hidden className="size-4" />
          {settled}
          <span className="sr-only">, {countLabel}</span>
        </span>
      ) : (
        <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums", style.pill)}>
          <span aria-hidden>{count}</span>
          <span className="sr-only">{countLabel}</span>
        </span>
      )}
    </div>
  );
}

/** One area of a list to read: numbered, with its tasks in soft rows. One column on a phone, two where there is room. */
export function ScopeArea({ index, name, tasks, id, look, heading, photos }: { index: number; name: string; tasks: readonly string[]; id?: string; look?: Look; heading?: "h2" | "h3" | "h4"; /** Positions of tasks that need a photo, where the reader may know. */ photos?: ReadonlySet<number> }) {
  const style = LOOKS[look ?? "app"];
  return (
    <section aria-labelledby={id} className="@container scroll-mt-24 overflow-hidden rounded-2xl border border-border bg-card shadow-(--elevation-xs)">
      <AreaHeader id={id} name={name} over={`Area ${index}`} count={tasks.length} countLabel={plural(tasks.length, "task")} look={look} heading={heading} />
      <ul className="grid gap-2 p-3 @lg:grid-cols-2">
        {tasks.map((task, at) => (
          <li key={at} className={cn("flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-sm leading-snug text-strong", style.row)}>
            <span aria-hidden className={cn("mt-[0.45em] size-1.5 shrink-0 rounded-full", style.dot)} />
            <span className="min-w-0 break-words">
              {task}
              {photos?.has(at) ? (
                <span className="ms-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                  <CameraIcon className="size-3.5" aria-hidden /> Photo
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What was added, what can be added, or what isn't part of it. Each is its own card with its own words. */
export function ScopeNote({ tone, title, items, look = "app", heading: Title = "h3" }: { tone: "added" | "available" | "excluded"; title: string; items: readonly string[]; look?: Look; heading?: "h2" | "h3" | "h4" | "p" }) {
  if (items.length === 0) return null;
  const excluded = tone === "excluded";
  const Mark = excluded ? X : Plus;
  return (
    <section className={cn("grid gap-3 rounded-2xl border p-4", excluded ? "border-warning/35 bg-warning/[0.07]" : "border-border bg-card shadow-(--elevation-xs)")}>
      <Title className="text-base leading-snug font-semibold tracking-tight text-strong">{title}</Title>
      <ul className={excluded ? "grid gap-2" : "flex flex-wrap gap-2"}>
        {items.map((item) => (
          <li key={item} className={cn("flex min-w-0 items-start gap-2 text-sm leading-snug", excluded ? "text-strong" : cn("rounded-2xl px-3 py-1.5 font-medium", LOOKS[look].pill))}>
            <Mark aria-hidden className={cn("mt-0.5 size-3.5 shrink-0", excluded && "text-warning-foreground")} />
            <span className="min-w-0 break-words">{item}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * How far a checklist is: done, skipped and left, each counted apart. A full bar says every task was reviewed, never
 * that every task was done. With no tasks there is no bar, because there is nothing to be finished with.
 */
export function ProgressSummary({ totals, className, testId }: { totals: Totals; className?: string; testId?: string }) {
  if (totals.total === 0) return null;
  const width = (count: number) => ({ width: `${(count / totals.total) * 100}%` });
  return (
    <div className={cn("grid gap-1.5", className)} data-testid={testId}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="font-semibold text-strong tabular-nums">{totalsWords(totals)}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{reviewedWords(totals)}</span>
      </p>
      <div role="progressbar" aria-label="Checklist" aria-valuemin={0} aria-valuemax={totals.total} aria-valuenow={totals.reviewed} aria-valuetext={`${totalsWords(totals)}. ${reviewedWords(totals)}.`} className="flex h-3 overflow-hidden rounded-full bg-muted">
        <span className="h-full bg-success motion-safe:transition-[width] motion-safe:duration-300" style={width(totals.done)} />
        <span className="h-full bg-warning motion-safe:transition-[width] motion-safe:duration-300" style={width(totals.skipped)} />
      </div>
    </div>
  );
}

const STATES = {
  done: { words: "Done", box: "border-success bg-success text-white", Icon: Check },
  skipped: { words: "Skipped", box: "border-warning bg-warning text-white", Icon: MinusIcon },
  pending: { words: "Not done yet", box: "border-field bg-background text-transparent", Icon: null },
} as const;
export type TaskState = keyof typeof STATES;

/** The mark beside a task. Its state is also written out for a screen reader, and in words beside the task. */
export function StateMark({ state }: { state: TaskState }) {
  const { words, box, Icon } = STATES[state];
  return (
    <span className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-[0.45rem] border-2", box)}>
      {Icon ? <Icon aria-hidden className="size-4" /> : null}
      <span className="sr-only">{words}</span>
    </span>
  );
}

/** Links to each area, for a page long enough to need them. */
export function AreaIndex({ areas, label = "Areas on this list", look = "app", className }: { areas: readonly { id: string; name: string; count: string }[]; label?: string; look?: Look; className?: string }) {
  return (
    <nav aria-label={label} className={className}>
      <ol className="grid gap-0.5 text-sm">
        {areas.map((area, index) => (
          <li key={area.id}>
            <a href={`#${area.id}`} className="flex min-h-11 items-center gap-2.5 rounded-lg px-2 font-medium hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-current">
              <span className={cn("w-5 shrink-0 text-xs font-semibold tabular-nums", LOOKS[look].over)}>{String(index + 1).padStart(2, "0")}</span>
              <span className="min-w-0 flex-1 break-words">{area.name}</span>
              <span className="shrink-0 text-xs tabular-nums opacity-75">{area.count}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
