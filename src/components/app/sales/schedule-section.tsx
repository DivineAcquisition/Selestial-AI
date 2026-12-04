"use client";

import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { CalendarIcon, TriangleAlert } from "@/components/icons";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { addDays, cadenceDates, cadenceProblem, cadenceRate, previewVisits, visitsPerMonth, type Cadence } from "../../../../convex/lib/sales/cadence";
import type { DraftBody } from "../../../../convex/lib/sales/draft";
import { CadencePicker } from "./cadence-picker";
import { Chip, fieldClass, FormSection, hoursWords, minutesToTime } from "./kit";
import type { DraftData, Working } from "./use-draft";
import { Field } from "@/components/app/form";
import { Checkbox, cleanerOption, SearchableSelect, SegmentedControl } from "@/components/ui/selection";

type Summary = FunctionReturnType<typeof api.sales.price>;

function today(timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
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

type DayView = FunctionReturnType<typeof api.salesTimes.day>;
type DayState = "open" | "limited" | "full" | "closed" | "unknown";

const DAY_WORDS: Record<DayState, string> = { open: "Crew free", limited: "Last crew", full: "Fully booked", closed: "Closed", unknown: "Not checked" };
const DAY_TONE: Record<DayState, string> = {
  open: "border-success/35 bg-success/6",
  limited: "border-warning/35 bg-warning/8",
  full: "border-destructive/30 bg-destructive/5 text-muted-foreground",
  closed: "border-border bg-muted/40 text-muted-foreground",
  unknown: "border-border bg-card",
};
const SLOT_WORDS: Record<string, string> = { fits: "Crew free", tight: "Last crew", full: "No crew free", closed: "Not bookable", unknown: "Can't check" };
const WINDOWS = [0, 30, 60, 120, 180];
const windowWord = (m: number) => (m === 0 ? "Exact time" : m < 60 ? `${m} min` : `${m / 60} hour${m === 60 ? "" : "s"}`);
const dateWords = (date: string, opts: Intl.DateTimeFormatOptions) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });

/** A short name for the business's zone, with its current offset, so a time is never read on the viewer's clock. */
function zoneWords(timezone: string): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value;
  return `${timezone.split("/").pop()?.replace(/_/g, " ") ?? timezone}${part ? ` (${part})` : ""}`;
}

/** Two weeks of days, each with how open it is for this visit's length and crew. */
function DayGrid({ companyId, draftId, from, chosen, onPick, onMove, earliest }: { companyId: Id<"companies">; draftId: Id<"salesDrafts">; from: string; chosen?: string; onPick: (date: string) => void; onMove: (from: string) => void; earliest: string }) {
  const overview = useQuery(api.salesTimes.overview, { companyId, draftId, from, days: 14 });
  const days = overview?.ready ? overview.days : Array.from({ length: 14 }, (_, i) => ({ date: addDays(from, i), state: null as DayState | null }));
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-strong">
          {dateWords(from, { month: "short", day: "numeric" })} – {dateWords(addDays(from, 13), { month: "short", day: "numeric" })}
        </p>
        <div className="flex gap-1">
          <button type="button" className="min-h-8 rounded-lg border border-border px-2 text-xs text-strong disabled:opacity-40" disabled={from <= earliest} onClick={() => onMove(addDays(from, -14) < earliest ? earliest : addDays(from, -14))}>
            Earlier
          </button>
          <button type="button" className="min-h-8 rounded-lg border border-border px-2 text-xs text-strong" onClick={() => onMove(addDays(from, 14))}>
            Later
          </button>
        </div>
      </div>
      <ol className="grid grid-cols-4 gap-1.5 @md/main:grid-cols-7" aria-label="Days and how open they are">
        {days.map((day) => {
          const state = day.state;
          const on = day.date === chosen;
          return (
            <li key={day.date}>
              <button
                type="button"
                onClick={() => onPick(day.date)}
                aria-pressed={on}
                className={cn("grid w-full gap-0.5 rounded-xl border px-2 py-1.5 text-left text-xs focus-visible:outline-2 focus-visible:outline-brand-500", state ? DAY_TONE[state] : "border-border bg-card", on && "ring-2 ring-brand-500")}
              >
                <span className="font-medium text-strong tabular-nums">{dateWords(day.date, { weekday: "short", day: "numeric" })}</span>
                <span className="truncate text-[11px] text-muted-foreground">{state ? DAY_WORDS[state] : overview === undefined ? "Checking…" : "Choose a service"}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="text-[11px] text-muted-foreground">Each day is checked at three times against cleaners&rsquo; availability and crew already promised. Pick a day to see every arrival time.</p>
    </div>
  );
}

/** The day's arrival times, each checked for a free crew for the whole visit. */
function TimeChips({ view, arrival, windowMinutes, onPick }: { view: Extract<DayView, { ready: true }>; arrival?: number; windowMinutes: number; onPick: (minute: number) => void }) {
  if (view.closed) return <p className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">Closed for booking this day{view.hoursSet ? " (operating hours under Business & hours)" : ""}. Pick another day.</p>;
  const blocked = view.slots.filter((slot) => slot.state === "full" || slot.state === "closed");
  return (
    <div className="grid gap-2">
      <div role="radiogroup" aria-label="Arrival time" className="flex flex-wrap gap-1.5">
        {view.slots.map((slot) => {
          const on = slot.minute === arrival;
          const unavailable = slot.state === "full" || slot.state === "closed";
          return (
            <button
              key={slot.minute}
              type="button"
              role="radio"
              aria-checked={on}
              title={slot.why}
              onClick={() => onPick(slot.minute)}
              className={cn(
                "grid min-w-28 gap-0.5 rounded-xl border px-2.5 py-1.5 text-left text-xs focus-visible:outline-2 focus-visible:outline-brand-500",
                unavailable ? "border-dashed border-border bg-muted/30 text-muted-foreground" : slot.state === "tight" ? "border-warning/40 bg-warning/6" : slot.state === "fits" ? "border-success/35 bg-success/5" : "border-border",
                on && "ring-2 ring-brand-500",
              )}
            >
              <span className={cn("font-semibold tabular-nums", unavailable ? "line-through decoration-1" : "text-strong")}>
                {minutesToTime(slot.minute)}
                {windowMinutes ? `–${minutesToTime(slot.minute + windowMinutes)}` : ""}
              </span>
              <span>{SLOT_WORDS[slot.state]}</span>
              {slot.calendarNote ? <span className="text-warning-foreground">Calendar busy</span> : null}
            </button>
          );
        })}
      </div>
      {blocked.length ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Why {blocked.length} time{blocked.length === 1 ? " is" : "s are"} unavailable</summary>
          <ul className="mt-1 grid gap-0.5">
            {blocked.map((slot) => (
              <li key={slot.minute}>
                {minutesToTime(slot.minute)}: {slot.why}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

export function ScheduleSection({ n, data, working, setBody, summary, done, companyId }: { n: number; data: DraftData; working: Working; setBody: (change: (body: DraftBody) => DraftBody) => void; summary: Summary | undefined; done: boolean; companyId: Id<"companies"> }) {
  const body = working.body;
  const schedule = body.schedule ?? {};
  const recurring = working.bookingKind === "recurring";
  const cadence = body.recurring?.cadence;
  const cleaners = useQuery(api.cleaners.list, { companyId });
  const earliest = today(data.timezone);
  const [from, setFrom] = useState(() => (schedule.date && schedule.date >= earliest ? schedule.date : earliest));
  const view = useQuery(api.salesTimes.day, schedule.date ? { companyId, draftId: data.draft._id, date: schedule.date } : "skip");
  const booking = summary?.mode === "booking" ? summary : null;
  const capacity = booking?.capacity ?? null;
  const windowMinutes = schedule.windowMinutes ?? 60;
  const setSchedule = (patch: Partial<NonNullable<DraftBody["schedule"]>>) => setBody((b) => ({ ...b, schedule: { ...b.schedule, ...patch } }));
  const setCadence = (next: Cadence) => setBody((b) => ({ ...b, recurring: { ...b.recurring, cadence: next } }));
  const ready = view?.ready ? view : null;
  const chosenSlot = ready?.slots.find((slot) => slot.minute === schedule.arrivalMinute) ?? null;
  const alternatives = ready && chosenSlot && (chosenSlot.state === "full" || chosenSlot.state === "closed") ? ready.slots.filter((slot) => slot.state === "fits" || slot.state === "tight").slice(0, 3) : [];
  const minutes = ready?.minutes ?? (booking?.durationMinutes ?? null);

  return (
    <FormSection n={n} id="schedule" title="Schedule & team" lead={`All times are the business's: ${zoneWords(data.timezone)}.`} done={done}>
      <DayGrid companyId={companyId} draftId={data.draft._id} from={from} earliest={earliest} chosen={schedule.date} onMove={setFrom} onPick={(date) => setSchedule({ date })} />
      <div className="grid gap-3">
        <SegmentedControl label="Arrival window" density="compact" value={String(windowMinutes)} onChange={(next) => setSchedule({ windowMinutes: Number(next) })} options={WINDOWS.map((m) => ({ id: String(m), label: windowWord(m) }))} />
        {!schedule.date ? <p className="text-sm text-muted-foreground">Pick a day to see arrival times.</p> : view === undefined ? <p className="text-sm text-muted-foreground">Checking crew for {dateWords(schedule.date, { weekday: "long", month: "short", day: "numeric" })}…</p> : !view.ready ? <p className="text-sm text-muted-foreground">{view.why}</p> : <TimeChips view={view} arrival={schedule.arrivalMinute} windowMinutes={windowMinutes} onPick={(minute) => setSchedule({ arrivalMinute: minute })} />}
        {ready && !ready.hoursSet ? <p className="text-xs text-warning-foreground">No operating hours are set, so times from 8:00 AM to 5:00 PM are offered. Set hours under Business & hours.</p> : null}
        {alternatives.length ? (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">Free the same day:</span>
            {alternatives.map((slot) => (
              <button key={slot.minute} type="button" className="min-h-8 rounded-lg border border-success/35 bg-success/5 px-2 font-medium text-strong" onClick={() => setSchedule({ arrivalMinute: slot.minute })}>
                {minutesToTime(slot.minute)}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {schedule.date && schedule.arrivalMinute !== undefined && minutes ? (
        <dl className="grid gap-x-4 gap-y-1 rounded-xl border border-border bg-muted/20 px-3 py-2.5 text-sm @lg/main:grid-cols-2">
          <div className="flex justify-between gap-2 @lg/main:block">
            <dt className="text-xs text-muted-foreground">Arrival</dt>
            <dd className="font-medium text-strong">
              {dateWords(schedule.date, { weekday: "short", month: "short", day: "numeric" })}, {windowMinutes ? `${minutesToTime(schedule.arrivalMinute)} to ${minutesToTime(schedule.arrivalMinute + windowMinutes)}` : minutesToTime(schedule.arrivalMinute)}
            </dd>
          </div>
          <div className="flex justify-between gap-2 @lg/main:block">
            <dt className="text-xs text-muted-foreground">On site</dt>
            <dd className="font-medium text-strong">
              {hoursWords(minutes)} · {ready?.crew ?? booking?.crew ?? 1} cleaner{(ready?.crew ?? booking?.crew ?? 1) === 1 ? "" : "s"}
            </dd>
          </div>
          <div className="flex justify-between gap-2 @lg/main:block">
            <dt className="text-xs text-muted-foreground">Latest finish</dt>
            <dd className="text-strong">{minutesToTime(schedule.arrivalMinute + windowMinutes + minutes)}, if the crew arrives at the end of the window</dd>
          </div>
          <div className="flex justify-between gap-2 @lg/main:block">
            <dt className="text-xs text-muted-foreground">Travel and buffer</dt>
            <dd className="text-muted-foreground">Not added to this check: leave room between visits when you choose.</dd>
          </div>
        </dl>
      ) : null}

      {capacity ? (
        <div role="status" className={cn("flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm", capacity.state === "fits" ? "border-success/30 bg-success/6" : capacity.state === "tight" ? "border-warning/30 bg-warning/8" : capacity.state === "unknown" ? "border-border bg-muted/30" : "border-destructive/30 bg-destructive/6")}>
          {capacity.state === "full" || capacity.state === "closed" ? <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive-foreground" /> : null}
          <span>
            <span className="font-medium text-strong">{capacity.state === "fits" ? "Crew available for this time" : capacity.state === "tight" ? "The last crew is available" : capacity.state === "full" ? "No crew free at this time" : capacity.state === "closed" ? "This time can't be booked" : "Capacity can't be checked"}</span>
            <span className="block text-xs text-muted-foreground">{capacity.why} Checked again, and held, when you request the booking.</span>
            {capacity.calendarNote ? <span className="block text-xs text-warning-foreground">{capacity.calendarNote}</span> : null}
          </span>
        </div>
      ) : null}

      <label className="flex items-start gap-2 text-sm">
        <Checkbox className="mt-0.5" checked={schedule.proposed === true} onCheckedChange={(checked) => setSchedule({ proposed: checked })} />
        <span>
          <span className="font-medium text-strong">Proposed time only</span>
          <span className="block text-xs text-muted-foreground">The customer hasn&rsquo;t agreed this time. It is sent as a proposal and not held until confirmed.</span>
        </span>
      </label>

      {recurring ? (
        <fieldset className="grid gap-3 rounded-xl border border-border p-3">
          <legend className="px-1 text-sm font-medium text-strong">Repeats</legend>
          <CadencePicker cadence={cadence} onChange={setCadence} anchorDate={schedule.date} />
          <div className="grid gap-3 @2xl/main:grid-cols-2">
            <SegmentedControl
              label="Ends"
              density="compact"
              value={body.recurring?.endDate ? "date" : "never"}
              onChange={(next) => setBody((b) => ({ ...b, recurring: { ...b.recurring, endDate: next === "date" ? (b.recurring?.endDate ?? (schedule.date ? addDays(schedule.date, 90) : undefined)) : undefined } }))}
              options={[
                { id: "never", label: "Until stopped" },
                { id: "date", label: "On a date" },
              ]}
            />
            {body.recurring?.endDate ? (
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-strong">Last possible visit</span>
                <input type="date" min={schedule.date} className={fieldClass()} value={body.recurring.endDate} onChange={(e) => setBody((b) => ({ ...b, recurring: { ...b.recurring, endDate: e.target.value || undefined } }))} />
              </label>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">The first visit uses the date and arrival time above; later visits keep the same arrival time on the business&rsquo;s clock, through daylight-saving changes. Changing one visit or all future visits is done from the plan after booking.</p>
          {cadence && !cadenceProblem(cadence) && schedule.date ? <CalendarPreview cadence={cadence} firstDate={schedule.date} endDate={body.recurring?.endDate} hours={data.hours} /> : null}
          {booking?.recurringNote ? <Chip tone="warning">{booking.recurringNote}</Chip> : null}
        </fieldset>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Preferred cleaner" hint="A preference, not an assignment. Dispatch asks this cleaner first; the visit is covered only when someone accepts.">
          <SearchableSelect value={schedule.preferredCleanerId ?? ""} onValueChange={(next) => setSchedule({ preferredCleanerId: next ?? undefined })} options={(cleaners ?? []).map(cleanerOption)} loading={cleaners === undefined} placeholder="No preference" />
        </Field>
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-strong">Timing constraints</span>
          <textarea className={fieldClass("min-h-20 py-2")} placeholder="For example: must finish by 2 PM" value={schedule.constraints ?? ""} onChange={(e) => setSchedule({ constraints: e.target.value })} />
        </label>
      </div>
    </FormSection>
  );
}
