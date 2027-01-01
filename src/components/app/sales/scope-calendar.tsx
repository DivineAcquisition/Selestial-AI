"use client";

/**
 * What gets done, and when (docs/commercial/04-pages.md): a month of visits, a colour for each task, and the day pressed in
 * words. A visit already made shows its own checklist; one the plan hasn't made yet is drawn lighter and says so.
 */
import { useState } from "react";

import { useOptionalCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { ChevronLeft, ChevronRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Glass } from "@/components/app/white-glass";

import type { Id } from "../../../../convex/_generated/dataModel";

export type CalendarDay = { date: string; jobId: Id<"jobs"> | null; planned: boolean; exception: string | null; minutes: number | null; tasks: { id: string | null; label: string; state: string }[] };
export type CalendarTask = { id: string; task: string; zone: string | null; when: string };

/** One colour a task, the same everywhere on the page. Past these, they repeat: the words are always beside them. */
const COLORS = ["#b9a4ff", "#7a4ff2", "#5fb0f7", "#45bd8f", "#f5a623", "#f07fae", "#2f9fb0", "#8f89a3", "#d9705a", "#7f9c2e"];
export const taskColor = (index: number) => (index < 0 ? "#8f89a3" : COLORS[index % COLORS.length]);

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const format = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(new Date(`${date}T12:00:00Z`));
export const monthAfter = (month: string, by: number) => {
  const at = new Date(`${month}-15T12:00:00Z`);
  at.setUTCMonth(at.getUTCMonth() + by);
  return at.toISOString().slice(0, 7);
};
const hours = (minutes: number) => `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)} h` : ""}${minutes % 60 ? ` ${minutes % 60} min` : ""}`.trim();

/** The month's squares, Monday first: blanks before the first, then every date. */
export function monthGrid(month: string): (string | null)[] {
  const first = new Date(`${month}-01T12:00:00Z`);
  const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return [...Array.from({ length: (first.getUTCDay() + 6) % 7 }, () => null), ...Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`)];
}

export function ScopeCalendar({ month, days, tasks, next, onMonth, children }: { month: string; /** Undefined while the month is loading. */ days: CalendarDay[] | undefined; tasks: CalendarTask[]; /** The next visit, opened first. */ next: string | null; onMonth?: (month: string) => void; /** What sits under the task list. */ children?: React.ReactNode }) {
  const openJob = useDetail();
  const supervisor = useOptionalCompany()?.supervisor;
  const [picked, setPicked] = useState<string | null>(null);
  const index = new Map(tasks.map((task, at) => [task.id, at]));
  const byDate = new Map((days ?? []).map((day) => [day.date, day]));
  const date = [picked, next, days?.[0]?.date].find((at): at is string => Boolean(at && byDate.has(at))) ?? null;
  const day = date ? byDate.get(date)! : null;
  const done = day?.tasks.filter((task) => task.state === "done").length ?? 0;
  return (
    <div className="grid items-start gap-6 @3xl/main:grid-cols-[minmax(0,1.7fr)_minmax(17rem,1fr)]">
      <div className="min-w-0">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="font-heading text-xl font-semibold tracking-[-0.03em] text-strong">{format(`${month}-01`, { month: "long", year: "numeric" })}</h3>
          {onMonth ? (
            <span className="flex gap-1">
              <Button variant="outline" size="icon-sm" className="max-sm:size-11" aria-label="The month before" onClick={() => onMonth(monthAfter(month, -1))}>
                <ChevronLeft aria-hidden />
              </Button>
              <Button variant="outline" size="icon-sm" className="max-sm:size-11" aria-label="The next month" onClick={() => onMonth(monthAfter(month, 1))}>
                <ChevronRight aria-hidden />
              </Button>
            </span>
          ) : null}
        </div>
        <div className="grid grid-cols-7 gap-1 @xl/main:gap-2" aria-busy={days === undefined}>
          {DAYS.map((name) => (
            <span key={name} aria-hidden className="pb-1 text-center text-xs font-medium text-muted-foreground">
              {name}
            </span>
          ))}
          {monthGrid(month).map((at, position) => {
            if (!at) return <span key={`blank-${position}`} aria-hidden />;
            const visit = byDate.get(at);
            const number = Number(at.slice(8));
            if (!visit)
              return (
                <span key={at} className="min-h-14 rounded-xl px-1.5 pt-1.5 text-center text-sm text-muted-foreground/70 tabular-nums @xl/main:min-h-22 @xl/main:rounded-2xl @xl/main:px-3 @xl/main:pt-2.5 @xl/main:text-left">
                  {number}
                </span>
              );
            return (
              <button
                key={at}
                type="button"
                aria-pressed={at === date}
                aria-label={`${format(at, { weekday: "long", month: "long", day: "numeric" })}: ${visit.exception ?? (visit.tasks.map((task) => task.label).join(", ") || "no tasks due")}${visit.planned ? ", not booked yet" : ""}`}
                onClick={() => setPicked(at)}
                className={cn("flex min-h-14 flex-col items-center gap-1.5 rounded-xl border bg-card px-1 pt-1.5 pb-1.5 text-sm font-semibold text-strong tabular-nums transition-[border-color,box-shadow] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none @xl/main:min-h-22 @xl/main:items-start @xl/main:gap-2 @xl/main:rounded-2xl @xl/main:px-3 @xl/main:pt-2.5", at === date ? "border-brand-500 shadow-[0_0_0_1px_var(--color-brand-500),0_16px_26px_-18px_rgb(90_43_220/.7)]" : visit.planned ? "border-dashed border-border hover:border-brand-500/50" : "border-border hover:border-brand-500/50")}
              >
                {number}
                <span aria-hidden className="flex flex-wrap justify-center gap-0.5 @xl/main:justify-start @xl/main:gap-1">
                  {visit.tasks.slice(0, 12).map((task, spot) => (
                    <span key={`${task.id}-${spot}`} className={cn("size-1.5 rounded-xs @xl/main:size-3.5 @xl/main:rounded-[.3rem]", visit.planned && "opacity-55")} style={{ background: taskColor(task.id ? (index.get(task.id) ?? -1) : -1) }} />
                  ))}
                  {visit.exception ? <span className="size-1.5 rounded-full bg-warning @xl/main:size-3" /> : null}
                </span>
              </button>
            );
          })}
        </div>
        {days?.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">No visits this month.</p> : null}
      </div>
      <div className="grid gap-4">
        {day ? (
          <Glass label={format(day.date, { weekday: "long", month: "long", day: "numeric" })}>
            <div className="p-5 text-foreground" aria-live="polite">
              <p className="text-sm font-medium text-muted-foreground">{format(day.date, { weekday: "long", month: "long", day: "numeric" })}</p>
              <p className="mt-0.5 font-heading text-2xl leading-tight font-semibold tracking-[-0.035em] text-strong">
                {day.exception ? "No visit" : `${day.tasks.length} ${day.tasks.length === 1 ? "task" : "tasks"}${day.minutes ? `, ${hours(day.minutes)}` : ""}`}
              </p>
              <p className="mt-2 text-sm leading-relaxed">{day.exception ?? (day.tasks.map((task) => task.label).join(", ") || "No tasks due")}</p>
              {done > 0 ? <p className="mt-1.5 text-sm font-semibold">{done === day.tasks.length ? "All done" : `${done} of ${day.tasks.length} done`}</p> : null}
              {day.planned ? <p className="mt-1.5 text-sm">Not booked yet. This is what the scope says for that day.</p> : null}
              {day.jobId && !supervisor ? (
                <Button size="lg" variant="outline" className="mt-4" onClick={() => openJob({ kind: "job", id: day.jobId! })}>
                  Open the visit
                </Button>
              ) : null}
            </div>
          </Glass>
        ) : null}
        <ul className="divide-y divide-border rounded-[1.35rem] border border-border bg-card px-4" aria-label="Every task and when it is done">
          {tasks.map((task, at) => (
            <li key={task.id} className="flex items-center gap-3 py-2.5">
              <span aria-hidden className="size-5 shrink-0 rounded-md" style={{ background: taskColor(at) }} />
              <span className="min-w-0 text-sm">
                <span className="block leading-tight font-semibold text-strong">
                  {task.task}
                  {task.zone ? <span className="font-normal text-muted-foreground"> · {task.zone}</span> : null}
                </span>
                <span className="block text-muted-foreground">{task.when}</span>
              </span>
            </li>
          ))}
        </ul>
        {children}
      </div>
    </div>
  );
}
