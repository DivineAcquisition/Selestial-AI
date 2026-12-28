"use client";

import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo, useRef, useState } from "react";

import { CalendarIcon, TriangleAlert } from "@/components/icons";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { addDays, cadenceDates, cadenceProblem, cadenceRate, previewVisits, visitsPerMonth, type Cadence } from "../../../../convex/lib/sales/cadence";
import type { DraftBody } from "../../../../convex/lib/sales/draft";
import { CadencePicker } from "./cadence-picker";
import { Chip, fieldClass, FormSection, minutesToTime } from "./kit";
import type { DraftData, Working } from "./use-draft";
import { Field } from "@/components/app/form";
import { Checkbox, cleanerOption, SearchableSelect, Select } from "@/components/ui/selection";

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

/**
 * The one place the day and arrival time are chosen: the next seven days and the company's hours, to press. "Later" opens the
 * calendar for any other day, "Half hours" adds the times between, and pressing what is chosen clears it. Today offers only the
 * times still ahead; a chosen time that has passed stays in view, so the check under it has something to point at.
 */
function Pick({ data, date, minute, onDate, onMinute, times, dateLabel }: { data: DraftData; date: string | undefined; minute: number | undefined; onDate: (date: string | undefined) => void; onMinute: (minute: number | undefined) => void; times: number[]; /** "Date", or "First-service date" for a recurring booking. */ dateLabel: string }) {
  const calendar = useRef<HTMLInputElement>(null);
  const [halves, setHalves] = useState(false);
  const first = today(data.timezone);
  const closed = (day: string) => data.hours.length > 0 && !data.hours.some((hour) => hour.weekday === new Date(`${day}T12:00:00Z`).getUTCDay());
  const days = Array.from({ length: 7 }, (_, index) => addDays(first, index));
  const shown = date && !days.includes(date) ? [date, ...days.slice(0, 6)].sort() : days;
  const now = date === first ? minuteNow(data.timezone) : -1;
  const ahead = times.filter((time) => time > now);
  const hourly = ahead.filter((time) => time % 60 === 0);
  const offered = halves || !hourly.length ? ahead : hourly;
  const slots = minute !== undefined && !offered.includes(minute) ? [...offered, minute].sort((one, two) => one - two) : offered;
  return (
    <div className="grid gap-4">
      <div role="group" aria-label={dateLabel} className="grid grid-cols-4 gap-2 @xl/main:grid-cols-8">
        {shown.map((day) => {
          const on = day === date;
          const off = closed(day);
          const at = new Date(`${day}T12:00:00Z`);
          const words = (options: Intl.DateTimeFormatOptions) => at.toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
          return (
            <button
              key={day}
              type="button"
              aria-pressed={on}
              aria-label={`${words({ weekday: "long", month: "long", day: "numeric" })}${off ? ", closed" : ""}`}
              onClick={() => onDate(on ? undefined : day)}
              className={cn(
                "rounded-[1.25rem] px-1 py-3 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none",
                on ? "bg-[linear-gradient(176deg,#7a4df7,#5729d2)] text-white shadow-[0_16px_24px_-16px_rgb(90_43_220/.8)]" : off ? "bg-muted text-muted-foreground" : "bg-card text-strong ring-1 ring-border ring-inset hover:ring-brand-500/60",
              )}
            >
              <span className={cn("block text-sm", on ? "text-white/85" : "text-muted-foreground")}>{day === first ? "Today" : words({ weekday: "short" })}</span>
              <span className="block font-heading text-2xl leading-tight font-semibold tracking-[-0.04em] tabular-nums">{words({ day: "numeric" })}</span>
              <span className={cn("block text-xs", on ? "text-white/85" : "text-muted-foreground")}>{off ? "Closed" : words({ month: "short" })}</span>
            </button>
          );
        })}
        <div className="relative grid">
          <button type="button" aria-label="Choose a later date" onClick={() => calendar.current?.showPicker()} className="grid place-content-center justify-items-center gap-1.5 rounded-[1.25rem] bg-card px-1 py-3 text-center text-strong ring-1 ring-border transition-colors ring-inset hover:ring-brand-500/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none">
            <CalendarIcon aria-hidden className="size-6 text-brand-600" />
            <span className="text-sm text-muted-foreground">Later</span>
          </button>
          {/* Never seen or tabbed to: it holds the browser's calendar, which opens under the button. */}
          <input ref={calendar} type="date" aria-hidden tabIndex={-1} min={first} value={date ?? ""} onChange={(event) => onDate(event.target.value || undefined)} className="pointer-events-none absolute inset-x-0 bottom-0 h-px w-full opacity-0" />
        </div>
      </div>
      <div role="group" aria-label="Arrival time" className="grid grid-cols-3 gap-2 @xl/main:grid-cols-4 @5xl/main:grid-cols-6">
        {slots.map((time) => {
          const on = time === minute;
          return (
            <button key={time} type="button" aria-pressed={on} onClick={() => onMinute(on ? undefined : time)} className={cn("min-h-12 rounded-2xl text-base font-semibold tracking-[-0.02em] tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none", on ? "bg-brand-soft text-brand-pressed shadow-[inset_0_0_0_2.5px_var(--color-brand-500)] dark:text-brand-200" : "bg-card text-strong ring-1 ring-border ring-inset hover:ring-brand-500/60")}>
              {minutesToTime(time)}
            </button>
          );
        })}
        {hourly.length && ahead.length > hourly.length ? (
          <button type="button" onClick={() => setHalves(!halves)} className="min-h-12 rounded-2xl text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none">
            {halves ? "Hours only" : "Half hours"}
          </button>
        ) : null}
      </div>
      {ahead.length ? null : <p role="status" className="text-sm text-muted-foreground">No arrival times are left today. Choose another day.</p>}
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
  const setCadence = (next: Cadence) => setBody((b) => ({ ...b, recurring: { ...b.recurring, cadence: next } }));

  return (
    <FormSection n={n} id="schedule" title={recurring ? "Schedule & cadence" : "Schedule"} lead={`Times are on the company's clock (${data.timezone.replace(/_/g, " ")}).`} done={done}>
      {recurring ? <CadencePicker cadence={cadence} onChange={setCadence} anchorDate={schedule.date} /> : null}

      {recurring ? <p className="text-sm font-medium text-strong">First-service date</p> : null}
      <Pick data={data} date={schedule.date} minute={schedule.arrivalMinute} times={times} dateLabel={recurring ? "First-service date" : "Date"} onDate={(date) => setSchedule({ date })} onMinute={(arrivalMinute) => setSchedule({ arrivalMinute })} />

      {capacity ? (
        <div role="status" className={cn("flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm", capacity.state === "fits" ? "border-success/30 bg-success/6" : capacity.state === "tight" ? "border-warning/30 bg-warning/8" : capacity.state === "unknown" ? "border-border bg-muted/30" : "border-destructive/30 bg-destructive/6")}>
          {capacity.state === "full" || capacity.state === "closed" ? <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive-foreground" /> : null}
          <span>
            <span className="font-medium text-strong">{capacity.state === "fits" ? "Crew available" : capacity.state === "tight" ? "Last crew available" : capacity.state === "full" ? "No crew free" : capacity.state === "closed" ? "Not bookable" : "Capacity not checked"}</span>
            <span className="block text-xs text-muted-foreground">{capacity.why}</span>
            {capacity.calendarNote ? <span className="block text-xs text-warning-foreground">{capacity.calendarNote}</span> : null}
          </span>
        </div>
      ) : null}

      <div className="grid gap-3 @2xl/main:grid-cols-3">
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-strong">Arrival window</span>
          <Select value={String(schedule.windowMinutes ?? 60)} onValueChange={(next) => setSchedule({ windowMinutes: Number(next ?? "") })} options={[0, 30, 60, 120, 180].map((m) => ({ value: String(m), label: m === 0 ? "Exact time" : `${m < 60 ? `${m} min` : `${m / 60} hour${m === 60 ? "" : "s"}`}` }))} />
        </label>
        {recurring ? (
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium text-strong">End date (optional)</span>
            <input type="date" min={schedule.date} className={fieldClass()} value={body.recurring?.endDate ?? ""} onChange={(e) => setBody((b) => ({ ...b, recurring: { ...b.recurring, endDate: e.target.value || undefined } }))} />
          </label>
        ) : null}
      </div>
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
