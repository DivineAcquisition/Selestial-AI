"use client";

/**
 * Clients, the front page: who needs someone first, then everyone, with the one picked open beside the list. On a computer the
 * first is open already; on a phone the list is the page and a press opens the client's own. `?open=<client>` opens one from
 * anywhere in the app. How it is built and what each answer means: docs/clients/00-architecture.md.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useCallback, useContext, useEffect, useRef, useState } from "react";

import { Answer, FOCUS, RoundPress, Who } from "@/components/app/agreements/look";
import { EmptyState } from "@/components/app/agentic";
import { NoMatches } from "@/components/app/agentic/list-toolbar";
import { RecordGuard, useOpenRecord } from "@/components/app/agentic/record-split";
import { ChatContextValue } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { useRun } from "@/components/app/form";
import { LoadProblem } from "@/components/app/load-problem";
import { MIGRATION_PATH } from "@/components/app/migration/entry";
import { Modal } from "@/components/app/modal";
import { NewVisitForm } from "@/components/app/screens/forms";
import { SetupHelpCard } from "@/components/app/tutorials/setup-help";
import { useNow } from "@/components/app/use-now";
import { ChevronRight, FunnelIcon, Plus, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { BUILDINGS_PATH, clientPath, CLIENTS_PATH, EVERYONE_PATH, NEW_CLIENT_PATH, VIEWS } from "@/lib/app/clients";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { countOf, NarrowIt, Narrowed, narrowed, NEED_VIEW, relationshipOf, rowSays, SearchBox, useClientList, useReturnScroll, type Overview, type Row } from "./list";
import { listBox, listRow, MoreMenu, Pills } from "./look";
import type { MenuAction } from "./menu";
import { ClientPanel } from "./panel";
import { rememberScroll, useDirectoryState, viewOf, type DirectoryState } from "./state";

/** Whether there is room for a client beside the list: the page's own width, so a folded sidebar counts. */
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
  return { beside, marker: <span ref={marker} aria-hidden className="hidden @4xl/main:block" /> };
}

/** Everything else on this page, behind three dots: the list as a table, the business pages, booking, Sales and bringing people in. */
export function useClientsMenu(overview: Overview | undefined, onBook: () => void): MenuAction[] {
  const { companyId } = useCompany();
  const commercial = (overview?.counts.commercial ?? 0) + (overview?.counts.office ?? 0) > 0;
  // Expand's commercial pages. Neither is linked until it is released.
  const extra = useQuery(api.commercialPortfolio.pages, commercial ? { companyId } : "skip");
  const chat = useContext(ChatContextValue);
  return [
    ...(chat ? [{ label: "Ask who needs you, and why", onSelect: () => chat.ask("Which clients need my attention this week, and why?") }] : []),
    { label: "Book a visit", onSelect: onBook },
    { label: "A booking in Sales", href: "/app/agents/sales/new?mode=booking&from=clients" },
    { label: "A proposal in Sales", href: "/app/agents/sales/new?mode=proposal&from=clients" },
    { label: "An agreement", href: "/app/agreements/new?mode=selestial" },
    { label: "Bring in a list", href: overview?.canManage ? `${MIGRATION_PATH}?step=files` : MIGRATION_PATH },
    ...(overview?.canManage ? [{ label: "What your notes say", href: `${CLIENTS_PATH}/imported-notes` }] : []),
    ...(commercial ? [{ label: "Buildings", href: BUILDINGS_PATH }, { label: "Contracts", href: `${CLIENTS_PATH}/contracts` }] : []),
    ...(extra?.supplies ? [{ label: "Supplies", href: `${CLIENTS_PATH}/supplies` }] : []),
    ...(extra?.portfolio ? [{ label: "Portfolio", href: `${CLIENTS_PATH}/portfolio` }] : []),
  ];
}

export function BookVisit({ booking, onClose }: { booking: { customerId?: string; propertyId?: string } | null; onClose: () => void }) {
  return (
    <Modal open={booking !== null} onClose={onClose} title="Book a visit" description="The price comes from your services. Dispatch starts finding a cleaner once it’s booked.">
      <NewVisitForm initial={booking ?? undefined} onDone={onClose} />
    </Modal>
  );
}
export const NewClient = () => (
  <Link href={NEW_CLIENT_PATH} aria-label="New client" className={buttonClasses({ variant: "outline", size: "lg" })}>
    <Plus aria-hidden />
    <span>
      New<span className="hidden @xl/main:inline"> client</span>
    </span>
  </Link>
);

export function ClientsScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const [state, update] = useDirectoryState();
  const overview = useQuery(api.clients.overview, { companyId });
  const list = useClientList(state);
  const [narrowing, setNarrowing] = useState(false);
  const [booking, setBooking] = useState<{ customerId?: string; propertyId?: string } | null>(null);
  const menu = useClientsMenu(overview, () => setBooking({}));
  // `?open=<client>` opens the client beside the list; `?client=` is the older name, still read.
  const record = useOpenRecord({ legacy: "client", panelKeys: ["tab"] });
  const { beside, marker } = useBeside();
  const shown = record.openId ?? (beside ? (list.rows[0]?.customerId ?? null) : null);
  useReturnScroll(!list.loading);
  const search = useCallback((q: string) => update({ q: q || undefined }), [update]);
  const asked = Boolean(record.openId);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    // Under the list on a narrow screen, a client asked for by the address is brought into view; beside it, they already are.
    const node = panel.current;
    if (!asked || !node) return;
    const { top } = node.getBoundingClientRect();
    if (top > window.innerHeight * 0.8 || top < 0) node.scrollIntoView({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [asked, shown]);
  const none = overview !== undefined && !list.loading && !list.rows.length && !narrowed(state) && list.view === "all" && !overview.counts.prospects && !overview.counts.archived;
  const total = list.total;
  const title = total === undefined ? "Clients" : none ? "No clients yet." : total === 0 ? "Nobody is waiting on you." : `${total} need${total === 1 ? "s" : ""} you.`;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {marker}
      <Answer
        over={total === undefined ? undefined : "Clients"}
        title={title}
        actions={
          <>
            <MoreMenu label="More for clients" actions={[{ label: "See everyone in one list", href: EVERYONE_PATH }, ...menu]} />
            <NewClient />
          </>
        }
      />
      <SetupHelpCard tutorialId="setup-clients" placement="clients.directory" />
      {overview?.needsPrepare ? <PrepareDirectory /> : null}
      <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-5", shown && "@4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]")}>
        <section aria-label="Client directory" className="grid min-w-0 gap-3">
          <div data-testid="list-toolbar" className="grid gap-3">
            <div className="flex items-center gap-2">
              <SearchBox value={state.q ?? ""} onChange={search} className="flex-1" />
              <RoundPress icon={FunnelIcon} label="Narrow it" onPress={() => setNarrowing(true)} />
            </div>
            <ViewPills state={state} overview={overview} needs={total} onPick={(view) => update({ view, attention: undefined })} />
          </div>
          <Narrowed state={state} overview={overview} onClear={update} />
          {list.loading ? (
            <div className="grid gap-2" aria-busy="true" aria-label="Loading clients">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-14 rounded-2xl" />
              ))}
            </div>
          ) : list.rows.length ? (
            <ul aria-label="Clients in this view" className={listBox}>
              {list.rows.map((row) => (
                <ListRow
                  key={row.customerId}
                  row={row}
                  now={now}
                  timezone={timezone}
                  on={beside && shown === row.customerId}
                  onOpen={(event) => {
                    if (beside && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
                      event.preventDefault();
                      record.open(row.customerId);
                    } else rememberScroll();
                  }}
                />
              ))}
            </ul>
          ) : (
            <Nobody state={state} view={state.view === NEED_VIEW ? NEED_VIEW : viewOf(state)} onClear={() => update({ q: undefined, owner: undefined, attention: undefined, rel: undefined })} />
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <p aria-live="polite" className="text-sm text-muted-foreground">
              {list.loading || !list.rows.length ? "" : `${list.rows.length} on the list${list.whole ? "" : " so far"}`}
            </p>
            {list.more || list.loadingMore ? (
              <Button variant="outline" loading={list.loadingMore} onClick={() => list.more?.()}>
                Show more
              </Button>
            ) : null}
          </div>
        </section>
        {shown ? (
          <aside ref={panel} aria-label="Client" data-testid="record-panel" className="min-w-0 scroll-mt-20 [overflow-wrap:anywhere]">
            {asked ? (
              <button type="button" onClick={record.close} className={cn("mb-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-sm font-medium text-muted-foreground hover:text-strong @4xl/main:hidden", FOCUS)}>
                <X aria-hidden className="size-4" /> Close
              </button>
            ) : null}
            <RecordGuard key={shown} onClose={record.close}>
              <ClientPanel customerId={shown} />
            </RecordGuard>
          </aside>
        ) : null}
      </div>
      <NarrowIt open={narrowing} onClose={() => setNarrowing(false)} state={state} overview={overview} onApply={update} />
      <BookVisit booking={booking} onClose={() => setBooking(null)} />
    </div>
  );
}

function ViewPills({ state, overview, needs, onPick }: { state: DirectoryState; overview: Overview | undefined; needs: number | undefined; onPick: (view: string | undefined) => void }) {
  const view = state.view === NEED_VIEW ? NEED_VIEW : viewOf(state);
  const at = view.startsWith("residential") ? "residential" : view === "office" ? "commercial" : view;
  const hint = (id: string) => VIEWS.find((v) => v.id === id)?.detail;
  const more = view === "prospects" ? [{ id: "prospects", label: "Not clients yet", count: countOf(overview, "prospects") }] : view === "archived" ? [{ id: "archived", label: "Put away", count: countOf(overview, "archived") }] : [];
  return (
    <Pills
      label="Client views"
      at={at as string}
      onPick={(id) => onPick(id === "all" ? undefined : id)}
      items={[
        ...more,
        ...(needs || view === NEED_VIEW ? [{ id: NEED_VIEW as string, label: "Need you", count: needs }] : []),
        { id: "all", label: "All", count: countOf(overview, "all"), hint: hint("all") },
        { id: "residential", label: "Homes", count: countOf(overview, "residential"), hint: hint("residential") },
        { id: "commercial", label: "Offices", count: countOf(overview, "commercial"), hint: hint("commercial") },
        { id: "str", label: "Rentals", count: countOf(overview, "str"), hint: hint("str") },
      ]}
    />
  );
}

function ListRow({ row, now, timezone, on, onOpen }: { row: Row; now: number; timezone: string; on: boolean; onOpen: (event: React.MouseEvent) => void }) {
  const { say, needs } = rowSays(row, now, timezone);
  return (
    <li className={listRow}>
      <Link href={clientPath(row.customerId)} aria-current={on || undefined} onClick={onOpen} className={cn("flex min-h-14 items-center gap-3 px-4 py-2.5", FOCUS, "focus-visible:-outline-offset-2", on ? "bg-brand-500/[.09] dark:bg-brand-500/25" : "hover:bg-brand-500/[.045]")}>
        <Who name={row.name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.95rem] font-semibold tracking-[-0.02em] text-strong">{row.name}</span>
          <span className={cn("block truncate text-sm", needs ? "font-medium text-brand-700 dark:text-brand-300" : "text-muted-foreground")}>{now ? say : " "}</span>
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300 @4xl/main:hidden" />
      </Link>
    </li>
  );
}

/** An empty list says why, and what to do about it. */
export function Nobody({ state, view, onClear }: { state: DirectoryState; view: string; onClear: () => void }) {
  if (narrowed(state) && relationshipOf(state, viewOf(state)) !== undefined) return <NoMatches who="nobody" detail="Try fewer words, or take something off. Search looks at names, phones, emails and addresses." onClear={onClear} />;
  if (narrowed(state)) return <NoMatches who="nobody" onClear={onClear} />;
  if (view === NEED_VIEW) return <EmptyState title="Nobody is waiting on you" detail="When a visit is short of cleaners, or something needs a person, the client shows here." />;
  if (view === "prospects") return <EmptyState art="target" title="Nobody here yet" detail="Someone who asks about a clean waits here until a visit is booked." />;
  if (view === "archived") return <EmptyState title="Nobody put away" detail="Clients you put away keep their history, and can come back." />;
  if (view === "all")
    return (
      <EmptyState
        title="No clients yet"
        action={<NewClient />}
        detail={
          <>
            Add a client and where you clean, then book a visit. Coming from another tool or a spreadsheet?{" "}
            <Link href={MIGRATION_PATH} className="font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-300">
              Bring in a list
            </Link>
            .
          </>
        }
      />
    );
  return <EmptyState title="Nobody here yet" detail={VIEWS.find((v) => v.id === view)?.detail} />;
}

/** Builds the directory once for clients added before it existed. Runs a batch at a time until done. */
export function PrepareDirectory() {
  const { companyId } = useCompany();
  const prepare = useMutation(api.clients.prepareDirectory);
  const started = useRef(false);
  const { busy, error, run, again } = useRun({ repeatable: true });
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run(async () => {
      let cursor: string | null = null;
      do {
        const batch: { cursor: string | null } = await prepare({ companyId, ...(cursor ? { cursor } : {}) });
        cursor = batch.cursor;
      } while (cursor);
    });
  }, [companyId, prepare, run]);
  if (error)
    return (
      <LoadProblem title="Some clients aren't in the list yet" busy={busy} onRetry={again}>
        {error} Their records are safe.
      </LoadProblem>
    );
  return (
    <p role="status" className="rounded-2xl border border-brand-500/25 bg-brand-500/[0.05] px-4 py-3 text-sm text-strong">
      Putting your clients in the list…
    </p>
  );
}
