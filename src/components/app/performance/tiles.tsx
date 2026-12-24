"use client";

/**
 * The headline measures: one contiguous surface, divided, each tile a single control that selects its trend for the
 * main chart. A tile says its value, how it moved against the named comparison (percentage points for rates,
 * relative percent for money, an absolute difference for counts), and one line of what the figure is made of. A
 * restricted, unset, unsupported or incomplete figure says so in words; capacity is a band, never simply green.
 */
import Link from "next/link";

import { ArrowDownRight, ArrowUpRight, CalendarCheckIcon, CircleDollarSign, Lock, Minus, Target, TrendingUp, Users, type LucideIcon } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { DEFINITION_BY_ID } from "../../../../convex/lib/metrics/contract";
import type { MetricResult } from "../../../../convex/lib/metrics/result";
import { changeText, changeWords, DASH, metricSentence, metricValue, previousValue } from "./format";
import type { Sections } from "./types";

export const METRIC_ICONS: Record<string, LucideIcon> = {
  completed_revenue: CircleDollarSign,
  completed_visits: CalendarCheckIcon,
  average_visit_value: CircleDollarSign,
  booked_future_value: CalendarCheckIcon,
  cancelled_visits: CalendarCheckIcon,
  net_collections: CircleDollarSign,
  outstanding_balance: CircleDollarSign,
  inquiry_conversion: TrendingUp,
  client_retention: Users,
  cancellation_churn: Users,
  open_recovery_cases: Users,
  capacity_committed: Target,
};

/** A measure's latest answer, from whichever section serves it. undefined while that section loads. */
export function metricOf(sections: Sections, id: string): MetricResult | undefined {
  const all: Record<string, MetricResult> = {
    ...(sections.revenue?.metrics ?? {}),
    ...(sections.cash?.metrics ?? {}),
    ...(sections.sales?.metrics ?? {}),
    ...(sections.retention?.metrics ?? {}),
    ...(sections.capacity ? { capacity_committed: sections.capacity.metric } : {}),
  } as Record<string, MetricResult>;
  return all[id];
}

export function ChangeChip({ metric, against }: { metric: MetricResult; against?: string | null }) {
  const text = changeText(metric.unit, metric.change);
  if (!text || metric.change.kind === "none") return null;
  const tone = metric.change.tone;
  const Arrow = metric.change.value > 0 ? ArrowUpRight : metric.change.value < 0 ? ArrowDownRight : Minus;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <span
        className={cn(
          "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 type-meta font-semibold tabular-nums",
          tone === "good" ? "bg-status-success-soft text-status-success" : tone === "bad" ? "bg-status-danger-soft text-status-danger" : "bg-surface-secondary text-fg-secondary",
        )}
      >
        <Arrow aria-hidden className="size-3.5" />
        <span aria-hidden>{text}</span>
        <span className="sr-only">{changeWords(metric.unit, metric.change)}</span>
      </span>
      {metric.change.kind === "relative" ? <span className="type-meta tabular-nums text-muted-foreground">{changeText("cents", { ...metric.change, kind: "absolute", value: metric.change.absolute })}</span> : null}
      {against ? <span className="type-meta text-muted-foreground">vs {against}</span> : null}
    </span>
  );
}

/** Under the change: why there is none (a live forecast says what it is made of instead), or the earlier value for a screen reader. */
function StateLine({ metric, live }: { metric: MetricResult; live: boolean }) {
  if (metric.state === "measured" || metric.state === "incomplete") {
    const prev = previousValue(metric);
    if (metric.change.kind === "none") return <span className="block type-meta text-muted-foreground">{live && metric.note ? metric.note : metric.change.reason}</span>;
    return prev !== null && prev !== DASH ? <span className="sr-only">Previously {prev}.</span> : null;
  }
  return null;
}

export type TileGoal = { words: string; status: "on" | "off" | "neutral" } | null;

export function HeadlineTile({ id, metric, selected, onSelect, against, goal, compact = false }: { id: string; metric: MetricResult | undefined; selected?: boolean; onSelect?: () => void; against?: string | null; goal?: TileGoal; compact?: boolean }) {
  const def = DEFINITION_BY_ID[id];
  const label = def?.label ?? id;
  const Icon = METRIC_ICONS[id] ?? TrendingUp;
  if (!metric) {
    return (
      <div className="grid gap-3 border-r border-b border-line bg-card p-4 sm:p-5" aria-busy="true" aria-label={`${label}: loading`}>
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-9 w-28" />
        <Skeleton className="h-4 w-40" />
      </div>
    );
  }
  const live = def?.clock === "live";
  const blocked = metric.state === "restricted" || metric.state === "not_set_up" || metric.state === "unsupported_filter" || metric.state === "failed";
  const value = metricValue(metric);
  const body = (
    <>
      <span className="flex items-center gap-2">
        <span aria-hidden className={cn("grid size-7 shrink-0 place-items-center rounded-lg", selected ? "bg-brand-soft text-brand-pressed dark:text-brand-200" : "bg-surface-secondary text-fg-secondary")}>
          {metric.state === "restricted" ? <Lock className="size-4" /> : <Icon className="size-4" />}
        </span>
        <span className="min-w-0 type-ui font-medium text-strong">{label}</span>
        {live ? <span className="ml-auto shrink-0 rounded-md bg-surface-secondary px-1.5 py-0.5 type-meta text-fg-secondary">{id === "capacity_committed" ? "Next 7 days" : "As of now"}</span> : null}
      </span>
      {blocked ? (
        <span className="mt-1 block">
          <span className={cn("block font-heading font-semibold tracking-tight text-fg-tertiary", compact ? "text-2xl" : "text-[1.75rem] leading-9")}>{metric.state === "restricted" ? "Restricted" : metric.state === "not_set_up" ? "Not set up" : metric.state === "unsupported_filter" ? "Not split" : "Unavailable"}</span>
          <span className="mt-1 block type-support text-muted-foreground">{metric.note ?? metric.detail}</span>
        </span>
      ) : (
        <span className="mt-1 block">
          <span className={cn("block font-heading font-semibold tabular-nums tracking-tight text-strong", compact ? "text-2xl" : "text-[2rem] leading-10")}>
            {value}
            {metric.soFar ? <span className="ml-1.5 align-middle type-meta font-medium text-muted-foreground">so far</span> : null}
          </span>
          <span className="mt-1.5 flex min-h-6 flex-wrap items-center gap-2">
            <ChangeChip metric={metric} against={against} />
            {metric.state === "incomplete" ? <span className="rounded-md bg-status-warning-soft px-1.5 py-0.5 type-meta font-semibold text-status-warning">Incomplete</span> : null}
          </span>
          <StateLine metric={metric} live={live} />
          <span className="mt-1.5 block type-support text-muted-foreground">{metric.detail}</span>
          {goal ? <span className={cn("mt-1 block type-meta", goal.status === "off" ? "text-status-warning" : "text-fg-secondary")}>{goal.words}</span> : null}
        </span>
      )}
    </>
  );
  const sentence = metricSentence(label, metric, against ?? null);
  return (
    <div className={cn("relative flex min-w-0 flex-col border-r border-b border-line bg-card p-4 sm:p-5", selected && "bg-[color-mix(in_srgb,var(--brand)_4%,var(--card))]")} data-metric={id} data-state={metric.state}>
      {selected ? <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-brand-500" /> : null}
      {onSelect ? (
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={selected}
          aria-label={sentence}
          className="text-left outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-brand-500 hover:[&_.tile-hint]:opacity-100"
        >
          <span aria-hidden className="contents">{body}</span>
        </button>
      ) : (
        <div role="group" aria-label={sentence}>
          <span aria-hidden className="contents">{body}</span>
        </div>
      )}
      {metric.remedy ? <Remedy remedy={metric.remedy} /> : null}
    </div>
  );
}

const REMEDY_CLASS = "relative z-raised mt-2 inline-flex min-h-8 w-fit items-center type-support font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500";

/**
 * Where to correct what a figure is missing. A remedy on this page ("?records=…") opens the records in place and keeps
 * the period and filters; any other is a link to the page that holds the setting.
 */
function Remedy({ remedy }: { remedy: { label: string; href: string } }) {
  if (!remedy.href.startsWith("?")) {
    return (
      <Link href={remedy.href} className={REMEDY_CLASS}>
        {remedy.label}
      </Link>
    );
  }
  const open = () => {
    const url = new URL(window.location.href);
    for (const [key, value] of new URLSearchParams(remedy.href)) url.searchParams.set(key, value);
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  };
  return (
    <button type="button" onClick={open} className={REMEDY_CLASS}>
      {remedy.label}
    </button>
  );
}

/**
 * One white surface divided into tiles. Each tile draws its own right and bottom rule; the surface clips the outer
 * ones, so a row that isn't full stays white instead of showing the gap.
 */
export function TileSurface({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-card shadow-(--elevation-xs)">
      <div className={cn("-mr-px -mb-px grid", className)}>{children}</div>
    </div>
  );
}

/** The four headlines on one divided surface: four across on a wide page, two by two between, one column on the narrowest. */
export function HeadlineTiles({ ids, sections, selected, onSelect, against, goals }: { ids: string[]; sections: Sections; selected: string; onSelect: (id: string) => void; against: string | null; goals?: Record<string, TileGoal> }) {
  return (
    <section aria-label="Headline measures">
      <TileSurface className={cn("grid-cols-1 @sm/main:grid-cols-2", ids.length >= 4 ? "@[67.5rem]/main:grid-cols-4" : ids.length === 3 ? "@[67.5rem]/main:grid-cols-3" : "")}>
        {ids.map((id) => (
          <HeadlineTile key={id} id={id} metric={metricOf(sections, id)} selected={selected === id} onSelect={() => onSelect(id)} against={DEFINITION_BY_ID[id]?.clock === "live" ? null : against} goal={goals?.[id] ?? null} />
        ))}
      </TileSurface>
    </section>
  );
}
