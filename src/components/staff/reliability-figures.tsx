"use client";

/**
 * Staff › Operations › Overview, top: the platform's condition in figures (convex/reliabilityOverview.ts, section 28).
 * Each figure is counted from records, opens where to look next, and says "Not measured here" or "Collecting" rather
 * than show a figure the backend has no record for. The error trend is one series (failures per hour), each hour's
 * breakdown in its tooltip and in the table beneath.
 */
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import { StatTile, type Tone } from "./ui";

type Data = FunctionReturnType<typeof api.reliabilityOverview.overview>;
type Metric = Data["metrics"][number];
type Bucket = Data["trend"][number];

const TONE: Record<"good" | "warning" | "bad" | "neutral", Tone> = { good: "success", warning: "warning", bad: "danger", neutral: "neutral" };
const SEVERITY: { key: keyof Data["bySeverity"]; label: string; variant: "error" | "warning" | "info" | "outline" }[] = [
  { key: "critical", label: "Critical", variant: "error" },
  { key: "high", label: "High", variant: "warning" },
  { key: "medium", label: "Medium", variant: "info" },
  { key: "low", label: "Low", variant: "outline" },
];

function hour(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "numeric" });
}

function MetricTile({ metric }: { metric: Metric }) {
  if (metric.status !== "measured") {
    const words = metric.status === "unavailable" ? "Not measured here" : "Collecting";
    return <StatTile label={metric.label} value={words} hint={metric.detail} href={metric.href ?? undefined} tone="neutral" />;
  }
  const value = metric.unit === "percent" ? `${metric.value}%` : metric.value;
  return <StatTile label={metric.label} value={value} hint={metric.capped ? `${metric.detail} (most recent records only)` : metric.detail} href={metric.href} tone={TONE[metric.tone]} />;
}

/** Failures per hour over the last day: thin bars anchored to the baseline, a tooltip per hour, a table view. */
function ErrorTrend({ trend, capped }: { trend: Bucket[]; capped: boolean }) {
  const [table, setTable] = useState(false);
  const totals = trend.map((row) => row.screens + row.callbacks + row.sends);
  const max = Math.max(1, ...totals);
  const sum = totals.reduce((a, b) => a + b, 0);
  return (
    <Panel
      title="Failures per hour, last 24 h"
      action={
        <button type="button" className="text-sm text-brand-600 hover:underline" onClick={() => setTable((on) => !on)} aria-pressed={table}>
          {table ? "Show chart" : "Show table"}
        </button>
      }
    >
      <div className="grid gap-3 px-4 py-3 sm:px-5">
        <p className="text-sm text-muted-foreground">
          {sum === 0 ? "No failure recorded in the last day." : `${sum} in all: failed sends, provider callbacks that threw, and failures screens reported.`}
          {capped ? " Busy hours show their most recent records only." : null}
        </p>
        {table ? (
          <table className="w-full text-sm tabular-nums">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 font-medium">Hour</th>
                <th className="py-1 font-medium">Sends</th>
                <th className="py-1 font-medium">Callbacks</th>
                <th className="py-1 font-medium">Screens</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {trend.map((row) => (
                <tr key={row.at}>
                  <td className="py-1">{hour(row.at)}</td>
                  <td className="py-1">{row.sends}</td>
                  <td className="py-1">{row.callbacks}</td>
                  <td className="py-1">{row.screens}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="grid gap-1">
            <div role="img" aria-label={`Failures per hour over the last 24 hours, ${sum} in all. Use Show table for each hour.`} className="flex h-28 items-end gap-0.5 border-b border-border">
              {trend.map((row, i) => (
                <div key={row.at} className="group relative flex h-full flex-1 items-end justify-center">
                  <div className={cn("w-full max-w-3 rounded-t-[4px]", totals[i] ? "bg-brand-500" : "bg-transparent")} style={{ height: `${(totals[i] / max) * 100}%` }} />
                  <div role="tooltip" className="pointer-events-none absolute bottom-full z-10 mb-1 hidden w-max rounded-lg border border-border bg-popover px-2 py-1 text-xs text-foreground shadow-sm group-hover:block">
                    <span className="font-medium">{hour(row.at)}</span>: {totals[i]} · sends {row.sends} · callbacks {row.callbacks} · screens {row.screens}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
              <span>{hour(trend[0].at)}</span>
              <span>Peak {max === 1 && sum === 0 ? 0 : max} an hour</span>
              <span>{hour(trend[trend.length - 1].at)}</span>
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}

export function ReliabilityFigures() {
  const data = useQuery(api.reliabilityOverview.overview, {});
  if (data === undefined) return <Skeleton className="h-64" />;
  const deployment = data.deployment;
  return (
    <section aria-label="Platform condition" className="grid gap-5 [&>*]:min-w-0">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {data.metrics.map((metric) => (
          <MetricTile key={metric.key} metric={metric} />
        ))}
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] [&>*]:min-w-0">
        <ErrorTrend trend={data.trend} capped={data.trendCapped} />
        <div className="grid gap-5 [&>*]:min-w-0">
          <Panel flush title="Open incidents by severity">
            <ul className="flex flex-wrap gap-2 px-4 py-3 sm:px-5">
              {SEVERITY.map((row) => (
                <li key={row.key}>
                  <Link href="/staff/operations/attention" className="inline-flex items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-sm hover:border-brand-500/45">
                    <Badge variant={row.variant} size="sm">{row.label}</Badge>
                    <span className="tabular-nums text-strong">{data.bySeverity[row.key]}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Providers" action={<Link className="text-sm text-brand-600 hover:underline" href="/staff/operations/connections">Connections</Link>} flush>
            {data.providers.length ? (
              <ul className="divide-y divide-border">
                {data.providers.map((row) => (
                  <li key={row.provider} className="flex items-center justify-between gap-3 px-4 py-2 text-sm sm:px-5">
                    <span className="truncate text-strong">{row.provider}</span>
                    <Badge variant={row.paused || (row.outcome !== null && row.outcome !== "ok") ? "error" : row.outcome === "ok" ? "success" : "outline"} size="sm">
                      {row.paused ? "Sends paused" : row.outcome === "ok" ? "Answering" : row.outcome === "refused" ? "Key refused" : row.outcome === "unreachable" ? "Not answering" : "Not checked"}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-3 text-sm text-muted-foreground sm:px-5">No provider check has run in the last day.</p>
            )}
          </Panel>
          <Panel flush title="Deployment">
            <dl className="grid gap-2 px-4 py-3 text-sm sm:px-5">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Backend</dt>
                <dd className="text-strong">{deployment.environment}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Release</dt>
                <dd className="truncate text-strong">{deployment.release ?? "Not set (SELESTIAL_RELEASE)"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Self-check (/health)</dt>
                <dd>
                  <Badge variant={deployment.selfCheck.ok ? "success" : "error"} size="sm">
                    {deployment.selfCheck.ok ? "Passing" : `Failing: ${deployment.selfCheck.reasons.join(", ")}`}
                  </Badge>
                </dd>
              </div>
            </dl>
          </Panel>
        </div>
      </div>
    </section>
  );
}
