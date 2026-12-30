"use client";

import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FOCUS, Line, PRESS, Side, TRACE, Who, WHITE } from "@/components/app/agreements/look";
import { Box, FIGURE, linkText, listBox, listRow, MoreMenu, Small } from "@/components/app/clients/look";
import { Modal } from "@/components/app/modal";
import { NewVisitForm } from "@/components/app/screens/forms";
import { useNow } from "@/components/app/use-now";
import { ChevronRight, Plus, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { commitmentsOn, daysOf, dayWords, fillWords, hourWords, isBad, loadWords, minuteOf, planOf, problemsFor, scheduleTitle, shortestDay, spanWords, weekdayName, type Cleaner, type Commitment, type Day, type DayPlan, type Load } from "@/lib/app/dispatch-day";
import { clock, localDate, longDay } from "@/lib/app/format";
import { linkTo } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { DispatchHead, Incomplete, useRange, type JobRow } from "./shared";

type Data = FunctionReturnType<typeof api.dispatchViews.schedule>;

const hourLabel = (minute: number) => {
  const hour = Math.floor(minute / 60) % 24;
  return `${hour % 12 === 0 ? 12 : hour % 12}${hour < 12 ? "a" : "p"}`;
};

/** The row each block takes in its lane: the first one in which nothing before it is still running. */
export function rowsFor<Row extends { startsAt: number; endsAt: number }>(blocks: readonly Row[]): { rowOf: Map<Row, number>; rows: number } {
  const ends: number[] = [];
  const rowOf = new Map<Row, number>();
  for (const block of [...blocks].sort((a, b) => a.startsAt - b.startsAt)) {
    let index = ends.findIndex((end) => end <= block.startsAt);
    if (index === -1) index = ends.length;
    ends[index] = block.endsAt;
    rowOf.set(block, index);
  }
  return { rowOf, rows: Math.max(1, ends.length) };
}

export function Block({ left, width, row, className, title, onClick, children }: { left: number; width: number; row?: number; className: string; title: string; onClick?: () => void; children?: React.ReactNode }) {
  // Visits at the same time in one lane sit under each other, never on top of each other.
  const style = { left: `${left}%`, width: `${Math.max(width, 1.5)}%`, ...(row === undefined ? {} : { top: `${0.5 + row * 3.75}rem`, height: "3.25rem", bottom: "auto" }) };
  if (!onClick) return <span aria-hidden title={title} style={style} className={cn("absolute inset-y-1 rounded-md", className)} />;
  return (
    <button type="button" onClick={onClick} title={title} style={style} className={cn("absolute inset-y-2 overflow-hidden rounded-xl border px-2.5 text-left text-xs leading-snug focus-visible:outline-2 focus-visible:outline-brand-500", className)}>
      {children}
    </button>
  );
}

export function Lane({ name, person = false, note, lines, rows = 1, tint, children }: { name: string; /** Shown with their initials. */ person?: boolean; note?: React.ReactNode; lines: number[]; rows?: number; tint?: string; children: React.ReactNode }) {
  return (
    <div className={cn("grid grid-cols-[8rem_1fr] border-t border-border first:border-t-0 sm:grid-cols-[12rem_1fr]", tint)}>
      {/* The name stays in view while the day is scrolled sideways, so a block always has an owner. */}
      <div className={cn("sticky left-0 z-raised flex min-w-0 items-center gap-2.5 border-r border-border px-3 py-2.5", tint ?? "bg-card")}>
        {person ? <Who name={name} className="max-sm:hidden" /> : null}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-strong">{name}</p>
          {note ? <div className="text-2xs leading-snug text-muted-foreground">{note}</div> : null}
        </div>
      </div>
      <div className="relative min-h-17" style={rows > 1 ? { height: `${0.75 + rows * 3.75}rem` } : undefined}>
        {lines.map((left) => (
          <span key={left} aria-hidden className="absolute inset-y-0 w-px bg-border/60" style={{ left: `${left}%` }} />
        ))}
        {children}
      </div>
    </div>
  );
}

/** What a gap is waiting for, in as few words as say it. Who was asked, never who might say yes. */
export function gapWords(row: JobRow): string {
  if (row.offers.length > 0) return `Asking ${row.offers.map((offer) => offer.name.split(" ")[0]).join(" and ")}`;
  return row.group === "awaiting_approval" ? "Needs your yes" : "Nobody asked yet";
}

/** One day as lanes: what is still to fill, then each cleaner's own visits over the hours they gave. */
function DayLanes({ data, day, timezone, onOpen }: { data: Data; day: Day; timezone: string; onOpen: (jobId: Id<"jobs">) => void }) {
  const { from, to, weekday } = day;
  const jobs = data.jobs.filter((row) => row.status !== "cancelled");
  const minutes = jobs.flatMap((row) => [minuteOf(row.startsAt, timezone), Math.max(minuteOf(row.endsAt, timezone), minuteOf(row.startsAt, timezone) + 30)]);
  const first = Math.floor(Math.min(7 * 60, ...minutes) / 60) * 60;
  const last = Math.ceil(Math.max(19 * 60, ...minutes) / 60) * 60;
  const span = last - first;
  const pos = (minute: number) => ((Math.min(Math.max(minute, first), last) - first) / span) * 100;
  const place = (startsAt: number, endsAt: number) => {
    const start = startsAt < from ? first : minuteOf(startsAt, timezone);
    const end = endsAt >= to ? last : minuteOf(endsAt, timezone);
    return { left: pos(start), width: pos(end) - pos(start) };
  };
  const hours = Array.from({ length: span / 60 + 1 }, (_, index) => first + index * 60);
  const jobById = new Map(jobs.map((row) => [row.jobId, row]));
  const short = jobs.filter((row) => row.status === "scheduled" && row.openPlaces > 0);
  const label = (row: JobRow) => `${row.customer ?? "Unknown customer"} · ${row.serviceType} · ${clock(row.startsAt, timezone)} to ${clock(row.endsAt, timezone)}`;

  const lines = hours.slice(1, -1).map(pos);
  const shortRows = rowsFor(short);

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[46rem]">
        <div className="grid grid-cols-[8rem_1fr] border-b border-border sm:grid-cols-[12rem_1fr]">
          <div className="sticky left-0 z-raised truncate border-r border-border bg-card px-3 py-2 text-2xs font-medium text-muted-foreground">{timezone}</div>
          <div className="relative h-8">
            {hours.slice(0, -1).map((hour) => (
              <span key={hour} className="absolute top-2 pl-1 text-xs tabular-nums text-muted-foreground" style={{ left: `${pos(hour)}%` }}>
                {hourLabel(hour)}
              </span>
            ))}
          </div>
        </div>

        <Lane lines={lines} rows={shortRows.rows} tint="bg-[#f7f4ff] dark:bg-[#231d38]" name="To fill" note={short.length === 0 ? "None" : `${short.length} ${short.length === 1 ? "visit" : "visits"}`}>
          {short.map((row) => (
            <Block key={row.jobId} {...place(row.startsAt, row.endsAt)} row={shortRows.rowOf.get(row) ?? 0} onClick={() => onOpen(row.jobId)} title={`${label(row)} · ${row.acceptedCrew} of ${row.requiredCrew} accepted · ${gapWords(row)}`} className="border-2 border-dashed border-[#a78bfa] bg-white text-strong hover:border-brand-500 dark:bg-[#1d1a2a]">
              <span className="flex h-full min-w-0 items-center gap-2">
                {row.offers[0] ? <Who name={row.offers[0].name} className="size-7 text-[0.68rem] max-sm:hidden" /> : null}
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{row.customer ?? "Unknown"}</span>
                  <span className={cn("block truncate font-medium", row.offers.length ? "text-muted-foreground" : FIGURE)}>
                    {gapWords(row)}
                    {row.requiredCrew > 1 ? ` · ${row.acceptedCrew} of ${row.requiredCrew}` : ""}
                  </span>
                </span>
              </span>
            </Block>
          ))}
        </Lane>

        {data.cleaners.map((cleaner) => {
          const conflicts = problemsFor(cleaner, day, data.travelBufferMinutes, timezone);
          const bad = [...conflicts.values()].flat().some(isBad);
          const windows = cleaner.windows.filter((row) => row.weekday === weekday);
          const mine = cleaner.commitments.filter((row) => row.startsAt < to && row.endsAt > from);
          const off = cleaner.timeOff.filter((row) => row.startsAt < to && row.endsAt > from);
          // Two commitments at once are a conflict to read, so they sit one under the other.
          const own = rowsFor(mine);
          return (
            <Lane
              rows={own.rows}
              key={cleaner.cleanerId}
              lines={lines}
              name={cleaner.name}
              person
              note={
                <>
                  {cleaner.windows.length === 0 ? "No working hours yet" : windows.length === 0 ? "Off" : windows.map((row) => `${hourLabel(row.startMinute)}–${hourLabel(row.endMinute)}`).join(", ")}
                  {off.length > 0 ? " · time off" : ""}
                  {conflicts.size > 0 ? <span className={cn("block font-medium", bad ? "text-destructive-foreground" : FIGURE)}>{conflicts.size} to look at</span> : null}
                </>
              }
            >
              {windows.map((row) => (
                <Block key={`${row.startMinute}-${row.endMinute}`} left={pos(row.startMinute)} width={pos(row.endMinute) - pos(row.startMinute)} title="Hours they gave" className="inset-y-0 rounded-none bg-brand-500/[.06] dark:bg-brand-500/15" />
              ))}
              {off.map((row) => (
                <Block key={row.startsAt} {...place(row.startsAt, row.endsAt)} title="Time off" className="bg-[repeating-linear-gradient(135deg,transparent_0_5px,color-mix(in_oklab,var(--color-muted-foreground)_25%,transparent)_5px_6px)]" />
              ))}
              {mine.map((row: Commitment) => {
                const job = jobById.get(row.jobId);
                const problems = conflicts.get(row.assignmentId) ?? [];
                const held = row.kind === "offered";
                return (
                  <Block
                    key={row.assignmentId}
                    {...place(row.startsAt, row.endsAt)}
                    row={own.rows > 1 ? own.rowOf.get(row) : undefined}
                    onClick={() => onOpen(row.jobId)}
                    title={`${job ? label(job) : "Visit"} · ${held ? "offered, not accepted: this time is held for them until they answer" : "accepted"}${problems.length ? ` · ${problems.map((problem) => problem.words).join(" ")}` : ""}`}
                    className={cn(held ? "border-2 border-dashed border-[#a78bfa] bg-white text-strong dark:bg-[#1d1a2a]" : "border-[#d6caff] bg-[#ece6ff] text-[#3d1c9e] dark:border-[#5b45a8] dark:bg-[#2f2457] dark:text-[#e2d9ff]", problems.length > 0 && (problems.some(isBad) ? "ring-2 ring-destructive/60" : "ring-2 ring-brand-500/50"), "hover:brightness-95 dark:hover:brightness-110")}
                  >
                    <span className="flex items-center gap-1 truncate font-semibold">
                      {problems.length > 0 ? <TriangleAlert className={cn("size-3 shrink-0", problems.some(isBad) ? "text-destructive-foreground" : "")} aria-label="Look at this" /> : null}
                      <span className="truncate">{job?.customer ?? "Visit"}</span>
                    </span>
                    <span className="block truncate">
                      {held ? "Asked, not answered" : (job?.serviceType ?? "Accepted")}
                      {row.role && job && job.requiredCrew > 1 ? ` · ${row.role}` : ""}
                    </span>
                  </Block>
                );
              })}
            </Lane>
          );
        })}
      </div>
    </div>
  );
}

const boardOn = (day: Day, timezone: string) => `${linkTo("dispatch.dispatch-board") ?? "/app/agents/dispatch/dispatch-board"}?day=${localDate(day.from, timezone)}`;
const short = (at: number, timezone: string, part: "weekday" | "day") => new Intl.DateTimeFormat("en-US", part === "weekday" ? { timeZone: timezone, weekday: "short" } : { timeZone: timezone, day: "numeric" }).format(new Date(at));
const TONE = { bad: "text-destructive-foreground", free: FIGURE, plain: "text-strong", none: "text-muted-foreground" };

/** How much of a day is taken: what they accepted, then what is held by an offer they haven't answered. */
function Bar({ load, bad, className }: { load: Load; bad: boolean; className?: string }) {
  const whole = Math.max(load.hours, load.booked + load.held, 1);
  return (
    <span aria-hidden className={cn("flex h-1.5 overflow-hidden rounded-full bg-[#e8e3f7] dark:bg-white/12", className)}>
      <span className={cn("h-full", bad ? "bg-destructive" : "bg-brand-500")} style={{ width: `${(load.booked / whole) * 100}%` }} />
      <span className="h-full bg-brand-500/40" style={{ width: `${(load.held / whole) * 100}%` }} />
    </span>
  );
}

/** The one thing to do about a day: go and fill it. */
function Fill({ day, timezone, className }: { day: DayPlan; timezone: string; className?: string }) {
  const { title, detail } = fillWords(day, timezone);
  return (
    <section aria-label="To fill" className={cn("flex flex-wrap items-center gap-x-4 gap-y-3 rounded-3xl p-5", WHITE, TRACE, className)}>
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="text-lg leading-tight font-semibold tracking-[-0.03em] text-strong">{title}</h2>
        <Small className="mt-1">{detail}</Small>
      </div>
      <Button variant="primary" size="lg" className="w-full @xl/main:w-auto" asChild>
        <Link href={boardOn(day, timezone)}>Fill {weekdayName(day.from, timezone)}</Link>
      </Button>
    </section>
  );
}

type Picked = { cleanerId: Cleaner["cleanerId"]; index: number };

/** The week: what is to fill each day, then how much of each cleaner's day is taken. */
function WeekTable({ data, days, loads, worst, today, timezone, onDay, onPick }: { data: Data; days: DayPlan[]; loads: Load[][]; worst: DayPlan | null; today: number; timezone: string; onDay: (day: Day) => void; onPick: (picked: Picked) => void }) {
  const lit = (day: Day) => day.from === today && "bg-brand-500/[.035] dark:bg-brand-500/10";
  return (
    <div className={cn("overflow-x-auto rounded-3xl", WHITE)}>
      <table className="w-full min-w-[52rem] table-fixed border-collapse text-sm">
        <caption className="sr-only">Hours taken for each cleaner, by day</caption>
        <thead>
          <tr>
            <th scope="col" className="w-44">
              <span className="sr-only">Cleaner</span>
            </th>
            {days.map((day) => (
              <th key={day.from} scope="col" className={cn("p-1.5 text-left font-normal", lit(day))}>
                <button type="button" title={`See ${longDay(day.from, timezone)}`} onClick={() => onDay(day)} className={cn("w-full cursor-pointer rounded-xl px-1.5 py-1.5 text-left hover:bg-brand-500/[.06]", FOCUS)}>
                  <span className="block text-sm text-muted-foreground">{short(day.from, timezone, "weekday")}</span>
                  <span className={cn("block text-xl leading-tight font-semibold tracking-[-0.04em]", day.from === today ? "text-brand-500 dark:text-brand-300" : "text-strong")}>{short(day.from, timezone, "day")}</span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-[rgb(33_26_53/.08)] dark:border-white/10">
            <th scope="row" className="px-4 py-2.5 text-left text-base font-semibold tracking-[-0.02em] text-strong">
              To fill
            </th>
            {days.map((day) => (
              <td key={day.from} className={cn("p-1.5", lit(day))}>
                {day.short.length ? (
                  <Link href={boardOn(day, timezone)} aria-label={`${day.short.length} open on ${longDay(day.from, timezone)}`} className={cn("grid min-h-11 place-items-center rounded-xl text-sm font-semibold", FOCUS, day.from === worst?.from ? "bg-brand-500 text-white hover:bg-brand-600" : cn("border-[1.5px] border-dashed border-[#a78bfa] hover:bg-brand-500/[.06]", FIGURE))}>
                    {day.short.length} open
                  </Link>
                ) : (
                  <span className="px-1.5 text-muted-foreground">None</span>
                )}
              </td>
            ))}
          </tr>
          {data.cleaners.map((cleaner, at) => (
            <tr key={cleaner.cleanerId} className="border-t border-[rgb(33_26_53/.08)] dark:border-white/10">
              <th scope="row" className="py-2.5 pr-2 pl-4 text-left">
                <span className="flex min-w-0 items-center gap-2.5">
                  <Who name={cleaner.name} />
                  <span className="min-w-0 leading-tight font-semibold tracking-[-0.015em] wrap-break-word text-strong">{cleaner.name}</span>
                </span>
              </th>
              {days.map((day, index) => {
                const load = loads[at][index];
                const { say, tone } = loadWords(load);
                return (
                  <td key={day.from} className={cn("p-1", lit(day))}>
                    <button type="button" aria-label={`${cleaner.name}, ${longDay(day.from, timezone)}: ${say}`} onClick={() => onPick({ cleanerId: cleaner.cleanerId, index })} className={cn("grid min-h-12 w-full cursor-pointer content-center gap-2 rounded-xl px-2 py-1.5 text-left hover:bg-brand-500/[.06]", FOCUS)}>
                      <span className={cn("leading-none tabular-nums", tone === "none" ? "" : "font-medium", TONE[tone])}>{say}</span>
                      {load.known && (load.hours > 0 || load.booked > 0) ? <Bar load={load} bad={tone === "bad"} /> : null}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Seven days to choose from, on a phone. */
function DayStrip({ days, at, timezone, onPick }: { days: DayPlan[]; at: number; timezone: string; onPick: (index: number) => void }) {
  return (
    <div role="group" aria-label="Day" className="grid grid-cols-7 gap-1">
      {days.map((day, index) => (
        <button key={day.from} type="button" aria-pressed={index === at} aria-label={`${longDay(day.from, timezone)}${day.short.length ? `, ${day.short.length} open` : ""}`} onClick={() => onPick(index)} className={cn("grid min-h-19 min-w-0 cursor-pointer content-start justify-items-center rounded-2xl px-0.5 py-2", index === at ? cn("bg-brand-500 text-white", FOCUS) : cn("text-strong", PRESS))}>
          <span className="text-xs">{short(day.from, timezone, "weekday")}</span>
          <span className="text-lg leading-tight font-semibold tracking-[-0.04em]">{short(day.from, timezone, "day")}</span>
          {day.short.length ? <span className={cn("text-[0.68rem] whitespace-nowrap @xs/main:text-xs", index === at ? "" : FIGURE)}>{day.short.length} open</span> : null}
        </button>
      ))}
    </div>
  );
}

/** One day's team on a phone: who, what is free, and how full they are. */
function People({ data, loads, index, onPick }: { data: Data; loads: Load[][]; index: number; onPick: (picked: Picked) => void }) {
  return (
    <ul className={listBox}>
      {data.cleaners.map((cleaner, at) => {
        const load = loads[at][index];
        const { say, tone } = dayWords(load);
        return (
          <li key={cleaner.cleanerId} className={listRow}>
            <button type="button" onClick={() => onPick({ cleanerId: cleaner.cleanerId, index })} className={cn("flex min-h-16 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left", FOCUS, "focus-visible:-outline-offset-2")}>
              <Who name={cleaner.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold tracking-[-0.02em] text-strong">{cleaner.name}</span>
                <span className={cn("block text-sm", TONE[tone])}>{say}</span>
              </span>
              {load.known && (load.hours > 0 || load.booked > 0) ? <Bar load={load} bad={tone === "bad"} className="w-20 shrink-0" /> : null}
              <ChevronRight className="size-4 shrink-0 text-brand-300" aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** One cleaner's day: their hours, each visit, and what is wrong with any of them. */
function PersonDay({ data, cleaner, day, load, timezone, onOpen }: { data: Data; cleaner: Cleaner; day: Day; load: Load; timezone: string; onOpen: (jobId: Id<"jobs">) => void }) {
  const mine = commitmentsOn(cleaner, day);
  const problems = problemsFor(cleaner, day, data.travelBufferMinutes, timezone);
  const windows = cleaner.windows.filter((row) => row.weekday === day.weekday);
  const cleaners = linkTo("cleaners");
  return (
    <div className="grid gap-3">
      <Small>
        {cleaner.windows.length === 0 ? "They haven’t given their working hours." : windows.length === 0 ? "They don’t work this day." : `Works ${windows.map((row) => `${hourWords(row.startMinute)} to ${hourWords(row.endMinute)} ${row.endMinute % 1440 < 720 ? "AM" : "PM"}`).join(", ")}.`}
        {load.off ? " They have time off." : ""}
      </Small>
      {mine.length === 0 ? <p className="text-base font-semibold text-strong">No visits.</p> : null}
      {mine.map((row: Commitment) => {
        const wrong = problems.get(row.assignmentId) ?? [];
        return (
          <Line
            key={row.assignmentId}
            title={data.jobs.find((job) => job.jobId === row.jobId)?.customer ?? "Visit"}
            detail={
              <>
                <span className="block">
                  {spanWords(row.startsAt, row.endsAt, timezone)}
                  {row.kind === "offered" ? ", asked and not answered" : ""}
                </span>
                {wrong.map((problem) => (
                  <span key={problem.words} className={cn("block font-medium", isBad(problem) ? TONE.bad : FIGURE)}>
                    {problem.words}
                  </span>
                ))}
              </>
            }
          >
            <Button variant="outline" size="sm" className="min-h-11" onClick={() => onOpen(row.jobId)}>
              Open
            </Button>
          </Line>
        );
      })}
      {cleaners ? (
        <Link href={`${cleaners}/${cleaner.cleanerId}/availability`} className={cn(linkText, "justify-self-start")}>
          Hours and time off
        </Link>
      ) : null}
    </div>
  );
}

/**
 * Schedule: is there enough team for the work? It opens on the week, with the day that is shortest said first. Each cell is how much
 * of a cleaner's day is taken, worked out from what they accepted, the offers held for them, and the hours and time off they gave.
 * One day opens as lanes. Opening a visit is where it is moved, changed or cancelled, with the effects shown first.
 */
export function DispatchScheduleScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const open = useDetail();
  const range = useRange(now, timezone, "week");
  const data = useQuery(api.dispatchViews.schedule, now ? { companyId, from: range.from, to: range.to } : "skip");
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<number | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const week = range.mode === "week";
  const { from } = range;
  const plan = useMemo(() => (data ? planOf(data, daysOf(from, week ? 7 : 1, timezone), timezone, now) : null), [data, from, week, timezone, now]);
  const live = data?.jobs.filter((row) => row.status !== "cancelled").length ?? 0;
  const worst = plan ? (shortestDay(plan.days)?.day ?? null) : null;
  // On a phone one day shows at a time: the one asked for, or else the one to see to first.
  const at = plan ? Math.min(chosen ?? Math.max(0, worst ? plan.days.indexOf(worst) : 0), plan.days.length - 1) : 0;
  const onOpen = (jobId: Id<"jobs">) => {
    setPicked(null);
    open({ kind: "job", id: jobId });
  };
  const person = picked ? data?.cleaners.find((row) => row.cleanerId === picked.cleanerId) : undefined;
  const day = picked ? plan?.days[picked.index] : undefined;
  const show = (day: Day) => range.setDay(localDate(day.from, timezone));

  return (
    <>
      <DispatchHead page="Schedule" title={plan ? scheduleTitle(plan.days, live, range.when, timezone) : "Looking at your team."} range={range} steps>
        <MoreMenu label="More actions" actions={[{ label: "Create a booking", href: "/app/agents/sales/new?mode=booking&from=dispatch" }]} />
        <Button variant="outline" size="lg" onClick={() => setAdding(true)}>
          <Plus aria-hidden />
          Add a visit
        </Button>
      </DispatchHead>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5">
        {data?.truncated || data?.cleanersTruncated ? <Incomplete what={data.truncated ? "visits" : "cleaners"} shown={data.truncated ? data.jobs.length : undefined} total={data.truncated ? data.total : undefined} /> : null}
        {!data || !plan ? (
          <Skeleton className="h-96 rounded-3xl" />
        ) : data.cleaners.length === 0 && live === 0 ? (
          <Box>
            <Small>Nobody is ready for work yet, and nothing is booked {range.when}.</Small>
          </Box>
        ) : (
          <>
            {week ? (
              <div className="@4xl/main:hidden">
                <DayStrip days={plan.days} at={at} timezone={timezone} onPick={setChosen} />
              </div>
            ) : null}
            {week && worst ? <Fill day={worst} timezone={timezone} className="@max-4xl/main:hidden" /> : null}
            {plan.days[at].short.length ? <Fill day={plan.days[at]} timezone={timezone} className="@4xl/main:hidden" /> : null}
            <div className="hidden @4xl/main:block">
              {week ? (
                <WeekTable data={data} days={plan.days} loads={plan.loads} worst={worst} today={range.from} timezone={timezone} onDay={show} onPick={setPicked} />
              ) : (
                <div className={cn("overflow-hidden rounded-3xl", WHITE)}>
                  <DayLanes data={data} day={plan.days[0]} timezone={timezone} onOpen={onOpen} />
                </div>
              )}
            </div>
            <div className="@4xl/main:hidden">
              <People data={data} loads={plan.loads} index={at} onPick={setPicked} />
            </div>
            <Small>Only cleaners ready for work are here. You keep {data.travelBufferMinutes} minutes between a cleaner’s visits.</Small>
          </>
        )}
      </div>

      <Side open={person !== undefined && day !== undefined} onClose={() => setPicked(null)} title={person?.name ?? "Their day"} lead={day ? longDay(day.from, timezone) : undefined}>
        {data && plan && picked && person && day ? <PersonDay data={data} cleaner={person} day={day} load={plan.loads[data.cleaners.indexOf(person)][picked.index]} timezone={timezone} onOpen={onOpen} /> : null}
      </Side>
      <Modal open={adding} onClose={() => setAdding(false)} title="Add a visit" description="A visit is a promise to the customer. It is staffed only when every cleaner it needs has accepted.">
        <NewVisitForm onDone={() => setAdding(false)} />
      </Modal>
    </>
  );
}
