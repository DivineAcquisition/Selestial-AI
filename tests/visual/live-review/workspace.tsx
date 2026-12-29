/**
 * Live Jobs as it is today (src/components/app/screens/dispatch/live-jobs.tsx), in the app's own frame, with one of the
 * three options over it or beside it. The toolbar, filters, figures, cards, map and shared-address chooser are the app's.
 */
import { useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { CompanyProvider, canManage } from "@/components/app/company";
import { AppShell, PageHeader } from "@/components/app/shell";
import { Sidebar, SidebarStateProvider } from "@/components/app/sidebar";
import { CommandPaletteProvider } from "@/components/app/command-palette";
import { NavOwnerProvider } from "@/components/app/nav-owner";
import { UpgradeProvider } from "@/components/app/billing/entitlements";
import { Button } from "@/components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { clock, localDate } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { SHAPE_WORDS, shapeOf, STAGES, VIEWS, visible, type VisitLike } from "../../../src/components/app/screens/dispatch/live/logic";
import { DEFAULT_LAYERS, Legend, ShapeIcon, useMaps, useMediaQuery, VisitMap } from "../../../src/components/app/screens/dispatch/live/map";
import { AddressAttention, DayPicker, FiltersBar, LayerControls, Summary, VisitCard } from "./app-parts";
import { COMPANY, DAY_FROM, NOW, TIMEZONE, UPDATE_AT, type Visit, type VisitDetail } from "./data";
import { BookingSheet } from "./option-a";
import { putMapBack } from "./mocks/maps";
import { DockedInspector, InspectorSheet } from "./option-b";
import { TimelineCard } from "./option-c";
import type { PanelProps } from "./parts";
import { change, read, useReview, type Tab } from "./store";

const COMPANY_ID = "company_review" as Id<"companies">;

export function Frame() {
  const { role } = useReview();
  return (
    <CompanyProvider company={{ companyId: COMPANY_ID, name: COMPANY, timezone: TIMEZONE, role, userId: "user_review" }}>
      <UpgradeProvider>
        <NavOwnerProvider>
          <SidebarStateProvider userId="user_review" companyId="company_review">
            <CommandPaletteProvider>
              <Workspace />
            </CommandPaletteProvider>
          </SidebarStateProvider>
        </NavOwnerProvider>
      </UpgradeProvider>
    </CompanyProvider>
  );
}

function Workspace() {
  const { design, selected, role, view, filters, scenario, said, quiet, expanded } = useReview();
  const now = scenario.updated ? UPDATE_AT : NOW;
  const desktop = useMediaQuery("(min-width: 1024px)", true);
  const tablet = useMediaQuery("(min-width: 700px)", true);
  const phone = !tablet;
  const data = useQuery(api.fieldOps.day, { companyId: COMPANY_ID, from: DAY_FROM, to: DAY_FROM + 86_400_000 })!;
  const maps = useMaps();
  const [layers, setLayers] = useState(DEFAULT_LAYERS);
  const [listOpen, setListOpen] = useState(true);
  const [sheet, setSheet] = useState(false);
  const shown = useMemo(() => visible(data.visits as unknown as VisitLike[], filters, []) as unknown as Visit[], [data, filters]);
  const unmapped = shown.filter((v) => !v.field.point);
  const docked = design === "b" && !phone && Boolean(selected);
  // Beside or under a panel the list is a narrow rail, so the map keeps the room.
  const rail = design !== "a" && Boolean(selected);
  /** What the person was on when they opened the visit, so closing puts the keyboard back there. */
  const came = useRef<HTMLElement | null>(null);

  const select = (jobId: string) => {
    came.current = document.activeElement as HTMLElement | null;
    // The list sheet leaves before the visit's own arrives, so there are never two dialogs at once.
    if (sheet) {
      setSheet(false);
      setTimeout(() => change({ selected: jobId, expanded: false }), 210);
    } else change({ selected: jobId, ...(design === "c" ? {} : { expanded: false }) });
  };
  const close = () => {
    const from = read().selected;
    change({ selected: null, expanded: false });
    requestAnimationFrame(() => {
      putMapBack();
      const card = document.querySelector<HTMLElement>(`[data-visit="${from}"] button`);
      (came.current?.isConnected && came.current !== document.body ? came.current : (card ?? document.querySelector<HTMLElement>("[data-open-list]")))?.focus({ preventScroll: true });
      came.current = null;
    });
  };
  // Beside a live page, Escape closes the panel from anywhere on it, unless something is on top or a field is being typed in.
  const beside = docked || (design === "c" && Boolean(selected) && !expanded);
  useEffect(() => {
    if (!beside) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[role="dialog"][data-open]') || (event.target as HTMLElement).closest?.("form")) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const card = (visit: Visit) => (
    <div data-visit={visit.jobId} className={cn("rounded-xl", visit.jobId === selected && "shadow-[0_0_0_4px_rgb(104_56_239/0.08),0_12px_28px_-16px_rgb(104_56_239/0.55)]")}>
      <VisitCard visit={visit} selected={visit.jobId === selected} onSelect={() => select(visit.jobId)} timezone={TIMEZONE} team={null} />
    </div>
  );
  const list = (
    <div className="grid gap-3">
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">No visits match.</p> : <ul className="grid gap-2">{shown.map((v) => <li key={v.jobId}>{card(v)}</li>)}</ul>}
      <AddressAttention visits={unmapped} manager={canManage(role)} />
    </div>
  );

  const index = shown.findIndex((v) => v.jobId === selected);
  const step = (by: number) => {
    const to = shown[index + by];
    return index >= 0 && to ? () => change({ selected: to.jobId }) : null;
  };
  const panel = selected ? <Panel key={`${design}-${phone}`} jobId={selected} now={now} design={design} phone={phone} quiet={quiet} onClose={close} position={{ at: index + 1, of: shown.length, previous: step(-1), next: step(1), outside: index < 0 }} /> : null;
  const height = "h-[calc(100dvh-14rem)] min-h-[28rem]";

  return (
    <>
      <div data-behind>
        <AppShell company={COMPANY} decisionCount={2} sidebar={(onNavigate) => <Sidebar company={COMPANY} companyId="company_review" businesses={[{ companyId: "company_review", name: COMPANY } as never]} onSwitchBusiness={() => undefined} role={role} onNavigate={onNavigate} />}>
          <div className={cn(docked && "pr-[22rem] xl:pr-[27rem]")} data-workspace>
            {/* The floating card sits over the map, so what is above the map moves out from under it. */}
            <div className={cn(design === "c" && selected && !phone && "pr-[23.5rem]", rail && !desktop && !phone && "[&_dl]:grid-cols-3")}>
            <PageHeader title="Live Jobs" lead="The day’s visits on a map, a board and a list, from the same records. Each visit shows its assignment, progress, Quality and the next step with who owns it. Location is a property’s address, never anyone’s position." />
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <DayPicker day={localDate(DAY_FROM, TIMEZONE)} isToday from={DAY_FROM} timezone={TIMEZONE} onDay={() => undefined} />
              <div role="tablist" aria-label="View" className={trayGroup}>
                {VIEWS.map((option) => (
                  <button key={option.id} type="button" role="tab" aria-selected={view === option.id} onClick={() => change({ view: option.id })} className={cn("rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500", view === option.id ? trayOn : "text-muted-foreground hover:text-strong")}>
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <FiltersBar filters={filters} onChange={(next) => change({ filters: next })} data={data} attentionCount={data.summary.needsAttention} />
            <Summary summary={data.summary} attention={filters.attention} onAttention={() => change({ filters: { ...filters, attention: !filters.attention } })} />
            </div>

            {view === "map" ? (
              <div className={cn("grid gap-3", desktop && (listOpen ? (rail ? "grid-cols-[11.5rem_minmax(0,1fr)]" : "grid-cols-[20rem_minmax(0,1fr)]") : "grid-cols-[auto_minmax(0,1fr)]"))}>
                {desktop ? (
                  listOpen ? (
                    <aside aria-label="Visits" className="grid max-h-[calc(100dvh-14rem)] min-h-[28rem] content-start gap-2 overflow-y-auto p-1" data-list-scroll>
                      <div className="flex items-center justify-between">
                        <p className="text-xs text-muted-foreground">
                          {shown.length} {shown.length === 1 ? "visit" : "visits"}
                          {rail ? "" : ` · as of ${clock(data.asOf, TIMEZONE)}`}
                        </p>
                        <Button variant="ghost" size="xs" onClick={() => setListOpen(false)} aria-expanded>
                          Hide list
                        </Button>
                      </div>
                      {rail ? <Rail visits={shown} selected={selected} onSelect={select} /> : list}
                    </aside>
                  ) : (
                    <Button variant="outline" size="xs" className="self-start" onClick={() => setListOpen(true)} aria-expanded={false}>
                      Show list ({shown.length})
                    </Button>
                  )
                ) : null}
                <div className="grid gap-2">
                  {maps.state === "ready" ? (
                    <VisitMap maps={maps.maps} visits={shown as never} selected={selected} onSelect={select} layers={layers} coverage={data.coverage} teamOf={() => null} clockOf={(at) => clock(at, TIMEZONE)} fitKey="2027-01-12" className={cn("rounded-2xl border border-border bg-muted", desktop ? height : "h-[calc(100dvh-12rem)] min-h-[24rem]")}>
                      <LayerControls layers={layers} onChange={setLayers} />
                      {!desktop ? (
                        <div className="pointer-events-auto">
                          <Button variant="outline" size="xs" data-open-list onClick={() => setSheet(true)}>
                            List ({shown.length})
                          </Button>
                        </div>
                      ) : null}
                    </VisitMap>
                  ) : null}
                  <Legend quality={layers.quality} />
                </div>
              </div>
            ) : view === "board" ? (
              <div className={cn(design === "c" && selected && !phone && "pr-[23.5rem]")}>
                <Board visits={shown} card={card} />
              </div>
            ) : (
              <ul className={cn("grid gap-2 md:grid-cols-[repeat(auto-fill,minmax(17rem,1fr))]", design === "c" && selected && !phone && "pr-[23.5rem]")}>{shown.map((v) => <li key={v.jobId}>{card(v)}</li>)}</ul>
            )}
            {!desktop ? (
              <Sheet open={sheet} onOpenChange={setSheet}>
                <SheetPopup side="bottom" className="max-h-[75dvh] rounded-t-2xl bg-card">
                  <SheetTitle className="px-4 pt-4 text-sm font-semibold">{shown.length} visits</SheetTitle>
                  <div className="overflow-y-auto px-4 pt-2 pb-6">{list}</div>
                </SheetPopup>
              </Sheet>
            ) : null}
          </div>
        </AppShell>
        {docked ? <div className="fixed top-(--app-chrome-height) right-0 bottom-0 z-header w-[22rem] xl:w-[28rem]">{panel}</div> : null}
      </div>
      {docked ? null : panel}
      <Said words={said} />
    </>
  );
}

function Panel({ jobId, design, phone, quiet, ...rest }: Omit<PanelProps, "data"> & { jobId: string; design: string; phone: boolean; quiet: boolean }) {
  const { expanded, tab } = useReview();
  const data = useQuery(api.fieldOps.visit, { companyId: COMPANY_ID, jobId: jobId as Id<"jobs"> }) as unknown as VisitDetail;
  const onTab = (next: Tab) => change({ tab: next });
  if (design === "a") return <BookingSheet {...rest} data={data} quiet={quiet} />;
  if (design === "b") return phone ? <InspectorSheet {...rest} data={data} tab={tab} onTab={onTab} quiet={quiet} /> : <DockedInspector {...rest} data={data} tab={tab} onTab={onTab} />;
  return <TimelineCard {...rest} data={data} expanded={expanded} onExpanded={(next) => change({ expanded: next })} tab={tab} onTab={onTab} phone={phone} quiet={quiet} />;
}

/** The list as a rail beside a docked inspector: enough to tell jobs apart and see which need someone. */
function Rail({ visits, selected, onSelect }: { visits: Visit[]; selected: string | null; onSelect: (jobId: string) => void }) {
  return (
    <ul className="grid gap-1">
      {visits.map((v) => {
        const shape = shapeOf(v as unknown as VisitLike);
        return (
          <li key={v.jobId} data-visit={v.jobId}>
            <button type="button" aria-pressed={v.jobId === selected} onClick={() => onSelect(v.jobId)} className={cn("flex w-full items-start gap-2 rounded-xl border px-2 py-2 text-left focus-visible:outline-2 focus-visible:outline-brand-500", v.jobId === selected ? "border-brand-500 bg-card shadow-[0_0_0_3px_rgb(104_56_239/0.1),0_10px_24px_-16px_rgb(104_56_239/0.6)]" : "border-transparent hover:bg-state-hover")}>
              <span className="mt-0.5 shrink-0" title={SHAPE_WORDS[shape]}>
                <ShapeIcon shape={shape} size={16} />
                <span className="sr-only">{SHAPE_WORDS[shape]}.</span>
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-strong">{v.customer}</span>
                <span className="block truncate text-xs text-muted-foreground tabular-nums">
                  {clock(v.startsAt, TIMEZONE)} · {v.serviceType}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The board's columns wrap to the room there is, so a panel beside them never makes the board scroll sideways. */
function Board({ visits, card }: { visits: Visit[]; card: (visit: Visit) => React.ReactNode }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-3 [&_span.h-5]:shrink-0 [&_span.h-5]:whitespace-nowrap">
      {STAGES.map((stage) => {
        const these = visits.filter((v) => v.field.stage === stage.id);
        return (
          <section key={stage.id} aria-label={stage.label} className="grid content-start gap-2 rounded-2xl border border-border bg-muted/40 p-2">
            <header className="px-1">
              <h3 className="text-xs font-semibold text-strong">
                {stage.label} <span className="font-normal text-muted-foreground tabular-nums">{these.length}</span>
              </h3>
              <p className="text-2xs text-muted-foreground">{stage.hint}</p>
            </header>
            {these.length ? <ul className="grid gap-2">{these.map((v) => <li key={v.jobId}>{card(v)}</li>)}</ul> : <p className="px-1 text-xs text-muted-foreground">None</p>}
          </section>
        );
      })}
    </div>
  );
}

function Said({ words }: { words: string | null }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!words) return;
    const on = setTimeout(() => setShown(true), 0);
    const off = setTimeout(() => setShown(false), 5000);
    return () => (clearTimeout(on), clearTimeout(off));
  }, [words]);
  return (
    <p role="status" className={cn("pointer-events-none fixed bottom-4 left-1/2 z-[90] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-xl bg-surface-inverse px-4 py-2.5 text-sm text-white shadow-(--elevation-xl) transition-opacity duration-200", shown && words ? "opacity-100" : "opacity-0")}>
      {words}
    </p>
  );
}
