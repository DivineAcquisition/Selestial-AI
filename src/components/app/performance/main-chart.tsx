"use client";

/**
 * The main chart, built for whichever headline is selected. Each measure is drawn the way its definition reads:
 *
 *   completed revenue, visits, average  cumulative (or daily bars) for the period, the comparison dashed
 *   inquiry conversion                  the cohort's cumulative rate: booked so far over inquiries received so far
 *   client retention                    the opening cohort's curve: the share still active on each day
 *   capacity committed                  the next seven days: assigned and open work against available hours
 *
 * The comparison is lined up by day of period (day 1 against day 1), each point still dated with its own day.
 * Where one period is shorter, nothing is drawn past its end.
 */
import { SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { DEFINITION_BY_ID } from "../../../../convex/lib/metrics/contract";
import { dayLabel, hoursOf, usd } from "./format";
import { PanelFrame } from "./panels";
import { TrendChart, type ChartSeries } from "./trend-chart";
import type { CapacityData, RetentionData, RevenueData, SalesData } from "./types";

type Mode = "cumulative" | "daily";
const REVENUE_IDS = new Set(["completed_revenue", "completed_visits", "average_visit_value"]);

function running(values: number[]): number[] {
  let sum = 0;
  return values.map((v) => (sum += v));
}

/** x positions for two day-series lined up by day of period. */
function axis(current: { day: string }[], previous: { day: string }[] | null) {
  const n = Math.max(current.length, previous?.length ?? 0);
  return Array.from({ length: n }, (_, i) => {
    const day = current[i]?.day;
    return day ? { key: day, label: dayLabel(day), short: dayLabel(day, {}) } : { key: `p${i}`, label: `Day ${i + 1} (comparison only)`, short: `Day ${i + 1}` };
  });
}
const pad = <T,>(values: T[], n: number): (T | null)[] => Array.from({ length: n }, (_, i) => (i < values.length ? values[i]! : null));

export function MainChart({
  metricId,
  mode,
  onMode,
  revenue,
  sales,
  retention,
  capacity,
  periodLabel,
  comparisonLabel,
}: {
  metricId: string;
  mode: Mode;
  onMode: (mode: Mode) => void;
  revenue?: RevenueData;
  sales?: SalesData;
  retention?: RetentionData;
  capacity?: CapacityData;
  periodLabel: string;
  comparisonLabel: string | null;
}) {
  const def = DEFINITION_BY_ID[metricId];
  const label = def?.label ?? metricId;
  const against = comparisonLabel ? ` against ${comparisonLabel}` : "";
  const toggle = REVENUE_IDS.has(metricId) ? (
    <SegmentedControl
      label="Chart"
      hideLabel
      density="compact"
      value={mode}
      onChange={onMode}
      options={[
        { id: "cumulative", label: "Cumulative" },
        { id: "daily", label: "Daily" },
      ]}
    />
  ) : null;

  let body: React.ReactNode;
  let clock = `${periodLabel}${against}`;
  let title = label;

  if (REVENUE_IDS.has(metricId)) {
    const series = revenue?.series;
    if (revenue === undefined) body = <Skeleton className="h-62 rounded-xl" />;
    else if (!series) body = <Unavailable metric={revenue.metrics[metricId]?.note ?? "This figure isn't available with the current filters."} />;
    else {
      const cur = series.current;
      const prev = series.previous;
      const x = axis(cur, prev);
      const pick = (rows: typeof cur) => (metricId === "completed_visits" ? rows.map((r) => r.count) : rows.map((r) => r.cents));
      let curValues: (number | null)[];
      let prevValues: (number | null)[] | null;
      if (metricId === "average_visit_value") {
        // Running average: completed value so far over visits so far. Undefined until the first visit.
        const avg = (rows: typeof cur) => {
          const c = running(rows.map((r) => r.cents));
          const k = running(rows.map((r) => r.count));
          return c.map((v, i) => (k[i] ? Math.round(v / k[i]!) : null));
        };
        curValues = pad(avg(cur), x.length);
        prevValues = prev ? pad(avg(prev), x.length) : null;
        title = "Average visit value, running";
      } else {
        curValues = pad(mode === "cumulative" ? running(pick(cur)) : pick(cur), x.length);
        prevValues = prev ? pad(mode === "cumulative" ? running(pick(prev)) : pick(prev), x.length) : null;
        title = `${mode === "cumulative" ? "Cumulative" : "Daily"} ${metricId === "completed_visits" ? "completed visits" : "completed service value"}`;
      }
      const bars = mode === "daily" && metricId !== "average_visit_value";
      const s: ChartSeries[] = [{ id: "current", label: periodLabel, values: curValues, role: "current", mark: bars ? "bar" : "line", dates: cur.map((r) => r.day) }];
      if (prevValues && revenue.previous) s.push({ id: "previous", label: revenue.previous.label, values: prevValues, role: "previous", mark: "line", dates: prev!.map((r) => r.day) });
      const fmt = metricId === "completed_visits" ? (v: number) => v.toLocaleString("en-US") : (v: number) => usd(v, { compact: true });
      const last = curValues.filter((v): v is number => v !== null).at(-1);
      body = <TrendChart title={title} summary={`${title}, ${periodLabel}${last !== undefined ? `: ${fmt(last)} at the end` : ""}${against}.`} x={x} series={s} format={fmt} />;
    }
  } else if (metricId === "inquiry_conversion") {
    if (sales === undefined) body = <Skeleton className="h-62 rounded-xl" />;
    else if (!sales.series) body = <Unavailable metric={sales.metrics.inquiry_conversion?.note ?? "This figure isn't available with the current filters."} />;
    else {
      const cur = sales.series.current;
      const prev = sales.series.previous;
      const x = axis(cur, prev);
      // The server's series is already cumulative: inquiries received up to each day, and how many of them booked.
      const rate = (rows: typeof cur) => rows.map((r) => (r.eligible ? r.booked / r.eligible : null));
      const s: ChartSeries[] = [{ id: "current", label: periodLabel, values: pad(rate(cur), x.length), role: "current", mark: "line", dates: cur.map((r) => r.day) }];
      if (prev && sales.previous) s.push({ id: "previous", label: sales.previous.label, values: pad(rate(prev), x.length), role: "previous", mark: "line", dates: prev.map((r) => r.day) });
      title = "Conversion by day received, cumulative";
      clock = `Inquiries received ${periodLabel}, booked by now${against}`;
      body = <TrendChart title={title} summary={`Share of inquiries received so far that reached a confirmed booking, ${periodLabel}${against}.`} x={x} series={s} format={(v) => `${(v * 100).toFixed(0)}%`} yMax={niceShare(s)} />;
    }
  } else if (metricId === "client_retention" || metricId === "cancellation_churn") {
    if (retention === undefined) body = <Skeleton className="h-62 rounded-xl" />;
    else if (!retention.curve) body = <Unavailable metric={retention.metrics.client_retention?.note ?? "This figure isn't available with the current filters."} />;
    else {
      const cur = retention.curve.current;
      const prev = retention.curve.previous;
      const x = axis(cur, prev);
      const curve = (rows: typeof cur) => rows.map((r) => (r.cohort ? r.retained / r.cohort : null));
      const s: ChartSeries[] = [{ id: "current", label: periodLabel, values: pad(curve(cur), x.length), role: "current", mark: "line", dates: cur.map((r) => r.day) }];
      if (prev && retention.previous) s.push({ id: "previous", label: retention.previous.label, values: pad(curve(prev), x.length), role: "previous", mark: "line", dates: prev.map((r) => r.day) });
      title = "Recurring clients still active, opening cohort";
      clock = `Clients active on the first day, ${periodLabel}${against}`;
      body = <TrendChart title={title} summary={`Share of the recurring clients active on the first day who are still active each day, ${periodLabel}${against}.`} x={x} series={s} format={(v) => `${(v * 100).toFixed(0)}%`} yMax={1} />;
    }
  } else if (metricId === "capacity_committed") {
    clock = capacity ? `${capacity.label} · ${capacity.window.label}` : "Next 7 days";
    if (capacity === undefined) body = <Skeleton className="h-62 rounded-xl" />;
    else if (capacity.metric.state === "not_set_up" || capacity.metric.state === "restricted") body = <Unavailable metric={capacity.metric.note ?? capacity.metric.detail} remedy={capacity.metric.remedy} />;
    else {
      const x = capacity.days.map((d) => ({ key: d.day, label: dayLabel(d.day), short: dayLabel(d.day, { weekday: true }).split(",")[0]! }));
      title = "Committed and open work against available hours";
      body = (
        <TrendChart
          title={title}
          summary={`Next seven days: ${hoursOf(capacity.days.reduce((s, d) => s + d.committedMinutes, 0))} assigned and ${hoursOf(capacity.days.reduce((s, d) => s + d.openMinutes, 0))} still open, against ${hoursOf(capacity.days.reduce((s, d) => s + d.availableMinutes, 0))} available.`}
          x={x}
          series={[
            { id: "assigned", label: "Assigned", values: capacity.days.map((d) => d.committedMinutes), role: "assigned", mark: "stack" },
            { id: "open", label: "Open, not yet assigned", values: capacity.days.map((d) => d.openMinutes), role: "open", mark: "stack" },
          ]}
          limit={{ label: "Available", values: capacity.days.map((d) => d.availableMinutes) }}
          format={(v) => hoursOf(v)}
          // A top in whole hours divisible by four, so every gridline is a whole hour.
          yMax={Math.max(240, Math.ceil(Math.max(...capacity.days.map((d) => Math.max(d.availableMinutes, d.committedMinutes + d.openMinutes))) / 240) * 240)}
        />
      );
    }
  } else {
    title = label;
    body = <Unavailable metric={`${label} has no daily trend here. Open its records for the detail behind the figure.`} />;
  }

  return (
    <PanelFrame id="pf-main-chart" title={title} clock={clock} action={toggle} className="h-full">
      {body}
    </PanelFrame>
  );
}

function niceShare(series: ChartSeries[]): number {
  const max = Math.max(0, ...series.flatMap((s) => s.values.filter((v): v is number => v !== null)));
  // Tops whose quarters are whole percents: 10% steps to 40%, 20% steps to 80%, else 25% steps to 100%.
  return max <= 0.4 ? 0.4 : max <= 0.8 ? 0.8 : 1;
}

function Unavailable({ metric, remedy }: { metric: string; remedy?: { label: string; href: string } | null }) {
  return (
    <div className="grid min-h-48 place-content-center gap-2 rounded-xl border border-dashed border-line px-6 py-8 text-center">
      <p className="max-w-md type-support text-muted-foreground">{metric}</p>
      {remedy ? (
        <a href={remedy.href} className="type-support font-medium text-brand-300 underline-offset-4 hover:underline">
          {remedy.label}
        </a>
      ) : null}
    </div>
  );
}

