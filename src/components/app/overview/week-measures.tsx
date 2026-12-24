import { ArrowDownRight, ArrowUpRight, Minus } from "@/components/icons";
import { money } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import type { Measure } from "../../../../convex/overview";

const DASH = "—";
const pct = (numerator: number | null | undefined, denominator: number | null | undefined) => (denominator ? `${((numerator ?? 0) / denominator * 100).toFixed(1)}%` : DASH);
const show = (measure: Measure, value: number) => (measure.kind === "cents" ? money(value) : String(value));
/** The figure as written: a rate from its counts (a dash with nothing to divide by), money and counts as they are. */
const current = (measure: Measure) => (measure.kind === "rate" ? pct(measure.numerator, measure.denominator) : measure.value === null ? DASH : show(measure, measure.value));
const before = (measure: Measure) => (measure.kind === "rate" ? (measure.previousDenominator ? pct(measure.previousNumerator, measure.previousDenominator) : null) : measure.previous === null ? null : show(measure, measure.previous));
const STATE_WORDS = { not_set_up: "Not set up yet", restricted: "Not part of your access" } as const;

/** One measure: its number, what it is compared with, and what it leaves out. Missing data says so. */
function MeasureCard({ measure }: { measure: Measure }) {
  const now = measure.kind === "rate" ? (measure.denominator ? measure.numerator! / measure.denominator : null) : measure.value;
  const then = measure.kind === "rate" ? (measure.previousDenominator ? measure.previousNumerator! / measure.previousDenominator : null) : measure.previous;
  const compared = measure.state === "measured" && now !== null && then !== null;
  const change = compared ? now - then : null;
  const Arrow = change === null || change === 0 ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
  const blocked = measure.state === "not_set_up" || measure.state === "restricted";
  const earlier = before(measure);
  return (
    <div className={cn("rounded-2xl border bg-card p-4", blocked ? "border-dashed border-border" : "border-border")}>
      <p className="text-xs font-medium text-muted-foreground">{measure.label}</p>
      {blocked ? (
        <p className="mt-2 text-sm font-medium text-muted-foreground">{STATE_WORDS[measure.state as keyof typeof STATE_WORDS]}</p>
      ) : (
        <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2">
          <span className="font-heading text-2xl tracking-tight tabular-nums text-strong">{current(measure)}</span>
          {compared && earlier !== null ? (
            <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground">
              <Arrow className="size-3" aria-hidden />
              {earlier} the week before
            </span>
          ) : measure.state === "incomplete" ? (
            <span className="text-xs font-medium text-warning-foreground">Incomplete</span>
          ) : null}
        </p>
      )}
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{measure.limitation ?? measure.why}</p>
    </div>
  );
}

export function WeekMeasures({ measures, compact }: { measures: Measure[]; compact?: boolean }) {
  const shown = compact ? measures.filter((measure) => measure.state === "measured") : measures;
  return (
    <div className={cn("grid gap-3 sm:grid-cols-2", compact ? "lg:grid-cols-3" : "lg:grid-cols-3 xl:grid-cols-4")}>
      {shown.map((measure) => (
        <MeasureCard key={measure.key} measure={measure} />
      ))}
    </div>
  );
}
