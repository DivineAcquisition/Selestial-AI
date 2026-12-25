"use client";

import type { FunctionReturnType } from "convex/server";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { TextInput } from "@/components/app/form";
import { Select } from "@/components/ui/selection";
import { TriangleAlert } from "@/components/icons";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { addLocalDays, clock, dayName, localDate, localDayStart, zonedInstant } from "@/lib/app/format";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import type { api } from "../../../../../convex/_generated/api";

export type Board = FunctionReturnType<typeof api.dispatchViews.board>;
export type JobRow = Board["jobs"][number];
export type Group = JobRow["group"];

type Variant = NonNullable<BadgeProps["variant"]>;

/** The board's groups, in the order work moves through them. Each is worked out from the record, never stored. */
export const GROUPS: { id: Group; label: string; hint: string; variant: Variant }[] = [
  { id: "needs_staffing", label: "Needs staffing", hint: "Nobody accepted, no offer out, nothing waiting on you.", variant: "error" },
  { id: "awaiting_approval", label: "Awaiting approval", hint: "Dispatch proposed a cleaner and is waiting for a decision.", variant: "warning" },
  { id: "offers_out", label: "Offers out", hint: "At least one place is open and has an offer out.", variant: "info" },
  { id: "partially_staffed", label: "Partially staffed", hint: "Some places accepted, and no offer out for the rest.", variant: "warning" },
  { id: "fully_staffed", label: "Fully staffed", hint: "Every required place has an accepted cleaner.", variant: "success" },
  { id: "in_progress", label: "In progress", hint: "A cleaner checked in, or the office started the visit.", variant: "info" },
  { id: "awaiting_completion_review", label: "Awaiting completion review", hint: "The crew reported it done. A person has not reviewed it.", variant: "warning" },
  { id: "closed", label: "Closed", hint: "Completed or cancelled.", variant: "outline" },
];
export const GROUP = Object.fromEntries(GROUPS.map((group) => [group.id, group])) as Record<Group, (typeof GROUPS)[number]>;

/** What a text's last reported state means, in the words a person can act on. Delivered is not read. */
export const DELIVERY: Record<string, { label: string; variant: Variant }> = {
  queued: { label: "Text queued", variant: "outline" },
  held: { label: "Text held for quiet hours", variant: "outline" },
  sending: { label: "Text sending", variant: "outline" },
  sent: { label: "Text sent · delivery not confirmed", variant: "info" },
  delivered: { label: "Text delivered to the phone", variant: "success" },
  failed: { label: "Text not delivered", variant: "error" },
  unconfirmed: { label: "Text delivery unknown", variant: "warning" },
  not_sent: { label: "No text sent", variant: "warning" },
};

export function deliveryOf(messages: { status: string; problem: string | null }[]) {
  const last = messages[messages.length - 1];
  if (!last) return { label: "No text planned", variant: "warning" as Variant, problem: null as string | null, failed: true };
  const words = DELIVERY[last.status] ?? { label: last.status, variant: "outline" as Variant };
  return { ...words, problem: last.problem, failed: last.status === "failed" || last.status === "not_sent" || last.status === "unconfirmed" };
}

type Staffed = Pick<JobRow, "requiredCrew" | "acceptedCrew" | "openPlaces" | "offersOut" | "status">;

/** Each place a visit needs, once: filled, asked for, or not asked for yet. An offer never counts as an acceptance. */
export function placesOf(row: Staffed): { accepted: number; asked: number; unasked: number } {
  const asked = Math.min(row.offersOut, row.openPlaces);
  return { accepted: row.requiredCrew - row.openPlaces, asked, unasked: row.openPlaces - asked };
}

/** What the open places are waiting for, in words. Several cleaners can be asked for one place. */
export function openWords(row: Staffed): string | null {
  if (row.status === "cancelled" || row.openPlaces === 0) return null;
  const open = `${row.openPlaces} ${row.openPlaces === 1 ? "place" : "places"} open`;
  return row.offersOut === 0 ? `${open}, nobody asked` : `${open}, ${row.offersOut} asked and not answered`;
}

/**
 * "1 of 3 accepted", with a mark for every place: filled when a cleaner accepted, a dashed ring while an offer is
 * unanswered, an empty ring when nobody has been asked. The words say the same, so the marks are left out for a reader.
 */
export function Staffing({ row, words = true }: { row: Staffed; words?: boolean }) {
  const full = row.openPlaces === 0;
  const places = placesOf(row);
  const cancelled = row.status === "cancelled";
  const marks = [...Array<string>(places.accepted).fill("accepted"), ...Array<string>(places.asked).fill("asked"), ...Array<string>(places.unasked).fill("unasked")];
  const open = words ? openWords(row) : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs" data-staffing={cancelled ? "cancelled" : full ? "full" : places.asked ? "asked" : "short"}>
      <span className={cn("inline-flex items-center gap-1.5 font-semibold tabular-nums", cancelled ? "text-muted-foreground" : full ? "text-success-foreground" : "text-warning-foreground")}>
        {!cancelled && marks.length <= 8 ? (
          <span aria-hidden className="inline-flex items-center gap-1">
            {marks.map((mark, index) => (
              <span key={index} className={cn("size-2.5 rounded-full", mark === "accepted" ? "bg-success forced-colors:bg-[CanvasText]" : mark === "asked" ? "border-[1.5px] border-dashed border-warning" : "border-[1.5px] border-destructive")} />
            ))}
          </span>
        ) : null}
        {row.acceptedCrew} of {row.requiredCrew} accepted
      </span>
      {open ? <span className={cn("font-medium", places.unasked > 0 ? "text-destructive-foreground" : "text-muted-foreground")}>{open}</span> : null}
    </span>
  );
}

export type StaffingTotals = { visits: number; required: number; accepted: number; offers: number; open: number; short: number };

/** Places across the visits still to happen or happening. A cancelled or finished visit needs nobody. */
export function staffingTotals(rows: readonly JobRow[]): StaffingTotals {
  const live = rows.filter((row) => row.status !== "cancelled" && row.group !== "closed");
  const sum = (pick: (row: JobRow) => number) => live.reduce((all, row) => all + pick(row), 0);
  return { visits: live.length, required: sum((row) => row.requiredCrew), accepted: sum((row) => row.acceptedCrew), offers: sum((row) => row.offersOut), open: sum((row) => row.openPlaces), short: live.filter((row) => row.openPlaces > 0).length };
}

/** The range at a glance: the places needed, the ones accepted, the offers still unanswered and what is left open. */
export function StaffingStrip({ rows, partial }: { rows: readonly JobRow[]; partial?: boolean }) {
  const t = staffingTotals(rows);
  if (t.visits === 0) return null;
  const facts = [
    { label: "Places needed", value: t.required, detail: `${t.visits} ${t.visits === 1 ? "visit" : "visits"} not finished${partial ? ", of those loaded" : ""}` },
    { label: "Accepted", value: t.accepted, detail: "Cleaners who said yes" },
    { label: "Offers unanswered", value: t.offers, detail: "Asked, not accepted" },
    { label: "Still open", value: t.open, detail: t.short ? `Across ${t.short} ${t.short === 1 ? "visit" : "visits"}` : "Every place is accepted", short: t.open > 0 },
  ];
  return (
    <dl className="mb-4 grid grid-cols-2 overflow-hidden rounded-2xl border border-line bg-card shadow-(--elevation-xs) @3xl/main:grid-cols-4" data-staffing-strip>
      {facts.map((fact) => (
        <div key={fact.label} className="-mt-px -ml-px border-t border-l border-line-subtle px-4 py-3">
          <dt className="type-meta text-muted-foreground">{fact.label}</dt>
          <dd className={cn("font-heading text-2xl font-semibold tabular-nums", fact.short ? "text-destructive-foreground" : "text-strong")}>{fact.value}</dd>
          <dd className="type-meta text-muted-foreground">{fact.detail}</dd>
        </div>
      ))}
    </dl>
  );
}

export function GroupBadge({ group }: { group: Group }) {
  return (
    <Badge variant={GROUP[group].variant} size="sm">
      {GROUP[group].label}
    </Badge>
  );
}

/** "10:00 AM to 10:30 AM arrival" when there is a window; one time is never shown for a span. */
export function arrivalLabel(row: Pick<JobRow, "startsAt" | "arrivalEndsAt">, timezone: string): string {
  return row.arrivalEndsAt > row.startsAt ? `Arrive ${clock(row.startsAt, timezone)} to ${clock(row.arrivalEndsAt, timezone)}` : `Arrive ${clock(row.startsAt, timezone)}`;
}

/**
 * Shown when a screen holds fewer records than the range has, so a page is never taken for the whole.
 * `total` is counted from the record; `atLeast` means there were more than the count went up to.
 */
export function Incomplete({ what, shown, total }: { what: string; shown?: number; total?: { total: number; atLeast: boolean } }) {
  const all = total ? `${total.atLeast ? "more than " : ""}${total.total.toLocaleString()}` : null;
  return (
    <p role="status" className="flex items-start gap-2 rounded-xl border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-warning-foreground">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        {all && shown !== undefined ? `Showing ${shown.toLocaleString()} of ${all} ${what} in this range.` : `This list stops at 200 ${what}, so it may not be all of them.`} The counts here cover only what is shown. Choose a shorter range{what === "visits" ? ", or use the Dispatch Board, which loads every page," : ""} to see everything.
      </span>
    </p>
  );
}

// ── The range of days a screen shows ────────────────────────────────────────────────────────────────

export type RangeMode = "today" | "tomorrow" | "week" | "day";
export type Range = { mode: RangeMode; from: number; to: number; label: string; set: (mode: RangeMode) => void; day: string; setDay: (day: string) => void; step: (days: number) => void };

/** Days on the company's clock. `now` only decides what "today" is, so the range is steady within a day. */
export function useRange(now: number, timezone: string, initial: RangeMode = "today"): Range {
  // `?day=2026-12-21` opens that day: a link from Performance's capacity records names the day it means.
  const linked = useSearchParams()?.get("day") ?? null;
  const asked = linked && /^\d{4}-\d{2}-\d{2}$/.test(linked) && zonedInstant(linked, "00:00", timezone) !== null ? linked : null;
  const [mode, setMode] = useState<RangeMode>(asked ? "day" : initial);
  const [picked, setPicked] = useState<string | null>(asked);
  const today = localDayStart(now, timezone);
  const pickedStart = picked ? zonedInstant(picked, "00:00", timezone) : null;
  const from = mode === "tomorrow" ? addLocalDays(today, 1, timezone) : mode === "day" && pickedStart !== null ? pickedStart : today;
  const to = addLocalDays(from, mode === "week" ? 7 : 1, timezone);
  const label = mode === "today" ? "Today" : mode === "tomorrow" ? "Tomorrow" : mode === "week" ? "The next 7 days" : dayName(from, timezone);
  return {
    mode,
    from,
    to,
    label,
    set: setMode,
    day: localDate(from, timezone),
    setDay: (day) => {
      setPicked(day);
      setMode("day");
    },
    step: (days) => {
      setPicked(localDate(addLocalDays(from, days, timezone), timezone));
      setMode("day");
    },
  };
}

export function RangePicker({ range, week = true }: { range: Range; week?: boolean }) {
  const options: { id: RangeMode; label: string }[] = [
    { id: "today", label: "Today" },
    { id: "tomorrow", label: "Tomorrow" },
    ...(week ? [{ id: "week" as const, label: "7 days" }] : []),
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="tablist" aria-label="Which days to show" className={trayGroup}>
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={range.mode === option.id}
            onClick={() => range.set(option.id)}
            className={cn("rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500", range.mode === option.id ? trayOn : "text-muted-foreground hover:text-strong")}
          >
            {option.label}
          </button>
        ))}
      </div>
      <TextInput type="date" aria-label="Choose a day" value={range.mode === "week" ? "" : range.day} onChange={(event) => (event.target.value ? range.setDay(event.target.value) : undefined)} className="min-h-8 w-auto px-2 py-1 text-xs" />
    </div>
  );
}

/** A row of choices that narrows a list. "all" is always the first choice. */
export function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: { id: string; label: string }[] }) {
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {label}
      <Select value={value} onValueChange={(next) => onChange(next ?? "")} options={options.map((option) => ({ value: option.id, label: option.label }))} searchable="auto" density="compact" />
    </label>
  );
}
