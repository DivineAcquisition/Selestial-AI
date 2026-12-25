"use client";

/**
 * The panels around the main chart: what needs attention now (at most three exceptions, each from a rule over
 * records, with one link), a ranked breakdown of the selected measure, and the team's next seven days. Each says
 * which clock it is on: the period's, or "as of" now.
 */
import Link from "next/link";

import { AgentAvatar } from "@/components/app/agent";
import { ArrowRight, CheckCircle2 } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { weekOf } from "./parts";
import { count, dayLabel, hoursOf, share, stampWords, usd } from "./format";
import type { AttentionData, CapacityData } from "./types";

export function PanelFrame({ title, clock, action, children, className, id }: { title: string; clock?: string; action?: React.ReactNode; children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section aria-labelledby={id} className={cn("flex min-w-0 flex-col rounded-2xl border border-line bg-card shadow-(--elevation-xs)", className)}>
      <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-4 pt-4 sm:px-5">
        <div className="min-w-0">
          <h2 id={id} className="font-heading type-card text-strong">
            {title}
          </h2>
          {clock ? <p className="type-meta text-muted-foreground">{clock}</p> : null}
        </div>
        {action}
      </header>
      <div className="min-w-0 flex-1 px-4 pt-3 pb-4 sm:px-5">{children}</div>
    </section>
  );
}

export function RecordsButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex min-h-8 items-center gap-1 rounded-md type-support font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
      {label}
      <ArrowRight aria-hidden className="size-3.5" />
    </button>
  );
}

const AGENT_LABEL = { dispatch: "Dispatch", sales: "Sales", retention: "Retention", quality: "Quality" } as const;

export function NeedsAttention({ data, timezone }: { data: AttentionData | undefined; timezone: string }) {
  return (
    <PanelFrame id="pf-attention" title="Needs attention" clock={data ? `As of ${stampWords(data.checkedAt, data.timezone ?? timezone)}` : "As of now"}>
      {data === undefined ? (
        <div className="grid gap-3">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-16 rounded-xl" />
        </div>
      ) : data.items.length === 0 ? (
        <div className="grid justify-items-start gap-2 py-2">
          <CheckCircle2 aria-hidden className="size-5 text-fg-tertiary" />
          <p className="type-ui font-medium text-strong">No exceptions in the available data</p>
          <p className="type-support text-muted-foreground">Checked {stampWords(data.checkedAt, data.timezone ?? timezone)} against Dispatch, Sales, Retention and Quality records.{data.feeds.length ? ` ${data.feeds.join(" ")}` : ""}</p>
        </div>
      ) : (
        <ol className="grid gap-2.5">
          {data.items.map((item) => (
            <li key={item.key} className="rounded-xl border border-line-subtle bg-surface-canvas/60 p-3 dark:bg-white/[0.02]">
              <div className="flex items-start gap-2.5">
                <AgentAvatar agent={item.agent} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="type-meta font-semibold text-fg-secondary">
                    {AGENT_LABEL[item.agent]} · <span className="font-normal">{item.window}</span>
                  </p>
                  <p className="mt-0.5 type-support text-strong">{item.observation}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="type-meta tabular-nums text-muted-foreground">
                      {count(item.count)} {item.count === 1 ? "record" : "records"}
                      {item.amountCents ? ` · ${usd(item.amountCents)}` : ""}
                    </span>
                    <Link href={item.href} className="inline-flex min-h-8 items-center gap-1 type-support font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                      {item.linkLabel}
                      <ArrowRight aria-hidden className="size-3.5" />
                    </Link>
                  </p>
                  <p className="sr-only">Rule: {item.rule}</p>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
      {data && data.more > 0 ? <p className="mt-2 type-meta text-muted-foreground">{data.more} more exception{data.more === 1 ? "" : "s"} below these three.</p> : null}
    </PanelFrame>
  );
}

export type Ranked = { key: string; label: string; value: number; count?: number; text: string; muted?: boolean };

/** Ranked bars from zero, largest first, the unclassified bucket last. Each row opens its records. */
export function RankedBars({ rows, total, caption, onOpen, empty }: { rows: Ranked[]; total?: string; caption: string; onOpen?: (row: Ranked) => void; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="py-3 type-support text-muted-foreground">{empty}</p>;
  return (
    <table className="w-full type-table">
      <caption className="sr-only">{caption}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">Group</th>
          <th scope="col">Value</th>
          <th scope="col">Records</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} className="align-top">
            <th scope="row" className="w-full pt-2 pb-1 text-left font-normal">
              <span className="flex items-baseline justify-between gap-3">
                <span className={cn("truncate type-support", row.muted ? "text-muted-foreground" : "text-strong")}>{row.label}</span>
                <span className="shrink-0 type-support font-semibold tabular-nums text-strong">{row.text}</span>
              </span>
              <span aria-hidden className="mt-1.5 block h-2 rounded-full bg-surface-secondary">
                <span className={cn("block h-2 rounded-full", row.muted ? "bg-fg-tertiary/50" : "bg-brand-500")} style={{ width: `${Math.max(1.5, (row.value / max) * 100)}%` }} />
              </span>
            </th>
            <td className="pt-2 pl-3 text-right align-top">
              {onOpen && row.count !== undefined ? (
                <button type="button" onClick={() => onOpen(row)} className="min-h-8 rounded-md px-1 type-meta tabular-nums whitespace-nowrap text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500" aria-label={`View ${row.count} records for ${row.label}`}>
                  {count(row.count)}
                </button>
              ) : row.count !== undefined ? (
                <span className="type-meta tabular-nums text-muted-foreground">{count(row.count)}</span>
              ) : null}
            </td>
          </tr>
        ))}
      </tbody>
      {total ? (
        <tfoot>
          <tr>
            <td colSpan={3} className="border-t border-line-subtle pt-2 type-meta text-muted-foreground">
              {total}
            </td>
          </tr>
        </tfoot>
      ) : null}
    </table>
  );
}

/**
 * The week as one gauge: assigned and still-open work against the hours available, with the point where hours run out
 * marked when the work goes past it.
 */
function WeekGauge({ days }: { days: CapacityData["days"] }) {
  const week = weekOf(days);
  const top = Math.max(week.available, week.required, 1);
  const at = (minutes: number) => `${(minutes / top) * 100}%`;
  return (
    <div className="mb-4 border-b border-line-subtle pb-4" data-week-gauge>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="type-support text-muted-foreground">
          <span className="font-heading text-xl font-semibold tabular-nums text-strong">{hoursOf(week.required)}</span> of work, {hoursOf(week.available)} available
        </span>
        <span className={cn("type-support font-semibold tabular-nums", week.days ? "text-status-warning" : "text-strong")}>{week.words}</span>
      </p>
      <span aria-hidden className="relative mt-2 block h-3.5 overflow-hidden rounded-full bg-surface-secondary forced-colors:border">
        <span className="absolute inset-y-0 left-0 rounded-l-full bg-[#6838ef] dark:bg-[#9a7cf8]" style={{ width: at(week.assigned) }} />
        <span className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,#c95a14_0_2px,transparent_2px_4px)] dark:bg-[repeating-linear-gradient(135deg,#e8762c_0_2px,transparent_2px_4px)]" style={{ left: `calc(${at(week.assigned)} + 2px)`, width: `max(0px, calc(${at(week.open)} - 2px))` }} />
        {week.available > 0 && week.available < top ? <span className="absolute inset-y-0 w-0.5 bg-strong" style={{ left: at(week.available) }} /> : null}
      </span>
      <p className="mt-1.5 type-meta tabular-nums text-muted-foreground">
        {hoursOf(week.assigned)} assigned · {hoursOf(week.open)} not yet assigned
      </p>
    </div>
  );
}

/** The team's next seven days: each day's assigned and still-open hours against the hours available. */
export function CapacityWeek({ data, onRecords }: { data: CapacityData | undefined; onRecords: () => void }) {
  return (
    <PanelFrame id="pf-capacity" title="Team capacity" clock={data ? `Next 7 days · ${data.window.label}` : "Next 7 days"} action={data && data.metric.state === "measured" ? <RecordsButton label="View days" onClick={onRecords} /> : null}>
      {data === undefined ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : data.metric.state === "not_set_up" ? (
        <div className="grid justify-items-start gap-1.5 py-2">
          <p className="type-ui font-medium text-strong">{data.metric.detail}</p>
          <p className="type-support text-muted-foreground">{data.metric.note}</p>
          {data.metric.remedy ? (
            <Link href={data.metric.remedy.href} className="inline-flex min-h-8 items-center gap-1 type-support font-medium text-brand-300 underline-offset-4 hover:underline">
              {data.metric.remedy.label} <ArrowRight aria-hidden className="size-3.5" />
            </Link>
          ) : null}
        </div>
      ) : (
        <>
          <WeekGauge days={data.days} />
          <ul className="grid gap-2" aria-label="Capacity by day">
            {data.days.map((d) => {
              const top = Math.max(d.availableMinutes, d.committedMinutes + d.openMinutes, 1);
              const short = d.balanceMinutes < 0;
              return (
                <li key={d.day} className="grid grid-cols-[4.75rem_minmax(0,1fr)] items-center gap-3">
                  <span className="type-meta text-fg-secondary">{dayLabel(d.day)}</span>
                  <span className="min-w-0">
                    <span aria-hidden className="relative block h-2.5 overflow-hidden rounded-full bg-surface-secondary">
                      <span className="absolute inset-y-0 left-0 rounded-l-full bg-brand-500" style={{ width: `${(d.committedMinutes / top) * 100}%` }} />
                      <span className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,#c95a14_0_2px,transparent_2px_4px)] dark:bg-[repeating-linear-gradient(135deg,#e8762c_0_2px,transparent_2px_4px)]" style={{ left: `calc(${(d.committedMinutes / top) * 100}% + 2px)`, width: `max(0px, calc(${(d.openMinutes / top) * 100}% - 2px))` }} />
                      {d.availableMinutes > 0 && d.availableMinutes < top ? <span className="absolute inset-y-0 w-0.5 bg-fg-secondary" style={{ left: `${(d.availableMinutes / top) * 100}%` }} /> : null}
                    </span>
                    <span className="mt-1 flex flex-wrap justify-between gap-x-2 type-meta tabular-nums text-muted-foreground">
                      <span>
                        {hoursOf(d.committedMinutes)} assigned · {hoursOf(d.openMinutes)} open of {hoursOf(d.availableMinutes)}
                      </span>
                      {short ? <span className="font-semibold text-status-warning">Short {hoursOf(-d.balanceMinutes)}</span> : <span>{d.availableMinutes > 0 ? `${share(d.committedMinutes, d.availableMinutes, 0)} committed` : "No hours on file"}</span>}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
          {data.areas.length ? (
            <p className="mt-3 type-meta text-muted-foreground">
              Short in {data.areas.map((a) => `${a.area} (${hoursOf(a.shortMinutes)})`).join(", ")}
              {data.areasCut ? "; more areas than could be checked" : ""}.
            </p>
          ) : null}
        </>
      )}
    </PanelFrame>
  );
}
