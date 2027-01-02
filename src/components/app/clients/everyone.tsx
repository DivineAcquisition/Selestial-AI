"use client";

/**
 * Everyone in one list, at /app/clients/all: what they have with you, what they need or what is next, and who looks after them.
 * Owners and Managers can pick several and give them to someone on the team; who changes is shown before anything does.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useCallback, useState } from "react";

import { Answer, FOCUS, Who } from "@/components/app/agreements/look";
import { FiltersButton } from "@/components/app/records/list";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { ChevronRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, Select, tableSelection } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { clientPath, CLIENTS_PATH, propertyPath, VIEWS, type DirectoryView } from "@/lib/app/clients";
import { phoneWords, plural } from "@/lib/app/client-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BookVisit, NewClient, Nobody, useClientsMenu } from "./directory";
import { countOf, NarrowIt, Narrowed, rowSays, rowService, SearchBox, useClientList, useReturnScroll, type Overview, type Row, narrowings } from "./list";
import { Box, listBox, listRow, MoreMenu, Pills } from "./look";
import { rememberScroll, useDirectoryState, viewOf } from "./state";

const SHOWN: { id: DirectoryView; label: string }[] = [
  { id: "all", label: "All" },
  { id: "residential", label: "Homes" },
  { id: "commercial", label: "Offices" },
  { id: "str", label: "Rentals" },
  { id: "prospects", label: "Not clients yet" },
  { id: "archived", label: "Put away" },
];
const NAMES: Partial<Record<DirectoryView, string>> = { residential: "homes", residential_recurring: "homes with a plan", residential_one_time: "homes, one visit at a time", commercial: "offices and shops", office: "offices", str: "rentals", prospects: "not clients yet", archived: "put away" };

export function EveryoneScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const [state, update] = useDirectoryState();
  const overview = useQuery(api.clients.overview, { companyId });
  const list = useClientList(state, true);
  const [narrowing, setNarrowing] = useState(false);
  const [booking, setBooking] = useState<{ customerId?: string; propertyId?: string } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const menu = useClientsMenu(overview, () => setBooking({}));
  useReturnScroll(!list.loading);
  const search = useCallback((q: string) => update({ q: q || undefined }), [update]);
  const view = viewOf(state);
  const at = view.startsWith("residential") ? "residential" : view === "office" ? "commercial" : view;
  const count = countOf(overview, view);
  const manage = overview?.canManage ?? false;
  // Only rows on the page can be changed: one hidden by a filter is never acted on.
  const chosen = list.rows.filter((row) => selected.has(row.customerId));
  const picks = tableSelection({ pageSize: list.rows.length, selectedOnPage: chosen.length, allMatching: false, unloaded: !list.whole, noun: "clients", onSelectPage: () => setSelected(new Set(list.rows.map((row) => row.customerId))), onClear: () => setSelected(new Set()) });
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer
        page={CLIENTS_PATH}
        name="Everyone"
        title={count === undefined ? undefined : view === "all" ? `${count} client${count === "1" ? "" : "s"}.` : `${count} ${NAMES[view]}.`}
        actions={
          <>
            <MoreMenu label="More for clients" actions={menu} />
            <NewClient main />
          </>
        }
      />
      <div data-testid="list-toolbar" className="grid gap-3">
        <Pills label="Client views" at={at} onPick={(id) => update({ view: id === "all" ? undefined : id, attention: undefined, ...(id === "prospects" || id === "archived" ? { rel: undefined } : {}) })} items={SHOWN.map((row) => ({ ...row, count: countOf(overview, row.id), hint: VIEWS.find((v) => v.id === row.id)?.detail }))} />
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox value={state.q ?? ""} onChange={search} className="min-w-48 flex-1 sm:max-w-96" />
          <FiltersButton count={narrowings(state, overview).filter((chip) => chip.key !== "q").length} onPress={() => setNarrowing(true)} />
        </div>
      </div>
      <Narrowed state={state} overview={overview} onClear={update} />
      {manage && chosen.length ? <Together rows={chosen} owners={overview?.owners ?? []} onDone={() => setSelected(new Set())} /> : null}
      {manage && picks.banner ? <div className="px-1">{picks.banner}</div> : null}
      {list.loading ? (
        <div className="grid gap-2" aria-busy="true" aria-label="Loading clients">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-16 rounded-2xl" />
          ))}
        </div>
      ) : list.rows.length ? (
        <>
          {manage ? <div className="flex min-h-8 items-center gap-3 px-4 text-sm text-muted-foreground @3xl/main:px-5">{picks.header} Pick several to give them to someone</div> : null}
          <ul aria-label="Clients in this view" className={listBox}>
            {list.rows.map((row) => (
              <EveryoneRow key={row.customerId} row={row} now={now} timezone={timezone} picked={selected.has(row.customerId)} onPick={manage ? () => toggle(row.customerId) : undefined} onBook={() => setBooking({ customerId: row.customerId, propertyId: row.properties.main?.id })} />
            ))}
          </ul>
        </>
      ) : (
        <Box>
          <Nobody state={state} view={view} onClear={() => update({ q: undefined, owner: undefined, attention: undefined, rel: undefined })} />
        </Box>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p aria-live="polite" className="text-sm text-muted-foreground">
          {list.loading || !list.rows.length ? "" : `${plural(list.rows.length, "client")}${list.whole ? "" : " so far"}`}
        </p>
        {list.more || list.loadingMore ? (
          <Button variant="outline" loading={list.loadingMore} onClick={() => list.more?.()}>
            Show more
          </Button>
        ) : null}
      </div>
      <NarrowIt title="Filters" open={narrowing} onClose={() => setNarrowing(false)} state={state} overview={overview} onApply={update} />
      <BookVisit booking={booking} onClose={() => setBooking(null)} />
    </div>
  );
}

function EveryoneRow({ row, now, timezone, picked, onPick, onBook }: { row: Row; now: number; timezone: string; picked: boolean; onPick?: () => void; onBook: () => void }) {
  const { say, needs } = rowSays(row, now, timezone);
  const contact = row.primaryContact ? [row.type === "business" && row.primaryContact.name !== row.name ? row.primaryContact.name : null, row.primaryContact.phone ? phoneWords(row.primaryContact.phone) : row.primaryContact.email].filter(Boolean).join(", ") : "No phone or email";
  const main = row.properties.main;
  return (
    <li className={cn(listRow, "flex items-center gap-2 pr-2 pl-4 @3xl/main:pl-5", picked && "bg-brand-500/[.06]")}>
      {onPick ? <Checkbox aria-label={`Pick ${row.name}`} checked={picked} onCheckedChange={onPick} /> : null}
      <Link href={clientPath(row.customerId)} onClick={rememberScroll} className={cn("grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-1 rounded-2xl px-2 py-3 hover:bg-brand-500/[.045] @3xl/main:grid-cols-[auto_minmax(0,1.2fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,8rem)_auto]", FOCUS, "focus-visible:-outline-offset-2")}>
        <Who name={row.name} />
        <span className="min-w-0">
          <span className="block truncate text-[0.95rem] font-semibold tracking-[-0.02em] text-strong">{row.name}</span>
          <span className="block truncate text-sm text-muted-foreground">{contact}</span>
        </span>
        <span className="col-start-2 row-start-2 text-sm text-muted-foreground @3xl/main:col-start-3 @3xl/main:row-start-1 @3xl/main:truncate">{rowService(row)}</span>
        <span className={cn("col-start-2 row-start-3 text-sm @3xl/main:col-start-4 @3xl/main:row-start-1 @3xl/main:truncate", needs ? "font-medium text-brand-700 dark:text-brand-300" : "text-muted-foreground")}>{now ? say : ""}</span>
        <span className="hidden truncate text-right text-sm text-muted-foreground @3xl/main:block">{row.owner?.name ?? "Nobody yet"}</span>
        <ChevronRight aria-hidden className="hidden size-4 text-brand-300 @3xl/main:col-start-6 @3xl/main:row-start-1 @3xl/main:block" />
      </Link>
      <MoreMenu
        label={`More for ${row.name}`}
        actions={[
          { label: "Open beside the list", href: `${CLIENTS_PATH}?open=${row.customerId}` },
          { label: "Open the whole page", href: clientPath(row.customerId) },
          { label: "Book a visit", onSelect: onBook },
          ...(main ? [{ label: `Open ${main.name}`, href: propertyPath(row.customerId, main.id) }] : []),
        ]}
      />
    </li>
  );
}

/** What can be done to several at once. Who changes, and from whom, is shown before anything does. */
function Together({ rows, owners, onDone }: { rows: Row[]; owners: Overview["owners"]; onDone: () => void }) {
  const { companyId } = useCompany();
  const assign = useMutation(api.clients.assignOwner);
  const { busy, error, run } = useRun();
  const [owner, setOwner] = useState("");
  const [sure, setSure] = useState(false);
  const target = owner === "none" ? null : (owners.find((o) => o.id === owner)?.name ?? null);
  return (
    <Box trace label="Several clients" className="sticky top-16 z-10 grid gap-3 p-4 @2xl/main:p-5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="mr-auto text-base font-semibold tracking-[-0.02em] text-strong">{rows.length} picked</span>
        <Select value={owner} onValueChange={(next) => (setOwner(next ?? ""), setSure(false))} options={[...owners.map((o) => ({ value: o.id as string, label: o.name })), { value: "none", label: "Nobody" }]} emptyLabel="Who looks after them" placeholder="Who looks after them" aria-label="Who looks after them" className="w-auto min-w-48" searchable="auto" />
        <Button variant="secondary" disabled={!owner} onClick={() => setSure(true)}>
          See who changes
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Let go
        </Button>
      </div>
      {sure && owner ? (
        <div className="grid gap-2 text-sm">
          <p className="font-medium text-strong">
            {target ? `${target} will look after` : "Nobody will look after"} {plural(rows.length, "client")}. Nothing is sent to anyone.
          </p>
          <ul className="grid max-h-40 gap-0.5 overflow-y-auto text-muted-foreground">
            {rows.map((row) => (
              <li key={row.customerId}>
                {row.name}: from {row.owner?.name ?? "nobody"} to {target ?? "nobody"}
              </li>
            ))}
          </ul>
          <FormError message={error} />
          <div className="flex gap-2">
            <Button variant="primary" loading={busy} onClick={() => void run(async () => (await assign({ companyId, customerIds: rows.map((row) => row.customerId), accountOwnerId: owner === "none" ? null : (owner as Id<"members">) }), onDone()))}>
              Change {rows.length}
            </Button>
            <Button variant="ghost" onClick={() => setSure(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </Box>
  );
}
