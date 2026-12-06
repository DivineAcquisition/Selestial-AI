"use client";

import { MigrationEntry } from "@/components/app/migration/entry";
import { useId, useMemo, useState } from "react";

import { CoverageSection } from "@/components/app/settings/coverage";
import { Unavailable } from "@/components/app/settings/guard";
import { useBusinessDraft } from "@/components/app/settings/business-draft";
import { SaveBar as SaveArea } from "@/components/app/settings/save-bar";
import { Field, TextInput } from "@/components/app/form";
import { Plus, Trash2 } from "@/components/icons";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { clockLabel, hoursSummary, minuteToTime, type HoursWindow, timeToMinute, WEEKDAYS } from "@/lib/app/settings-draft";
import { filterTimeZones, timeZoneLabel, timeZoneOptions } from "@/lib/app/timezones";
import { cn } from "@/lib/utils";
import { Checkbox, SearchableSelect } from "@/components/ui/selection";

/** Save and discard for the business draft. */
export function SaveBar() {
  const { canEdit, dirty, stale, problems, saving, error, notice, save, discard } = useBusinessDraft();
  return (
    <SaveArea
      canEdit={canEdit}
      dirty={dirty}
      stale={stale}
      problems={problems}
      saving={saving}
      error={error}
      notice={notice}
      onSave={() => void save()}
      onDiscard={discard}
      staleMessage="Someone else saved business settings after you started editing. Your edits are kept below, but they can't be saved over the newer version. Note anything you need, then discard to load the latest."
    />
  );
}

// ── Time zone ───────────────────────────────────────────────────────────────────────────────────────

/** A searchable list of time zones, named by their places. The stored value is the zone's identifier. */
function TimeZonePicker({ value, disabled, onChange }: { value: string; disabled: boolean; onChange: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const options = useMemo(() => timeZoneOptions(value), [value]);
  const shown = useMemo(() => filterTimeZones(options, query, value), [options, query, value]);
  const regions = [...new Set(shown.map((row) => row.region))];
  if (disabled) {
    return (
      <Field label="Time zone">
        <TextInput value={timeZoneLabel(value)} disabled readOnly />
      </Field>
    );
  }
  return (
    <Field label="Time zone" hint={`Selected: ${timeZoneLabel(value)}. Bookings, deadlines and your booking hours use this clock.`}>
      {/* Search keeps the zone list's own matching (cities, regions, the saved zone always listed). */}
      <SearchableSelect
        value={value}
        onValueChange={(next) => next && onChange(next)}
        onSearchChange={setQuery}
        clearable={false}
        options={regions.flatMap((region) => shown.filter((row) => row.region === region).map((row) => ({ value: row.id, label: row.label, meta: region })))}
        placeholder="Type a city, like Dallas or Toronto"
        emptyText="No time zone matches. Try a nearby large city."
      />
    </Field>
  );
}

// ── Booking hours ───────────────────────────────────────────────────────────────────────────────────

const DEFAULT_DAY: Omit<HoursWindow, "weekday"> = { startMinute: 8 * 60, endMinute: 17 * 60 };
/** Monday first, the way a work week is read. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

function TimeField({ label, minute, disabled, onChange }: { label: string; minute: number; disabled: boolean; onChange: (minute: number) => void }) {
  return (
    <TextInput
      type="time"
      aria-label={label}
      step={900}
      disabled={disabled}
      value={minute >= 1440 ? "23:59" : minuteToTime(minute)}
      onChange={(event) => {
        const next = timeToMinute(event.target.value);
        if (next !== null) onChange(next);
      }}
      className="w-[7.5rem] px-2 py-1.5 sm:w-[8.5rem] sm:px-3"
    />
  );
}

function BookingHours() {
  const { draft, edit, canEdit, saved } = useBusinessDraft();
  const name = useId();
  if (!draft || !saved) return null;
  const windows = draft.hours.map((window, index) => ({ ...window, index }));
  const setWindow = (index: number, patch: Partial<HoursWindow>) => edit((current) => ({ ...current, hours: current.hours.map((w, i) => (i === index ? { ...w, ...patch } : w)) }));
  const setMode = (mode: "any" | "set") =>
    edit((current) => ({
      ...current,
      hoursMode: mode,
      // First time setting hours: start from a normal work week instead of an empty grid.
      hours: mode === "set" && current.hours.length === 0 ? [1, 2, 3, 4, 5].map((weekday) => ({ weekday, ...DEFAULT_DAY })) : current.hours,
    }));

  if (!canEdit) {
    const lines = hoursSummary(saved.hours);
    return (
      <Panel title="Booking hours">
        {lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">Customers can book at any time. There is no company-wide limit.</p>
        ) : (
          <>
            <ul className="grid gap-1 text-sm text-strong">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">Days not listed are closed for booking.</p>
          </>
        )}
      </Panel>
    );
  }

  return (
    <Panel title="Booking hours">
      <p className="mb-3 text-sm text-muted-foreground">When customers can book a cleaning. Each cleaner&apos;s own availability still applies.</p>
      <fieldset className="grid gap-2 @lg:grid-cols-2">
        <legend className="sr-only">Booking hours</legend>
        {(
          [
            { mode: "any", title: "Customers can book at any time", detail: "No company-wide limit on days or times." },
            { mode: "set", title: "Only during the hours below", detail: "Days you leave closed can't be booked." },
          ] as const
        ).map((option) => (
          <label
            key={option.mode}
            className={cn("flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-500", draft.hoursMode === option.mode ? "border-brand-500/60 bg-brand-500/5" : "border-border")}
          >
            <input type="radio" name={name} className="mt-1" checked={draft.hoursMode === option.mode} onChange={() => setMode(option.mode)} />
            <span>
              <span className="block font-medium text-strong">{option.title}</span>
              <span className="block text-xs text-muted-foreground">{option.detail}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {draft.hoursMode === "set" ? (
        <ul className="mt-4 divide-y divide-border rounded-xl border border-border">
          {WEEK_ORDER.map((weekday) => {
            const day = windows.filter((w) => w.weekday === weekday).sort((a, b) => a.startMinute - b.startMinute);
            const open = day.length > 0;
            return (
              <li key={weekday} className="grid gap-2 px-3 py-2.5 @lg:grid-cols-[9rem_1fr] @lg:items-start">
                <label className="flex min-h-9 items-center gap-2 text-sm font-medium text-strong">
                  <Checkbox
                   
                    checked={open}
                    onCheckedChange={(checked) => edit((current) => ({
                        ...current,
                        hours: checked ? [...current.hours, { weekday, ...DEFAULT_DAY }] : current.hours.filter((w) => w.weekday !== weekday),
                      }))
                    } />
                  {WEEKDAYS[weekday]}
                </label>
                {open ? (
                  <div className="grid gap-2">
                    {day.map((window, position) => (
                      <div key={window.index} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <TimeField label={`${WEEKDAYS[weekday]} opens`} minute={window.startMinute} disabled={false} onChange={(minute) => setWindow(window.index, { startMinute: minute })} />
                          <span className="text-muted-foreground">to</span>
                          <TimeField label={`${WEEKDAYS[weekday]} closes`} minute={window.endMinute} disabled={false} onChange={(minute) => setWindow(window.index, { endMinute: minute })} />
                        </span>
                        {window.startMinute >= window.endMinute ? <span className="text-xs font-medium text-destructive-foreground">Closing time must be after opening time.</span> : null}
                        {day.length > 1 ? (
                          <Button type="button" size="sm" variant="ghost" onClick={() => edit((current) => ({ ...current, hours: current.hours.filter((_, i) => i !== window.index) }))}>
                            <Trash2 aria-hidden className="size-4" />
                            <span className="sr-only">
                              Remove {WEEKDAYS[weekday]} {clockLabel(window.startMinute)} to {clockLabel(window.endMinute)}
                            </span>
                          </Button>
                        ) : null}
                        {position === day.length - 1 && day.length < 4 ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              const last = day[day.length - 1];
                              const start = Math.min(last.endMinute + 60, 1380);
                              edit((current) => ({ ...current, hours: [...current.hours, { weekday, startMinute: start, endMinute: Math.min(start + 120, 1440) }] }));
                            }}
                          >
                            <Plus aria-hidden className="size-4" />
                            Add hours
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="flex min-h-9 items-center text-sm text-muted-foreground">Closed for booking</p>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {draft.hoursMode === "set" ? <p className="mt-2 text-xs text-muted-foreground">Use &ldquo;Add hours&rdquo; for a split day, like 8 AM to 12 PM and 1 PM to 5 PM. A booking must fit inside one time range; overnight bookings aren&apos;t supported.</p> : null}
    </Panel>
  );
}

/** Company name and time zone, the ZIP codes it serves, and the hours customers can book. */
export function BusinessSection() {
  const { draft, saved, canEdit, edit, unavailable } = useBusinessDraft();
  if (unavailable) return <Unavailable what="Company profile" />;
  if (!draft || !saved) return <Skeleton className="h-72 rounded-2xl" />;
  const timezoneChanged = draft.timezone !== saved.timezone;
  return (
    <div className="grid gap-5">
      <MigrationEntry />
      <Panel title="Company">
        <div className="grid gap-4 @lg:grid-cols-2">
          <Field label="Company name" error={canEdit && !draft.name.trim() ? "Enter your company name." : null}>
            <TextInput value={draft.name} disabled={!canEdit} onChange={(event) => edit((current) => ({ ...current, name: event.target.value }))} required />
          </Field>
          <TimeZonePicker value={draft.timezone} disabled={!canEdit} onChange={(timezone) => edit((current) => ({ ...current, timezone }))} />
        </div>
        {timezoneChanged ? (
          <p role="note" className="mt-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-strong">
            Changing the time zone keeps every booking at the same moment, so the times people see can shift. Check upcoming bookings after saving.
          </p>
        ) : null}
      </Panel>

      <CoverageSection />
      <BookingHours />
      <SaveBar />
    </div>
  );
}
