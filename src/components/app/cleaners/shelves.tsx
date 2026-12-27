"use client";

/**
 * The people page's parts (docs/cleaners/03-pages.md): who is free at a time, what needs a person, and everyone on one of
 * three shelves: ready, almost (with the one thing missing), and resting. A card says the least that decides whether to
 * open it; areas, skills, crews and the rest are in the table and on the person.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { useRun } from "@/components/app/form";
import { onViolet, onVioletQuiet, VioletPanel } from "@/components/app/one-answer";
import { ChevronDown, Plus, TriangleAlert, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { clock, dayName, localDate, localDayStart, zonedInstant } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Attention, Row } from "./directory";
import { Avatar, STATUS_WORDS, type EngagementStatus } from "./bits";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function parseAvail(value: string | undefined): { date: string; from: string; to: string } | null {
  const parts = value?.split(",") ?? [];
  if (parts.length !== 3 || !/^\d{4}-\d{2}-\d{2}$/.test(parts[0]) || !/^\d{2}:\d{2}$/.test(parts[1]) || !/^\d{2}:\d{2}$/.test(parts[2])) return null;
  return { date: parts[0], from: parts[1], to: parts[2] };
}

export const FREE_MEANS = "Free means active, with hours given for the whole window, no time away and no other work then. Skills and areas are checked for each job in Dispatch.";

/** A few faces and how many more. */
export function Stack({ people, max = 4, size = "sm" }: { people: { name: string; initials: string; photoUrl?: string | null }[]; max?: number; size?: "xs" | "sm" | "md" }) {
  return (
    <span className="flex items-center" aria-hidden>
      {people.slice(0, max).map((person, index) => (
        <Avatar key={`${person.name}-${index}`} name={person.name} initials={person.initials} photoUrl={person.photoUrl} size={size} className={cn("ring-2 ring-white", index > 0 && "-ms-2.5")} />
      ))}
      {people.length > max ? <span className="ms-1.5 text-sm font-semibold">+{people.length - max}</span> : null}
    </span>
  );
}

const field = "h-11 min-w-0 rounded-xl border-0 bg-white px-3 text-base font-medium text-[#17102b] [color-scheme:light] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:text-sm";

/** "Who's free" as one row: a day, two times, and the answer beside them. */
export function FreeBar({ value, now, free, onApply, onMore, moreOpen }: { value: string | undefined; now: number; /** Who is free, once asked and answered. */ free: Row[] | null; onApply: (value: string | undefined) => void; onMore: () => void; moreOpen: boolean }) {
  const { timezone } = useCompany();
  const current = parseAvail(value);
  const [date, setDate] = useState(current?.date ?? (now ? localDate(now, timezone) : ""));
  const [from, setFrom] = useState(current?.from ?? "09:00");
  const [to, setTo] = useState(current?.to ?? "13:00");
  const next = `${date},${from},${to}`;
  const valid = zonedInstant(date, from, timezone) !== null && zonedInstant(date, to, timezone) !== null && from < to;
  return (
    <VioletPanel label="Who’s free">
      <form
        className="flex flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-4 @2xl/main:px-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) onApply(next);
        }}
      >
        <h2 className="w-full font-heading text-xl font-semibold tracking-[-0.03em] @2xl/main:w-auto @2xl/main:pe-1">Who’s free</h2>
        <input aria-label="Day" type="date" value={date} onChange={(event) => setDate(event.target.value)} className={cn(field, "w-full @2xl/main:w-auto")} />
        <span className="flex w-full min-w-0 items-center gap-2 @2xl/main:w-auto">
          <input aria-label="From" type="time" value={from} onChange={(event) => setFrom(event.target.value)} className={cn(field, "flex-1")} />
          <span className="text-sm">to</span>
          <input aria-label="To" type="time" value={to} onChange={(event) => setTo(event.target.value)} className={cn(field, "flex-1")} />
        </span>
        {value === next ? null : (
          <button type="submit" disabled={!valid} className={cn(onViolet, "flex-1 @2xl/main:flex-none")}>
            Show
          </button>
        )}
        <button type="button" aria-expanded={moreOpen} onClick={onMore} className={cn(onVioletQuiet, "flex-1 whitespace-nowrap @2xl/main:flex-none")}>
          <Plus className="size-4" aria-hidden /> Skill or area
        </button>
        {value && free ? (
          <p role="status" title={FREE_MEANS} className="flex min-h-11 w-full items-center gap-2.5 text-base font-semibold @2xl/main:ms-auto @2xl/main:w-auto">
            <Stack people={free} />
            {free.length === 0 ? "Nobody is" : free.length === 1 ? "1 is" : `${free.length} are`}
            <button type="button" onClick={() => onApply(undefined)} aria-label="Clear the time" className="ms-auto grid size-9 place-items-center rounded-full hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white @2xl/main:ms-0">
              <X className="size-4" aria-hidden />
            </button>
          </p>
        ) : null}
      </form>
    </VioletPanel>
  );
}

/** What needs a person, as one line that opens into the whole list with its evidence. */
export function NeedsYou({ items, rows, open, onToggle, children }: { items: Attention[]; rows: Row[]; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  if (items.length === 0) return null;
  const ids = [...new Set(items.map((item) => item.cleanerId as string))];
  const people = ids.map((id) => rows.find((row) => row.cleanerId === id)).filter((row): row is Row => Boolean(row));
  const urgent = items.some((item) => item.severity === "urgent");
  const first = items[0];
  return (
    <div className="grid gap-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full min-w-0 items-center gap-3.5 rounded-[1.35rem] border border-border bg-card p-3.5 text-left shadow-(--elevation-xs) transition-colors hover:border-brand-500/45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none sm:p-4"
      >
        <span className={cn("grid size-11 shrink-0 place-items-center rounded-2xl text-white", urgent ? "bg-[linear-gradient(180deg,#f4767c,#d6373f)]" : "bg-[linear-gradient(180deg,#8e6df6,#5a2bdc)]")}>
          <TriangleAlert className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base leading-tight font-semibold tracking-[-0.015em] text-strong">{items.length === 1 ? first.title : `${items.length} things need you`}</span>
          <span className="mt-0.5 block truncate text-sm text-muted-foreground">{items.length === 1 ? first.cleanerName : `${first.cleanerName}: ${first.title.toLowerCase()}`}</span>
        </span>
        <span className="hidden sm:block">
          <Stack people={people} max={3} size="xs" />
        </span>
        <ChevronDown className={cn("size-4.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
      </button>
      {open ? children : null}
    </div>
  );
}

/** How far along someone is, drawn around their face. The words are beside it. */
export function RingAvatar({ row, met, total }: { row: Pick<Row, "name" | "initials" | "photoUrl">; met: number; total: number }) {
  const share = total > 0 ? Math.min(1, met / total) : 1;
  const around = 2 * Math.PI * 26;
  return (
    <span className="relative grid size-15 shrink-0 place-items-center" role="img" aria-label={`${met} of ${total} done`}>
      <svg viewBox="0 0 60 60" className="absolute inset-0 size-full -rotate-90" aria-hidden>
        <circle cx="30" cy="30" r="26" fill="none" strokeWidth="5" className="stroke-brand-soft" />
        {share > 0 ? <circle cx="30" cy="30" r="26" fill="none" strokeWidth="5" strokeLinecap="round" strokeDasharray={`${around * share} ${around}`} className="stroke-brand-500" /> : null}
      </svg>
      <Avatar name={row.name} initials={row.initials} photoUrl={row.photoUrl} size="md" />
    </span>
  );
}

const cardLook = "rounded-[1.35rem] border bg-card shadow-(--elevation-xs) transition-[border-color,box-shadow,transform] motion-reduce:transition-none";
const pressable = "hover:-translate-y-px hover:border-brand-500/45 hover:shadow-[0_14px_28px_-20px_rgb(43_24_102/.55)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:hover:translate-y-0";

function nextWords(row: Row, now: number, timezone: string): string {
  if (!row.next) return row.offersWaiting > 0 ? `${plural(row.offersWaiting, "offer")} waiting` : row.week;
  const at = row.next.startsAt;
  const days = now ? Math.round((localDayStart(at, timezone) - localDayStart(now, timezone)) / 86_400_000) : 99;
  const day = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days < 7 ? new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long" }).format(new Date(at)) : dayName(at, timezone);
  return `${day}, ${clock(at, timezone).replace(":00", "")}`;
}

function ReadyCard({ row, now, selected, onOpen }: { row: Row; now: number; selected: boolean; onOpen: () => void }) {
  const { timezone } = useCompany();
  return (
    <li className="min-w-0">
      <button type="button" onClick={onOpen} aria-current={selected || undefined} className={cn(cardLook, pressable, "relative flex h-full w-full flex-col items-center gap-2.5 px-2.5 pt-5 pb-4 text-center", selected ? "border-brand-500" : "border-border")}>
        <Avatar name={row.name} initials={row.initials} photoUrl={row.photoUrl} size="lg" className="size-16 text-lg" />
        <span className="w-full min-w-0">
          <span className="line-clamp-2 text-[0.95rem] leading-tight font-semibold tracking-[-0.015em] text-strong">{row.name}</span>
          <span className="mt-1 block text-xs leading-snug text-muted-foreground sm:text-sm">{nextWords(row, now, timezone)}</span>
        </span>
        {row.attention > 0 ? (
          <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-0.5 rounded-full bg-warning/15 px-1.5 py-0.5 text-2xs font-semibold text-warning-foreground" aria-label={`${plural(row.attention, "item")} need attention`}>
            <TriangleAlert className="size-3" aria-hidden />
            {row.attention}
          </span>
        ) : null}
      </button>
    </li>
  );
}

const lower = (words: string) => (/^[A-Z][a-z]/.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words);

/** The one thing between them and work, in a few words. */
export function missingWords(row: Row): string {
  const { state, blockers, nextStep } = row.readiness;
  if (!blockers.length && nextStep) return `Next: ${lower(nextStep)}`;
  const first = blockers[0] ?? row.stage?.label ?? null;
  if (!first) return state === "onboarding" ? "Everything is done. Make them active." : "Nothing is missing";
  const more = Math.max(0, blockers.length - 1);
  return `Needs ${lower(first)}${more ? ` and ${more} more` : ""}`;
}

function AlmostCard({ row, review, selected, onOpen }: { row: Row; /** They sent something that waits for a person. */ review: boolean; selected: boolean; onOpen: () => void }) {
  const { companyId } = useCompany();
  const remind = useMutation(api.cleanerFollowUps.sendNow);
  const { busy, error, run } = useRun();
  const [said, setSaid] = useState<string | null>(null);
  const { met, total } = row.readiness.progress;
  return (
    <li className={cn(cardLook, "flex min-w-0 flex-wrap items-center gap-x-3.5 gap-y-2 p-3 sm:p-3.5", selected ? "border-brand-500" : "border-border")}>
      <button type="button" onClick={onOpen} aria-current={selected || undefined} className="flex min-w-0 flex-1 basis-48 items-center gap-3.5 rounded-2xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
        <RingAvatar row={row} met={met} total={total} />
        <span className="min-w-0">
          <span className="block text-base leading-tight font-semibold tracking-[-0.015em] text-strong">{row.name}</span>
          <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{missingWords(row)}</span>
        </span>
      </button>
      {review || !row.remindable ? (
        <Button variant="outline" size="sm" className="max-sm:h-11" onClick={onOpen} aria-label={`${review ? "Review" : "Open"} ${row.name}`}>
          {review ? "Review" : "Open"}
        </Button>
      ) : (
        <Button variant="outline" size="sm" className="max-sm:h-11" loading={busy} disabled={said !== null} aria-label={`Remind ${row.name}`} onClick={() => void run(async () => setSaid((await remind({ companyId, cleanerId: row.cleanerId, topic: "onboarding" })).detail))}>
          Remind
        </Button>
      )}
      {said || error ? (
        <p role="status" className={cn("basis-full text-xs", error ? "text-destructive-foreground" : "text-muted-foreground")}>
          {error ?? said}
        </p>
      ) : null}
    </li>
  );
}

function RestingCard({ row, selected, onOpen }: { row: Row; selected: boolean; onOpen: () => void }) {
  return (
    <li className="min-w-0">
      <button type="button" onClick={onOpen} aria-current={selected || undefined} className={cn(cardLook, pressable, "flex w-full min-w-0 items-center gap-3 p-3 text-left", selected ? "border-brand-500" : "border-border")}>
        <Avatar name={row.name} initials={row.initials} photoUrl={row.photoUrl} size="sm" className="opacity-70" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-strong">{row.name}</span>
          <span className="block text-xs text-muted-foreground">{STATUS_WORDS[row.status as EngagementStatus]}</span>
        </span>
      </button>
    </li>
  );
}

function ShelfTitle({ tone, title, count, id }: { tone: string; title: string; count: number; id: string }) {
  return (
    <h2 id={id} className="flex items-center gap-2.5 font-heading text-lg font-semibold tracking-[-0.03em] text-strong">
      <span aria-hidden className={cn("size-3 rounded-full", tone)} />
      {title}
      <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
    </h2>
  );
}

/** How many a shelf shows before "Show all": enough for most teams, short enough to see the next shelf. */
const FIRST = 18;

export function Shelves({ rows, reviewIds, now, openId, narrowed, onOpen }: { rows: Row[]; reviewIds: Set<string>; now: number; openId: string | null; /** A search or filter is on, so nothing found stays folded. */ narrowed: boolean; onOpen: (cleanerId: string, section?: string) => void }) {
  const [resting, setResting] = useState(false);
  const [all, setAll] = useState(false);
  const ready = rows.filter((row) => row.readiness.state === "ready");
  const almost = rows.filter((row) => row.readiness.state === "blocked" || row.readiness.state === "onboarding");
  const rest = rows.filter((row) => row.readiness.state === "not_active");
  const counted = (["paused", "suspended", "ended"] as const).map((status) => [rest.filter((row) => row.status === status).length, status === "ended" ? "former" : status] as const).filter(([count]) => count > 0);
  const showRest = resting || narrowed;
  const shown = all || narrowed ? ready : ready.slice(0, FIRST);
  return (
    <div className="grid gap-6">
      {ready.length > 0 ? (
        <section aria-labelledby="shelf-ready" className="grid gap-3">
          <ShelfTitle id="shelf-ready" tone="bg-success" title="Ready" count={ready.length} />
          <ul className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-3 sm:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]">
            {shown.map((row) => (
              <ReadyCard key={row.cleanerId} row={row} now={now} selected={openId === row.cleanerId} onOpen={() => onOpen(row.cleanerId)} />
            ))}
          </ul>
          {shown.length < ready.length ? (
            <Button variant="ghost" size="sm" className="justify-self-start max-sm:h-11" onClick={() => setAll(true)}>
              Show all {ready.length}
            </Button>
          ) : null}
        </section>
      ) : null}
      {almost.length > 0 ? (
        <section aria-labelledby="shelf-almost" className="grid gap-3">
          <ShelfTitle id="shelf-almost" tone="bg-brand-400" title="Almost" count={almost.length} />
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,21rem),1fr))] gap-3">
            {almost.map((row) => (
              <AlmostCard key={row.cleanerId} row={row} review={reviewIds.has(row.cleanerId)} selected={openId === row.cleanerId} onOpen={() => onOpen(row.cleanerId, "onboarding")} />
            ))}
          </ul>
        </section>
      ) : null}
      {rest.length > 0 ? (
        <section aria-label="Not taking work" className="grid gap-3">
          <button type="button" aria-expanded={showRest} onClick={() => setResting(!resting)} className="flex min-h-11 items-center gap-2.5 rounded-lg text-left text-sm text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
            <span aria-hidden className="size-3 rounded-full bg-muted-foreground/40" />
            {counted.map(([count, word]) => `${count} ${word}`).join(", ")}
            <ChevronDown className={cn("size-4 transition-transform motion-reduce:transition-none", showRest && "rotate-180")} aria-hidden />
          </button>
          {showRest ? (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-3">
              {rest.map((row) => (
                <RestingCard key={row.cleanerId} row={row} selected={openId === row.cleanerId} onOpen={() => onOpen(row.cleanerId)} />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
