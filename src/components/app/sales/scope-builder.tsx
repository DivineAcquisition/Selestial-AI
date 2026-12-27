"use client";

import { Plus, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, ChoiceChips, Select } from "@/components/ui/selection";

import { recurrenceOf, withService, type Recurrence, type ScopeRow } from "../../../../convex/lib/commercial/scope";
import { Chip, fieldClass, WEEKDAYS } from "./kit";

const KINDS = [
  { value: "every_visit", label: "Every visit" },
  { value: "weekdays", label: "On certain days" },
  { value: "first_of_month", label: "Once a month" },
  { value: "first_of_quarter", label: "Once a quarter" },
  { value: "dates", label: "On agreed dates" },
  { value: "extra", label: "Extra, quoted separately" },
] as const;
type Kind = (typeof KINDS)[number]["value"];

/** The older word kept beside the exact days, so every place that reads the original list still makes sense. */
const FREQUENCY: Record<Kind, ScopeRow["frequency"]> = { every_visit: "each_visit", weekdays: "weekly", first_of_month: "monthly", first_of_quarter: "quarterly", dates: "custom", extra: "custom" };
const DAY_OPTIONS = WEEKDAYS.map((label, day) => ({ value: String(day), label }));
const newId = () => Math.random().toString(36).slice(2, 10);

function start(kind: Kind, days: number[]): Recurrence | undefined {
  if (kind === "every_visit") return { kind };
  if (kind === "weekdays") return { kind, days: days.slice(0, 1) };
  if (kind === "first_of_month" || kind === "first_of_quarter") return { kind, weekday: days[days.length - 1] ?? 5 };
  if (kind === "dates") return { kind, dates: [] };
  return undefined;
}

/**
 * A site's scope of work. Each row says what, where and exactly when, and becomes the crew's checklist on those visits.
 * `days` are the weekdays the crew comes, so a new row starts on a day that exists.
 */
export function ScopeBuilder({ rows, days, included, onChange }: { rows: ScopeRow[]; days: number[]; included: { label: string; section?: string; requiresPhoto?: boolean }[]; onChange: (rows: ScopeRow[]) => void }) {
  const change = (next: ScopeRow[]) => onChange(withService(rows, next, included, newId));
  const set = (index: number, patch: Partial<ScopeRow>) => change(rows.map((row, i) => (i === index ? { ...row, id: row.id ?? newId(), ...patch } : row)));
  const missing = included.filter((item) => !rows.some((row) => row.task.trim().toLowerCase() === item.label.trim().toLowerCase()));
  return (
    <fieldset className="grid gap-3">
      <legend className="text-sm font-medium text-strong">Scope of work</legend>
      <p className="text-xs text-muted-foreground">This is everything you do at this site. The client sees the tasks and days, and each visit&apos;s checklist gets the tasks due that day.</p>
      {rows.map((row, i) => {
        const when = recurrenceOf(row);
        const kind: Kind | "" = row.extra ? "extra" : (row.recurrence?.kind ?? when?.kind ?? "");
        const r = row.recurrence;
        const name = row.task.trim() || `Task ${i + 1}`;
        return (
          <div key={row.id ?? i} role="group" aria-label={name} className="grid gap-2 rounded-xl border border-border p-3">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
              <input className={fieldClass()} aria-label="Task" placeholder="Task" value={row.task} onChange={(e) => set(i, { task: e.target.value })} />
              <input className={fieldClass("order-3 col-span-2 sm:order-none sm:col-span-1")} aria-label={`Area for ${name}`} placeholder="Area, such as Restrooms" value={row.zone ?? ""} onChange={(e) => set(i, { zone: e.target.value || undefined })} />
              <Button size="icon-sm" variant="ghost" className="size-10" aria-label={`Remove ${name}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                <Trash2 aria-hidden className="size-4" />
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                className="w-full sm:w-52"
                aria-label={`How often: ${name}`}
                value={kind}
                placeholder="Choose when"
                options={[...KINDS]}
                onValueChange={(next) => {
                  if (!next) return;
                  const chosen = next as Kind;
                  set(i, { frequency: FREQUENCY[chosen], recurrence: start(chosen, days), extra: chosen === "extra" ? true : undefined });
                }}
              />
              {r?.kind === "weekdays" ? <ChoiceChips aria-label={`Days for ${name}`} options={DAY_OPTIONS.filter((d) => days.length === 0 || days.includes(Number(d.value)) || r.days.includes(Number(d.value)))} value={r.days.map(String)} onValueChange={(next) => set(i, { recurrence: { kind: "weekdays", days: next.map(Number).sort((a, b) => a - b) } })} /> : null}
              {r?.kind === "first_of_month" || r?.kind === "first_of_quarter" ? (
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-muted-foreground">First scheduled</span>
                  <Select className="w-24" aria-label={`Day for ${name}`} value={String(r.weekday)} options={DAY_OPTIONS} onValueChange={(next) => next && set(i, { recurrence: { kind: r.kind, weekday: Number(next) } })} />
                </label>
              ) : null}
              {r?.kind === "dates" ? <input className={fieldClass("sm:w-64")} aria-label={`Agreed dates for ${name}`} placeholder="2027-06-04, 2027-12-03" defaultValue={r.dates.join(", ")} onBlur={(e) => set(i, { recurrence: { kind: "dates", dates: [...new Set(e.target.value.split(/[\s,]+/).filter(Boolean))].sort() } })} /> : null}
              {!kind ? <Chip tone="warning">Which day?</Chip> : null}
            </div>
            {!row.extra ? (
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_auto] sm:items-center">
                <input className={fieldClass()} aria-label={`Instruction for the crew: ${name}`} placeholder="Instruction for the crew (not shown to the client)" value={row.instruction ?? ""} onChange={(e) => set(i, { instruction: e.target.value || undefined })} />
                <label className="flex items-center gap-2 text-sm">
                  <input type="number" min={0} inputMode="numeric" className={fieldClass("w-20")} aria-label={`Person-minutes for ${name}`} value={row.minutes ?? ""} onChange={(e) => set(i, { minutes: e.target.value === "" ? undefined : Number(e.target.value) })} />
                  <span className="text-xs text-muted-foreground">minutes</span>
                </label>
                <label className="flex min-h-10 items-center gap-2 text-sm">
                  <Checkbox checked={row.requiresPhoto === true} onCheckedChange={(checked) => set(i, { requiresPhoto: checked ? true : undefined })} />
                  Needs a photo
                </label>
              </div>
            ) : null}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => change([...rows, { id: newId(), task: "", frequency: "each_visit", recurrence: { kind: "every_visit" } }])}>
          <Plus aria-hidden className="size-4" /> Add a task
        </Button>
        {missing.length ? (
          <Button size="sm" variant="ghost" onClick={() => onChange([...rows, ...missing.map((item) => ({ id: newId(), task: item.label, frequency: "each_visit" as const, recurrence: { kind: "every_visit" as const }, ...(item.section ? { zone: item.section } : {}), ...(item.requiresPhoto ? { requiresPhoto: true } : {}) }))])}>
            Add the service&apos;s {missing.length} task{missing.length === 1 ? "" : "s"}
          </Button>
        ) : null}
      </div>
    </fieldset>
  );
}
