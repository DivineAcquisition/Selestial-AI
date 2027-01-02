"use client";

import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo, useState } from "react";

import { CalendarIcon, ChevronLeft, ChevronRight, TriangleAlert } from "@/components/icons";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { addDays, cadenceDates, cadenceFrom, cadenceIncludes, cadenceLabel, cadenceProblem, cadenceRate, previewVisits, visitsPerMonth, type Cadence } from "../../../../convex/lib/sales/cadence";
import type { DraftBody } from "../../../../convex/lib/sales/draft";
import { CadencePicker } from "./cadence-picker";
import { Chip, fieldClass, FormSection, minutesToTime, WEEKDAYS } from "./kit";
import type { DraftData, Working } from "./use-draft";
import { Field } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Checkbox, cleanerOption, SearchableSelect, SegmentedControl } from "@/components/ui/selection";

type Summary = FunctionReturnType<typeof api.sales.price>;

function timeOptions(hours: DraftData["hours"]): number[] {
  const start = hours.length ? Math.min(...hours.map((h) => h.startMinute)) : 7 * 60;
  const end = hours.length ? Math.max(...hours.map((h) => h.endMinute)) : 18 * 60;
  const out: number[] = [];
  for (let m = Math.ceil(start / 30) * 30; m < end; m += 30) out.push(m);
  return out;
}

function today(timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Minutes since midnight on the company's clock. */
function minuteNow(timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date());
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return get("hour") * 60 + get("minute");
}

function CalendarPreview({ cadence, firstDate, endDate, hours }: { cadence: Cadence; firstDate: string; endDate?: string; hours: DraftData["hours"] }) {
  const closed = hours.length ? [0, 1, 2, 3, 4, 5, 6].filter((d) => !hours.some((h) => h.weekday === d)) : [];
  const visits = previewVisits({ cadence, firstDate, endDate, count: 10, closedWeekdays: closed });
  const months = visitsPerMonth(cadenceDates(cadence, firstDate, firstDate, endDate ?? addDays(firstDate, 92), 200)).slice(0, 3);
  return (
    <div className="grid gap-3 rounded-xl border border-border bg-muted/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-medium text-strong">
          <CalendarIcon aria-hidden className="size-4 text-brand-600" /> Upcoming visits
        </p>
        <span className="text-xs text-muted-foreground">{cadenceRate(cadence)}</span>
      </div>
      <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
        {visits.map((visit) => (
          <li key={visit.date} className={cn("rounded-lg border px-2 py-1.5 text-xs", visit.conflict ? "border-destructive/40 bg-destructive/6" : visit.first ? "border-brand-500/50 bg-brand-500/8" : "border-border bg-card")}>
            <span className="block font-medium text-strong tabular-nums">{new Date(`${visit.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })}</span>
            <span className="block text-muted-foreground">{visit.conflict ? "Closed: needs a decision" : visit.first ? "First visit" : "Visit"}</span>
          </li>
        ))}
      </ol>
      {months.length ? (
        <p className="text-xs text-muted-foreground">
          Visits per month, counted from the real dates: {months.map((m) => `${new Date(`${m.month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })} ${m.visits}`).join(" · ")}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Days shorter than the chosen day of the month use the month’s last day. A visit that falls on a closed day or a date the company blocks is never moved on its own: it goes to Dispatch as an exception to reschedule with the customer.
      </p>
    </div>
  );
}

const DAY = "grid h-10 place-items-center rounded-xl text-sm font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500 disabled:pointer-events-none disabled:font-normal disabled:text-muted-foreground/50 motion-reduce:transition-none";
const TURN = "grid size-10 place-items-center rounded-xl text-strong transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500 disabled:pointer-events-none disabled:opacity-30 motion-reduce:transition-none";
const WINDOWS = [0, 30, 60, 120, 180];
const windowLabel = (minutes: number) => (minutes === 0 ? "Exact time" : minutes % 60 ? `${minutes} min` : `${minutes / 60} hour${minutes === 60 ? "" : "s"}`);
const CHOSEN = "bg-brand-500 text-white";

/**
 * The one place the day, arrival time and arrival window are chosen: a month to press a day in, that day's times beside it, and how
 * long after the time the crew may arrive under both. Pressing the chosen day or time clears it. Today offers only the times still ahead; a chosen time that has passed stays in view, so the check under it
 * has something to point at.
 */
function Arrival({ data, date, minute, window, onDate, onMinute, onWindow, times, label }: { data: DraftData; date: string | undefined; minute: number | undefined; /** Minutes after the time the crew may still arrive. */ window: number; onDate: (date: string | undefined) => void; onMinute: (minute: number | undefined) => void; onWindow: (minutes: number) => void; times: number[]; /** "Date", or "First-service date" for a recurring booking. */ label: string }) {
  const first = today(data.timezone);
  const [turned, setTurned] = useState<string | null>(null);
  const month = turned ?? (date ?? first).slice(0, 7);
  const start = `${month}-01`;
  const [year, number] = month.split("-").map(Number) as [number, number];
  const days = Array.from({ length: new Date(Date.UTC(year, number, 0)).getUTCDate() }, (_, index) => addDays(start, index));
  const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
  const closed = (day: string) => data.hours.length > 0 && !data.hours.some((hour) => hour.weekday === weekday(day));
  const words = (day: string, options: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
  const now = date === first ? minuteNow(data.timezone) : -1;
  const ahead = times.filter((time) => time > now);
  const slots = minute !== undefined && !ahead.includes(minute) ? [...ahead, minute].sort((one, two) => one - two) : ahead;
  const windows = WINDOWS.includes(window) ? WINDOWS : [...WINDOWS, window].sort((one, two) => one - two);
  return (
    <div className="grid overflow-hidden rounded-2xl bg-card ring-1 ring-border ring-inset @2xl/main:grid-cols-2">
      <div role="group" aria-label={label} className="p-3 @2xl/main:p-4">
        <div className="flex items-center justify-between">
          <button type="button" aria-label="Previous month" disabled={month <= first.slice(0, 7)} onClick={() => setTurned(addDays(start, -1).slice(0, 7))} className={TURN}>
            <ChevronLeft aria-hidden className="size-4" />
          </button>
          <p aria-live="polite" className="font-semibold text-strong">{words(start, { month: "long", year: "numeric" })}</p>
          <button type="button" aria-label="Next month" onClick={() => setTurned(addDays(start, 31).slice(0, 7))} className={TURN}>
            <ChevronRight aria-hidden className="size-4" />
          </button>
        </div>
        <div aria-hidden className="mt-2 grid grid-cols-7 text-center text-xs text-muted-foreground">
          {WEEKDAYS.map((name) => <span key={name} className="py-1">{name}</span>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {days.map((day, index) => {
            const on = day === date;
            const off = closed(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                aria-current={day === first ? "date" : undefined}
                aria-label={`${words(day, { weekday: "long", month: "long", day: "numeric" })}${off ? ", closed" : ""}`}
                disabled={day < first && !on}
                onClick={() => onDate(on ? undefined : day)}
                style={index === 0 ? { gridColumnStart: weekday(day) + 1 } : undefined}
                className={cn(DAY, on ? CHOSEN : off ? "font-normal text-muted-foreground line-through hover:bg-muted" : "text-strong hover:bg-brand-500/10", day === first && !on && "ring-1 ring-brand-500/60 ring-inset")}
              >
                {index + 1}
              </button>
            );
          })}
        </div>
      </div>
      <div className="border-t border-border p-3 @2xl/main:border-t-0 @2xl/main:border-l @2xl/main:p-4">
        {date ? (
          <>
            <p className="flex min-h-10 items-center font-semibold text-strong">{words(date, { weekday: "long", month: "long", day: "numeric" })}</p>
            <div role="group" aria-label="Arrival time" className="mt-2 grid grid-cols-3 gap-1.5">
              {slots.map((time) => (
                <button key={time} type="button" aria-pressed={time === minute} onClick={() => onMinute(time === minute ? undefined : time)} className={cn("h-9 rounded-xl text-sm font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500 motion-reduce:transition-none", time === minute ? CHOSEN : "text-strong ring-1 ring-border ring-inset hover:ring-brand-500/60")}>
                  {minutesToTime(time)}
                </button>
              ))}
            </div>
            {ahead.length ? null : <p role="status" className="mt-2 text-sm text-muted-foreground">No arrival times are left today. Choose another day.</p>}
          </>
        ) : (
          <p className="grid h-full min-h-24 place-items-center text-sm text-muted-foreground">Choose a day to see its times.</p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border p-3 @2xl/main:col-span-2 @2xl/main:px-4">
        <div className="text-sm">
          <p className="font-semibold text-strong">Arrival window</p>
          <p aria-live="polite" className="text-muted-foreground">{minute === undefined ? "How long after the time the crew may arrive" : window ? `Crew arrives ${minutesToTime(minute)} to ${minutesToTime((minute + window) % 1440)}` : `Crew arrives at ${minutesToTime(minute)}`}</p>
        </div>
        <SegmentedControl label="Arrival window" hideLabel density="compact" value={String(window)} options={windows.map((minutes) => ({ id: String(minutes), label: windowLabel(minutes) }))} onChange={(next) => onWindow(Number(next))} />
      </div>
    </div>
  );
}

export function ScheduleSection({ n, data, working, setBody, summary, done, companyId }: { n: number; data: DraftData; working: Working; setBody: (change: (body: DraftBody) => DraftBody) => void; summary: Summary | undefined; done: boolean; companyId: Id<"companies"> }) {
  const body = working.body;
  const schedule = body.schedule ?? {};
  const recurring = working.bookingKind === "recurring";
  const cadence = body.recurring?.cadence;
  const cleaners = useQuery(api.cleaners.list, { companyId });
  const times = useMemo(() => timeOptions(data.hours), [data.hours]);
  const booking = summary?.mode === "booking" ? summary : null;
  const capacity = booking?.capacity ?? null;
  const setSchedule = (patch: Partial<NonNullable<DraftBody["schedule"]>>) => setBody((b) => ({ ...b, schedule: { ...b.schedule, ...patch } }));
  // The first day decides which day the visits repeat on, so the two can't disagree.
  const setDate = (date: string | undefined) =>
    setBody((b) => ({ ...b, schedule: { ...b.schedule, date }, ...(date && b.recurring?.cadence ? { recurring: { ...b.recurring, cadence: cadenceFrom(b.recurring.cadence, date) } } : {}) }));
  const apart = recurring && cadence && schedule.date && !cadenceProblem(cadence) && !cadenceIncludes(cadence, schedule.date) ? { cadence, date: schedule.date } : null;
  const setCadence = (next: Cadence) => setBody((b) => ({ ...b, recurring: { ...b.recurring, cadence: next } }));

  return (
    <FormSection n={n} id="schedule" title={recurring ? "Schedule & cadence" : "Schedule"} lead={`Times are on the company's clock (${data.timezone.replace(/_/g, " ")}).`} done={done}>
      {recurring ? <CadencePicker cadence={cadence} onChange={setCadence} anchorDate={schedule.date} calendar /> : null}

      {recurring ? <p className="text-sm font-medium text-strong">First-service date</p> : null}
      <Arrival data={data} date={schedule.date} minute={schedule.arrivalMinute} window={schedule.windowMinutes ?? 60} onWindow={(windowMinutes) => setSchedule({ windowMinutes })} times={times} label={recurring ? "First-service date" : "Date"} onDate={setDate} onMinute={(arrivalMinute) => setSchedule({ arrivalMinute })} />

      {/* Only a draft saved before the first day decided it can be apart. */}
      {apart ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2.5 text-sm">
          <span className="min-w-0">
            <span className="block font-medium text-strong">The first day isn’t one this repeats on</span>
            <span className="block text-xs text-muted-foreground">Saved as: {cadenceLabel(apart.cadence)}. No visit would be made for the first day.</span>
          </span>
          <Button size="sm" variant="outline" onClick={() => setCadence(cadenceFrom(apart.cadence, apart.date))}>Repeat from the first day</Button>
        </div>
      ) : null}

      {capacity ? (
        <div role="status" className={cn("flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm", capacity.state === "fits" ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15" : capacity.state === "tight" ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15" : capacity.state === "unknown" ? "border-border bg-muted/30" : "border-destructive/30 bg-destructive/6")}>
          {capacity.state === "full" || capacity.state === "closed" ? <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive-foreground" /> : null}
          <span>
            <span className="font-medium text-strong">{capacity.state === "fits" ? "Crew available" : capacity.state === "tight" ? (capacity.close ? "Close to another visit" : "Last crew available") : capacity.state === "full" ? "No crew free" : capacity.state === "closed" ? "Not bookable" : "Capacity not checked"}</span>
            <span className="block text-xs text-muted-foreground">{capacity.why}</span>
            {capacity.calendarNote ? <span className="block text-xs text-strong">{capacity.calendarNote}</span> : null}
          </span>
        </div>
      ) : null}

      {recurring ? (
        <label className="grid max-w-56 gap-1.5 text-sm">
          <span className="font-medium text-strong">End date (optional)</span>
          <input type="date" min={schedule.date} className={fieldClass()} value={body.recurring?.endDate ?? ""} onChange={(e) => setBody((b) => ({ ...b, recurring: { ...b.recurring, endDate: e.target.value || undefined } }))} />
        </label>
      ) : null}
      <label className="flex items-start gap-2 text-sm">
        <Checkbox className="mt-0.5" checked={schedule.proposed === true} onCheckedChange={(checked) => setSchedule({ proposed: checked })} />
        <span>
          <span className="font-medium text-strong">Proposed date only</span>
          <span className="block text-xs text-muted-foreground">The customer hasn’t confirmed this time. The booking request carries it as a proposal; it is not confirmed until a time is held.</span>
        </span>
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Preferred cleaner" hint="A preference, not an assignment. Dispatch asks this cleaner first, and the visit is covered only when someone accepts.">
          <SearchableSelect value={schedule.preferredCleanerId ?? ""} onValueChange={(next) => setSchedule({ preferredCleanerId: next ?? undefined })} options={(cleaners ?? []).map(cleanerOption)} loading={cleaners === undefined} placeholder="No preference" />
        </Field>
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-strong">Access or timing constraints</span>
          <textarea className={fieldClass("min-h-20 py-2")} placeholder="For example: must finish by 2 PM, gate code given day before" value={schedule.constraints ?? ""} onChange={(e) => setSchedule({ constraints: e.target.value })} />
        </label>
      </div>

      {recurring && cadence && !cadenceProblem(cadence) && schedule.date ? <CalendarPreview cadence={cadence} firstDate={schedule.date} endDate={body.recurring?.endDate} hours={data.hours} /> : null}
      {recurring && booking?.recurringNote ? <Chip tone="warning">{booking.recurringNote}</Chip> : null}
    </FormSection>
  );
}
