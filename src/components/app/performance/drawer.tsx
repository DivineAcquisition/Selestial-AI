"use client";

/**
 * The evidence behind one measure, beside the page: the records that make the figure (and those left out, with
 * why), sorted newest first and paged, then how the figure is calculated, word for word from its definition.
 * Exporting writes the same records, read again at export time under the person's access. Asking Selestial opens
 * Chat with a question already written for the person to send; nothing is sent and no model runs until they do.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useContext, useEffect, useState } from "react";

import { useCompany } from "@/components/app/company";
import { ChatContextValue } from "@/components/app/chat/chat-context";
import { Download, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetDescription, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { focusRing, trayGroup, trayItem } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { DEFINITION_BY_ID, FILTER_LABELS, type Filter } from "../../../../convex/lib/metrics/contract";
import { COMPARISON_LABELS } from "../../../../convex/lib/metrics/periods";
import type { MetricResult } from "../../../../convex/lib/metrics/result";
import { download, recordsCsv } from "./export";
import { changeWords, count, dayLabel, metricValue, stampWords, usd } from "./format";
import type { Scope } from "./scope";
import type { RevenueData } from "./types";

type RecordMetric = "completed_revenue" | "completed_visits" | "average_visit_value" | "inquiry_conversion" | "client_retention" | "cancellation_churn" | "capacity_committed" | "net_collections" | "cancelled_visits" | "booked_future_value";
type RecordSet = "included" | "excluded" | "all";
export type Segment = { by: "service" | "segment" | "area" | "day" | "source" | "state"; key: string; label: string };

const RECORD_SETS: Record<RecordMetric, [RecordSet, string][]> = {
  completed_revenue: [["included", "Counted"], ["excluded", "Left out"], ["all", "All visits"]],
  average_visit_value: [["included", "Counted"], ["excluded", "Left out"], ["all", "All visits"]],
  completed_visits: [["included", "Completed"], ["excluded", "Held imports"], ["all", "All"]],
  cancelled_visits: [["included", "Cancelled"], ["all", "All"]],
  booked_future_value: [["included", "Counted"], ["excluded", "Left out"], ["all", "All"]],
  inquiry_conversion: [["included", "Booked"], ["all", "All eligible inquiries"], ["excluded", "Excluded"]],
  client_retention: [["included", "Retained"], ["all", "Everyone"], ["excluded", "Not in the opening cohort"]],
  cancellation_churn: [["included", "Ended"], ["all", "Everyone"], ["excluded", "Not in the opening cohort"]],
  capacity_committed: [["all", "Days"]],
  net_collections: [["all", "Payments and refunds"]],
};
const isRecordMetric = (id: string): id is RecordMetric => id in RECORD_SETS;
const PAGE = 50;
const OTHER_RECORDS: Record<string, { label: string; href: string }> = { outstanding_balance: { label: "Open Finance", href: "/app/finance" }, open_recovery_cases: { label: "Open Retention cases", href: "/app/agents/retention" } };

export function EvidenceDrawer({
  metricId,
  metric,
  scope,
  segment,
  periodLabel,
  comparisonLabel,
  timezone,
  asOf,
  revenue,
  onClose,
}: {
  metricId: string | null;
  metric: MetricResult | undefined;
  scope: Scope;
  segment: Segment | null;
  periodLabel: string;
  comparisonLabel: string | null;
  timezone: string;
  asOf: number;
  revenue?: RevenueData;
  onClose: () => void;
}) {
  const open = metricId !== null;
  const def = metricId ? DEFINITION_BY_ID[metricId] : undefined;
  const [tab, setTab] = useState<"records" | "method">("records");
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetPopup side="right" className="max-w-2xl bg-card p-0">
        {metricId && def ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-b border-line px-5 pt-5 pb-3 pr-14">
              <SheetTitle className="font-heading type-section text-strong">{def.label}</SheetTitle>
              <SheetDescription className="mt-0.5 type-support text-muted-foreground">
                {def.clock === "live" ? (metricId === "capacity_committed" ? "Next 7 days" : `As of ${stampWords(asOf, timezone)}`) : periodLabel}
                {segment ? ` · ${segment.label}` : ""}
                {metric && (metric.state === "measured" || metric.state === "incomplete") ? ` · ${metricValue(metric)}${metric.soFar ? " so far" : ""}` : ""}
              </SheetDescription>
              <div role="tablist" aria-label="Evidence" className={cn(trayGroup, "mt-3")}>
                {(
                  [
                    ["records", "Records"],
                    ["method", "How this is calculated"],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cn(trayItem(tab === id, "default"), focusRing)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {tab === "records" ? (
                isRecordMetric(metricId) ? (
                  <Records key={`${metricId}-${segment?.key ?? ""}`} metricId={metricId} scope={scope} segment={segment} asOf={asOf} label={def.label} periodLabel={periodLabel} comparisonLabel={comparisonLabel} timezone={timezone} version={def.version} />
                ) : (
                  <p className="type-support text-muted-foreground">
                    This figure is read as of now and has no period records here.{" "}
                    {OTHER_RECORDS[metricId] ? (
                      <Link className="font-medium text-brand-300 underline-offset-4 hover:underline" href={OTHER_RECORDS[metricId].href}>
                        {OTHER_RECORDS[metricId].label}
                      </Link>
                    ) : null}
                  </p>
                )
              ) : (
                <Method metricId={metricId} metric={metric} revenue={revenue} comparisonLabel={comparisonLabel} />
              )}
            </div>
            <AskSelestial metricId={metricId} metric={metric} periodLabel={periodLabel} comparisonLabel={comparisonLabel} filters={scope.filters} />
          </div>
        ) : null}
      </SheetPopup>
    </Sheet>
  );
}

function Records({ metricId, scope, segment, asOf, label, periodLabel, comparisonLabel, timezone, version }: { metricId: RecordMetric; scope: Scope; segment: Segment | null; asOf: number; label: string; periodLabel: string; comparisonLabel: string | null; timezone: string; version: number }) {
  const { companyId, role } = useCompany();
  const sets = RECORD_SETS[metricId];
  // A link may open the drawer on a particular list ("?records=completed_revenue&set=excluded"); otherwise the first.
  const [set, setSet] = useState<RecordSet>(() => {
    const asked = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("set");
    return sets.find(([id]) => id === asked)?.[0] ?? sets[0]![0];
  });
  const [offset, setOffset] = useState(0);
  const [exporting, setExporting] = useState(false);
  const base = { companyId, asOf, preset: scope.preset, ...(scope.from ? { from: scope.from, to: scope.to } : {}), comparison: scope.comparison, filters: scope.filters, metric: metricId, set, ...(segment ? { segment: { by: segment.by, key: segment.key } } : {}) };
  const page = useQuery(api.performance.records, { ...base, offset, limit: PAGE });
  const all = useQuery(api.performance.records, exporting ? { ...base, offset: 0, limit: 3000 } : "skip");

  useEffect(() => {
    if (!exporting || !all) return;
    const filters = (Object.keys(scope.filters) as Filter[]).map((f) => `${FILTER_LABELS[f]}: ${scope.filters[f]}`).join("; ") || "None";
    const setLabel = sets.find(([id]) => id === set)?.[1] ?? set;
    const csv = recordsCsv(
      [
        ["Measure", `${label} (definition ${metricId} v${version})`],
        ["Records", `${setLabel}${segment ? ` · ${segment.label}` : ""}`],
        ["Period", periodLabel],
        ["Comparison", comparisonLabel ?? COMPARISON_LABELS[scope.comparison]],
        ["Filters", filters],
        ["Time zone", timezone],
        ["Exported", stampWords(Date.now(), timezone)],
        ["Exported by role", role],
        ["Rows", `${count(all.rows.length)} of ${count(all.total)}`],
      ],
      all.rows,
    );
    download(csv, `selestial-${metricId}-${periodLabel.replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase()}.csv`);
    // The rows were read for this one file; the next export reads them again.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setExporting(false);
  }, [exporting, all, label, metricId, version, periodLabel, comparisonLabel, scope, timezone, role, segment, set, sets]);

  if (page === undefined) return <Skeleton className="h-64 rounded-xl" />;
  if (page.state !== "measured") return <p className="rounded-xl bg-surface-secondary p-4 type-support text-fg-secondary">{page.note ?? "These records aren't available."}</p>;
  const counts = page.counts as Record<string, number> | null;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {sets.length > 1 ? (
          <div role="radiogroup" aria-label="Which records" className={trayGroup}>
            {sets.map(([id, words]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={set === id}
                onClick={() => {
                  setSet(id);
                  setOffset(0);
                }}
                className={cn(trayItem(set === id), focusRing)}
              >
                {words}
              </button>
            ))}
          </div>
        ) : (
          <span />
        )}
        <Button variant="outline" size="sm" loading={exporting} onClick={() => setExporting(true)} disabled={page.total === 0}>
          <Download aria-hidden /> Export CSV
        </Button>
      </div>
      {counts ? (
        <p className="type-meta tabular-nums text-muted-foreground">
          {Object.entries(counts)
            .map(([k, v]) => `${count(v)} ${k.replace(/([A-Z])/g, " $1").toLowerCase()}`)
            .join(" · ")}
        </p>
      ) : null}
      {page.rows.length === 0 ? (
        <p className="py-6 text-center type-support text-muted-foreground">No records in this set.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full type-table">
            <caption className="sr-only">{`${label}: records ${offset + 1} to ${offset + page.rows.length} of ${page.total}`}</caption>
            <thead className="bg-surface-secondary text-left type-meta text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Date
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Record
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {page.rows.map((row) => (
                <tr key={row.id} className="border-t border-line-subtle align-top">
                  <td className="px-3 py-2 font-sans whitespace-nowrap tabular-nums text-fg-secondary">
                    <time dateTime={row.date}>{/^\d{4}-\d{2}-\d{2}$/.test(row.date) ? dayLabel(row.date, { weekday: true, year: true }) : row.date}</time>
                  </td>
                  <td className="px-3 py-2">
                    {row.href ? (
                      <Link href={row.href} className="font-medium text-strong underline-offset-4 hover:underline">
                        {row.title}
                      </Link>
                    ) : (
                      <span className="font-medium text-strong">{row.title}</span>
                    )}
                    <span className="block type-meta text-muted-foreground">{row.detail}</span>
                    {row.reason ? <span className="mt-0.5 block type-meta text-status-warning">{row.reason}</span> : null}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">{row.amountCents === null ? "" : usd(row.amountCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page.total > PAGE ? (
        <nav aria-label="Pages" className="flex items-center justify-between gap-2">
          <span className="type-meta tabular-nums text-muted-foreground">
            {count(offset + 1)}–{count(offset + page.rows.length)} of {count(page.total)}
          </span>
          <span className="flex gap-2">
            <Button variant="outline" size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
              Previous
            </Button>
            <Button variant="outline" size="sm" disabled={offset + PAGE >= page.total} onClick={() => setOffset(offset + PAGE)}>
              Next
            </Button>
          </span>
        </nav>
      ) : null}
    </div>
  );
}

function Method({ metricId, metric, revenue, comparisonLabel }: { metricId: string; metric: MetricResult | undefined; revenue?: RevenueData; comparisonLabel: string | null }) {
  const def = DEFINITION_BY_ID[metricId]!;
  const rows: [string, React.ReactNode][] = [
    ["Definition", def.definition],
    ["Version", `${def.id} v${def.version}`],
    ["Sources", def.sources.join("; ")],
    ["Grain", def.grain],
    ["Dated by", def.eventDate],
    ["Calculation", def.aggregation],
    ...(def.cohort ? ([["Cohort", def.cohort]] as [string, string][]) : []),
    ...(def.numerator ? ([["Numerator", def.numerator]] as [string, string][]) : []),
    ...(def.denominator ? ([["Denominator", def.denominator]] as [string, string][]) : []),
    ["Left out", def.exclusions.length ? def.exclusions.join("; ") : "Nothing"],
    ["Comparison", def.comparison],
    ["Freshness", def.freshness],
    ["Filters it can apply", def.filters.length ? def.filters.map((f) => FILTER_LABELS[f]).join(", ") : "None: the company total only"],
    ["Owner", def.owner],
  ];
  const explain = metricId === "completed_revenue" && revenue?.explain && "volumeCents" in revenue.explain ? revenue.explain : null;
  return (
    <div className="grid gap-4">
      {metric && (metric.state === "measured" || metric.state === "incomplete") ? (
        <div className="rounded-xl bg-surface-secondary p-4">
          <p className="type-meta font-semibold text-fg-secondary">This figure</p>
          <p className="mt-1 type-ui text-strong">
            {metric.numerator !== null && metric.denominator !== null && metric.unit === "rate" ? `${count(metric.numerator)} ÷ ${count(metric.denominator)} = ${metricValue(metric)}` : metricValue(metric)}
            {metric.change.kind !== "none" ? `, ${changeWords(metric.unit, metric.change)}${comparisonLabel ? ` against ${comparisonLabel}` : ""}` : ""}
          </p>
          {metric.note ? <p className="mt-1 type-support text-muted-foreground">{metric.note}</p> : null}
        </div>
      ) : null}
      {explain ? (
        <div className="rounded-xl border border-line p-4">
          <p className="type-meta font-semibold text-fg-secondary">What moved it</p>
          <p className="mt-1 type-support text-muted-foreground">
            Revenue = visits × average value. The change splits into the effect of doing more or fewer visits at last period&apos;s average, and the effect of the average changing at this period&apos;s volume.
          </p>
          <dl className="mt-2 grid gap-1 type-support">
            <div className="flex justify-between gap-3">
              <dt>
                Volume: ({count(explain.current.count)} − {count(explain.previous.count)}) × {usd(explain.previous.average)}
              </dt>
              <dd className="tabular-nums font-semibold text-strong">{usd(explain.volumeCents)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt>
                Average value: {count(explain.current.count)} × ({usd(explain.current.average)} − {usd(explain.previous.average)})
              </dt>
              <dd className="tabular-nums font-semibold text-strong">{usd(explain.valueCents)}</dd>
            </div>
            {explain.roundingCents ? (
              <div className="flex justify-between gap-3 text-muted-foreground">
                <dt>Rounding</dt>
                <dd className="tabular-nums">{usd(explain.roundingCents)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-3 border-t border-line-subtle pt-1">
              <dt className="font-medium">Change</dt>
              <dd className="tabular-nums font-semibold text-strong">{usd(explain.totalCents)}</dd>
            </div>
          </dl>
        </div>
      ) : null}
      <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="type-meta font-semibold text-fg-secondary">{k}</dt>
            <dd className="type-support text-strong">{v}</dd>
          </div>
        ))}
      </dl>
      {def.limitations.length ? (
        <div>
          <p className="type-meta font-semibold text-fg-secondary">Limits</p>
          <ul className="mt-1 list-disc pl-5 type-support text-muted-foreground">
            {def.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function AskSelestial({ metricId, metric, periodLabel, comparisonLabel, filters }: { metricId: string; metric: MetricResult | undefined; periodLabel: string; comparisonLabel: string | null; filters: Scope["filters"] }) {
  const chat = useContext(ChatContextValue);
  if (!chat) return null;
  const def = DEFINITION_BY_ID[metricId]!;
  const shown = metric && (metric.state === "measured" || metric.state === "incomplete") ? metricValue(metric) : null;
  const scoped = (Object.keys(filters) as Filter[]).map((f) => `${FILTER_LABELS[f].toLowerCase()} ${filters[f]}`).join(", ");
  const text = `On my Performance dashboard, ${def.label.toLowerCase()} for ${periodLabel}${scoped ? ` (${scoped})` : ""} is ${shown ?? "not available"}${metric && metric.change.kind !== "none" ? `, ${changeWords(metric.unit, metric.change)}${comparisonLabel ? ` against ${comparisonLabel}` : ""}` : ""}. What drove this, and what should I look at first? (Measure ${def.id} v${def.version}.)`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3">
      <p className="type-meta text-muted-foreground">Opens Chat with this question written for you. Nothing is sent until you send it.</p>
      <Button variant="ai" size="sm" onClick={() => chat.ask(text)}>
        <Sparkles aria-hidden /> Ask Selestial
      </Button>
    </div>
  );
}
