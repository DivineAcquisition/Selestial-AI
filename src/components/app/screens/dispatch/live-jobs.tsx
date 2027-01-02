"use client";

/**
 * Dispatch › Live Jobs: one day of visits as a map, a board and a list, all reading the same records
 * (api.fieldOps.day). The day, the filters, the view and the selected visit live in the address, so switching
 * views keeps the visit open and a link opens the same screen.
 *
 * It is laid out as every list of records is (../../records/list.tsx). A selected visit (./live/inspector.tsx) stands at the
 * right of the map, the board or the list where the page has room for both; the map gives up the list beside it, not its size.
 * Where there is no room it slides over the page, and on a phone it comes from the bottom. Previous and Next move through the
 * list without closing it. Nothing opens one but a person or a link, and no update changes which it is. There is one sheet, for
 * the visit and for the map's list where that has no room of its own, so there is never a dialog over a dialog.
 * Without a map (no key, a refused key, an outage) the list carries on: a map problem blocks nothing.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { startTransition, Suspense, useCallback, useEffect, useMemo, useOptimistic, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { canManage, useCompany } from "@/components/app/company";
import { DETAIL_PARAM } from "@/components/app/detail-panel";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Side } from "@/components/app/agreements/look";
import { LayoutToggle, NoMatches } from "@/components/app/agentic/list-toolbar";
import { EmptyState } from "@/components/app/agentic";
import { Modal } from "@/components/app/modal";
import { RecordSplitView, useRoom } from "@/components/app/records/inspector";
import { RecordBox, RecordCount, RecordFilters, RecordHeading, RecordRow, RecordRows, RecordSearch, RecordStatus, RecordTools, RecordViews } from "@/components/app/records/list";
import { NewVisitForm } from "@/components/app/screens/forms";
import { useNow } from "@/components/app/use-now";
import { Plus } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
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
  boardColumns,
  dayViewOf,
  dayViews,
  EXECUTION_WORDS,
  extraFilters,
  inViewOrder,
  NO_FILTERS,
  placeIn,
  QUALITY_LOOK,
  QUALITY_OPTIONS,
  readParams,
  searchVisits,
  STAGES,
  SUMMARY_DEFS,
  VIEWS,
  visible,
  writeParams,
  type Filters,
  type ViewMode,
} from "./live/logic";
import { DEFAULT_LAYERS, Legend, ShapeIcon, useMaps, useMediaQuery, VisitMap, type Camera, type Layers } from "./live/map";
import { shapeOf, SHAPE_WORDS } from "./live/logic";
import { arrivalLabel, Incomplete } from "./shared";

type Day = FunctionReturnType<typeof api.fieldOps.day>;
type Visit = Day["visits"][number];

const TEAM_COLORS = ["#5126c7", "#0f766e", "#b45309", "#be185d", "#1d4ed8", "#4d7c0f", "#9f1239", "#334155"];

const LIVE = "/app/agents/dispatch/live-jobs";
/** How wide the open visit is, in pixels, where it comes over the page from the right. */
const PANEL = 480;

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
  // Words typed to find a visit are a person's name or an address, so they stay on the page and never go into its address.
  const [find, setFind] = useState("");
  const [filtering, setFiltering] = useState(false);
  const [adding, setAdding] = useState(false);
  const { room, marker } = useRoom();
  const drafts = useDrafts();
  const inspector = useRef<InspectorHandle>(null);
  const list = useRef<HTMLElement>(null);

  const go = useCallback(
    (next: Parameters<typeof writeParams>[1], step: "push" | "replace" = "replace") => {
      const to = writeParams(new URLSearchParams(query), next).toString();
      startTransition(() => {
        ask(to);
        router[step](to ? `${pathname}?${to}` : pathname, { scroll: false });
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
  const shown = useMemo(() => (data ? searchVisits(visible(data.visits, state.filters, teams), find) : []), [data, state.filters, teams, find]);
  const views = useMemo(() => dayViews(data?.visits ?? [], state.filters, teams), [data, state.filters, teams]);
  const all = views.find((one) => one.id === "all")!.count;
  const unmapped = shown.filter((v) => !v.field.point);
  const selected = state.selected as Id<"jobs"> | null;
  /** The open visit stands beside the page. Otherwise it comes over it, once it is known there is no room. */
  const inline = Boolean(selected) && room === true;
  const teamOf = (visit: { crew: { cleanerId: string }[] }) => teams.find((t) => visit.crew.some((m) => t.cleanerIds.includes(m.cleanerId))) ?? null;
  const clockOf = (at: number) => clock(at, timezone);
  const mapReady = maps.state === "ready";
  const view: ViewMode = state.view;

  // The list stands beside the map where the map is still large with it there. Otherwise the map's own List button has it.
  const beside = useMediaQuery("(min-width: 1280px)", true);
  // From the right where there is width for it and height to read it in. On a phone, on its side too, from the bottom.
  const fromRight = useMediaQuery("(min-width: 700px) and (min-height: 30rem)", true);

  // ── Which visit is open ──
  const order = useMemo(() => inViewOrder(shown, view), [shown, view]);
  const [was, setWas] = useState<{ jobId: string; index: number } | null>(null);
  const place = selected ? placeIn(order, selected, was?.jobId === selected ? was.index : null) : null;
  if (place && place.index >= 0 && (was?.jobId !== selected || was.index !== place.index)) setWas({ jobId: selected!, index: place.index });

  /** The card or pin a person opened the visit from. */
  const opened = useRef<HTMLElement | null>(null);
  /** Something typed in the visit and not saved is asked about before it goes. */
  const leave = (then: () => void) => {
    if (drafts.any()) return setAsking({ then });
    setAsking(null);
    then();
  };
  const openVisit = (jobId: string) => {
    if (jobId === selected) return;
    leave(() => {
      if (!selected) {
        opened.current = document.activeElement as HTMLElement | null;
        setTab("visit");
      }
      // Opening one adds a step to go back from. Moving to another, and closing, don't pile more on.
      go({ selected: jobId }, selected ? "replace" : "push");
    });
  };
  const close = () => leave(() => go({ selected: null }));
  /** Where the keyboard goes when the visit closes: the card or pin of the visit it ended on, in sight. */
  const back = useCallback((jobId: string) => {
    const from = opened.current;
    const its = (element: Element | null) => element instanceof HTMLElement && (element.dataset.visit === jobId || (element.dataset.pins ?? "").split(" ").includes(jobId));
    const onPage = [...document.querySelectorAll<HTMLElement>("main [data-visit], main [data-pins]")];
    const target = (from?.isConnected && its(from) ? from : onPage.find(its)) ?? (from?.isConnected && from !== document.body ? from : null) ?? document.querySelector<HTMLElement>("[data-open-list]");
    showIn(list.current, target);
    if (target?.dataset.visit) target.scrollIntoView({ block: "nearest" });
    return target;
  }, []);

  const focusIn = useCallback(() => inspector.current?.focus(), []);

  // The open visit's row stays in sight in the list, moving the list and never the page.
  useEffect(() => {
    if (selected) showIn(list.current, list.current?.querySelector(`[data-visit="${CSS.escape(selected)}"]`));
  }, [selected, place?.index]);

  const setFilters = (filters: Filters) => go({ filters });
  const clear = () => (setFind(""), setFilters(NO_FILTERS));
  const narrowed = Boolean(find.trim()) || extraFilters(state.filters) > 0 || dayViewOf(state.filters) !== "all";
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
          previous: place.previous ? () => openVisit(place.previous!.jobId) : null,
          next: place.next ? () => openVisit(place.next!.jobId) : null,
          outside:
            place.index >= 0
              ? null
              : hidden
                ? { words: "Outside current filters.", back: hidden.cancelled ? { label: "Show cancelled visits", go: () => setFilters({ ...NO_FILTERS, status: "cancelled" }) } : { label: "Clear filters", go: clear } }
                : { words: "Not in the list shown.", back: null },
        }
      : null;

  const card = (visit: Visit) => <VisitCard key={visit.jobId} visit={visit} selected={visit.jobId === selected} onSelect={() => openVisit(visit.jobId)} timezone={timezone} team={teamOf(visit)} />;

  const sideList = (
    <div className="grid gap-3">
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">No visits match.</p> : <ul className="grid gap-2">{shown.map((v) => <li key={v.jobId}>{card(v)}</li>)}</ul>}
      <AddressAttention visits={unmapped} manager={manager} />
    </div>
  );

  const visitPanel = (jobId: Id<"jobs">) => (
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
        dialog={!inline}
      />
    </DraftsProvider>
  );

  const warn = "rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-sm text-strong";
  const day = state.day ? `on ${dayName(from, timezone)}` : "today";
  const listBeside = beside && !inline;
  const chips = chipsOf(state.filters, data, setFilters);

  const map = (
    <>
      {maps.state === "unavailable" ? (
        <p role="status" className="mb-3 rounded-xl border border-border bg-muted px-3 py-2 text-sm">
          {UNAVAILABLE_WORDS[maps.why]} Every visit is in the list below. {manager ? UNAVAILABLE_FIX[maps.why] : ""}
        </p>
      ) : null}
      <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-3", listBeside && "min-h-[36rem] grid-cols-[auto_minmax(0,1fr)]")}>
        {listBeside ? (
          listOpen ? (
            <aside ref={list} aria-label="Visits" className={"relative grid max-h-[calc(100dvh-var(--app-chrome-height)-2rem)] w-72 content-start gap-2 overflow-y-auto p-1"}>
              <div className="flex items-center justify-between">
                <p className="text-xs text-muted-foreground">
                  {shown.length} {shown.length === 1 ? "visit" : "visits"}
                  {data ? ` · as of ${clock(data.asOf, timezone)}` : ""}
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

        {mapReady && data ? (
          <div className="grid content-start gap-2">
            <VisitMap
              maps={maps.maps}
              visits={shown}
              selected={selected}
              onSelect={openVisit}
              covered={inline ? 0 : fromRight ? PANEL : null}
              layers={layers}
              coverage={data.coverage}
              teamOf={teamOf}
              clockOf={clockOf}
              fitKey={dayKey}
              camera={camera}
              className="h-[calc(100dvh-var(--app-chrome-height)-2rem)] min-h-[26rem] rounded-2xl border border-border bg-muted"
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
          <Skeleton className="h-[calc(100dvh-var(--app-chrome-height)-2rem)] min-h-[26rem] rounded-2xl" aria-label="Loading the map" />
        ) : (
          <div className="grid content-start gap-2">{listBeside && listOpen ? <p className="text-sm text-muted-foreground">The list on the left has every visit.</p> : sideList}</div>
        )}
      </div>
    </>
  );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @6xl/main:gap-5">
      <RecordHeading
        path={LIVE}
        action={
          <Button variant="primary" size="lg" onClick={() => setAdding(true)}>
            <Plus aria-hidden /> New visit
          </Button>
        }
      />
      {sms && sms.state !== "ready" ? (
        <p role="status" className={warn}>
          Texting is not ready, so reminders and check-in texts do not reach cleaners: {sms.blockers.map((blocker) => blocker.words).join(" ")} Call them, and record what they tell you here.
        </p>
      ) : null}
      {data?.dispatchPaused ? <p className={warn}>Dispatch is paused: open places are not offered on their own.</p> : null}
      {data?.qualityPaused ? <p className={warn}>Quality is paused: submitted visits wait unreviewed, and none of them counts as passed.</p> : null}
      {data?.truncated ? <Incomplete what="visits" shown={data.visits.length} total={data.total} /> : null}

      <RecordViews
        label="Visits to show"
        views={data ? views : views.map(({ id, label, hint }) => ({ id, label, hint }))}
        at={dayViewOf(state.filters)}
        onPick={(id) => setFilters({ ...state.filters, attention: id === "attention", status: id === "all" || id === "attention" ? "all" : id })}
      />

      <RecordSplitView
        openId={selected}
        label="Visit"
        back="Live Jobs"
        onClose={close}
        room={room}
        marker={marker}
        bare
        sheet={false}
        returnTo={back}
        focusIn={focusIn}
        list={
          <>
            <RecordBox
              label="Visits of the day"
              className={view === "list" ? undefined : "mb-4"}
              tools={
                <>
                  <RecordTools search={<RecordSearch label="Search jobs" placeholder="Client, address or cleaner" value={find} onChange={setFind} />} filters={extraFilters(state.filters)} onFilters={() => setFiltering(true)}>
                    <DayPicker day={dayKey} isToday={!state.day || from === today} timezone={timezone} from={from} onDay={setDay} />
                    <LayoutToggle label="Layout" value={view} options={VIEWS} onChange={(next) => go({ view: next })} />
                  </RecordTools>
                  <RecordFilters on={chips} onClear={clear} />
                </>
              }
            >
              {data === undefined ? (
                <div className="p-4 pt-0">
                  <Skeleton className="h-96 rounded-2xl" />
                </div>
              ) : data.visits.length === 0 ? (
                <div className="border-t border-[rgb(33_26_53/.08)] p-4 dark:border-white/10">
                  <EmptyState title={`No visits are scheduled ${day}.`} detail="Choose another day, or add a visit to this one." />
                </div>
              ) : shown.length === 0 ? (
                <div className="border-t border-[rgb(33_26_53/.08)] p-4 dark:border-white/10">
                  <NoMatches onClear={clear} />
                </div>
              ) : view === "list" ? (
                <RecordRows label="Visits" columns={["Client", "Arrival", "Next", "Status"]}>
                  {shown.map((visit) => (
                    <VisitRow key={visit.jobId} visit={visit} on={visit.jobId === selected} onOpen={() => openVisit(visit.jobId)} timezone={timezone} />
                  ))}
                </RecordRows>
              ) : null}
              <RecordCount slim={view !== "list" && shown.length > 0} action={data ? <span>As of {clock(data.asOf, timezone)}</span> : null}>{data ? (narrowed ? `${shown.length} of ${all} ${all === 1 ? "job" : "jobs"}` : `${shown.length} ${shown.length === 1 ? "job" : "jobs"}`) : ""}</RecordCount>
            </RecordBox>
            {!data || data.visits.length === 0 ? null : view === "map" ? map : view === "board" ? shown.length ? <BoardView visits={shown} card={card} /> : null : null}
            {data && view !== "map" && unmapped.length ? (
              <div className="mt-4">
                <AddressAttention visits={unmapped} manager={manager} />
              </div>
            ) : null}
          </>
        }
      >
        {selected && inline ? (
          <div data-visit-panel="" className="h-full">
            {visitPanel(selected)}
          </div>
        ) : null}
      </RecordSplitView>

      <div className="grid max-w-3xl gap-2 text-xs leading-relaxed text-muted-foreground">
        <Counted />
        <p>
          The map shows where properties are, never where people are: there is no tracking. A check-in position, when the phone gives one, is recorded once on the time record and is never proof of the work. Quality reviews every submitted visit; a review that is blocked or failed stays unreviewed until it runs or a person reviews it.
        </p>
      </div>

      <OneSheet
        side={fromRight ? "right" : "bottom"}
        visit={room === false ? selected : null}
        aside={recordOpen}
        list={sheetOpen && !beside && !inline && view === "map" && mapReady}
        title={`${shown.length} ${shown.length === 1 ? "visit" : "visits"}`}
        inspector={inspector}
        back={back}
        onClose={(what) => (what === "visit" ? close() : setSheetOpen(false))}
        renderVisit={visitPanel}
        renderList={() => sideList}
      />
      <FiltersPanel open={filtering} onClose={() => setFiltering(false)} filters={state.filters} onChange={setFilters} data={data} shown={shown.length} />
      <Modal open={adding} onClose={() => setAdding(false)} title="Add a visit" description="A visit is a promise to the customer. It is staffed only when every cleaner it needs has accepted.">
        <NewVisitForm onDone={() => setAdding(false)} />
      </Modal>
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

/** The page behind an open visit is faded, not hidden: the pins stay readable through it. */
const FADE = { "--scrim": "rgb(26 18 48 / 0.34)" } as React.CSSProperties;

/**
 * The one sheet over the page, for a visit and for the map's list on a narrow screen. A visit opened from the list takes
 * its place in the same sheet and gives it back on closing, so two are never open. While the full record is open over the
 * page the sheet steps aside, with everything in it kept, and comes back after.
 */
function OneSheet({ side, visit, list, aside, title, inspector, back, onClose, renderVisit, renderList }: { side: "right" | "bottom"; visit: Id<"jobs"> | null; list: boolean; aside: boolean; title: string; inspector: React.RefObject<InspectorHandle | null>; back: (jobId: string) => HTMLElement | null; onClose: (what: "visit" | "list") => void; renderVisit: (jobId: Id<"jobs">) => ReactNode; renderList: () => ReactNode }) {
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
        side={side}
        showCloseButton={showing === "list"}
        data-visit-panel={showing === "visit" ? "" : undefined}
        portalProps={{ keepMounted: visit !== null, style: FADE }}
        initialFocus={() => {
          if (stepped.current?.isConnected) return stepped.current;
          if (wanted !== "visit") return true;
          inspector.current?.focus();
          return false;
        }}
        finalFocus={() => (aside ? false : last.what === "visit" && last.visit ? (back(last.visit) ?? true) : true)}
        onFocus={(event) => {
          if (!aside) stepped.current = event.target;
        }}
        style={side === "right" ? { maxWidth: PANEL } : undefined}
        className={cn("overflow-hidden bg-card", side === "bottom" && cn("rounded-t-2xl", showing === "visit" ? "h-[88dvh]" : "max-h-[75dvh]"))}
      >
        {showing === "visit" && shownVisit ? (
          <>
            {side === "bottom" ? <span aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" /> : null}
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
    // On a narrow page its pieces wrap with the tools beside it, so the day and the layout share a line.
    <div className="contents @2xl/records:flex @2xl/records:flex-wrap @2xl/records:items-center @2xl/records:gap-2">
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

const nameOf = (rows: readonly { id: string; label?: string; name?: string }[] | undefined, id: string, fallback: string) => {
  const row = rows?.find((entry) => entry.id === id);
  return row?.label ?? row?.name ?? fallback;
};

/** What narrows the day besides its view, each with a press to take it off. */
function chipsOf(filters: Filters, data: Day | undefined, set: (filters: Filters) => void): { label: string; clear: () => void }[] {
  return [
    ...(filters.area !== "all" ? [{ label: nameOf(data?.filters.areas, filters.area, "One area"), clear: () => set({ ...filters, area: "all" }) }] : []),
    ...(filters.team !== "all" ? [{ label: nameOf(data?.filters.teams, filters.team, "One team"), clear: () => set({ ...filters, team: "all" }) }] : []),
    ...(filters.service !== "all" ? [{ label: filters.service, clear: () => set({ ...filters, service: "all" }) }] : []),
    ...(filters.quality !== "all" ? [{ label: `Quality: ${nameOf(QUALITY_OPTIONS, filters.quality, filters.quality).toLowerCase()}`, clear: () => set({ ...filters, quality: "all" }) }] : []),
    // Both can be on from an older link. The view says the status, so the other is said here.
    ...(filters.attention && filters.status !== "all" ? [{ label: "Needs attention", clear: () => set({ ...filters, attention: false }) }] : []),
  ];
}

function FiltersPanel({ open, onClose, filters, onChange, data, shown }: { open: boolean; onClose: () => void; filters: Filters; onChange: (filters: Filters) => void; data: Day | undefined; shown: number }) {
  const fields: { key: "area" | "team" | "service" | "quality"; label: string; options: { value: string; label: string }[] }[] = [
    { key: "area", label: "Area", options: [{ value: "all", label: "Every area" }, ...(data?.filters.areas ?? []).map((a) => ({ value: a.id as string, label: `${a.label} (${a.count})` }))] },
    { key: "team", label: "Team", options: [{ value: "all", label: "Every team" }, ...(data?.filters.teams ?? []).map((t) => ({ value: t.id as string, label: t.name }))] },
    { key: "service", label: "Service", options: [{ value: "all", label: "Every service" }, ...(data?.filters.serviceTypes ?? []).map((s) => ({ value: s, label: s }))] },
    { key: "quality", label: "Quality", options: QUALITY_OPTIONS.map((q) => ({ value: q.id, label: q.label })) },
  ];
  return (
    <Side open={open} onClose={onClose} title="Filters" lead="What you pick stays in the page’s address, so you can keep or share it.">
      <div className="grid gap-5">
        {fields.map((field) => (
          <Field key={field.key} label={field.label}>
            <Select value={filters[field.key]} onValueChange={(next) => onChange({ ...filters, [field.key]: next || "all" })} options={field.options} searchable="auto" />
          </Field>
        ))}
        <Button variant="primary" size="lg" onClick={onClose}>
          Show {shown}
        </Button>
      </div>
    </Side>
  );
}

/** What each count means, for whoever asks. */
function Counted() {
  return (
    <details>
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

/** One visit on one line. Why it needs a person is under the client; the rest is on the visit. */
function VisitRow({ visit, on, onOpen, timezone }: { visit: Visit; on: boolean; onOpen: () => void; timezone: string }) {
  const f = visit.field;
  const at = clock(visit.startsAt, timezone);
  const window = visit.arrivalEndsAt > visit.startsAt ? `${at} to ${clock(visit.arrivalEndsAt, timezone)}` : at;
  const crew = visit.crew.length ? visit.crew.map((c) => c.name).join(", ") : visit.cancelled ? "" : "Nobody yet";
  const places = visit.requiredCrew > 1 || !visit.crew.length ? `, ${visit.acceptedCrew} of ${visit.requiredCrew}` : "";
  const label = visit.cancelled ? "Cancelled" : (STAGES.find((stage) => stage.id === f.stage)?.label ?? EXECUTION_WORDS[f.dims.execution]);
  const tone = visit.cancelled ? "quiet" : f.attention.length ? "yours" : f.stage === "completed" ? "done" : f.stage === "unconfirmed" ? "quiet" : "going";
  return (
    <RecordRow
      id={visit.jobId}
      marks={{ "data-visit": visit.jobId }}
      name={visit.customer ?? "Unknown customer"}
      detail={`${visit.serviceType} · ${f.street ?? f.propertyLabel ?? "No address"}`}
      brief={`${window} · ${crew}${places}`}
      note={f.attention.length ? `${f.attention[0]!.words}${f.attention.length > 1 ? ` (+${f.attention.length - 1})` : ""}` : null}
      cells={[
        {
          label: "Arrival and cleaner",
          value: (
            <>
              <span className="block tabular-nums">{window}</span>
              <span className="block text-muted-foreground">
                {crew}
                {places}
              </span>
            </>
          ),
        },
        {
          label: "Next",
          value: f.next ? (
            <span className="grid justify-items-start gap-1">
              <OwnerChip owner={f.next.owner} />
              <span className="line-clamp-2">{f.next.words}</span>
            </span>
          ) : null,
        },
      ]}
      status={
        <span className="grid gap-1">
          <RecordStatus tone={tone} label={label} title={SHAPE_WORDS[shapeOf(visit)]} />
          {/* Until a visit is submitted Quality has nothing to say about it. */}
          {f.dims.quality.state === "not_submitted" ? null : <span className="text-xs text-muted-foreground">Quality: {QUALITY_LOOK[f.dims.quality.state].label.toLowerCase()}</span>}
        </span>
      }
      on={on}
      onOpen={onOpen}
    />
  );
}

/** One visit. The whole card opens it. */
function VisitCard({ visit, selected, onSelect, timezone, team }: { visit: Visit; selected: boolean; onSelect: () => void; timezone: string; team: { name: string; color: string } | null }) {
  const f = visit.field;
  const issue = visit.openReports.find((r) => r.status === "awaiting_decision");
  const shape = shapeOf(visit);
  return (
    <button
      type="button"
      data-visit={visit.jobId}
      data-record={visit.jobId}
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "grid w-full gap-1.5 rounded-xl white-box p-3 text-left text-sm hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500",
        selected ? GLOW : f.attention.length ? "border-brand-500/35" : "",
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

function BoardView({ visits, card }: { visits: Visit[]; card: (v: Visit) => ReactNode }) {
  // The columns wrap to the room there is, so the board never scrolls sideways.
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

/** Visits whose property is not on the map, each with why, so none is silently missing from it. */
function AddressAttention({ visits, manager }: { visits: Visit[]; manager: boolean }) {
  const { companyId } = useCompany();
  const locate = useMutation(api.fieldOps.locate);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState<string | null>(null);
  if (visits.length === 0) return null;
  const lookable = visits.filter((v) => v.field.unmapped && v.field.unmapped.why !== "address_incomplete");
  return (
    <section aria-label="Address needs attention" className="grid gap-2 rounded-xl white-box p-3">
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
