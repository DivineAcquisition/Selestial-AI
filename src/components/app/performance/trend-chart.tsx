"use client";

/**
 * The dashboard's one plotting component: a purpose-built SVG, no chart library. It draws
 *
 *   lines   cumulative or rate series, current solid and the comparison dashed, breaking at a missing value
 *   bars    a daily series from zero, with the comparison as a dashed line over it
 *   stack   capacity: assigned work and still-open demand stacked from zero, against each day's available hours
 *
 * One y-axis from zero, a legend for two or more series, a crosshair and a tooltip by pointer, tap or keyboard
 * (arrow keys, Home, End, Escape), the reading announced once politely, and the same figures as a table below.
 * Colours: Selestial Violet for the current period, a neutral grey (dashed) for the comparison and orange for open
 * demand, a pair checked for colour-vision separation in both themes; identity never rests on colour alone.
 */
import { useId, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { cn } from "@/lib/utils";
import { calendarDate } from "@/lib/app/finance";

export type ChartSeries = {
  id: string;
  label: string;
  /** One value per x position. null is a missing period: nothing is drawn through it. */
  values: (number | null)[];
  role: "current" | "previous" | "assigned" | "open";
  mark: "line" | "bar" | "stack";
  /** Under each x, what this series' value is dated (the comparison's own day). */
  dates?: string[];
};

export type ChartProps = {
  title: string;
  /** The chart's reading in one sentence, for assistive technology. */
  summary: string;
  x: { key: string; label: string; short: string }[];
  series: ChartSeries[];
  format: (value: number) => string;
  /** A per-x limit drawn as a tick on each stack (capacity's available hours). */
  limit?: { label: string; values: number[] };
  /** Forces the y-axis top for shares (1 = 100%). */
  yMax?: number;
  height?: number;
  className?: string;
};

const COLORS = "[--pf-current:#6838ef] dark:[--pf-current:#9a7cf8] [--pf-previous:#8b91a0] dark:[--pf-previous:#7d8394] [--pf-open:#c95a14] dark:[--pf-open:#e8762c]";
const fill = { current: "var(--pf-current)", previous: "var(--pf-previous)", assigned: "var(--pf-current)", open: "var(--pf-open)" } as const;

function niceTop(max: number): number {
  if (max <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (step * exp >= max) return step * exp;
  return 10 * exp;
}

/** The plot's width, followed as the page resizes. */
function useWidth(ref: React.RefObject<HTMLDivElement | null>) {
  return useSyncExternalStore(
    (onChange) => {
      const node = ref.current;
      if (!node || typeof ResizeObserver === "undefined") return () => undefined;
      const observer = new ResizeObserver(onChange);
      observer.observe(node);
      return () => observer.disconnect();
    },
    () => ref.current?.clientWidth ?? 640,
    () => 640,
  );
}

export function TrendChart({ title, summary, x, series, format, limit, yMax, height = 248, className }: ChartProps) {
  const box = useRef<HTMLDivElement>(null);
  const width = Math.max(260, useWidth(box));
  const [active, setActive] = useState<number | null>(null);
  const tableId = useId();
  const readingId = useId();
  const washId = `pf-wash-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const hatchId = `pf-hatch-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const narrow = width < 520;
  const pad = { top: 12, right: narrow ? 8 : 16, bottom: 28, left: narrow ? 44 : 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const n = x.length;

  const top = useMemo(() => {
    if (yMax !== undefined) return yMax;
    let max = 0;
    const stacks = series.filter((s) => s.mark === "stack");
    for (let i = 0; i < n; i += 1) {
      const stacked = stacks.reduce((sum, s) => sum + (s.values[i] ?? 0), 0);
      max = Math.max(max, stacked, limit?.values[i] ?? 0, ...series.filter((s) => s.mark !== "stack").map((s) => s.values[i] ?? 0));
    }
    return niceTop(max);
  }, [series, limit, yMax, n]);

  const band = plotW / Math.max(1, n);
  const cx = (i: number) => pad.left + band * i + band / 2;
  const cy = (v: number) => pad.top + plotH - (Math.max(0, v) / top) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * top);
  const every = Math.max(1, Math.ceil(n / (narrow ? 4 : 7)));
  const barW = Math.max(3, Math.min(24, band * 0.62));
  const bars = series.filter((s) => s.mark === "bar");
  const stacks = series.filter((s) => s.mark === "stack");
  const lines = series.filter((s) => s.mark === "line");

  function path(values: (number | null)[]): string {
    let d = "";
    let pen = false;
    values.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${cx(i).toFixed(1)},${cy(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  }

  /** The same line, closed down to zero over each unbroken stretch: missing days stay empty. */
  function area(values: (number | null)[]): string {
    let d = "";
    let from = -1;
    for (let i = 0; i <= values.length; i += 1) {
      const v = values[i] ?? null;
      if (v !== null && from < 0) from = i;
      if (v !== null || from < 0) continue;
      if (i - from > 1) d += `${path(values.map((each, at) => (at >= from && at < i ? each : null)))}V${cy(0).toFixed(1)}H${cx(from).toFixed(1)}Z`;
      from = -1;
    }
    return d;
  }

  function pick(clientX: number) {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || n === 0) return;
    const i = Math.floor((clientX - rect.left - pad.left) / band);
    setActive(Math.min(n - 1, Math.max(0, i)));
  }

  function onKey(event: React.KeyboardEvent) {
    if (n === 0) return;
    const at = active ?? -1;
    const next = event.key === "ArrowRight" ? Math.min(n - 1, at + 1) : event.key === "ArrowLeft" ? Math.max(0, at < 0 ? n - 1 : at - 1) : event.key === "Home" ? 0 : event.key === "End" ? n - 1 : null;
    if (event.key === "Escape") {
      setActive(null);
      return;
    }
    if (next === null) return;
    event.preventDefault();
    setActive(next);
  }

  const reading =
    active === null
      ? ""
      : `${x[active]!.label}: ${series
          .map((s) => `${s.label}${s.dates?.[active] ? ` (${calendarDate(s.dates[active])})` : ""} ${s.values[active] === null || s.values[active] === undefined ? "no data" : format(s.values[active]!)}`)
          .join("; ")}${limit ? `; ${limit.label} ${format(limit.values[active] ?? 0)}` : ""}`;
  const tipLeft = active === null ? 0 : Math.min(Math.max(cx(active) - 90, 4), width - 184);

  return (
    <figure className={cn("min-w-0", COLORS, className)}>
      <figcaption className="sr-only">{title}</figcaption>
      {series.length > 1 || limit ? (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 type-meta text-muted-foreground" aria-label="Legend">
          {series.map((s) => (
            <li key={s.id} className="inline-flex items-center gap-1.5">
              {s.mark === "line" ? (
                <svg width="18" height="8" aria-hidden className="shrink-0">
                  <line x1="1" x2="17" y1="4" y2="4" stroke={fill[s.role]} strokeWidth="2" strokeLinecap="round" strokeDasharray={s.role === "previous" ? "4 3" : undefined} />
                </svg>
              ) : (
                <span aria-hidden className={cn("size-2.5 rounded-[3px]", s.role === "open" && "bg-[repeating-linear-gradient(135deg,var(--pf-open)_0_2px,transparent_2px_4px)]")} style={s.role === "open" ? { boxShadow: "inset 0 0 0 1px var(--pf-open)" } : { background: fill[s.role] }} />
              )}
              {s.label}
            </li>
          ))}
          {limit ? (
            <li className="inline-flex items-center gap-1.5">
              <svg width="18" height="8" aria-hidden className="shrink-0">
                <line x1="1" x2="17" y1="4" y2="4" className="stroke-fg-secondary" strokeWidth="1.5" strokeDasharray="6 4" />
              </svg>
              {limit.label}
            </li>
          ) : null}
        </ul>
      ) : null}
      <div
        ref={box}
        role="img"
        aria-label={`${title}. ${summary}`}
        aria-describedby={readingId}
        tabIndex={0}
        onKeyDown={onKey}
        onPointerMove={(event) => pick(event.clientX)}
        onPointerDown={(event) => pick(event.clientX)}
        onPointerLeave={(event) => (event.pointerType === "mouse" ? setActive(null) : undefined)}
        onBlur={() => setActive(null)}
        className="relative touch-pan-y rounded-lg outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      >
        <svg width={width} height={height} className="block overflow-visible" aria-hidden>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={width - pad.right} y1={cy(t)} y2={cy(t)} className="stroke-line-subtle" strokeWidth="1" />
              <text x={pad.left - 8} y={cy(t)} dy="0.32em" textAnchor="end" className="fill-fg-tertiary text-[11px] tabular-nums">
                {format(t)}
              </text>
            </g>
          ))}
          <line x1={pad.left} x2={width - pad.right} y1={cy(0)} y2={cy(0)} className="stroke-line-strong" strokeWidth="1" />
          {x.map((point, i) =>
            // A label every few days, and the last day's always; one that would crowd the last day is left out.
            (i % every === 0 && (i === n - 1 || n - 1 - i >= Math.ceil(every * 0.75))) || i === n - 1 ? (
              <text key={point.key} x={cx(i)} y={height - 8} textAnchor={i === n - 1 && n > 1 ? "end" : i === 0 ? "start" : "middle"} className="fill-fg-tertiary text-[11px]">
                {point.short}
              </text>
            ) : null,
          )}
          {active !== null ? <rect x={pad.left + band * active} y={pad.top} width={band} height={plotH} className="fill-state-hover" /> : null}

          {bars.map((s, k) =>
            s.values.map((v, i) => {
              if (v === null || v <= 0) return null;
              const w = barW / bars.length;
              const left = cx(i) - barW / 2 + k * w;
              const h = cy(0) - cy(v);
              const r = Math.min(4, w / 2, h);
              return <path key={`${s.id}-${i}`} d={`M${left},${cy(0)}V${cy(v) + r}Q${left},${cy(v)} ${left + r},${cy(v)}H${left + w - r}Q${left + w},${cy(v)} ${left + w},${cy(v) + r}V${cy(0)}Z`} fill={fill[s.role]} opacity={active === null || active === i ? 1 : 0.55} />;
            }),
          )}

          {x.map((point, i) => {
            let base = 0;
            const out: React.ReactNode[] = [];
            stacks.forEach((s, k) => {
              const v = s.values[i] ?? 0;
              if (v <= 0) return;
              const y0 = cy(base);
              const y1 = cy(base + v) + (k > 0 ? 0 : 0);
              const gap = k > 0 ? 2 : 0;
              const isTop = k === stacks.length - 1 || stacks.slice(k + 1).every((later) => (later.values[i] ?? 0) <= 0);
              const left = cx(i) - barW / 2;
              const h = Math.max(0, y0 - y1 - gap);
              const r = isTop ? Math.min(4, barW / 2, h) : 0;
              const yTop = y0 - gap - h;
              out.push(
                <path
                  key={`${point.key}-${s.id}`}
                  d={`M${left},${y0 - gap}V${yTop + r}Q${left},${yTop} ${left + r},${yTop}H${left + barW - r}Q${left + barW},${yTop} ${left + barW},${yTop + r}V${y0 - gap}Z`}
                  fill={s.role === "open" ? `url(#${hatchId})` : fill[s.role]}
                  stroke={s.role === "open" ? fill.open : undefined}
                  strokeWidth={s.role === "open" ? 1 : undefined}
                  opacity={active === null || active === i ? 1 : 0.6}
                />,
              );
              base += v;
            });
            if (limit) {
              const y = cy(limit.values[i] ?? 0);
              out.push(<line key={`${point.key}-limit`} x1={cx(i) - barW / 2 - 4} x2={cx(i) + barW / 2 + 4} y1={y} y2={y} className="stroke-fg-secondary" strokeWidth="1.5" strokeDasharray="6 4" />);
            }
            return <g key={point.key}>{out}</g>;
          })}
          <defs>
            <pattern id={hatchId} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="4" height="4" fill="var(--pf-open)" opacity="0.18" />
              <line x1="0" y1="0" x2="0" y2="4" stroke="var(--pf-open)" strokeWidth="2" />
            </pattern>
            <linearGradient id={washId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--pf-current)" stopOpacity="0.16" />
              <stop offset="1" stopColor="var(--pf-current)" stopOpacity="0" />
            </linearGradient>
          </defs>

          {lines.filter((s) => s.role === "current").map((s) => (
            <path key={`${s.id}-wash`} d={area(s.values)} fill={`url(#${washId})`} />
          ))}

          {lines.map((s) => (
            <path key={s.id} d={path(s.values)} fill="none" stroke={fill[s.role]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.role === "previous" ? "5 4" : undefined} />
          ))}
          {lines.map((s) => {
            const last = s.values.reduce<number>((found, v, i) => (v !== null ? i : found), -1);
            const at = active ?? last;
            const v = at >= 0 ? s.values[at] : null;
            if (v === null || v === undefined) return null;
            return <circle key={`${s.id}-dot`} cx={cx(at)} cy={cy(v)} r="4.5" fill={fill[s.role]} className="stroke-card" strokeWidth="2" />;
          })}
        </svg>
        {active !== null ? (
          <div data-tooltip className="pointer-events-none absolute top-1 z-raised w-[11.5rem] rounded-lg border border-(--raised-border) bg-popover px-3 py-2 shadow-(--elevation-lg)" style={{ left: tipLeft }}>
            <p className="type-meta font-semibold text-strong">{x[active]!.label}</p>
            <dl className="mt-1 grid gap-0.5">
              {series.map((s) => (
                <div key={s.id} className="flex items-baseline justify-between gap-2 type-meta">
                  <dt className="truncate text-muted-foreground">
                    {s.label}
                    {s.dates?.[active] ? <span className="block text-[11px]">{calendarDate(s.dates[active])}</span> : null}
                  </dt>
                  <dd className="shrink-0 font-semibold tabular-nums text-strong">{s.values[active] === null || s.values[active] === undefined ? "No data" : format(s.values[active]!)}</dd>
                </div>
              ))}
              {limit ? (
                <div className="flex items-baseline justify-between gap-2 type-meta">
                  <dt className="text-muted-foreground">{limit.label}</dt>
                  <dd className="font-semibold tabular-nums text-strong">{format(limit.values[active] ?? 0)}</dd>
                </div>
              ) : null}
            </dl>
          </div>
        ) : null}
      </div>
      <p id={readingId} className="sr-only" aria-live="polite">
        {reading}
      </p>
      <details className="group mt-2">
        <summary className="inline-flex min-h-8 cursor-pointer items-center rounded-md type-meta font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500" aria-controls={tableId}>
          <span className="group-open:hidden">Show the figures as a table</span>
          <span className="hidden group-open:inline">Hide the table</span>
        </summary>
        <div className="mt-2 max-h-72 overflow-auto rounded-lg border border-border">
          <table id={tableId} className="w-full type-table">
            <caption className="sr-only">{title}</caption>
            <thead className="sticky top-0 bg-surface-secondary text-left type-meta text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Day
                </th>
                {series.map((s) => (
                  <th key={s.id} scope="col" className="px-3 py-2 text-right font-medium">
                    {s.label}
                  </th>
                ))}
                {limit ? (
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {limit.label}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {x.map((point, i) => (
                <tr key={point.key} className="border-t border-line-subtle">
                  <th scope="row" className="px-3 py-1.5 text-left font-normal text-strong">
                    {point.label}
                  </th>
                  {series.map((s) => (
                    <td key={s.id} className="px-3 py-1.5 text-right tabular-nums">
                      {s.values[i] === null || s.values[i] === undefined ? "—" : format(s.values[i]!)}
                      {s.dates?.[i] ? <span className="block type-meta text-muted-foreground">{calendarDate(s.dates[i])}</span> : null}
                    </td>
                  ))}
                  {limit ? <td className="px-3 py-1.5 text-right tabular-nums">{format(limit.values[i] ?? 0)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
