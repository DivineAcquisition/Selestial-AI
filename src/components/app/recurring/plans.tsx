"use client";

/**
 * Every repeating plan, one line each, with the one picked open beside the list. On a phone the plan takes the page and Back
 * returns to the same place in the list. The view, the search and the open plan are in the address; no name or amount is.
 */
import { usePaginatedQuery } from "convex/react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { EmptyState } from "@/components/app/agentic/empty";
import { ListSearch, NoMatches, useListSearch } from "@/components/app/agentic/list-toolbar";
import { RecordGuard } from "@/components/app/agentic/record-split";
import { StatusPill } from "@/components/app/agentic/status";
import { listBox, listRow, Pills } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { FOCUS } from "@/components/app/glass";
import { ChevronLeft } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { useNow } from "@/components/app/use-now";
import { moment } from "@/lib/app/finance";
import { COLLECT, dayWords, FREQUENCY, ISSUE, price, refFrom, STATE } from "@/lib/app/recurring";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { RecurringPage, type Access } from "./frame";
import { PlanPanel } from "./panel";

const VIEWS = ["all", "running", "attention", "paused", "pending", "ended"] as const;
type View = (typeof VIEWS)[number];

/** One word in the address, changed in place. Opening a plan adds a step to go back from; everything else doesn't pile up. */
export function useAddress() {
  const params = useSearchParams();
  const set = useCallback((next: Record<string, string | null>, step = false) => {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(next)) if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    const to = `${url.pathname}${url.search}${url.hash}`;
    if (step) window.history.pushState(null, "", to);
    else window.history.replaceState(null, "", to);
  }, []);
  return { params, set };
}

/** Whether there is room for a plan beside the list: the page's own width, so a folded sidebar counts. */
function useBeside() {
  const marker = useRef<HTMLSpanElement>(null);
  const [beside, setBeside] = useState(false);
  useEffect(() => {
    const node = marker.current;
    const page = node?.parentElement;
    if (!node || !page) return;
    const read = () => setBeside(getComputedStyle(node).display !== "none");
    const watch = new ResizeObserver(read);
    watch.observe(page);
    return () => watch.disconnect();
  }, []);
  return { beside, marker: <span ref={marker} aria-hidden className="-mb-4 hidden @4xl/main:block" /> };
}

export function RecurringPlans() {
  return (
    <RecurringPage tab="plans" title="Every repeating plan" wait>
      {(access) => <List access={access} />}
    </RecurringPage>
  );
}

function List({ access }: { access: Access }) {
  const { companyId } = useCompany();
  const { params, set } = useAddress();
  const now = useNow();
  const [search, setSearch] = useListSearch();
  const wanted = params.get("state");
  const view: View = VIEWS.includes(wanted as View) ? (wanted as View) : "all";
  const frequency = params.get("often") as keyof typeof FREQUENCY | null;
  const collect = params.get("pays") as keyof typeof COLLECT | null;
  const sort = params.get("sort") === "name" ? ("name" as const) : ("next" as const);
  const open = refFrom(params.get("plan"));
  const { beside, marker } = useBeside();
  const counts = useStableQuery(api.recurring.overview, now ? { companyId, asOf: now } : "skip")?.plans;
  const [late, setLate] = useState(search);
  useEffect(() => {
    const timer = setTimeout(() => setLate(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const filters = { ...(late.trim() ? { search: late.trim() } : {}), ...(view === "attention" ? { attention: true } : view === "all" ? {} : { state: view }), ...(frequency && frequency in FREQUENCY ? { frequency } : {}), ...(collect && collect in COLLECT ? { collect } : {}), sort };
  const { results, status, loadMore } = usePaginatedQuery(api.recurring.plans, { companyId, ...filters }, { initialNumItems: 25 });
  const filtered = Boolean(late.trim() || frequency || collect || view !== "all");
  // The list keeps its place while a plan is open over it on a phone.
  const place = useRef(0);
  const pick = (ref: string) => {
    place.current = window.scrollY;
    set({ plan: ref, part: null }, !open);
  };
  const close = useCallback(() => {
    set({ plan: null, part: null });
    requestAnimationFrame(() => {
      window.scrollTo({ top: place.current });
      document.querySelector<HTMLElement>(`[data-plan="${CSS.escape(open ?? "")}"]`)?.focus({ preventScroll: true });
    });
  }, [open, set]);
  const over = open !== null && !beside;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {marker}
      <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-3", over && "hidden")}>
        <Pills
          label="Which plans"
          at={view}
          onPick={(next) => set({ state: next === "all" ? null : next })}
          items={[
            { id: "all", label: "All" },
            { id: "running", label: "Running", count: counts?.running },
            { id: "attention", label: "Need you", count: counts?.attention },
            { id: "paused", label: "Paused", count: counts?.paused },
            { id: "pending", label: "Start later", count: counts?.pending },
            { id: "ended", label: "Ended" },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch label="Search plans" placeholder="Client, address or contract" value={search} onChange={setSearch} />
          <Select aria-label="How often" value={frequency ?? ""} onValueChange={(next) => set({ often: next })} options={Object.entries(FREQUENCY).map(([value, label]) => ({ value, label }))} emptyLabel="Any schedule" placeholder="Any schedule" className="w-40" />
          <Select aria-label="How they pay" value={collect ?? ""} onValueChange={(next) => set({ pays: next })} options={Object.entries(COLLECT).map(([value, row]) => ({ value, label: row.label }))} emptyLabel="Any way to pay" placeholder="Any way to pay" className="w-40" />
          <Select aria-label="Sort" value={sort} onValueChange={(next) => set({ sort: next === "name" ? "name" : null })} options={[{ value: "next", label: "Next visit first" }, { value: "name", label: "By name" }]} className="w-40" />
        </div>
      </div>
      <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-4", open && beside && "grid-cols-[minmax(0,1fr)_minmax(26rem,30rem)]")}>
        <div className={cn("min-w-0", over && "hidden")}>
          {status === "LoadingFirstPage" ? (
            <div className="grid gap-2" aria-busy="true" aria-label="Loading plans">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-17 rounded-2xl" />
              ))}
            </div>
          ) : results.length === 0 && status === "Exhausted" ? (
            filtered ? (
              <NoMatches
                onClear={() => {
                  setSearch("");
                  set({ state: null, often: null, pays: null });
                }}
              />
            ) : (
              <EmptyState title="No repeating plans yet" detail="Set up a client's weekly, two-weekly or monthly service and it shows here." />
            )
          ) : (
            <>
              <ul aria-label="Plans" className={listBox}>
                {results.map((row) => (
                  <PlanRow key={row.ref} row={row} on={row.ref === open} narrow={open !== null && beside} onPick={() => pick(row.ref)} />
                ))}
              </ul>
              {status === "CanLoadMore" || status === "LoadingMore" ? (
                <Button variant="outline" className="mt-3" loading={status === "LoadingMore"} onClick={() => loadMore(25)}>
                  Show more
                </Button>
              ) : null}
            </>
          )}
        </div>
        {open ? (
          <aside aria-label="Plan" data-testid="record-panel" className="min-w-0 [overflow-wrap:anywhere] @4xl/main:sticky @4xl/main:top-4 @4xl/main:max-h-[calc(100dvh-2rem)] @4xl/main:overflow-y-auto">
            {beside ? null : (
              <button type="button" onClick={close} className={cn("sticky top-0 z-10 mb-2 inline-flex min-h-11 items-center gap-1 rounded-lg bg-background/90 pr-3 text-sm font-medium text-strong backdrop-blur", FOCUS)}>
                <ChevronLeft aria-hidden className="size-4" /> Plans
              </button>
            )}
            <RecordGuard key={`${companyId}:${open}`} onClose={close}>
              <PlanPanel planRef={open} access={access} onClose={beside ? close : undefined} />
            </RecordGuard>
          </aside>
        ) : null}
      </div>
    </div>
  );
}

type Row = ReturnType<typeof usePaginatedQuery<typeof api.recurring.plans>>["results"][number];

/** What a plan is doing next, in the few words that fit on a phone. */
export function nextWords(row: Pick<Row, "state" | "held" | "nextAt" | "startsOn" | "pausedUntil" | "lastDay" | "timezone">): string {
  if (row.held) return "Not started";
  if (row.state === "ended") return row.lastDay ? `Ended ${dayWords(row.lastDay)}` : "Ended";
  if (row.state === "paused") return row.pausedUntil ? `Back ${dayWords(row.pausedUntil)}` : "Until you start it again";
  return row.nextAt ? moment(row.nextAt, row.timezone, true) : row.state === "pending" ? `Starts ${dayWords(row.startsOn)}` : "Nothing booked";
}

function PlanRow({ row, on, narrow, onPick }: { row: Row; on: boolean; narrow: boolean; onPick: () => void }) {
  const issue = row.topIssue ? ISSUE[row.topIssue] : null;
  return (
    <li className={listRow}>
      <button
        type="button"
        data-plan={row.ref}
        aria-current={on ? "true" : undefined}
        onClick={onPick}
        className={cn("grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 px-4 py-3 text-left", !narrow && "@3xl/main:grid-cols-[minmax(0,1.5fr)_minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1.1fr)]", FOCUS, "focus-visible:-outline-offset-2", on ? "bg-brand-500/[.09] dark:bg-brand-500/25" : "hover:bg-brand-500/[.045] dark:hover:bg-white/5")}
      >
        <span className="min-w-0">
          <span className="block truncate font-semibold tracking-[-0.02em] text-strong">{row.client}</span>
          <span className="block truncate text-sm text-muted-foreground">{row.address}</span>
        </span>
        <span className={cn("min-w-0 text-right", !narrow && "@3xl/main:text-left")}>
          <span className="block truncate text-sm font-medium text-strong tabular-nums">{nextWords(row)}</span>
          <span className="block truncate text-sm text-muted-foreground">{row.state === "running" && row.nextAt ? (row.cleaners.length ? row.cleaners.join(", ") : "Nobody yet") : row.frequency}</span>
        </span>
        <span className={cn("hidden min-w-0", !narrow && "@3xl/main:block")}>
          <span className="block truncate text-sm text-strong tabular-nums">{price(row.cents, row.unit)}</span>
          <span className="block truncate text-sm text-muted-foreground">{COLLECT[row.collect].label}</span>
        </span>
        <span className={cn("col-span-2 flex min-w-0 flex-wrap items-center gap-1.5 pt-1", !narrow && "@3xl/main:col-span-1 @3xl/main:justify-end @3xl/main:pt-0")}>
          {issue ? <StatusPill tone="attention" label={row.issues > 1 ? `${issue.short} +${row.issues - 1}` : issue.short} /> : <StatusPill tone={STATE[row.state].tone} label={row.held ? "Not started" : STATE[row.state].label} />}
        </span>
      </button>
    </li>
  );
}
