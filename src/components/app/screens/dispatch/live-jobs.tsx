"use client";

/**
 * Dispatch › Live Jobs: one day of visits as a map, a board and a list, all reading the same records
 * (api.fieldOps.day). The day, the filters, the view and the selected visit live in the address, so switching
 * views keeps the visit open and a link opens the same screen.
 *
 * A selected visit is docked at the right edge (./live/inspector.tsx) with the map, board or list live beside it:
 * another pin or card swaps what it shows. Nothing opens one but a person or a link, and no update changes which it is.
 * Without the room to stand beside the page it is one sheet from the bottom, the same sheet the map's list is in, so
 * there is never a dialog over a dialog. Without a map (no key, a refused key, an outage) the list carries on: a map
 * problem blocks nothing.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { startTransition, Suspense, useCallback, useEffect, useMemo, useOptimistic, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";

import { canManage, useCompany } from "@/components/app/company";
import { DETAIL_PARAM } from "@/components/app/detail-panel";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { useLayoutVariable } from "@/components/app/layout";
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
import { DraftsProvider, useDrafts } from "./live/drafts";
import { OwnerChip, QualityBadge } from "./live/drawer";
import type { Row, Tab } from "./live/glance";
import { VisitInspector, type InspectorHandle, type Position } from "./live/inspector";
import {
  activeFilterCount,
  boardColumns,
  EXECUTION_WORDS,
  inViewOrder,
  NO_FILTERS,
  placeIn,
  QUALITY_OPTIONS,
  readParams,
  STATUS_OPTIONS,
  SUMMARY_DEFS,
  VIEWS,
  visible,
  writeParams,
  type Filters,
  type ViewMode,
} from "./live/logic";
import { DEFAULT_LAYERS, Legend, ShapeIcon, useMaps, useMediaQuery, VisitMap, type Camera, type Layers } from "./live/map";
import { shapeOf, SHAPE_WORDS } from "./live/logic";
import { arrivalLabel, Filter, Incomplete } from "./shared";

type Day = FunctionReturnType<typeof api.fieldOps.day>;
type Visit = Day["visits"][number];

const TEAM_COLORS = ["#5126c7", "#0f766e", "#b45309", "#be185d", "#1d4ed8", "#4d7c0f", "#9f1239", "#334155"];

/** The room a docked visit takes, and what the page beside it needs to be worth using (pixels). */
const WIDE = 448;
const NARROW = 352;
const BESIDE = 290;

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
  // What was just asked for shows at once and the address follows, so quick choices build on each other and the last one wins.
  const [query, ask] = useOptimistic(params.toString());
  const state = useMemo(() => readParams(new URLSearchParams(query)), [query]);
  const recordOpen = params.has(DETAIL_PARAM);
  const maps = useMaps();
  const camera = useRef<Camera | null>(null);
  const [layers, setLayers] = useState<Layers>(DEFAULT_LAYERS);
  const [listOpen, setListOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("visit");
  const [asking, setAsking] = useState<{ then: () => void } | null>(null);
  const drafts = useDrafts();
  const inspector = useRef<InspectorHandle>(null);
  const list = useRef<HTMLElement>(null);

  const go = useCallback(
    (next: Parameters<typeof writeParams>[1]) => {
      const to = writeParams(new URLSearchParams(query), next).toString();
      startTransition(() => {
        ask(to);
        router.replace(to ? `${pathname}?${to}` : pathname, { scroll: false });
      });
    },
    [ask, query, pathname, router],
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
  const teamOf = (visit: { crew: { cleanerId: string }[] }) => teams.find((t) => visit.crew.some((m) => t.cleanerIds.includes(m.cleanerId))) ?? null;
  const clockOf = (at: number) => clock(at, timezone);
  const mapReady = maps.state === "ready";
  const view: ViewMode = state.view;

  // ── The room there is ──
  const [room, setRoom] = useState(1136);
  const measure = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const read = () => setRoom(Math.round(element.getBoundingClientRect().width));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const wideScreen = useMediaQuery("(min-width: 1024px)", true);
  // Docked needs height as well: on a phone on its side, or at 200% zoom, the sheet reads better.
  const docks = useMediaQuery("(min-width: 700px) and (min-height: 30rem)", true) && room >= NARROW + BESIDE;
  const width = room >= 960 ? WIDE : NARROW;
  const docked = docks && selected !== null;
  // The list stays beside the map while there is room for both; otherwise the map's own List button has it.
  const beside = wideScreen && (!docked || room - width >= 500);
  const compact = beside && docked;

  // ── Which visit is open ──
  const order = useMemo(() => inViewOrder(shown, view), [shown, view]);
  const [was, setWas] = useState<{ jobId: string; index: number } | null>(null);
  const place = selected ? placeIn(order, selected, was?.jobId === selected ? was.index : null) : null;
  if (place && place.index >= 0 && (was?.jobId !== selected || was.index !== place.index)) setWas({ jobId: selected!, index: place.index });

  /** What the keyboard was on when the visit was opened, and where the list was. */
  const opened = useRef<{ from: HTMLElement | null; top: number } | null>(null);
  /** Something typed in the visit and not saved is asked about before it goes. */
  const leave = (then: () => void) => {
    if (drafts.any()) return setAsking({ then });
    setAsking(null);
    then();
  };
  const openVisit = (jobId: string, keyboard: boolean) => {
    if (jobId === selected) return keyboard ? inspector.current?.focus() : undefined;
    leave(() => {
      if (!selected || !opened.current) opened.current = { from: document.activeElement as HTMLElement | null, top: list.current?.scrollTop ?? 0 };
      // Beside the page there is one thing on top at a time: the map's list leaves as the visit docks.
      flushSync(() => {
        if (docks) setSheetOpen(false);
        go({ selected: jobId });
      });
      // The keyboard follows a visit it opened. A click leaves it on the card or pin, ready for the next one.
      if (keyboard && docks) inspector.current?.focus();
    });
  };
  /** The card, pin or button that stands for a visit on the page as it is now. */
  const marker = useCallback((jobId: string) => {
    const from = opened.current?.from;
    const its = (element: Element | null | undefined) => element instanceof HTMLElement && (element.dataset.visit === jobId || (element.dataset.pins ?? "").split(" ").includes(jobId));
    if (from?.isConnected && its(from)) return from;
    const all = [...document.querySelectorAll<HTMLElement>("[data-visit], [data-pins]")];
    return all.find(its) ?? (from?.isConnected && from !== document.body ? from : null) ?? document.querySelector<HTMLElement>("[data-open-list]");
  }, []);
  const close = () =>
    leave(() => {
      const last = selected;
      const active = document.activeElement;
      // Someone already back at work on the page keeps their place.
      const inPanel = !active || active === document.body || Boolean(active.closest("[data-visit-panel]"));
      const top = opened.current?.top;
      flushSync(() => {
        setTab("visit");
        go({ selected: null });
      });
      if (list.current && top !== undefined) list.current.scrollTop = top;
      if (docks && last && inPanel) {
        const target = marker(last);
        target?.focus({ preventScroll: true });
        showIn(list.current, target);
        target?.scrollIntoView({ block: "nearest" });
      }
      if (docks) opened.current = null;
    });

  // Beside a live page Escape closes the visit, unless something nearer the person has it: a menu, a form, a dialog.
  const escape = useRef(close);
  useEffect(() => void (escape.current = close));
  useEffect(() => {
    if (!docked) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const at = event.target instanceof Element ? event.target : null;
      const here = !at || at === document.body || at.closest("main, [data-visit-panel]");
      if (!here || at?.closest('[aria-haspopup][aria-expanded="true"]') || document.querySelector('[role="dialog"][data-open], [role="alertdialog"][data-open]')) return;
      escape.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [docked]);

  // The open visit's row stays in sight in the list beside it, moving the list and never the page.
  useEffect(() => {
    if (selected) showIn(list.current, list.current?.querySelector(`[data-visit="${CSS.escape(selected)}"]`));
  }, [selected, compact, place?.index]);

  const setFilters = (filters: Filters) => go({ filters });
  /** Another day is another set of visits, so the open one is closed with it. "Show that day" on a visit keeps it. */
  const setDay = (day: string | null) => {
    const next = day && now && day === localDate(now, timezone) ? null : day;
    if ((next ?? localDate(now, timezone)) === dayKey) return go({ day: next });
    leave(() => go({ day: next, selected: null }));
  };
  const hidden = selected && data && place && place.index < 0 ? data.visits.find((v) => v.jobId === selected) : undefined;
  const position: Position | null =
    selected && data && place
      ? {
          at: place.index + 1,
          of: order.length,
          previous: place.previous ? () => openVisit(place.previous!.jobId, false) : null,
          next: place.next ? () => openVisit(place.next!.jobId, false) : null,
          outside:
            place.index >= 0
              ? null
              : hidden
                ? { words: "Outside current filters.", back: hidden.cancelled ? { label: "Show cancelled visits", go: () => setFilters({ ...NO_FILTERS, status: "cancelled" }) } : { label: "Clear filters", go: () => setFilters(NO_FILTERS) } }
                : { words: "Not in the list shown.", back: null },
        }
      : null;

  const card = (visit: Visit) => <VisitCard key={visit.jobId} visit={visit} selected={visit.jobId === selected} compact={compact && view === "map"} onSelect={(keyboard) => openVisit(visit.jobId, keyboard)} timezone={timezone} team={teamOf(visit)} />;

  const sideList = (
    <div className="grid gap-3">
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">No visits match.</p> : <ul className={cn("grid", compact ? "gap-1" : "gap-2")}>{shown.map((v) => <li key={v.jobId}>{card(v)}</li>)}</ul>}
      <AddressAttention visits={unmapped} manager={manager} />
    </div>
  );

  const visitPanel = (jobId: Id<"jobs">, dialog: boolean) => (
    <DraftsProvider value={drafts.report}>
      {/* Another company or role starts it again, so nothing the last one could see is carried over. */}
      <VisitInspector
        key={`${companyId}:${role}`}
        ref={inspector}
        jobId={jobId}
        day={(data?.visits.find((v) => v.jobId === jobId) as Row | undefined) ?? null}
        now={now}
        position={position}
        viewedDay={dayKey}
        onDay={(day) => go({ day: day === localDate(now, timezone) ? null : day })}
        tab={tab}
        onTab={setTab}
        onClose={close}
        asking={
          asking
            ? {
                keep: () => {
                  flushSync(() => setAsking(null));
                  // Back to what was being written.
                  [...document.querySelectorAll<HTMLElement>("[data-visit-panel] form :is(input, textarea)")].find((field) => field.getClientRects().length)?.focus({ preventScroll: true });
                },
                discard: () => {
                  setAsking(null);
                  asking.then();
                },
              }
            : null
        }
        dialog={dialog}
      />
    </DraftsProvider>
  );

  return (
    <div ref={measure}>
      <div className={cn("@container/live", docked && "pr-[calc(var(--app-inspector-width)-var(--app-gutter)+1rem)]")}>
        <PageHeader title="Live Jobs" lead="The day’s visits on a map, a board and a list, from the same records. Each visit shows its assignment, progress, Quality and the next step with who owns it. Location is a property’s address, never anyone’s position." />

        {/* Toolbar */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <DayPicker day={dayKey} isToday={!state.day || from === today} timezone={timezone} from={from} onDay={setDay} />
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
            <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-3", beside && "min-h-[36rem] grid-cols-[auto_minmax(0,1fr)]")}>
              {beside ? (
                listOpen ? (
                  <aside ref={list} aria-label="Visits" className={cn("relative grid max-h-[calc(100dvh-14rem)] content-start gap-2 overflow-y-auto p-1", compact ? "w-46" : "w-80")}>
                    <div className="flex items-center justify-between">
                      <p className="text-xs text-muted-foreground">
                        {shown.length} {shown.length === 1 ? "visit" : "visits"}
                        {compact ? "" : ` · as of ${clock(data.asOf, timezone)}`}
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
                <div className="grid content-start gap-2">
                  <VisitMap
                    maps={maps.maps}
                    visits={shown}
                    selected={selected}
                    onSelect={openVisit}
                    layers={layers}
                    coverage={data.coverage}
                    teamOf={teamOf}
                    clockOf={clockOf}
                    fitKey={dayKey}
                    camera={camera}
                    className={cn("rounded-2xl border border-border bg-muted", wideScreen ? "h-[calc(100dvh-14rem)] min-h-[28rem]" : "h-[calc(100dvh-12rem)] min-h-[24rem]")}
                  >
                    <LayerControls layers={layers} onChange={setLayers} />
                    {!beside ? (
                      <div className="pointer-events-auto">
                        <Button variant="outline" size="xs" data-open-list onClick={() => setSheetOpen(true)}>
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
                </div>
              ) : maps.state === "loading" ? (
                <Skeleton className="h-[calc(100dvh-14rem)] min-h-[24rem] rounded-2xl" aria-label="Loading the map" />
              ) : (
                <div className="grid content-start gap-2">{beside && listOpen ? <p className="text-sm text-muted-foreground">The list on the left has every visit.</p> : sideList}</div>
              )}
            </div>
          </>
        ) : (
          <>
            {view === "board" ? <BoardView visits={shown} card={card} /> : <ListView visits={shown} card={card} />}
            <div className="mt-4">
              <AddressAttention visits={unmapped} manager={manager} />
            </div>
          </>
        )}

        <p className="mt-5 max-w-3xl text-xs leading-relaxed text-muted-foreground">
          The map shows where properties are, never where people are: there is no tracking. A check-in position, when the phone gives one, is recorded once on the time record and is never proof of the work. Quality reviews every submitted visit; a review that is blocked or failed stays unreviewed until it runs or a person reviews it.
        </p>
      </div>

      {docked ? (
        <Docked width={width} onAway={() => (opened.current = null)}>
          {visitPanel(selected, false)}
        </Docked>
      ) : null}
      <OneSheet
        visit={docks ? null : selected}
        aside={recordOpen}
        list={sheetOpen && !beside && view === "map" && mapReady}
        title={`${shown.length} ${shown.length === 1 ? "visit" : "visits"}`}
        inspector={inspector}
        marker={marker}
        onClose={(what) => (what === "visit" ? close() : setSheetOpen(false))}
        renderVisit={(jobId) => visitPanel(jobId, true)}
        renderList={() => sideList}
      />
    </div>
  );
}

/** Brings a row into view inside its own list. The page around it does not move. */
function showIn(list: HTMLElement | null, row: Element | null | undefined) {
  if (!list || !(row instanceof HTMLElement) || !list.contains(row)) return;
  const [box, at] = [list.getBoundingClientRect(), row.getBoundingClientRect()];
  if (at.top < box.top + 8) list.scrollTop -= box.top + 8 - at.top;
  else if (at.bottom > box.bottom - 8) list.scrollTop += at.bottom - box.bottom + 8;
}

/**
 * The visit at the page's right edge, from the header to the foot. It is not a dialog: the page beside it stays live and
 * makes room for it (--app-inspector-width). It is placed on the app's frame rather than inside the page, whose own
 * container would otherwise hold a fixed box to itself.
 */
function Docked({ width, onAway, children }: { width: number; /** It has gone, however that came about. */ onAway: () => void; children: ReactNode }) {
  const [frame, setFrame] = useState<Element | null>(null);
  const find = useCallback((element: HTMLElement | null) => {
    if (element) setFrame(element.closest("[data-operator]") ?? document.body);
  }, []);
  const panel = useRef<HTMLElement>(null);
  // Measured once it is on the frame: the one drawn before that is another element.
  useLayoutVariable("--app-inspector-width", panel, frame !== null, (element) => element.getBoundingClientRect().width);
  const away = useRef(onAway);
  useEffect(() => void (away.current = onAway));
  useEffect(() => () => away.current(), []);
  const body = (
    <aside
      ref={panel}
      aria-label="Visit details"
      data-visit-panel
      style={{ width }}
      className="right-app-content fixed top-(--app-chrome-height) bottom-0 z-header border-l border-line bg-card text-foreground shadow-[-18px_0_36px_-28px_rgb(39_19_86/0.4)] motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in motion-safe:slide-in-from-right-10"
    >
      {children}
    </aside>
  );
  return (
    <>
      <span ref={find} hidden />
      {frame ? createPortal(body, frame) : body}
    </>
  );
}

/**
 * The one sheet a narrow screen has, for the map's list and for a visit. A visit opened from the list takes its place in
 * the same sheet and gives it back on closing, so two are never open. While the full record is open over the page the
 * sheet steps aside, with everything in it kept, and comes back after.
 */
function OneSheet({ visit, list, aside, title, inspector, marker, onClose, renderVisit, renderList }: { visit: Id<"jobs"> | null; list: boolean; aside: boolean; title: string; inspector: React.RefObject<InspectorHandle | null>; marker: (jobId: string) => HTMLElement | null; onClose: (what: "visit" | "list") => void; renderVisit: (jobId: Id<"jobs">) => ReactNode; renderList: () => ReactNode }) {
  const wanted = visit ? "visit" : list ? "list" : null;
  const open = wanted !== null && !aside;
  // What it last showed is kept while it slides away.
  const [last, setLast] = useState<{ what: "visit" | "list"; visit: Id<"jobs"> | null }>({ what: "list", visit: null });
  if (wanted && (last.what !== wanted || (visit && last.visit !== visit))) setLast({ what: wanted, visit: visit ?? last.visit });
  const showing = wanted ?? last.what;
  const shownVisit = visit ?? last.visit;
  const popup = useRef<HTMLDivElement>(null);
  /** The button that opened the full record, for the keyboard to come back to. */
  const stepped = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!aside) return;
    return () => void requestAnimationFrame(() => (stepped.current = null));
  }, [aside]);
  // Swapping what an open sheet shows moves the keyboard with it. Opening and closing one is the sheet's own.
  const before = useRef<{ open: boolean; what: string | null }>({ open: false, what: null });
  useEffect(() => {
    const was = before.current;
    before.current = { open, what: wanted };
    if (!open || !was.open || was.what === wanted) return;
    if (wanted === "visit") return inspector.current?.focus();
    const row = last.visit ? popup.current?.querySelector<HTMLElement>(`[data-visit="${CSS.escape(last.visit)}"]`) : null;
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "center" });
  }, [open, wanted, inspector, last.visit]);
  return (
    <Sheet open={open} onOpenChange={(next) => (next || !wanted ? undefined : onClose(wanted))}>
      <SheetPopup
        ref={popup}
        side="bottom"
        showCloseButton={showing === "list"}
        data-visit-panel={showing === "visit" ? "" : undefined}
        portalProps={{ keepMounted: visit !== null }}
        initialFocus={() => {
          if (stepped.current?.isConnected) return stepped.current;
          if (wanted !== "visit") return true;
          inspector.current?.focus();
          return false;
        }}
        finalFocus={() => (aside ? false : last.what === "visit" && last.visit ? (marker(last.visit) ?? true) : true)}
        onFocus={(event) => {
          if (!aside) stepped.current = event.target;
        }}
        className={cn("overflow-hidden rounded-t-2xl bg-card", showing === "visit" ? "h-[88dvh]" : "max-h-[75dvh]")}
      >
        {showing === "visit" && shownVisit ? (
          <>
            <span aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
            <div className="min-h-0 flex-1">{renderVisit(shownVisit)}</div>
          </>
        ) : (
          <>
            <SheetTitle className="px-4 pt-4 text-sm font-semibold">{title}</SheetTitle>
            <div className="overflow-y-auto px-4 pt-2 pb-6">{renderList()}</div>
          </>
        )}
      </SheetPopup>
    </Sheet>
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
      <dl className="grid grid-cols-3 gap-2 @2xl/live:grid-cols-6">
        {SUMMARY_DEFS.map((d) => {
          const value = summary[d.key];
          const inner = (
            <>
              <dt className="truncate text-2xs text-muted-foreground">{d.label}</dt>
              <dd className="text-lg font-semibold text-strong tabular-nums">{value}</dd>
            </>
          );
          return d.key === "needsAttention" ? (
            <button key={d.key} type="button" onClick={onAttention} aria-pressed={attention} title={d.def} className={cn("rounded-xl border px-2.5 py-2 text-left @3xl/live:px-3 focus-visible:outline-2 focus-visible:outline-brand-500", attention ? "border-warning bg-warning/10" : value ? "border-warning/50 bg-card" : "border-border bg-card")}>
              {inner}
            </button>
          ) : (
            <div key={d.key} title={d.def} className="rounded-xl border border-border bg-card px-2.5 py-2 @3xl/live:px-3">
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

// ── Cards, board and list ───────────────────────────────────────────────────────────────────────────

const GLOW = "border-brand-500 ring-2 ring-brand-500/30 shadow-[0_0_0_5px_rgb(104_56_239/0.08),0_12px_28px_-16px_rgb(104_56_239/0.55)]";

/** One visit, whole or, beside an open one, just enough to tell visits apart. The whole card opens it. */
function VisitCard({ visit, selected, compact, onSelect, timezone, team }: { visit: Visit; selected: boolean; compact: boolean; onSelect: (keyboard: boolean) => void; timezone: string; team: { name: string; color: string } | null }) {
  const f = visit.field;
  const issue = visit.openReports.find((r) => r.status === "awaiting_decision");
  const shape = shapeOf(visit);
  return (
    <button
      type="button"
      data-visit={visit.jobId}
      onClick={(event) => onSelect(event.detail === 0)}
      aria-pressed={selected}
      className={cn(
        "grid w-full gap-1.5 rounded-xl border text-left text-sm focus-visible:outline-2 focus-visible:outline-brand-500",
        compact ? "p-2" : "bg-card p-3 hover:border-brand-500/50",
        selected ? cn(GLOW, "bg-card") : compact ? "border-transparent hover:bg-state-hover" : f.attention.length ? "border-warning/50" : "border-border",
      )}
    >
      <span className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0" title={SHAPE_WORDS[shape]}>
          <ShapeIcon shape={shape} size={compact ? 16 : 18} />
          <span className="sr-only">{SHAPE_WORDS[shape]}.</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-strong">{visit.customer ?? "Unknown customer"}</span>
          <span className="block truncate text-xs text-muted-foreground tabular-nums">{compact ? `${clock(visit.startsAt, timezone)} · ${visit.serviceType}` : (f.street ?? f.propertyLabel ?? "No address")}</span>
        </span>
        {visit.cancelled ? (
          <Badge variant="outline" size="sm">
            Cancelled
          </Badge>
        ) : null}
      </span>
      {compact ? null : (
        <>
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
        </>
      )}
    </button>
  );
}

function BoardView({ visits, card }: { visits: Visit[]; card: (v: Visit) => ReactNode }) {
  // The columns wrap to the room there is, so a visit docked beside them never makes the board scroll sideways.
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(13rem,100%),1fr))] gap-3">
      {boardColumns(visits).map((col) => (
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

function ListView({ visits, card }: { visits: Visit[]; card: (v: Visit) => ReactNode }) {
  if (visits.length === 0) return <p className="text-sm text-muted-foreground">No visits match these filters.</p>;
  return <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(19rem,100%),1fr))] gap-2">{visits.map((v) => <li key={v.jobId}>{card(v)}</li>)}</ul>;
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
