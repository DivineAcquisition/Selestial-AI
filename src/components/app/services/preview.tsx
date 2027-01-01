"use client";

import { ChevronDown } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

import { CALCULATION_ORDER, scheduleDates, visitsByMonth, type Quote, type QuoteInput } from "../../../../convex/lib/services/engine";
import { SCHEDULES, type Spec } from "../../../../convex/lib/services/spec";
import { sampleInputs } from "../../../../convex/lib/services/store";
import { addOnWord, areaWord, minutesWords, scheduleLabel } from "../../../../convex/lib/services/words";
import { formatCents, NumberInput, Stepper } from "./shared";
import { AnimatedMoney, PriceChange } from "./visuals";

import { Checkbox, Select } from "@/components/ui/selection";

/** Sensible first inputs for a spec: the middle of its range, with every required question answered plainly. */
export function defaultInput(spec: Spec): QuoteInput {
  const samples = sampleInputs(spec);
  const first = samples[Math.min(1, samples.length - 1)]?.input ?? {};
  const level = spec.modifiers.condition.enabled ? spec.modifiers.condition.levels[0]?.id : undefined;
  return { ...first, ...(level ? { condition: level } : {}) };
}

/** The job's facts, shaped by how the service is priced. Only the inputs that matter are shown. */
/**
 * The answers a service's price needs. `fromBooking` hides what a booking supplies itself (how often, the
 * postal code, the visit date, how full the day is and the first-visit choice), so a person never types
 * a value the schedule or the address already decides.
 */
/**
 * `fromProperty`: the property's details panel supplies the size, bedrooms, bathrooms and beds (the server
 * fills them from the property and the visit), so they are not asked twice here.
 */
export function JobInputs({ spec, input, onInput, compact, fromBooking, fromProperty }: { spec: Spec; input: QuoteInput; onInput: (input: QuoteInput) => void; compact?: boolean; fromBooking?: boolean; fromProperty?: boolean }) {
  const p = spec.pricing;
  const sizeFromProperty = fromProperty && (p.method === "size_bands" || p.method === "per_area") && p.unit === "sq_ft";
  const set = (patch: Partial<QuoteInput>) => onInput({ ...input, ...patch });
  const grid = compact ? "grid gap-3 sm:grid-cols-2" : "grid gap-3 sm:grid-cols-2 lg:grid-cols-3";
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className={grid}>
        {(p.method === "size_bands" || p.method === "per_area") && !sizeFromProperty ? <NumberInput label="Property size" unit={areaWord(p.unit)} value={input.area ?? null} onValue={(area) => set({ area: area ?? undefined })} /> : null}
        {p.method === "bed_bath" && !fromProperty ? (
          <>
            <Stepper label="Bedrooms" value={input.bedrooms ?? 0} onValue={(bedrooms) => set({ bedrooms })} max={20} />
            <Stepper label="Full bathrooms" value={input.bathrooms ?? 0} onValue={(bathrooms) => set({ bathrooms })} max={20} />
            <Stepper label="Half bathrooms" value={input.halfBaths ?? 0} onValue={(halfBaths) => set({ halfBaths })} max={10} />
          </>
        ) : null}
        {p.method === "per_unit" ? <Stepper label={`${p.unitWord[0]?.toUpperCase()}${p.unitWord.slice(1)}s`} value={input.units ?? 0} onValue={(units) => set({ units })} max={500} /> : null}
        {p.method === "spaces" ? p.spaces.map((space) => <Stepper key={space.id} label={space.maxQuantity > 1 ? `${space.label}s` : space.label} value={input.spaces?.find((row) => row.id === space.id)?.quantity ?? 0} max={space.maxQuantity} onValue={(quantity) => set({ spaces: [...(input.spaces ?? []).filter((row) => row.id !== space.id), ...(quantity > 0 ? [{ id: space.id, quantity }] : [])] })} />) : null}
        {p.method === "hourly_per_cleaner" ? <NumberInput label="Expected cleaner-hours" unit="hours, all cleaners" step={0.25} value={input.laborMinutes === undefined ? null : input.laborMinutes / 60} onValue={(h) => set({ laborMinutes: h === null ? undefined : Math.round(h * 60) })} hint={`Usually ${minutesWords(p.estimatedLaborMinutes)}.`} /> : null}
        {p.method === "hourly_per_crew" ? <NumberInput label="Expected time on site" unit="hours" step={0.25} value={input.elapsedMinutes === undefined ? null : input.elapsedMinutes / 60} onValue={(h) => set({ elapsedMinutes: h === null ? undefined : Math.round(h * 60) })} hint={`Usually ${minutesWords(p.estimatedElapsedMinutes)}.`} /> : null}
        {p.method !== "hourly_per_crew" && p.method !== "recurring_package" ? <Stepper label="Cleaners" value={input.crewSize ?? spec.team.crewSize} onValue={(crewSize) => set({ crewSize })} min={1} max={12} /> : null}
        {spec.str?.enabled && !fromProperty ? <Stepper label="Beds to make" value={input.beds ?? 0} onValue={(beds) => set({ beds })} max={30} /> : null}
        {spec.modifiers.condition.enabled ? (
          <label className="grid grid-cols-1 gap-1.5 text-sm">
            <span className="font-medium text-strong">Condition</span>
            <Select value={input.condition ?? spec.modifiers.condition.levels[0]?.id ?? ""} onValueChange={(next) => set({ condition: next ?? "" })} options={spec.modifiers.condition.levels.map((l) => ({ value: l.id, label: `${l.label}${l.requiresWalkthrough ? " (walkthrough)" : ""}` }))} searchable="auto" />
          </label>
        ) : null}
        {!fromBooking && spec.modifiers.recurring.enabled && p.method !== "recurring_package" ? (
          <label className="grid grid-cols-1 gap-1.5 text-sm">
            <span className="font-medium text-strong">How often</span>
            <Select value={input.schedule ?? ""} onValueChange={(next) => set({ schedule: (next || undefined) as QuoteInput["schedule"] })} options={spec.modifiers.recurring.options.map((o) => ({ value: o.schedule, label: scheduleLabel(o.schedule) }))} emptyLabel="One time" placeholder="One time" searchable="auto" />
          </label>
        ) : null}
        {!fromBooking && spec.modifiers.area.enabled ? (
          <label className="grid grid-cols-1 gap-1.5 text-sm">
            <span className="font-medium text-strong">Postal code</span>
            <input className="min-h-10 rounded-lg border border-field bg-(--field-bg) px-3 text-base sm:text-sm text-strong placeholder:text-placeholder" value={input.postalCode ?? ""} onChange={(event) => set({ postalCode: event.target.value || undefined })} />
          </label>
        ) : null}
        {!fromBooking && (spec.modifiers.demand.enabled || spec.modifiers.promotions.length) ? (
          <label className="grid grid-cols-1 gap-1.5 text-sm">
            <span className="font-medium text-strong">Visit date</span>
            <input type="date" className="min-h-10 rounded-lg border border-field bg-(--field-bg) px-3 text-base sm:text-sm text-strong placeholder:text-placeholder" value={input.date ?? ""} onChange={(event) => set({ date: event.target.value || undefined })} />
          </label>
        ) : null}
        {!fromBooking && spec.modifiers.demand.enabled && spec.modifiers.demand.busyDay.enabled ? <NumberInput label="How full the day is" unit="% booked" max={100} value={input.dayFullnessPercent ?? null} onValue={(v) => set({ dayFullnessPercent: v ?? undefined })} tip="For a real visit this is read from the schedule. Here you can try any value." /> : null}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {!fromBooking && spec.modifiers.firstClean.enabled && p.method !== "recurring_package" ? <Check label="First visit" checked={input.firstVisit === true} onChange={(firstVisit) => set({ firstVisit })} /> : null}
        {spec.modifiers.rush.enabled ? <Check label="Rush" checked={input.rush === true} onChange={(rush) => set({ rush })} /> : null}
        {spec.modifiers.afterHours.enabled ? <Check label="After hours" checked={input.afterHours === true} onChange={(afterHours) => set({ afterHours })} /> : null}
      </div>
      {spec.addOns.length ? (
        <fieldset className="grid grid-cols-1 gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">Extras</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {spec.addOns.map((a) => {
              const qty = input.addOns?.find((x) => x.id === a.id)?.quantity ?? 0;
              const setQty = (quantity: number) => set({ addOns: [...(input.addOns ?? []).filter((x) => x.id !== a.id), ...(quantity > 0 ? [{ id: a.id, quantity }] : [])] });
              return a.maxQuantity > 1 ? (
                <div key={a.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-1.5 text-sm">
                  <span>
                    {a.label} <span className="text-xs text-muted-foreground">{formatCents(a.priceCents)} {addOnWord(a)}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <button type="button" aria-label={`Fewer: ${a.label}`} className="size-7 rounded border border-border" onClick={() => setQty(Math.max(0, qty - 1))}>
                      −
                    </button>
                    <span className="w-6 text-center tabular-nums">{qty}</span>
                    <button type="button" aria-label={`More: ${a.label}`} className="size-7 rounded border border-border" onClick={() => setQty(Math.min(a.maxQuantity, qty + 1))}>
                      +
                    </button>
                  </span>
                </div>
              ) : (
                <Check key={a.id} label={`${a.label} (${formatCents(a.priceCents)} ${addOnWord(a)})`} checked={qty > 0} onChange={(on) => setQty(on ? 1 : 0)} />
              );
            })}
          </div>
        </fieldset>
      ) : null}
      {spec.questions.length ? (
        <fieldset className="grid grid-cols-1 gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">Quoting questions</legend>
          <div className={grid}>
            {spec.questions.map((q) => {
              const value = input.answers?.[q.id];
              const setAnswer = (answer: string | number | boolean | undefined) => {
                const answers = { ...(input.answers ?? {}) };
                if (answer === undefined || answer === "") delete answers[q.id];
                else answers[q.id] = answer;
                set({ answers });
              };
              return (
                <label key={q.id} className="grid grid-cols-1 gap-1.5 text-sm">
                  <span className="font-medium text-strong">
                    {q.label}
                    {q.required ? <span className="text-muted-foreground"> (required)</span> : null}
                  </span>
                  {q.kind === "choice" || q.kind === "yes_no" ? (
                    <Select value={String(value ?? "")} onValueChange={(next) => setAnswer(next || undefined)} options={[...(q.kind === "yes_no" ? ["yes", "no"] : q.options).map((o) => ({ value: o, label: o }))]} emptyLabel="Not answered" placeholder="Not answered" searchable="auto" />
                  ) : (
                    <input className="min-h-10 rounded-lg border border-field bg-(--field-bg) px-3 text-base sm:text-sm text-strong placeholder:text-placeholder" type={q.kind === "number" ? "number" : "text"} value={value === undefined ? "" : String(value)} onChange={(event) => setAnswer(q.kind === "number" ? (event.target.value === "" ? undefined : Number(event.target.value)) : event.target.value)} />
                  )}
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="inline-flex items-center gap-2 text-sm text-strong">
      <Checkbox checked={checked} onCheckedChange={(checked) => onChange(checked)} />
      {label}
    </label>
  );
}

const OUTCOME: Record<Quote["outcome"], { label: string; tone: "success" | "info" | "warning" | "error" }> = {
  firm: { label: "Firm price", tone: "success" },
  estimate: { label: "Estimate", tone: "info" },
  walkthrough: { label: "Walkthrough needed", tone: "warning" },
  incomplete: { label: "Needs more information", tone: "error" },
};

/** A number that is not a firm price says so in front of it: a starting price, or an estimate. */
const QUALIFIER: Partial<Record<Quote["outcome"], string>> = { walkthrough: "From", estimate: "About" };

/** What stands in for a price that is not a number yet. Never "$0". */
const NO_PRICE: Record<Quote["outcome"], string> = { firm: "No price yet", estimate: "No price yet", walkthrough: "Set after a walkthrough", incomplete: "Needs more answers" };

type Line = Quote["lines"][number];

/** The lines grouped into at most three amounts a person can take in at a glance. */
function glance(lines: Line[]): { key: string; label: string; cents: number }[] {
  const sum = (pick: (l: Line) => boolean) => lines.filter(pick).reduce((total, l) => total + l.amountCents, 0);
  return [
    { key: "base", label: "Base", cents: sum((l) => l.kind === "base") },
    { key: "added", label: "Added", cents: sum((l) => l.kind !== "base" && l.kind !== "discount") },
    { key: "off", label: "Off", cents: sum((l) => l.kind === "discount") },
  ].filter((g) => g.cents !== 0);
}

/**
 * The price first, big, rolling to its new value as the service is edited, with how much the last edit
 * moved it. Below it, the price at a glance (base, added, off) and every line with its reason one tap
 * away. The total is always the sum of the lines shown.
 */
export function QuoteLines({ result, showOrder, open }: { result: Quote; showOrder?: boolean; open?: boolean }) {
  const counted = result.lines.filter((l) => l.kind !== "info" && l.kind !== "billed_later");
  const notes = result.lines.filter((l) => l.kind === "info" || l.kind === "billed_later");
  const groups = glance(counted);
  return (
    <div className="grid grid-cols-1 gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          {result.totalCents === null ? (
            <span className="font-heading text-xl tracking-tight text-strong">{NO_PRICE[result.outcome]}</span>
          ) : (
            <>
              {QUALIFIER[result.outcome] ? <span className="text-sm font-medium text-muted-foreground">{QUALIFIER[result.outcome]}</span> : null}
              <AnimatedMoney cents={result.totalCents} className="font-heading text-3xl tabular-nums tracking-tight text-strong" />
              <span className="text-sm text-muted-foreground">per {result.per}</span>
            </>
          )}
          <PriceChange cents={result.totalCents} />
        </p>
        <Badge variant={OUTCOME[result.outcome].tone} size="sm">
          {OUTCOME[result.outcome].label}
        </Badge>
      </div>
      {result.reasons.length ? (
        <ul className="grid grid-cols-1 gap-0.5 text-xs text-muted-foreground">
          {result.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : null}
      {groups.length > 1 ? (
        <ul aria-label="The price at a glance" className="flex flex-wrap gap-1.5">
          {groups.map((g) => (
            <li key={g.key} className={cn("rounded-full border px-2.5 py-0.5 text-xs tabular-nums", g.cents < 0 ? "border-success/30 bg-success/[0.06] text-success-foreground" : "border-border bg-muted/40 text-strong")}>
              <span className="text-muted-foreground">{g.label}</span> {g.cents > 0 && g.key !== "base" ? "+" : ""}
              {formatCents(g.cents)}
            </li>
          ))}
        </ul>
      ) : null}
      {counted.length ? (
        <details className="group rounded-xl border border-border" open={open}>
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-brand-500/40 [&::-webkit-details-marker]:hidden">
            <span className="font-medium text-strong">How it adds up</span>
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              {counted.length} line{counted.length === 1 ? "" : "s"}
              <ChevronDown aria-hidden className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
            </span>
          </summary>
          <div className="border-t border-border px-3 pb-3">
            <table className="w-full text-sm">
              <caption className="sr-only">How the price is made</caption>
              <tbody>
                {counted.map((line) => (
                  <tr key={line.key} className="border-t border-border first:border-t-0">
                    <td className="py-1.5 pr-2 align-top">
                      <span className="text-strong">{line.label}</span>
                      <span className="block text-xs text-muted-foreground">{line.detail}</span>
                    </td>
                    <td className={cn("py-1.5 text-right align-top tabular-nums", line.amountCents < 0 ? "text-success-foreground" : "text-strong")}>{formatCents(line.amountCents)}</td>
                  </tr>
                ))}
                {result.totalCents !== null ? (
                  <tr className="border-t-2 border-border font-semibold">
                    <td className="py-1.5 text-strong">Total</td>
                    <td className="py-1.5 text-right tabular-nums text-strong">{formatCents(result.totalCents)}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            {showOrder ? (
              <div className="mt-2 border-t border-border pt-2">
                <p className="text-xs font-medium text-strong">The order every price is worked out in</p>
                <ol className="mt-1.5 flex flex-wrap gap-1 text-2xs text-muted-foreground">
                  {CALCULATION_ORDER.map((step, i) => (
                    <li key={step} className="inline-flex items-center gap-1 rounded-full bg-muted/50 py-0.5 pl-0.5 pr-2">
                      <span className="grid size-4 place-items-center rounded-full bg-card text-2xs font-semibold text-strong tabular-nums">{i + 1}</span>
                      {step}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
      {notes.length ? (
        <ul className="grid grid-cols-1 gap-1 text-xs text-muted-foreground">
          {notes.map((line) => (
            <li key={line.key}>
              <span className="font-medium text-strong">{line.label}:</span> {line.detail}
            </li>
          ))}
        </ul>
      ) : null}
      <Warnings warnings={result.warnings} />
    </div>
  );
}

export function Warnings({ warnings }: { warnings: { code: string; severity: "critical" | "warning" | "info"; message: string }[] }) {
  if (!warnings.length) return null;
  return (
    <ul className="grid grid-cols-1 gap-1.5">
      {warnings.map((w, i) => (
        <li key={`${w.code}-${i}`} className={cn("rounded-lg border px-2.5 py-1.5 text-xs", w.severity === "critical" ? "border-destructive/30 bg-destructive/[0.06] text-strong" : w.severity === "warning" ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 text-strong" : "border-border bg-muted/40 text-muted-foreground")}>
          <span className="font-medium">{w.severity === "critical" ? "Problem: " : w.severity === "warning" ? "Check: " : "Note: "}</span>
          {w.message}
        </li>
      ))}
    </ul>
  );
}

/** A recurring schedule as it really falls: visits each month for a year, and the labeled annual average. */
export function ScheduleCalendar({ schedule, start }: { schedule: (typeof SCHEDULES)[number]; start: string }) {
  const months = visitsByMonth(scheduleDates(schedule, start, 12));
  const total = months.reduce((sum, m) => sum + m.visits, 0);
  return (
    <div className="grid grid-cols-1 gap-2 text-sm">
      <p className="text-muted-foreground">
        {scheduleLabel(schedule)} from {start}: {total} visits in 12 months, {(total / 12).toFixed(2)} a month on average.
      </p>
      <ul className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
        {months.map((m) => (
          <li key={m.month} className="rounded-lg border border-border px-2 py-1 text-center">
            <span className="block text-2xs text-muted-foreground">{new Date(`${m.month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short" })}</span>
            <span className="font-semibold tabular-nums text-strong">{m.visits}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
