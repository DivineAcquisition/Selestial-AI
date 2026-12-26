"use client";

/**
 * The week (docs/cleaners/03-pages.md): people down the side, seven days across, one word in each square. On a phone the
 * same week is one day at a time. Pressing a square says the hours and opens the visit behind it. When two visits
 * clash, Dispatch says who else is free then; a person decides.
 */
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { ChevronLeft, ChevronRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { addLocalDays, clock, localDayStart } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Avatar } from "./bits";

export type Week = FunctionReturnType<typeof api.workforce.week>;
type WeekRow = Week["rows"][number];
type Day = WeekRow["days"][number];

const WORDS: Record<Day["state"], string> = { working: "Working", asked: "Asked", free: "Free", away: "Away", clash: "Clash", off: "No hours" };
const LOOK: Record<Day["state"], string> = {
  working: "bg-[linear-gradient(180deg,#7a4ff2,#5a2bdc)] text-white",
  asked: "bg-brand-soft text-brand-300 ring-1 ring-brand-500/35 ring-inset",
  free: "bg-success/12 text-success-foreground",
  away: "bg-muted text-muted-foreground",
  clash: "bg-[linear-gradient(180deg,#e5555c,#cf2f37)] text-white",
  off: "text-muted-foreground",
};

const weekday = (at: number, timezone: string, style: "short" | "long" = "short") => new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: style }).format(new Date(at));
const dayNumber = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, day: "numeric" }).format(new Date(at));
/** "9–1", for a small square. The square's spoken words say the whole time. */
const shortHour = (at: number, timezone: string) => clock(at, timezone).replace(/:00/, "").replace(/\s?[AP]M/i, "");
export const spanWords = (span: { startsAt: number; endsAt: number }, timezone: string) => `${clock(span.startsAt, timezone)} to ${clock(span.endsAt, timezone)}`;
const and = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const firstName = (name: string) => name.trim().split(/\s+/)[0];

/** Free, and allowed to be offered work: free time alone does not make someone ready. */
const canTake = (row: WeekRow, day: number) => row.ready && row.days[day]?.state === "free";

/** The week being looked at and the day in it, held by the page so its headline can say the answer. */
export function useWeekView(on: boolean, now: number) {
  const { companyId, timezone } = useCompany();
  const [weeks, setWeeks] = useState(0);
  const [day, setDay] = useState(0);
  const from = now ? addLocalDays(localDayStart(now, timezone), weeks * 7, timezone) : 0;
  const week = useStableQuery(api.workforce.week, on && now ? { companyId, from, asOf: now } : "skip");
  const free = week ? week.rows.filter((row) => canTake(row, day)).length : null;
  const name = week ? (weeks === 0 && day === 0 ? "today" : weekday(week.days[day], timezone, "long")) : "";
  const title = free === null ? "This week" : free === 0 ? `Nobody is free ${name}.` : `${free} ${free === 1 ? "is" : "are"} free ${name}.`;
  return { week, weeks, setWeeks, day, setDay, title };
}

export function WeekBoard({ view, only, onOpenPerson }: { view: ReturnType<typeof useWeekView>; /** The people the page's search and filters leave. */ only: Set<string>; onOpenPerson: (cleanerId: string, section?: string) => void }) {
  const { timezone } = useCompany();
  const { week, weeks, setWeeks, day, setDay } = view;
  const [cell, setCell] = useState<{ cleanerId: string; day: number } | null>(null);
  if (!week) return <Skeleton className="h-96 rounded-[1.75rem]" />;
  const rows = week.rows.filter((row) => only.has(row.cleanerId));
  const picked = cell ? rows.find((row) => row.cleanerId === cell.cleanerId) : undefined;
  const move = (by: number) => {
    setWeeks(weeks + by);
    setCell(null);
  };
  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-heading text-lg font-semibold tracking-[-0.03em] text-strong">
          {weekday(week.days[0], timezone)} {dayNumber(week.days[0], timezone)} to {weekday(week.days[6], timezone)} {dayNumber(week.days[6], timezone)}
        </h2>
        <span className="flex gap-1">
          <Button variant="outline" size="icon-sm" className="max-sm:size-11" aria-label="The week before" disabled={weeks <= 0} onClick={() => move(-1)}>
            <ChevronLeft aria-hidden />
          </Button>
          <Button variant="outline" size="icon-sm" className="max-sm:size-11" aria-label="The next week" disabled={weeks >= 8} onClick={() => move(1)}>
            <ChevronRight aria-hidden />
          </Button>
        </span>
      </div>

      {rows.length === 0 ? <p className="rounded-[1.35rem] border border-dashed border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">Nobody active to show here.</p> : null}

      {rows.length > 0 ? (
        <>
          <Board week={week} rows={rows} day={day} cell={cell} onDay={setDay} onCell={(next) => { setCell(next); setDay(next.day); }} onOpenPerson={onOpenPerson} />
          <OneDay week={week} rows={rows} day={day} onDay={(next) => { setDay(next); setCell(null); }} onOpenPerson={onOpenPerson} />
          {picked && cell ? <CellDetail row={picked} at={week.days[cell.day]} day={picked.days[cell.day]} onOpenPerson={onOpenPerson} /> : null}
          <ClashHelp week={week} rows={rows} />
        </>
      ) : null}
      {week.capped ? <p className="text-xs text-muted-foreground">Showing the first 1,000 people.</p> : null}
    </div>
  );
}

function cellWords(day: Day, timezone: string): string {
  if (day.state === "working") {
    const held = day.visits.filter((visit) => visit.status === "accepted");
    return held.length === 1 ? `${shortHour(held[0].startsAt, timezone)}–${shortHour(held[0].endsAt, timezone)}` : `${held.length} visits`;
  }
  return day.state === "off" ? "–" : WORDS[day.state];
}

function spoken(row: WeekRow, day: Day, at: number, timezone: string): string {
  const visits = day.visits.map((visit) => spanWords(visit, timezone));
  const open = day.open.map((span) => spanWords(span, timezone));
  return `${row.name}, ${weekday(at, timezone, "long")}: ${WORDS[day.state].toLowerCase()}${visits.length ? `, ${and(visits)}` : ""}${day.state === "free" ? `, ${and(open)}` : ""}`;
}

function Board({ week, rows, day, cell, onDay, onCell, onOpenPerson }: { week: Week; rows: WeekRow[]; day: number; cell: { cleanerId: string; day: number } | null; onDay: (day: number) => void; onCell: (cell: { cleanerId: string; day: number }) => void; onOpenPerson: (cleanerId: string) => void }) {
  const { timezone } = useCompany();
  return (
    <div className="hidden overflow-x-auto rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) @3xl/main:block">
      <table className="w-full table-fixed border-separate border-spacing-1.5 text-sm">
        <caption className="sr-only">Who is working, asked, free or away on each of seven days</caption>
        <colgroup>
          <col className="w-44" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Person</span>
            </th>
            {week.days.map((at, index) => (
              <th key={at} scope="col" className="p-0 font-medium">
                <button type="button" aria-pressed={index === day} onClick={() => onDay(index)} className={cn("min-h-9 w-full rounded-xl px-1 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-brand-500", index === day ? "bg-brand-soft text-brand-300" : "text-muted-foreground hover:bg-muted")}>
                  {weekday(at, timezone)} {dayNumber(at, timezone)}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.cleanerId}>
              <th scope="row" className="p-0 text-left font-normal">
                <button type="button" onClick={() => onOpenPerson(row.cleanerId)} className="flex w-full min-w-0 items-center gap-2.5 rounded-xl py-1 pe-1 text-left focus-visible:outline-2 focus-visible:outline-brand-500">
                  <Avatar name={row.name} initials={row.initials} photoUrl={row.photoUrl} size="sm" />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-strong">{row.name}</span>
                    {row.ready ? null : <span className="block text-xs text-warning-foreground">Not ready yet</span>}
                  </span>
                </button>
              </th>
              {row.days.map((answer, index) => (
                <td key={week.days[index]} className="p-0">
                  <button
                    type="button"
                    data-day-state={answer.state}
                    aria-pressed={cell?.cleanerId === row.cleanerId && cell.day === index}
                    aria-label={spoken(row, answer, week.days[index], timezone)}
                    onClick={() => onCell({ cleanerId: row.cleanerId, day: index })}
                    className={cn("h-13 w-full truncate rounded-2xl px-1 text-sm font-semibold transition-[filter] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-brand-500", LOOK[answer.state], !row.ready && answer.state === "free" && "opacity-55")}
                  >
                    {cellWords(answer, timezone)}
                  </button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const GROUPS: { states: Day["state"][]; title: string; ready?: boolean }[] = [
  { states: ["clash"], title: "Needs you" },
  { states: ["free"], title: "Free", ready: true },
  { states: ["working"], title: "Working" },
  { states: ["asked"], title: "Asked" },
  { states: ["away", "off"], title: "Not that day" },
  { states: ["free"], title: "Free, but not ready yet", ready: false },
];

/** The same week for a phone: pick a day, read who is where. */
function OneDay({ week, rows, day, onDay, onOpenPerson }: { week: Week; rows: WeekRow[]; day: number; onDay: (day: number) => void; onOpenPerson: (cleanerId: string) => void }) {
  const { timezone } = useCompany();
  const openJob = useDetail();
  return (
    <div className="grid gap-5 @3xl/main:hidden">
      <div role="group" aria-label="Day" className="grid grid-cols-7 gap-1.5">
        {week.days.map((at, index) => (
          <button key={at} type="button" aria-pressed={index === day} aria-label={`${weekday(at, timezone, "long")} ${dayNumber(at, timezone)}`} onClick={() => onDay(index)} className={cn("grid min-h-14 place-content-center rounded-2xl text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", index === day ? LOOK.working : "border border-border bg-card text-strong")}>
            <span className={cn("text-xs", index !== day && "text-muted-foreground")}>{weekday(at, timezone)}</span>
            <span className="text-lg leading-tight font-semibold tabular-nums">{dayNumber(at, timezone)}</span>
          </button>
        ))}
      </div>
      {GROUPS.map((group) => {
        const people = rows.filter((row) => group.states.includes(row.days[day].state) && (group.ready === undefined || group.ready === row.ready));
        if (people.length === 0) return null;
        return (
          <section key={group.title} aria-label={group.title} className="grid gap-2">
            <h3 className="font-heading text-base font-semibold tracking-[-0.025em] text-strong">{group.title}</h3>
            <ul className="divide-y divide-border rounded-[1.35rem] border border-border bg-card px-3.5">
              {people.map((row) => {
                const answer = row.days[day];
                const said = answer.clash ? answer.clash.reason : answer.state === "free" ? answer.open.map((span) => spanWords(span, timezone)).join(", ") : answer.state === "away" || answer.state === "off" ? WORDS[answer.state] : answer.visits.map((visit) => spanWords(visit, timezone)).join(", ");
                const job = answer.clash?.jobId ?? answer.visits[0]?.jobId;
                return (
                  <li key={row.cleanerId} className="flex items-center gap-3 py-2.5">
                    <button type="button" onClick={() => onOpenPerson(row.cleanerId)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-brand-500">
                      <Avatar name={row.name} initials={row.initials} photoUrl={row.photoUrl} size="sm" />
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-strong">{row.name}</span>
                        <span className="block text-sm leading-snug text-muted-foreground">
                          {said}
                          {row.ready || group.ready === false ? "" : " · not ready yet"}
                        </span>
                      </span>
                    </button>
                    {job ? (
                      <Button variant={answer.state === "clash" ? "primary" : "outline"} size="sm" className="h-11" aria-label={`Open ${firstName(row.name)}’s visit`} onClick={() => openJob({ kind: "job", id: job as Id<"jobs"> })}>
                        {answer.state === "clash" ? "Fix it" : "Visit"}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function CellDetail({ row, at, day, onOpenPerson }: { row: WeekRow; at: number; day: Day; onOpenPerson: (cleanerId: string, section?: string) => void }) {
  const { timezone } = useCompany();
  const openJob = useDetail();
  return (
    <section aria-live="polite" aria-label={`${row.name}, ${weekday(at, timezone, "long")}`} className="hidden flex-wrap items-center gap-x-4 gap-y-3 rounded-[1.35rem] border border-brand-500/40 bg-card p-4 @3xl/main:flex">
      <Avatar name={row.name} initials={row.initials} photoUrl={row.photoUrl} />
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-semibold text-strong">
          {firstName(row.name)}, {weekday(at, timezone, "long")}
        </p>
        <p className="text-sm text-muted-foreground">
          {day.clash ? `${day.clash.label} ${day.clash.reason}. ` : ""}
          {day.state === "off" ? "Gave no hours for this day." : day.state === "away" ? "Has time away." : day.open.length > 0 ? `Free ${day.open.map((span) => spanWords(span, timezone)).join(", ")}.` : "No free hours left."}
          {row.ready ? "" : " Can’t be offered work until everything needed is in."}
        </p>
      </div>
      <span className="flex flex-wrap gap-2">
        {day.visits.map((visit) => (
          <Button key={visit.jobId} variant="outline" size="sm" onClick={() => openJob({ kind: "job", id: visit.jobId as Id<"jobs"> })}>
            {visit.status === "offered" ? "Offer, " : ""}
            {spanWords(visit, timezone)}
          </Button>
        ))}
        <Button variant="ghost" size="sm" onClick={() => onOpenPerson(row.cleanerId, "availability")}>
          Their hours
        </Button>
      </span>
    </section>
  );
}

/** The first clash of the week, with who else could take the visit. Nothing changes until a person opens it and decides. */
function ClashHelp({ week, rows }: { week: Week; rows: WeekRow[] }) {
  const { companyId, timezone } = useCompany();
  const openJob = useDetail();
  const found = rows.flatMap((row) => row.days.map((day, index) => ({ row, clash: day.clash, at: week.days[index] }))).filter((item) => item.clash);
  const first = found[0];
  const span = first?.clash ? { from: first.clash.startsAt, to: first.clash.endsAt } : null;
  const free = useQuery(api.workforce.availableIn, span ? { companyId, ...span } : "skip");
  if (!first?.clash) return null;
  const others = (free ?? [])
    .filter((answer) => answer.available && answer.cleanerId !== first.row.cleanerId && week.rows.some((row) => row.cleanerId === answer.cleanerId && row.ready))
    .map((answer) => firstName(week.rows.find((row) => row.cleanerId === answer.cleanerId)?.name ?? ""));
  const { jobId } = first.clash;
  return (
    <section aria-label="Dispatch" className="hidden flex-wrap items-center gap-x-4 gap-y-3 rounded-[1.35rem] border border-border bg-card p-4 shadow-(--elevation-xs) @3xl/main:flex">
      <AgentAvatar agent="dispatch" className="size-11" />
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-semibold text-strong">
          {firstName(first.row.name)} has a clash on {weekday(first.at, timezone, "long")}
          {found.length > 1 ? `, and there ${found.length === 2 ? "is 1 more" : `are ${found.length - 1} more`}` : ""}
        </p>
        <p className="text-sm text-muted-foreground">{free === undefined ? "Checking who else is free then." : others.length === 0 ? "Nobody else is free then." : `${and(others.slice(0, 3))}${others.length > 3 ? ` and ${others.length - 3} more` : ""} ${others.length === 1 ? "is" : "are"} free then.`}</p>
      </div>
      <Button variant="primary" size="sm" onClick={() => openJob({ kind: "job", id: jobId as Id<"jobs"> })}>
        Open the visit
      </Button>
      <Link href="/app/agents/dispatch/dispatch-board" className="text-sm font-medium text-brand-300 underline-offset-4 hover:underline">
        Visits that need someone
      </Link>
    </section>
  );
}
