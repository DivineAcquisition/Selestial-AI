"use client";

/**
 * Performance: how the business is doing, for the owner first. One page, reached from Home's Today / Performance
 * switch, with its whole state in the address (tab, period, comparison, filters, selected headline, open records).
 *
 *   header        title, the exact period and comparison dates, the company's timezone and the latest refresh
 *   control strip period, comparison, location, filters, refresh, print, customize (the one glass surface)
 *   tabs          Overview · Revenue · Sales · Retention · Operations · Team · Marketing · Quality · Agent outcomes
 *   overview      four headlines; the selected one's trend (about 62%) beside what needs attention (about 38%);
 *                 then the selected measure's breakdown beside the team's next seven days
 *
 * Every figure comes from convex/performance.ts, the same calculations Home's weekly summary uses. Reading the page
 * sends nothing, books nothing and runs no model: refresh re-reads, Ask Selestial only opens Chat with a question.
 */
import { useQuery } from "convex/react";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Flag, Lock } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { focusRing } from "@/components/ui/selection/tokens";
import { useNow } from "@/components/app/use-now";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { DEFINITION_BY_ID, VIEW_LABELS, VIEWS, type View } from "../../../../convex/lib/metrics/contract";
import { PRESET_LABELS, type Comparison, type Preset } from "../../../../convex/lib/metrics/periods";
import { ControlStrip } from "./controls";
import { CustomizeDialog } from "./customize";
import { EvidenceDrawer, type Segment } from "./drawer";
import { count, stampWords, usd } from "./format";
import { GoalsDialog, tileGoal } from "./goals";
import { HomeSwitch } from "./home-switch";
import { MainChart } from "./main-chart";
import { MoneyFlow } from "./money-flow";
import { CapacityWeek, NeedsAttention, PanelFrame, RankedBars, RecordsButton, type Ranked } from "./panels";
import { useScope } from "./scope";
import { HeadlineTiles, metricOf, type TileGoal } from "./tiles";
import type { RevenueData, Sections } from "./types";
import { AgentsView, MarketingView, OperationsView, QualityView, RetentionView, RevenueView, revenueRows, SalesView, sourceRows, TeamView, type ScopeArgs } from "./views";

const DEFAULTS: { preset: Preset; comparison: Comparison } = { preset: "last_30", comparison: "previous_period" };
const FIVE_MINUTES = 300_000;
const REVENUE_METRICS = new Set(["completed_revenue", "completed_visits", "average_visit_value"]);
const CASH_METRICS = new Set(["net_collections", "outstanding_balance"]);

export function PerformanceScreen() {
  const { companyId } = useCompany();
  const access = useQuery(api.overview.landing, { companyId });
  if (access === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  if (!access.performance) {
    return (
      <div className="grid gap-5">
        <Header periodWords={null} checkedAt={null} />
        <div className="flex items-start gap-3 rounded-2xl border border-line bg-card p-5">
          <Lock aria-hidden className="mt-0.5 size-5 text-fg-tertiary" />
          <div>
            <p className="type-ui font-medium text-strong">Performance isn&apos;t part of your access</p>
            <p className="type-support text-muted-foreground">Reporting is turned off for you. Ask the Owner if you need it.</p>
          </div>
        </div>
      </div>
    );
  }
  return <Dashboard />;
}

function Header({ periodWords, checkedAt, actions }: { periodWords: React.ReactNode; checkedAt: number | null; actions?: React.ReactNode }) {
  const { timezone } = useCompany();
  return (
    <header className="grid gap-3">
      <HomeSwitch current="performance" />
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-[1_1_22rem]">
          <h1 className="font-heading text-[1.75rem] leading-9 font-semibold tracking-tight text-strong sm:text-[2rem] sm:leading-10">Performance</h1>
          {periodWords ? <p className="mt-1 type-ui text-fg-secondary">{periodWords}</p> : null}
          {checkedAt ? (
            <p className="mt-0.5 type-meta text-muted-foreground">
              Updated {stampWords(checkedAt, timezone)} · Days and times in {timezone.replace(/_/g, " ")}
            </p>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2 print:hidden">{actions}</div> : null}
      </div>
    </header>
  );
}

function Dashboard() {
  const { companyId, timezone, role } = useCompany();
  const [scope, update] = useScope(DEFAULTS);
  const now = useNow();
  const [refreshedAt, setRefreshedAt] = useState(0);
  // Figures are read as of a five-minute mark, so the same view reuses one result; Refresh moves the mark to now.
  const asOf = now ? Math.max(Math.floor(now / FIVE_MINUTES) * FIVE_MINUTES, refreshedAt) : 0;
  const args: ScopeArgs | null = asOf ? { asOf, preset: scope.preset, ...(scope.preset === "custom" ? { from: scope.from, to: scope.to } : {}), comparison: scope.comparison, filters: scope.filters } : null;
  const full = args ? { companyId, ...args } : "skip";
  const live = asOf ? { companyId, asOf } : "skip";

  const view = useQuery(api.performance.view, { companyId });
  const [headlineOverride, setHeadlineOverride] = useState<string[] | null>(null);
  const headlines = headlineOverride ?? view?.headlines ?? [];
  const tab = scope.view;
  const needsCash = tab === "revenue" || headlines.some((id) => CASH_METRICS.has(id)) || (scope.drawer !== null && CASH_METRICS.has(scope.drawer));

  const revenue = useQuery(api.performance.revenue, full);
  const sales = useQuery(api.performance.sales, full);
  const retention = useQuery(api.performance.retention, full);
  const capacity = useQuery(api.performance.capacity, live);
  const attention = useQuery(api.performance.attention, tab === "overview" ? live : "skip");
  const cash = useQuery(api.performance.cash, needsCash ? full : "skip");
  const goals = useQuery(api.performance.goals, { companyId });
  const sections: Sections = { revenue, sales, retention, capacity, attention, cash };

  const [customizing, setCustomizing] = useState(false);
  const [editingGoals, setEditingGoals] = useState(false);
  const [segment, setSegment] = useState<Segment | null>(null);
  const [chartMode, setChartMode] = useState<"cumulative" | "daily" | null>(null);
  const [breakdownBy, setBreakdownBy] = useState<"service" | "segment" | "area" | null>(null);

  const period = revenue?.period ?? sales?.period ?? null;
  const previous = revenue ? revenue.previous : sales ? sales.previous : null;
  const against = previous ? previous.label : null;
  const periodWords = period ? (
    <>
      <span className="font-medium text-strong">{period.label}</span>
      {period.partial ? " so far" : ""}
      {previous ? ` · compared with ${previous.label}` : scope.comparison === "none" ? " · no comparison" : ""}
    </>
  ) : (
    PRESET_LABELS[scope.preset]
  );
  const selected = scope.metric && headlines.includes(scope.metric) ? scope.metric : (headlines[0] ?? "completed_revenue");
  const goalByMetric = useMemo(() => {
    const out: Record<string, TileGoal> = {};
    for (const row of goals?.goals ?? []) out[row.metric] = tileGoal(row.metric, row.current, metricOf(sections, row.metric), scope.preset);
    return out;
    // sections is rebuilt each render; the measures it holds are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goals, revenue, sales, retention, capacity, scope.preset]);

  const openRecords = (metric: string, seg: Segment | null = null) => {
    setSegment(seg);
    update({ drawer: metric }, { push: true });
  };
  // The company's own date for a new goal's first day; asOf is set once the page has a clock.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(asOf || 0));

  return (
    <div className="grid gap-5 print:gap-3">
      <Header
        periodWords={periodWords}
        checkedAt={asOf || null}
        actions={
          goals && (goals.canEdit || goals.goals.some((g) => g.current)) ? (
            <Button variant="outline" size="sm" onClick={() => setEditingGoals(true)}>
              <Flag aria-hidden /> Goals
            </Button>
          ) : null
        }
      />
      <ControlStrip
        scope={scope}
        onChange={(patch) => update(patch)}
        options={revenue?.options ?? undefined}
        checkedAt={asOf || null}
        timezone={timezone}
        onRefresh={() => setRefreshedAt(Math.floor(Date.now() / 60_000) * 60_000)}
        onCustomize={() => setCustomizing(true)}
        onPrint={() => window.print()}
      />
      <Tabs value={tab} onChange={(next) => update({ view: next }, { push: true })} />

      <div role="tabpanel" id={`pf-panel-${tab}`} aria-labelledby={`pf-tab-${tab}`} className="grid gap-5">
        {tab === "overview" ? (
          <>
            {args ? <MoneyFlow companyId={companyId} args={args} /> : null}
            <HeadlineTiles ids={headlines} sections={sections} selected={selected} onSelect={(id) => update({ metric: id })} against={against} goals={goalByMetric} />
            <div className={cn("grid gap-5", view?.panels.attention !== false && "@5xl/main:grid-cols-[minmax(0,62fr)_minmax(0,38fr)]")}>
              <div className="grid min-w-0 gap-3">
                <MainChart
                  metricId={selected}
                  mode={chartMode ?? view?.chart ?? "cumulative"}
                  onMode={setChartMode}
                  revenue={revenue}
                  sales={sales}
                  retention={retention}
                  capacity={capacity}
                  periodLabel={period?.label ?? PRESET_LABELS[scope.preset]}
                  comparisonLabel={against}
                />
                {selected === "completed_revenue" && revenue?.explain ? <ExplainChange explain={revenue.explain} against={against} /> : null}
              </div>
              {view?.panels.attention !== false ? <NeedsAttention data={attention} timezone={timezone} /> : null}
            </div>
            {view?.panels.breakdown !== false || view?.panels.capacity !== false ? (
              <div className="grid gap-5 @4xl/main:grid-cols-2">
                {view?.panels.breakdown !== false ? (
                  <Breakdown metricId={selected} by={breakdownBy ?? view?.breakdownBy ?? "service"} onBy={setBreakdownBy} revenue={revenue} sections={sections} onOpen={openRecords} />
                ) : null}
                {view?.panels.capacity !== false ? <CapacityWeek data={capacity} onRecords={() => openRecords("capacity_committed")} /> : null}
              </div>
            ) : null}
          </>
        ) : tab === "revenue" ? (
          <RevenueView sections={sections} cash={cash} against={against} onOpen={(id) => openRecords(id)} onSegment={(metric, by, row) => openRecords(metric, { by, key: row.key, label: row.label })} />
        ) : tab === "sales" ? (
          <SalesView sections={sections} against={against} onOpen={(id) => openRecords(id)} onSegment={(row) => openRecords("inquiry_conversion", { by: "source", key: row.key, label: row.label })} />
        ) : tab === "retention" ? (
          <RetentionView sections={sections} against={against} onOpen={(id) => openRecords(id)} />
        ) : !args ? (
          <Skeleton className="h-64 rounded-2xl" />
        ) : tab === "operations" ? (
          <OperationsView sections={sections} against={against} onOpen={(id) => openRecords(id)} args={args} />
        ) : tab === "team" ? (
          <TeamView args={args} />
        ) : tab === "marketing" ? (
          <MarketingView args={args} />
        ) : tab === "quality" ? (
          <QualityView args={args} />
        ) : (
          <AgentsView args={args} owner={role === "owner"} />
        )}
      </div>

      <p className="type-meta text-muted-foreground print:hidden">
        Viewing, filtering, exporting and saving a layout never contacts a client, spends on ads, changes the schedule or moves money.
      </p>

      <EvidenceDrawer
        metricId={scope.drawer && DEFINITION_BY_ID[scope.drawer] ? scope.drawer : null}
        metric={scope.drawer ? metricOf(sections, scope.drawer) : undefined}
        scope={scope}
        segment={segment}
        periodLabel={period?.label ?? PRESET_LABELS[scope.preset]}
        comparisonLabel={against}
        timezone={timezone}
        asOf={asOf}
        revenue={revenue}
        onClose={() => {
          setSegment(null);
          update({ drawer: null });
        }}
      />
      <CustomizeDialog
        open={customizing}
        onClose={() => setCustomizing(false)}
        view={view}
        scope={scope}
        onApply={(saved) => {
          setHeadlineOverride(saved.headlines.length ? saved.headlines : null);
          update({ preset: saved.preset, comparison: saved.comparison, from: saved.from, to: saved.to, filters: saved.filters, metric: null }, { push: true });
        }}
      />
      <GoalsDialog open={editingGoals} onClose={() => setEditingGoals(false)} goals={goals} today={today} />
    </div>
  );
}

function Tabs({ value, onChange }: { value: View; onChange: (view: View) => void }) {
  const move = (event: React.KeyboardEvent, index: number) => {
    const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : event.key === "Home" ? 0 : event.key === "End" ? VIEWS.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const view = VIEWS[(next + VIEWS.length) % VIEWS.length]!;
    onChange(view);
    document.getElementById(`pf-tab-${view}`)?.focus();
  };
  return (
    <div className="print:hidden">
      <div className="@4xl/main:hidden">
        <Select<View> aria-label="Section" value={value} onValueChange={(next) => next && onChange(next)} options={VIEWS.map((v) => ({ value: v, label: VIEW_LABELS[v] }))} />
      </div>
      <div role="tablist" aria-label="Performance sections" className="hidden gap-1 overflow-x-auto border-b border-line @4xl/main:flex">
        {VIEWS.map((v, index) => (
          <button
            key={v}
            id={`pf-tab-${v}`}
            type="button"
            role="tab"
            aria-selected={value === v}
            aria-controls={`pf-panel-${v}`}
            tabIndex={value === v ? 0 : -1}
            onClick={() => onChange(v)}
            onKeyDown={(event) => move(event, index)}
            className={cn("relative -mb-px shrink-0 whitespace-nowrap px-3 pt-1.5 pb-2.5 type-ui font-medium transition-colors duration-150 motion-reduce:transition-none", value === v ? "text-strong after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-brand-500" : "text-muted-foreground hover:text-strong", focusRing)}
          >
            {VIEW_LABELS[v]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Why completed revenue moved: how much came from doing more (or fewer) visits, and how much from what each was worth. */
function ExplainChange({ explain, against }: { explain: NonNullable<RevenueData["explain"]>; against: string | null }) {
  if (!explain.available) return <p className="px-1 type-meta text-muted-foreground">{explain.reason}</p>;
  const signed = (cents: number) => `${cents > 0 ? "+" : cents < 0 ? "−" : ""}${usd(Math.abs(cents))}`;
  return (
    <section aria-label="Explain the change" className="rounded-2xl border border-line bg-card px-4 py-3 sm:px-5">
      <h3 className="type-ui font-semibold text-strong">Explain the change</h3>
      <p className="mt-0.5 type-support text-fg-secondary">
        Revenue is visits × average value. {against ? `Against ${against}, ` : ""}
        <span className="font-semibold tabular-nums text-strong">{signed(explain.totalCents)}</span> in all:
      </p>
      <ul className="mt-2 grid gap-1.5 @xl/main:grid-cols-2">
        <li className="type-support">
          <span className="font-semibold tabular-nums text-strong">{signed(explain.volumeCents)}</span> from volume: {count(explain.current.count)} priced visits, {count(explain.previous.count)} before
        </li>
        <li className="type-support">
          <span className="font-semibold tabular-nums text-strong">{signed(explain.valueCents)}</span> from value: {usd(Math.round(explain.current.average))} average, {usd(Math.round(explain.previous.average))} before
        </li>
      </ul>
      {explain.roundingCents ? <p className="mt-1 type-meta text-muted-foreground">{signed(explain.roundingCents)} from rounding to whole cents.</p> : null}
    </section>
  );
}

const BY_LABEL = { service: "service", segment: "segment", area: "service area" } as const;

/** The selected measure, ranked by service, segment or area; conversion by source. Each row opens its records. */
function Breakdown({ metricId, by, onBy, revenue, sections, onOpen }: { metricId: string; by: "service" | "segment" | "area"; onBy: (by: "service" | "segment" | "area") => void; revenue: RevenueData | undefined; sections: Sections; onOpen: (metric: string, segment?: Segment | null) => void }) {
  const label = DEFINITION_BY_ID[metricId]?.label ?? metricId;
  const metric = metricOf(sections, metricId);
  let rows: Ranked[] | null = null;
  let title = `${label} by ${BY_LABEL[by]}`;
  let picker = false;
  let total: string | undefined;
  let segBy: Segment["by"] = by;
  if (REVENUE_METRICS.has(metricId)) {
    picker = true;
    rows = revenue === undefined ? null : revenueRows(revenue, by, metricId);
    const visits = revenue?.breakdown?.[by]?.reduce((s, r) => s + r.count, 0) ?? 0;
    total = rows && rows.length ? `${count(visits)} priced visits · ${revenue?.period.label ?? ""}` : undefined;
  } else if (metricId === "inquiry_conversion") {
    title = "Conversion by source";
    rows = sections.sales === undefined ? null : sourceRows(sections.sales);
    segBy = "source";
  } else {
    title = `${label}: breakdown`;
  }
  const restricted = metric?.state === "restricted";
  const action = (
    <div className="flex items-center gap-2">
      {picker ? (
        <Select<"service" | "segment" | "area">
          density="compact"
          aria-label="Break down by"
          className="w-36"
          value={by}
          onValueChange={(next) => next && onBy(next)}
          options={[
            { value: "service", label: "By service" },
            { value: "segment", label: "By segment" },
            { value: "area", label: "By area" },
          ]}
        />
      ) : null}
      {!restricted && metric && (metric.state === "measured" || metric.state === "incomplete") ? <RecordsButton label="View records" onClick={() => onOpen(metricId)} /> : null}
    </div>
  );
  return (
    <PanelFrame id="pf-breakdown" title={title} clock={REVENUE_METRICS.has(metricId) || metricId === "inquiry_conversion" ? revenue?.period.label : undefined} action={action}>
      {restricted ? (
        <p className="type-support text-muted-foreground">{metric?.note}</p>
      ) : rows === null && (REVENUE_METRICS.has(metricId) || metricId === "inquiry_conversion") ? (
        <Skeleton className="h-36 rounded-xl" />
      ) : rows === null ? (
        <p className="py-2 type-support text-muted-foreground">{label} isn&apos;t split by service, segment or area yet. Its records list each {metricId === "capacity_committed" ? "day" : "client"} behind the figure.</p>
      ) : (
        <RankedBars rows={rows} total={total} caption={title} empty={metricId === "inquiry_conversion" ? "No eligible inquiries in the period." : "No completed, priced visits in the period."} onOpen={(row) => onOpen(metricId, { by: segBy, key: row.key, label: row.label })} />
      )}
    </PanelFrame>
  );
}

