/**
 * How a measure is written on screen, in the export and to assistive technology. Values arrive as raw integers
 * (cents, counts, minutes) or as a numerator and denominator (rates), and are rounded here, once, for presentation.
 *
 *   money   $38,640        change +12.0% (relative), with the dollars kept beside it: +$4,140
 *   rate    32.0%          change +4.0 pp, read aloud as "up 4.0 percentage points"
 *   count   184            change +34 (absolute)
 *   none    —              an em dash when there is no denominator or no figure, never 0%
 */
import type { Change, MetricResult, Unit } from "../../../../convex/lib/metrics/result";

export const DASH = "—";

export function usd(cents: number, opts: { compact?: boolean } = {}): string {
  const sign = cents < 0 ? "−" : "";
  const abs = Math.abs(cents) / 100;
  if (opts.compact && abs >= 10_000) {
    const k = abs >= 1_000_000 ? `${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M` : `${(abs / 1000).toFixed(abs >= 100_000 ? 0 : 1)}k`;
    return `${sign}$${k.replace(".0", "")}`;
  }
  const whole = Math.abs(cents) % 100 === 0;
  return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`;
}

export function count(n: number): string {
  return n.toLocaleString("en-US");
}

export function share(numerator: number | null, denominator: number | null, digits = 1): string {
  if (!denominator || numerator === null) return DASH;
  return `${((numerator / denominator) * 100).toFixed(digits)}%`;
}

export function hoursOf(minutes: number): string {
  const h = minutes / 60;
  return `${Number.isInteger(h) ? count(h) : h.toLocaleString("en-US", { maximumFractionDigits: 1 })} h`;
}

/** A value in its unit. */
export function valueText(unit: Unit, value: number | null, numerator?: number | null, denominator?: number | null): string {
  if (unit === "rate") return share(numerator ?? null, denominator ?? null);
  if (value === null) return DASH;
  if (unit === "cents") return usd(value);
  if (unit === "minutes") return hoursOf(value);
  return count(value);
}

export function metricValue(metric: MetricResult): string {
  if (metric.state !== "measured" && metric.state !== "incomplete") return DASH;
  return valueText(metric.unit, metric.value, metric.numerator, metric.denominator);
}

export function previousValue(metric: MetricResult): string | null {
  if (!metric.previous) return null;
  return valueText(metric.unit, metric.previous.value, metric.previous.numerator, metric.previous.denominator);
}

const signed = (n: number, text: string) => (n > 0 ? `+${text}` : n < 0 ? `−${text}` : text);

/** The change as it is printed: +12.0%, +4.0 pp, +34, +$120. Null when there is no change to show. */
export function changeText(unit: Unit, change: Change): string | null {
  if (change.kind === "none") return null;
  const abs = Math.abs(change.value);
  if (change.kind === "pp") return `${signed(change.value, abs.toFixed(1))} pp`;
  if (change.kind === "relative") return `${signed(change.value, abs.toFixed(1))}%`;
  if (unit === "cents") return signed(change.value, usd(abs));
  if (unit === "minutes") return signed(change.value, hoursOf(abs));
  return signed(change.value, count(abs));
}

/** The change as it is read aloud: "up 4.0 percentage points", "down 12.0 percent ($4,140)". */
export function changeWords(unit: Unit, change: Change): string {
  if (change.kind === "none") return change.reason;
  const dir = change.value > 0 ? "up" : change.value < 0 ? "down" : "unchanged,";
  const abs = Math.abs(change.value);
  if (change.kind === "pp") return `${dir} ${abs.toFixed(1)} percentage points`;
  if (change.kind === "relative") return `${dir} ${abs.toFixed(1)} percent (${usd(Math.abs(change.absolute))})`;
  return `${dir} ${unit === "cents" ? usd(abs) : unit === "minutes" ? hoursOf(abs) : count(abs)}`;
}

/** "Sat, Nov 14" from "2026-11-14". */
export function dayLabel(day: string, opts: { weekday?: boolean; year?: boolean } = { weekday: true }): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...(opts.weekday ? { weekday: "short" } : {}), month: "short", day: "numeric", ...(opts.year ? { year: "numeric" } : {}) });
}

/** "8:05 AM ET" on the company's clock. */
export function clockWords(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(at));
}

/** "Dec 18, 8:05 AM EST" on the company's clock. */
export function stampWords(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(at));
}

/** The accessible name of a headline: label, value, change and comparison, in one sentence. */
export function metricSentence(label: string, metric: MetricResult, comparisonLabel: string | null): string {
  if (metric.state === "restricted") return `${label}: restricted. ${metric.note ?? ""}`.trim();
  if (metric.state === "not_set_up") return `${label}: not set up. ${metric.note ?? ""}`.trim();
  if (metric.state === "unsupported_filter") return `${label}: ${metric.detail}. ${metric.note ?? ""}`.trim();
  const value = metricValue(metric);
  const spoken = value === DASH ? "no figure" : value;
  const change = metric.change.kind === "none" ? "" : `, ${changeWords(metric.unit, metric.change)}${comparisonLabel ? ` against ${comparisonLabel}` : ""}`;
  return `${label}: ${spoken}${metric.soFar ? " so far" : ""}${change}. ${metric.detail}.`;
}
