"use client";

/**
 * Clients, the front page: who needs someone first, then everyone, laid out as every list of records is (../records/list.tsx). A
 * press opens that client beside the list, or over it where there is no room. `?open=<client>` opens one from anywhere in the
 * app. How it is built and what each answer means: docs/clients/00-architecture.md.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useCallback, useContext, useEffect, useRef, useState } from "react";

import { EmptyState } from "@/components/app/agentic";
import { NoMatches } from "@/components/app/agentic/list-toolbar";
import { useOpenRecord } from "@/components/app/agentic/record-split";
import { ChatContextValue } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { useRun } from "@/components/app/form";
import { LoadProblem } from "@/components/app/load-problem";
import { MIGRATION_PATH } from "@/components/app/migration/entry";
import { Modal } from "@/components/app/modal";
import { RecordSplitView, useRoom } from "@/components/app/records/inspector";
import { RecordBox, RecordCount, RecordFilters, RecordHeading, RecordRow, RecordRows, RecordSearch, RecordStatus, RecordTools, RecordViews, type RecordView } from "@/components/app/records/list";
import { useUnsaved } from "@/components/app/records/unsaved";
import { NewVisitForm } from "@/components/app/screens/forms";
import { SetupHelpCard } from "@/components/app/tutorials/setup-help";
import { useNow } from "@/components/app/use-now";
import { Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { BUILDINGS_PATH, clientPath, CLIENTS_PATH, EVERYONE_PATH, NEW_CLIENT_PATH, VIEWS, type DirectoryView } from "@/lib/app/clients";

import { api } from "../../../../convex/_generated/api";
import { countOf, NarrowIt, narrowed, narrowings, NEED_VIEW, NOTHING_NARROWED, relationshipOf, rowDeal, rowSays, useClientList, useReturnScroll, type Overview, type Row } from "./list";
import type { MenuAction } from "./menu";
import { ClientPanel } from "./panel";
import { useDirectoryState, viewOf, type DirectoryState } from "./state";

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
export const NewClient = ({ main }: { /** The page's own first press, as on the list it makes one for. */ main?: boolean }) => (
  <Link href={NEW_CLIENT_PATH} aria-label="New client" className={buttonClasses({ variant: main ? "primary" : "outline", size: "lg" })}>
    <Plus aria-hidden />
    <span>
      New<span className="hidden @xl/main:inline"> client</span>
    </span>
  </Link>
);

/** How they stand with you, in a word. What needs a person comes before it. */
function Standing({ row }: { row: Row }) {
  if (row.need) return <RecordStatus tone="yours" label="Needs you" />;
  if (row.relationship === "active") return <RecordStatus tone="done" label="Active" />;
  if (row.relationship === "prospect") return <RecordStatus tone="going" label="Not yet" title="Not a client yet" />;
  return <RecordStatus tone="quiet" label={row.relationship === "paused" ? "On a break" : "Former"} />;
}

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
  const { room, marker } = useRoom();
  const unsaved = useUnsaved();
  useReturnScroll(!list.loading);
  const search = useCallback((q: string) => update({ q: q || undefined }), [update]);
  const view = state.view === NEED_VIEW ? NEED_VIEW : viewOf(state);
  const on = narrowings(state, overview);
  const clear = () => update(NOTHING_NARROWED);
  const listed = list.rows.some((row) => row.customerId === record.openId);
  const waiting = list.rows.filter((row) => row.relationship === "prospect").length;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @6xl/main:gap-5">
      <RecordHeading path={CLIENTS_PATH} more={[{ label: "See everyone in one list", href: EVERYONE_PATH }, ...menu]} action={<NewClient main />} />
      <SetupHelpCard tutorialId="setup-clients" placement="clients.directory" />
      {overview?.needsPrepare ? <PrepareDirectory /> : null}
      <RecordViews label="Client views" views={viewsOf(view, overview, list.total)} at={view.startsWith("residential") ? "residential" : view === "office" ? "commercial" : view} onPick={(id) => update({ view: id === "all" ? undefined : id, attention: undefined })} />
      <RecordSplitView
        openId={record.openId}
        label="Client"
        back="Clients"
        onClose={() => unsaved.guard(record.close)}
        unsaved={unsaved}
        room={room}
        marker={marker}
        left={!list.loading && list.rows.length && list.whole && !listed ? { words: "Not in the list shown.", action: on.length || view !== "all" ? { label: "Show everyone", go: clear } : undefined } : null}
        list={
          <RecordBox
            label="Client directory"
            tools={
              <>
                <RecordTools search={<RecordSearch label="Search clients" placeholder="Name, phone or address" value={state.q ?? ""} onChange={search} wait={300} />} filters={on.filter((chip) => chip.key !== "q").length} onFilters={() => setNarrowing(true)} />
                <RecordFilters on={on.map((chip) => ({ label: chip.label, clear: () => update(chip.clear) }))} onClear={clear} />
              </>
            }
          >
            {list.loading ? (
              <div className="grid gap-2 p-4" role="status" aria-busy="true" aria-label="Loading clients">
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="h-14 rounded-2xl" />
                ))}
              </div>
            ) : list.rows.length ? (
              <RecordRows label="Clients in this view" columns={["Client", "Next", "With you", "Status"]}>
                {list.rows.map((row) => {
                  const { say, needs } = rowSays(row, now, timezone);
                  const next = <span className={needs ? "font-medium text-brand-700 dark:text-brand-300" : undefined}>{now ? say : ""}</span>;
                  return (
                    <RecordRow
                      key={row.customerId}
                      id={row.customerId}
                      name={row.name}
                      detail={row.properties.count > 1 ? `${row.properties.count} places` : (row.properties.main?.name ?? "No address yet")}
                      brief={next}
                      cells={[
                        { label: "Next", value: next },
                        { label: "With you", value: <span className="text-muted-foreground">{rowDeal(row)}</span> },
                      ]}
                      status={<Standing row={row} />}
                      on={record.openId === row.customerId}
                      href={clientPath(row.customerId)}
                      onOpen={() => unsaved.guard(() => record.open(row.customerId))}
                    />
                  );
                })}
              </RecordRows>
            ) : (
              <div className="border-t border-[rgb(33_26_53/.08)] p-4 dark:border-white/10">
                <Nobody state={state} view={view} onClear={() => update({ q: undefined, owner: undefined, attention: undefined, rel: undefined })} />
              </div>
            )}
            <RecordCount
              action={
                list.more || list.loadingMore ? (
                  <Button variant="outline" loading={list.loadingMore} onClick={() => list.more?.()}>
                    Show more
                  </Button>
                ) : null
              }
            >
              {list.loading ? "" : `${list.rows.length === 1 ? "1 client" : `${list.rows.length.toLocaleString("en-US")} clients`}${list.whole ? "" : " so far"}${waiting && view !== "prospects" ? `, ${waiting} of them not a client yet` : ""}`}
            </RecordCount>
          </RecordBox>
        }
      >
        {record.openId ? <ClientPanel customerId={record.openId} /> : null}
      </RecordSplitView>
      <NarrowIt title="Filters" open={narrowing} onClose={() => setNarrowing(false)} state={state} overview={overview} onApply={update} />
      <BookVisit booking={booking} onClose={() => setBooking(null)} />
    </div>
  );
}

/** The views with what the server counts in each. One the page is on is always there, even when it is empty. */
function viewsOf(view: string, overview: Overview | undefined, needs: number | undefined): RecordView[] {
  const of = (id: DirectoryView, label: string): RecordView => ({ id, label, count: countOf(overview, id), hint: VIEWS.find((v) => v.id === id)?.detail });
  return [
    ...(needs || view === NEED_VIEW ? [{ id: NEED_VIEW, label: "Need you", count: needs }] : []),
    of("all", "All"),
    of("residential", "Homes"),
    of("commercial", "Offices"),
    of("str", "Rentals"),
    ...(view === "prospects" ? [of("prospects", "Not clients yet")] : view === "archived" ? [of("archived", "Put away")] : []),
  ];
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
