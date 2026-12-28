"use client";

/**
 * Dispatch › Live Jobs: one day of visits as a map, a board and a list, all reading the same records
 * (api.fieldOps.day). The day, the filters, the view and the selected visit live in the address, so switching
 * views keeps the visit open and a link opens the same screen.
 *
 * Desktop: toolbar, a collapsible list on the left, the map, and the visit's drawer on the right.
 * Mobile: the map full width with the list in a bottom sheet, and the drawer as a sheet.
 * Without a map (no key, a refused key, an outage) the list carries on: a map problem blocks nothing.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useMemo, useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { addLocalDays, clock, dayName, localDate, localDayStart, zonedInstant } from "@/lib/app/format";
import { UNAVAILABLE_FIX, UNAVAILABLE_WORDS } from "@/lib/app/maps";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { VisitDrawer, OwnerChip, QualityBadge } from "./live/drawer";
import {
  activeFilterCount,
  EXECUTION_WORDS,
  NO_FILTERS,
  QUALITY_OPTIONS,
  readParams,
  STAGES,
  STATUS_OPTIONS,
  SUMMARY_DEFS,
  VIEWS,
  visible,
  writeParams,
  type Filters,
  type ViewMode,
} from "./live/logic";
import { DEFAULT_LAYERS, Legend, ShapeIcon, useMaps, useMediaQuery, VisitMap, type Layers } from "./live/map";
import { shapeOf, SHAPE_WORDS } from "./live/logic";
import { arrivalLabel, Filter, Incomplete } from "./shared";

type Day = FunctionReturnType<typeof api.fieldOps.day>;
type Visit = Day["visits"][number];

const TEAM_COLORS = ["#5126c7", "#0f766e", "#b45309", "#be185d", "#1d4ed8", "#4d7c0f", "#9f1239", "#334155"];

const useIsDesktop = () => useMediaQuery("(min-width: 1024px)", true);

export function LiveJobsScreen() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <LiveJobs />
    </Suspense>
  );
}

function LiveJobs() {
  const { companyId, timezone, role } = useCompany();
  const manager = canManage(role);
  const now = useNow();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const state = readParams(params);
  const desktop = useIsDesktop();
  const maps = useMaps();
  const [layers, setLayers] = useState<Layers>(DEFAULT_LAYERS);
  const [listOpen, setListOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);

  const go = useCallback(
    (next: Parameters<typeof writeParams>[1]) => {
      const query = writeParams(params, next).toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  const today = now ? localDayStart(now, timezone) : 0;
  const from = state.day ? (zonedInstant(state.day, "00:00", timezone) ?? today) : today;
  const to = from ? addLocalDays(from, 1, timezone) : 0;
  const dayKey = from ? localDate(from, timezone) : "";
  const data = useQuery(api.fieldOps.day, now && from ? { companyId, from, to } : "skip");
  const readiness = useQuery(api.compliance.readiness, { companyId });
  const sms = readiness?.operations.find((operation) => operation.key === "sms");

  const teams = useMemo(() => (data?.filters.teams ?? []).map((t, i) => ({ id: t.id as string, name: t.name, cleanerIds: t.cleanerIds as string[], color: TEAM_COLORS[i % TEAM_COLORS.length]! })), [data?.filters.teams]);
  const shown = useMemo(() => (data ? visible(data.visits, state.filters, teams) : []), [data, state.filters, teams]);
  const unmapped = shown.filter((v) => !v.field.point);
  const selected = state.selected as Id<"jobs"> | null;
  const select = (jobId: string | null) => go({ selected: jobId });
  const setFilters = (filters: Filters) => go({ filters });
  const teamOf = (visit: { crew: { cleanerId: string }[] }) => teams.find((t) => visit.crew.some((m) => t.cleanerIds.includes(m.cleanerId))) ?? null;
  const clockOf = (at: number) => clock(at, timezone);
  const mapReady = maps.state === "ready";
  const view: ViewMode = state.view;

  const card = (visit: Visit) => <VisitCard key={visit.jobId} visit={visit} selected={visit.jobId === selected} onSelect={() => select(visit.jobId)} timezone={timezone} team={teamOf(visit)} />;

  const sideList = (
    <div className="grid gap-3">
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">No visits match.</p> : <ul className="grid gap-2">{shown.map((v) => <li key={v.jobId}>{card(v)}</li>)}</ul>}
      <AddressAttention visits={unmapped} manager={manager} />
    </div>
  );

  const drawer = selected ? <VisitDrawer key={selected} jobId={selected} onClose={() => select(null)} className="h-full" /> : null;

  return (
    <>
      <PageHeader title="Live Jobs" lead="The day’s visits on a map, a board and a list, from the same records. Each visit shows its assignment, progress, Quality and the next step with who owns it. Location is a property’s address, never anyone’s position." />

      {/* Toolbar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <DayPicker day={dayKey} isToday={!state.day || from === today} timezone={timezone} from={from} onDay={(day) => go({ day: day && now && day === localDate(now, timezone) ? null : day })} />
        <div role="tablist" aria-label="View" className={trayGroup}>
          {VIEWS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="tab"
              aria-selected={view === option.id}
              onClick={() => go({ view: option.id })}
              className={cn("rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500", view === option.id ? trayOn : "text-muted-foreground hover:text-strong")}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <FiltersBar filters={state.filters} onChange={setFilters} data={data} attentionCount={data?.summary.needsAttention ?? 0} />

      {data ? <Summary summary={data.summary} attention={state.filters.attention} onAttention={() => setFilters({ ...state.filters, attention: !state.filters.attention })} /> : null}

      {sms && sms.state !== "ready" ? (
        <p role="status" className="mb-3 rounded-xl border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-warning-foreground">
          Texting is not ready, so reminders and check-in texts do not reach cleaners: {sms.blockers.map((blocker) => blocker.words).join(" ")} Call them, and record what they tell you here.
        </p>
      ) : null}
      {data?.dispatchPaused ? <p className="mb-3 rounded-xl border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-warning-foreground">Dispatch is paused: open places are not offered on their own.</p> : null}
      {data?.qualityPaused ? <p className="mb-3 rounded-xl border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-warning-foreground">Quality is paused: submitted visits wait unreviewed, and none of them counts as passed.</p> : null}
      {data?.truncated ? (
        <div className="mb-3">
          <Incomplete what="visits" shown={data.visits.length} total={data.total} />
        </div>
      ) : null}

      {data === undefined ? (
        <Skeleton className="h-[28rem] rounded-2xl" />
      ) : data.visits.length === 0 ? (
        <Panel>
          <p className="py-6 text-center text-sm text-muted-foreground">No visits are scheduled {state.day ? `on ${dayName(from, timezone)}` : "today"}.</p>
        </Panel>
      ) : view === "map" ? (
        <>
          {maps.state === "unavailable" ? (
            <p role="status" className="mb-3 rounded-xl border border-border bg-muted px-3 py-2 text-sm">
              {UNAVAILABLE_WORDS[maps.why]} Every visit is in the list below. {manager ? UNAVAILABLE_FIX[maps.why] : ""}
            </p>
          ) : null}
          <div className={cn("grid gap-3", desktop && "lg:min-h-[36rem] lg:grid-cols-[auto_minmax(0,1fr)_auto]")}>
            {desktop ? (
              listOpen ? (
                <aside aria-label="Visits" className="grid max-h-[calc(100dvh-14rem)] w-80 content-start gap-2 overflow-y-auto pr-1">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-muted-foreground">
                      {shown.length} {shown.length === 1 ? "visit" : "visits"} · as of {clock(data.asOf, timezone)}
                    </p>
                    <Button variant="ghost" size="xs" onClick={() => setListOpen(false)} aria-expanded>
                      Hide list
                    </Button>
                  </div>
                  {sideList}
                </aside>
              ) : (
                <Button variant="outline" size="xs" className="self-start" onClick={() => setListOpen(true)} aria-expanded={false}>
                  Show list ({shown.length})
                </Button>
              )
            ) : null}

            {mapReady ? (
              <div className="grid gap-2">
                <VisitMap
                  maps={maps.maps}
                  visits={shown}
                  selected={selected}
                  onSelect={select}
                  layers={layers}
                  coverage={data.coverage}
                  teamOf={teamOf}
                  clockOf={clockOf}
                  fitKey={dayKey}
                  className={cn("rounded-2xl border border-border bg-muted", desktop ? "h-[calc(100dvh-14rem)] min-h-[28rem]" : "h-[calc(100dvh-12rem)] min-h-[24rem]")}
                >
                  <LayerControls layers={layers} onChange={setLayers} />
                  {!desktop ? (
                    <div className="pointer-events-auto">
                      <Button variant="outline" size="xs" onClick={() => setSheetOpen(true)}>
                        List ({shown.length})
                      </Button>
                    </div>
                  ) : null}
                </VisitMap>
                <Legend quality={layers.quality} />
                {layers.coverage ? <p className="text-xs text-muted-foreground">Service coverage: {data.coverage.words}{data.coverage.excludedCount ? ` ${data.coverage.excludedCount} excluded ZIP codes are not drawn.` : ""}</p> : null}
                {layers.teams ? (
                  <ul aria-label="Teams" className="flex flex-wrap gap-2 text-xs">
                    {teams.length === 0 ? <li className="text-muted-foreground">No permanent teams are set up. Markers show no team.</li> : null}
                    {teams.map((t) => (
                      <li key={t.id} className="inline-flex items-center gap-1.5">
                        <span aria-hidden className="size-3 rounded-sm" style={{ background: t.color }} />
                        {t.name}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {!desktop ? (
                  <MobileSheet open={sheetOpen} onOpenChange={setSheetOpen} title={`${shown.length} visits`}>
                    {sideList}
                  </MobileSheet>
                ) : null}
              </div>
            ) : maps.state === "loading" ? (
              <Skeleton className="h-[calc(100dvh-14rem)] min-h-[24rem] rounded-2xl" aria-label="Loading the map" />
            ) : (
              <div className="grid gap-2">{desktop && listOpen ? <p className="text-sm text-muted-foreground">The list on the left has every visit.</p> : sideList}</div>
            )}

            {desktop && drawer ? (
              <aside aria-label="Visit details" className="h-[calc(100dvh-14rem)] min-h-[28rem] w-[26rem] overflow-hidden rounded-2xl border border-border bg-card">
                {drawer}
              </aside>
            ) : null}
          </div>
        </>
      ) : (
        <div className={cn("grid gap-3", desktop && drawer && "lg:grid-cols-[minmax(0,1fr)_26rem]")}>
          <div className="min-w-0">
            {view === "board" ? <BoardView visits={shown} card={card} /> : <ListView visits={shown} card={card} />}
            <div className="mt-4">
              <AddressAttention visits={unmapped} manager={manager} />
            </div>
          </div>
          {desktop && drawer ? (
            <aside aria-label="Visit details" className="sticky top-4 h-[calc(100dvh-8rem)] overflow-hidden rounded-2xl border border-border bg-card">
              {drawer}
            </aside>
          ) : null}
        </div>
      )}

      {!desktop && selected ? (
        <Sheet open onOpenChange={(open) => (open ? undefined : select(null))}>
          <SheetPopup side="bottom" showCloseButton={false} className="h-[88dvh] rounded-t-2xl bg-card">
            <SheetTitle className="sr-only">Visit details</SheetTitle>
            {drawer}
          </SheetPopup>
        </Sheet>
      ) : null}

      <p className="mt-5 max-w-3xl text-xs leading-relaxed text-muted-foreground">
        The map shows where properties are, never where people are: there is no tracking. A check-in position, when the phone gives one, is recorded once on the time record and is never proof of the work. Quality reviews every submitted visit; a review that is blocked or failed stays unreviewed until it runs or a person reviews it.
      </p>
    </>
  );
}

// ── Toolbar pieces ──────────────────────────────────────────────────────────────────────────────────

function DayPicker({ day, isToday, from, timezone, onDay }: { day: string; isToday: boolean; from: number; timezone: string; onDay: (day: string | null) => void }) {
  const step = (days: number) => onDay(localDate(addLocalDays(from, days, timezone), timezone));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className={trayGroup}>
        <button type="button" onClick={() => step(-1)} className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500" aria-label="Previous day">
          ‹
        </button>
        <button type="button" onClick={() => onDay(null)} aria-pressed={isToday} className={cn("rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500", isToday ? trayOn : "text-muted-foreground hover:text-strong")}>
          Today
        </button>
        <button type="button" onClick={() => step(1)} className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500" aria-label="Next day">
          ›
        </button>
      </div>
      <TextInput type="date" aria-label="Choose a day" value={day} onChange={(event) => (event.target.value ? onDay(event.target.value) : undefined)} className="min-h-8 w-auto px-2 py-1 text-xs" />
      {from ? <span className="text-xs text-muted-foreground">{dayName(from, timezone)} · company time</span> : null}
    </div>
  );
}

function FiltersBar({ filters, onChange, data, attentionCount }: { filters: Filters; onChange: (f: Filters) => void; data: Day | undefined; attentionCount: number }) {
  const count = activeFilterCount(filters);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <button
        type="button"
        aria-pressed={filters.attention}
        onClick={() => onChange({ ...filters, attention: !filters.attention })}
        className={cn("inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500", filters.attention ? "border-warning bg-warning/15 text-strong" : "border-border text-muted-foreground hover:text-strong")}
      >
        <ShapeIcon shape="diamond" size={14} />
        Needs attention
        <span className="tabular-nums">{attentionCount}</span>
      </button>
      <Filter label="Area" value={filters.area} onChange={(area) => onChange({ ...filters, area: area || "all" })} options={[{ id: "all", label: "Every area" }, ...(data?.filters.areas ?? []).map((a) => ({ id: a.id, label: `${a.label} (${a.count})` }))]} />
      <Filter label="Team" value={filters.team} onChange={(team) => onChange({ ...filters, team: team || "all" })} options={[{ id: "all", label: "Every team" }, ...(data?.filters.teams ?? []).map((t) => ({ id: t.id, label: t.name }))]} />
      <Filter label="Service" value={filters.service} onChange={(service) => onChange({ ...filters, service: service || "all" })} options={[{ id: "all", label: "Every service" }, ...(data?.filters.serviceTypes ?? []).map((s) => ({ id: s, label: s }))]} />
      <Filter label="Status" value={filters.status} onChange={(status) => onChange({ ...filters, status: status || "all" })} options={STATUS_OPTIONS} />
      <Filter label="Quality" value={filters.quality} onChange={(quality) => onChange({ ...filters, quality: quality || "all" })} options={QUALITY_OPTIONS} />
      {count > 0 ? (
        <Button variant="ghost" size="xs" onClick={() => onChange(NO_FILTERS)}>
          Clear {count} {count === 1 ? "filter" : "filters"}
        </Button>
      ) : null}
    </div>
  );
}

function Summary({ summary, attention, onAttention }: { summary: Day["summary"]; attention: boolean; onAttention: () => void }) {
  return (
    <div className="mb-3 grid gap-1.5">
      <dl className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {SUMMARY_DEFS.map((d) => {
          const value = summary[d.key];
          const inner = (
            <>
              <dt className="text-2xs text-muted-foreground">{d.label}</dt>
              <dd className="text-lg font-semibold text-strong tabular-nums">{value}</dd>
            </>
          );
          return d.key === "needsAttention" ? (
            <button key={d.key} type="button" onClick={onAttention} aria-pressed={attention} title={d.def} className={cn("rounded-xl border px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-brand-500", attention ? "border-warning bg-warning/10" : value ? "border-warning/50 bg-card" : "border-border bg-card")}>
              {inner}
            </button>
          ) : (
            <div key={d.key} title={d.def} className="rounded-xl border border-border bg-card px-3 py-2">
              {inner}
            </div>
          );
        })}
      </dl>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none hover:text-strong">What these count</summary>
        <ul className="mt-1 grid gap-0.5">
          {SUMMARY_DEFS.map((d) => (
            <li key={d.key}>
              <span className="font-medium text-strong">{d.label}:</span> {d.def}
            </li>
          ))}
          <li>A visit can be in several at once, so they are never added up.</li>
        </ul>
      </details>
    </div>
  );
}

function LayerControls({ layers, onChange }: { layers: Layers; onChange: (l: Layers) => void }) {
  const [open, setOpen] = useState(false);
  const rows: { key: keyof Layers; label: string }[] = [
    { key: "visits", label: "Visits" },
    { key: "attention", label: "Needs attention" },
    { key: "coverage", label: "Service coverage" },
    { key: "teams", label: "Team assignments" },
    { key: "quality", label: "Quality" },
  ];
  return (
    <div className="pointer-events-auto grid justify-items-end gap-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-strong shadow-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500">
        Layers
      </button>
      {open ? (
        <fieldset className="grid gap-1 rounded-lg border border-border bg-card p-2 text-xs shadow-sm">
          <legend className="sr-only">Map layers</legend>
          {rows.map((row) => (
            <label key={row.key} className="flex items-center gap-2">
              <input type="checkbox" checked={layers[row.key]} onChange={(event) => onChange({ ...layers, [row.key]: event.target.checked })} className="accent-brand-500" />
              {row.label}
            </label>
          ))}
        </fieldset>
      ) : null}
    </div>
  );
}

function MobileSheet({ open, onOpenChange, title, children }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; children: React.ReactNode }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetPopup side="bottom" className="max-h-[75dvh] rounded-t-2xl bg-card">
        <SheetTitle className="px-4 pt-4 text-sm font-semibold">{title}</SheetTitle>
        <div className="overflow-y-auto px-4 pt-2 pb-6">{children}</div>
      </SheetPopup>
    </Sheet>
  );
}

// ── Cards, board and list ───────────────────────────────────────────────────────────────────────────

function VisitCard({ visit, selected, onSelect, timezone, team }: { visit: Visit; selected: boolean; onSelect: () => void; timezone: string; team: { name: string; color: string } | null }) {
  const f = visit.field;
  const issue = visit.openReports.find((r) => r.status === "awaiting_decision");
  const shape = shapeOf(visit);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "grid w-full gap-1.5 rounded-xl border bg-card p-3 text-left text-sm hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500",
        selected ? "border-brand-500 ring-2 ring-brand-500/30" : f.attention.length ? "border-warning/50" : "border-border",
      )}
    >
      <span className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0" title={SHAPE_WORDS[shape]}>
          <ShapeIcon shape={shape} size={18} />
          <span className="sr-only">{SHAPE_WORDS[shape]}.</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-strong">{visit.customer ?? "Unknown customer"}</span>
          <span className="block truncate text-xs text-muted-foreground">{f.street ?? f.propertyLabel ?? "No address"}</span>
        </span>
        {visit.cancelled ? (
          <Badge variant="outline" size="sm">
            Cancelled
          </Badge>
        ) : null}
      </span>
      <span className="text-xs text-muted-foreground">
        {visit.serviceType} · {arrivalLabel(visit, timezone)}
      </span>
      <span className="text-xs">
        {team ? (
          <span className="mr-1 rounded px-1 text-2xs font-semibold text-white" style={{ background: team.color }}>
            {team.name}
          </span>
        ) : null}
        {visit.crew.length ? visit.crew.map((c) => c.name).join(", ") : <span className="text-destructive-foreground">Nobody accepted</span>}
        <span className="text-muted-foreground">
          {" "}
          · {visit.acceptedCrew} of {visit.requiredCrew}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        <Badge variant="outline" size="sm">
          {EXECUTION_WORDS[f.dims.execution]}
        </Badge>
        {visit.checklist.total ? (
          <span className="text-2xs text-muted-foreground tabular-nums">
            Checklist {visit.checklist.done + visit.checklist.skipped} of {visit.checklist.total} reviewed{visit.checklist.skipped ? `, ${visit.checklist.skipped} skipped` : ""}
          </span>
        ) : null}
        <QualityBadge state={f.dims.quality.state} />
      </span>
      {issue ? <span className="text-xs font-medium text-warning-foreground">Open issue: {issue.text.slice(0, 80)}</span> : null}
      {f.attention.length ? <span className="text-xs text-warning-foreground">{f.attention[0]!.words}{f.attention.length > 1 ? ` (+${f.attention.length - 1})` : ""}</span> : null}
      {f.next ? (
        <span className="flex items-center gap-1.5 text-xs">
          <OwnerChip owner={f.next.owner} />
          <span className="min-w-0 truncate">{f.next.words}</span>
        </span>
      ) : null}
    </button>
  );
}

function BoardView({ visits, card }: { visits: Visit[]; card: (v: Visit) => React.ReactNode }) {
  const cancelled = visits.filter((v) => v.cancelled);
  const columns = [...STAGES.map((s) => ({ ...s, visits: visits.filter((v) => !v.cancelled && v.field.stage === s.id) })), ...(cancelled.length ? [{ id: "cancelled", label: "Cancelled", hint: "Cancelled visits.", visits: cancelled }] : [])];
  return (
    <div className="grid auto-cols-[minmax(15rem,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2">
      {columns.map((col) => (
        <section key={col.id} aria-label={col.label} className="grid content-start gap-2 rounded-2xl border border-border bg-muted/40 p-2">
          <header className="px-1">
            <h3 className="text-xs font-semibold text-strong">
              {col.label} <span className="font-normal text-muted-foreground tabular-nums">{col.visits.length}</span>
            </h3>
            <p className="text-2xs text-muted-foreground">{col.hint}</p>
          </header>
          {col.visits.length ? <ul className="grid gap-2">{col.visits.map((v) => <li key={v.jobId}>{card(v)}</li>)}</ul> : <p className="px-1 text-xs text-muted-foreground">None</p>}
        </section>
      ))}
    </div>
  );
}

function ListView({ visits, card }: { visits: Visit[]; card: (v: Visit) => React.ReactNode }) {
  if (visits.length === 0) return <p className="text-sm text-muted-foreground">No visits match these filters.</p>;
  return <ul className="grid gap-2 md:grid-cols-2 2xl:grid-cols-3">{visits.map((v) => <li key={v.jobId}>{card(v)}</li>)}</ul>;
}

/** Visits whose property is not on the map, each with why, so none is silently missing from it. */
function AddressAttention({ visits, manager }: { visits: Visit[]; manager: boolean }) {
  const { companyId } = useCompany();
  const locate = useMutation(api.fieldOps.locate);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState<string | null>(null);
  if (visits.length === 0) return null;
  const lookable = visits.filter((v) => v.field.unmapped && v.field.unmapped.why !== "address_incomplete");
  return (
    <section aria-label="Address needs attention" className="grid gap-2 rounded-xl border border-border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-strong">Address needs attention · {visits.length}</h3>
        {manager && lookable.length ? (
          <Button
            variant="outline"
            size="xs"
            loading={busy}
            onClick={() =>
              void run(async () => {
                const out = await locate({ companyId, propertyIds: [...new Set(lookable.map((v) => v.field.propertyId))] });
                setNote(out.queued ? `Looking up ${out.queued}. The map updates as they are found.` : "Nothing to look up right now.");
              })
            }
          >
            Locate
          </Button>
        ) : null}
      </div>
      <p className="text-2xs text-muted-foreground">Not on the map. They stay in every list and on the board.</p>
      <ul className="grid gap-1.5 text-xs">
        {visits.map((v) => (
          <li key={v.jobId}>
            <span className="font-medium text-strong">{v.customer ?? "Customer"}</span> · {v.field.street ?? "no street"} — {v.field.unmapped?.words ?? "Not located."}
          </li>
        ))}
      </ul>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      <FormError message={error} />
    </section>
  );
}
