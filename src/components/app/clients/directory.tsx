"use client";

/**
 * Clients: one directory of the company's clients, with focused views over the same records.
 * Search, filters, sort and paging happen on the server; the view, filters and an open quick view live in
 * the address, and coming back from a profile returns to the same place on the page.
 */
import { AskAbout, EmptyState } from "@/components/app/agentic";
import { AddMenu, ListToolbar, NoMatches, ViewTabs } from "@/components/app/agentic/list-toolbar";
import { RecordSplit, useOpenRecord } from "@/components/app/agentic/record-split";
import { MIGRATION_PATH } from "@/components/app/migration/entry";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { NewVisitForm } from "@/components/app/screens/forms";
import { FunnelIcon, Plus, Search, Upload, X } from "@/components/icons";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { BUILDINGS_PATH, CADENCE_LABELS, clientPath, CLIENTS_PATH, propertyPath, RESIDENTIAL_VIEWS, VIEWS, type DirectoryView } from "@/lib/app/clients";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { AddClientForm } from "./add-client";
import { CategoryChips, ClientMark, day, RelationshipBadge, StaffingLine } from "./bits";
import { ClientRecord } from "./quick-view";
import { ActionMenu } from "./menu";
import { rememberScroll, takeScroll, useDirectoryState, viewOf, type DirectoryState } from "./state";
import { Checkbox, Select, tableSelection } from "@/components/ui/selection";
import { PageHeader } from "@/components/app/layout";
import { SetupHelpCard } from "@/components/app/tutorials/setup-help";

type Overview = FunctionReturnType<typeof api.clients.overview>;
type Row = FunctionReturnType<typeof api.clients.directory>["page"][number];
type Attention = "followup" | "setup" | "schedule" | "issues";

const SORTS = [
  { id: "name", label: "Name, A to Z" },
  { id: "name_desc", label: "Name, Z to A" },
  { id: "newest", label: "Newest first" },
  { id: "updated", label: "Recently updated" },
] as const;

const RELATIONSHIPS = [
  { id: "current", label: "Current clients (active or paused)" },
  { id: "active", label: "Active" },
  { id: "paused", label: "Paused" },
  { id: "former", label: "Former" },
] as const;

function relationshipArg(state: DirectoryState, view: DirectoryView): "current" | "active" | "paused" | "former" | undefined {
  if (view === "prospects" || view === "archived") return undefined;
  const value = state.rel;
  return value === "active" || value === "paused" || value === "former" || value === "current" ? value : "current";
}

export function ClientsScreen() {
  const { companyId } = useCompany();
  const [state, update] = useDirectoryState();
  const view = viewOf(state);
  const overview = useQuery(api.clients.overview, { companyId });
  const commercial = (overview?.counts.commercial ?? 0) + (overview?.counts.office ?? 0) > 0;
  // Expand's commercial pages. Neither is linked until it is released.
  const extra = useQuery(api.commercialPortfolio.pages, commercial ? { companyId } : "skip");
  const [adding, setAdding] = useState(false);
  const [booking, setBooking] = useState<{ customerId?: string; propertyId?: string } | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const router = useRouter();
  // `?open=<client>` opens the client beside the directory; `?client=` is the older name, still read.
  const record = useOpenRecord({ legacy: "client", panelKeys: ["tab"] });
  const residential = view.startsWith("residential");
  const top = residential ? "residential" : view;
  const filtersOn = [state.rel && state.rel !== "current", state.owner, view === "prospects" || view === "archived"].filter(Boolean).length;
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Clients"
        lead="Every client, their properties and the services they have. Sales, Dispatch, Retention, Agreements and Revenue all read these same records."
        actions={
          <>
          <AskAbout prompt="Which clients need my attention this week, and why?" />
          {commercial ? (
            <Link href={BUILDINGS_PATH} className={buttonVariants({ variant: "outline" })}>
              Buildings
            </Link>
          ) : null}
          {commercial ? (
            <Link href={`${CLIENTS_PATH}/contracts`} className={buttonVariants({ variant: "outline" })}>
              Contracts
            </Link>
          ) : null}
          {extra?.supplies ? (
            <Link href={`${CLIENTS_PATH}/supplies`} className={buttonVariants({ variant: "outline" })}>
              Supplies
            </Link>
          ) : null}
          {extra?.portfolio ? (
            <Link href={`${CLIENTS_PATH}/portfolio`} className={buttonVariants({ variant: "outline" })}>
              Portfolio
            </Link>
          ) : null}
          <ActionMenu
            label="Create a booking or proposal"
            className="h-control-md rounded-lg border border-control bg-card px-3.5 text-sm font-medium text-strong hover:bg-overlay/[0.03]"
            trigger={<span className="flex items-center gap-1.5">Create booking or proposal</span>}
            actions={[
              { label: "Book a visit now", onSelect: () => setBooking({}) },
              { label: "Booking in Sales (quote, payment, agreement)", href: "/app/agents/sales/new?mode=booking&from=clients" },
              { label: "Proposal in Sales", href: "/app/agents/sales/new?mode=proposal&from=clients" },
              { label: "Agreement only", href: "/app/agreements/new?mode=selestial" },
            ]}
          />
          {overview?.canManage ? (
            <Link href={`${MIGRATION_PATH}?step=files`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
              <Upload aria-hidden /> Import
            </Link>
          ) : null}
          <AddMenu
            actions={[
              { label: "Add a client by hand", onSelect: () => setAdding(true) },
              { label: "Bring clients from another tool or a spreadsheet", href: MIGRATION_PATH },
            ]}
          />
          </>
        }
      />
      <SetupHelpCard tutorialId="setup-clients" placement="clients.directory" />

      {overview?.needsPrepare ? <PrepareDirectory /> : null}
      <AttentionStrip overview={overview} active={state.attention as Attention | undefined} onPick={(attention) => update({ attention: state.attention === attention ? undefined : attention, view: attention ? "all" : state.view })} />

      <RecordSplit
        openId={record.openId}
        label="Client"
        onClose={record.close}
        record={record.openId ? <ClientRecord customerId={record.openId} /> : null}
        list={
          <section aria-label="Client directory" className="rounded-2xl border border-border bg-card">
            <div className="grid gap-3 border-b border-border p-3 sm:p-4">
              <ListToolbar
                views={
                  <ViewTabs
                    label="Client views"
                    value={view === "prospects" || view === "archived" ? ("" as string) : top}
                    onChange={(id) => update({ view: id === "all" ? undefined : id, attention: undefined })}
                    views={VIEWS.map((v) => {
                      const count = overview?.counts[v.id as keyof Overview["counts"]];
                      return { id: v.id as string, label: v.label, hint: v.detail, count: count === undefined ? undefined : count > (overview?.cap ?? 999) ? `${overview?.cap}+` : count };
                    })}
                  />
                }
                search={<SearchBox value={state.q ?? ""} onChange={(q) => update({ q: q || undefined })} />}
                filters={
                  <>
                    <Button variant="outline" size="sm" onClick={() => setFiltersOpen(true)} aria-haspopup="dialog">
                      <FunnelIcon aria-hidden /> Filters{filtersOn ? ` (${filtersOn})` : ""}
                    </Button>
                    <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
                      <span className="sr-only">Sort</span>
                      <Select value={state.sort ?? "name"} onValueChange={(next) => update({ sort: (next ?? "") === "name" ? undefined : next ?? "" })} options={SORTS.map((s) => ({ value: s.id, label: s.label }))} density="compact" className="w-auto" disabled={Boolean(state.q)} aria-label="Sort" />
                    </label>
                  </>
                }
              />
              {residential ? (
                <div role="group" aria-label="Residential clients" className="flex flex-wrap items-center gap-1.5">
                  {RESIDENTIAL_VIEWS.map((v) => {
                    const count = overview?.counts[v.id as keyof Overview["counts"]];
                    return (
                      <button key={v.id} type="button" aria-pressed={view === v.id} title={"detail" in v ? v.detail : undefined} onClick={() => update({ view: v.id })} className={cn("rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors duration-(--duration-fast)", view === v.id ? "border-brand-500 bg-brand-subtle text-strong" : "border-border text-muted-foreground hover:bg-state-hover hover:text-strong")}>
                        {v.label}
                        {count !== undefined ? <span className="ml-1 tabular-nums opacity-70">{count}</span> : null}
                      </button>
                    );
                  })}
                  <span className="text-xs text-muted-foreground">A client can be both recurring and one-time.</span>
                </div>
              ) : null}
              <ActiveFilters state={state} view={view} overview={overview} onClear={(next) => update(next)} />
            </div>
            <DirectoryTable key={`${view}|${state.q ?? ""}|${state.rel ?? ""}|${state.owner ?? ""}|${state.attention ?? ""}|${state.sort ?? ""}`} state={state} view={view} canManage={overview?.canManage ?? false} owners={overview?.owners ?? []} onQuickView={record.open} openId={record.openId} onBook={(customerId, propertyId) => setBooking({ customerId, propertyId })} onAdd={() => setAdding(true)} onClear={() => update({ q: undefined, owner: undefined, attention: undefined, rel: undefined })} />
          </section>
        }
      />

      <FiltersDrawer open={filtersOpen} onClose={() => setFiltersOpen(false)} state={state} view={view} overview={overview} onApply={(next) => update(next)} />
      <Modal open={adding} onClose={() => setAdding(false)} title="Add a client" description="Who they are, how to reach them and, if you know it, the first property.">
        <AddClientForm onDone={() => setAdding(false)} onCreated={(id) => router.push(clientPath(id))} />
      </Modal>
      <Modal open={booking !== null} onClose={() => setBooking(null)} title="Book a visit" description="Priced from Services. Dispatch starts staffing it once it is booked.">
        <NewVisitForm initial={booking ?? undefined} onDone={() => setBooking(null)} />
      </Modal>
    </div>
  );
}

/** Builds the directory once for clients added before it existed. Runs a batch at a time until done. */
function PrepareDirectory() {
  const { companyId } = useCompany();
  const prepare = useMutation(api.clients.prepareDirectory);
  const started = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        for (let i = 0; i < 100; i++) if ((await prepare({ companyId })).done) return;
      } catch {
        setProblem("The directory could not be prepared. Reload to try again.");
      }
    })();
  }, [companyId, prepare]);
  return (
    <p role="status" className="rounded-xl border border-brand-500/25 bg-brand-500/[0.05] px-3.5 py-2.5 text-sm text-strong">
      {problem ?? "Adding your existing clients to the directory…"}
    </p>
  );
}

function AttentionStrip({ overview, active, onPick }: { overview: Overview | undefined; active: Attention | undefined; onPick: (kind: Attention | undefined) => void }) {
  if (!overview) return <Skeleton className="h-11 rounded-xl" />;
  const items = overview.attention.filter((item) => item.count > 0);
  if (!items.length) return <p className="text-sm text-muted-foreground">Nothing in the directory needs attention right now.</p>;
  return (
    <div role="group" aria-label="Needs attention" className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-muted-foreground">Needs attention</span>
      {items.map((item) => (
        <button key={item.kind} type="button" aria-pressed={active === item.kind} title={item.detail} onClick={() => onPick(item.kind as Attention)} className={cn("flex h-8 items-center gap-2 rounded-lg border px-3 type-ui text-strong transition-colors duration-(--duration-fast) focus-visible:outline-2 focus-visible:outline-brand-500/50", active === item.kind ? "border-brand-500 bg-brand-subtle" : "border-control bg-card hover:bg-state-hover")}>
          <span className="font-semibold text-status-warning tabular-nums">{item.count}</span>
          {item.label}
        </button>
      ))}
    </div>
  );
}

function SearchBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setText(value);
  }
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => onChange(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text, value, onChange]);
  return (
    <div className="relative w-full sm:w-auto sm:min-w-48 sm:max-w-80 sm:flex-1">
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <input type="search" aria-label="Search clients" placeholder="Search name, contact, phone, email, address" value={text} onChange={(event) => setText(event.target.value)} className="block h-9 w-full rounded-lg border border-field bg-(--field-bg) py-2 pr-3 pl-9 text-base sm:text-sm text-strong placeholder:text-placeholder focus-visible:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500/30" />
    </div>
  );
}

function ActiveFilters({ state, view, overview, onClear }: { state: DirectoryState; view: DirectoryView; overview: Overview | undefined; onClear: (next: Partial<DirectoryState>) => void }) {
  const chips: { label: string; clear: Partial<DirectoryState> }[] = [];
  if (view === "prospects") chips.push({ label: "Prospects", clear: { view: undefined } });
  if (view === "archived") chips.push({ label: "Archived", clear: { view: undefined } });
  if (state.rel && state.rel !== "current" && view !== "prospects" && view !== "archived") chips.push({ label: RELATIONSHIPS.find((r) => r.id === state.rel)?.label ?? state.rel, clear: { rel: undefined } });
  if (state.owner) chips.push({ label: state.owner === "none" ? "No account owner" : `Owner: ${overview?.owners.find((o) => o.id === state.owner)?.name ?? "a team member"}`, clear: { owner: undefined } });
  if (state.attention) chips.push({ label: overview?.attention.find((a) => a.kind === state.attention)?.label ?? "Needs attention", clear: { attention: undefined } });
  if (state.q) chips.push({ label: `"${state.q}"`, clear: { q: undefined } });
  if (!chips.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Filters in use">
      {chips.map((chip) => (
        <button key={chip.label} type="button" onClick={() => onClear(chip.clear)} className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-strong hover:bg-muted/70">
          {chip.label}
          <X aria-hidden className="size-3" />
          <span className="sr-only">Remove this filter</span>
        </button>
      ))}
      {chips.length > 1 ? (
        <button type="button" onClick={() => onClear({ view: undefined, rel: undefined, owner: undefined, attention: undefined, q: undefined })} className="text-xs font-medium text-muted-foreground underline-offset-4 hover:underline">
          Clear all
        </button>
      ) : null}
    </div>
  );
}

function FiltersDrawer({ open, onClose, state, view, overview, onApply }: { open: boolean; onClose: () => void; state: DirectoryState; view: DirectoryView; overview: Overview | undefined; onApply: (next: Partial<DirectoryState>) => void }) {
  const show = view === "prospects" ? "prospects" : view === "archived" ? "archived" : "clients";
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetPopup side="right" className="w-full max-w-sm bg-background">
        <div className="grid gap-5 overflow-y-auto p-5">
          <SheetTitle className="font-heading text-lg text-strong">Filters</SheetTitle>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium text-strong">Show</legend>
            {(
              [
                { id: "clients", label: "Clients", detail: "The views above." },
                { id: "prospects", label: "Prospects", detail: "Not clients yet. They become clients when a visit is booked or someone marks them." },
                { id: "archived", label: "Archived", detail: "Kept with their history; can be restored." },
              ] as const
            ).map((option) => (
              <label key={option.id} className={cn("cursor-pointer rounded-xl border px-3 py-2 text-sm", show === option.id ? "border-brand-500 bg-brand-500/[0.06]" : "border-border")}>
                <input type="radio" name="show" className="sr-only" checked={show === option.id} onChange={() => onApply({ view: option.id === "clients" ? undefined : option.id, rel: undefined, attention: undefined })} />
                <span className="block font-medium text-strong">
                  {option.label}
                  {option.id !== "clients" ? <span className="ml-1.5 text-xs font-normal tabular-nums text-muted-foreground">{overview?.counts[option.id] ?? ""}</span> : null}
                </span>
                <span className="block text-xs text-muted-foreground">{option.detail}</span>
              </label>
            ))}
          </fieldset>
          {show === "clients" ? (
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-strong">Relationship</span>
              <Select value={relationshipArg(state, view) ?? "current"} onValueChange={(next) => onApply({ rel: (next ?? "") === "current" ? undefined : next ?? "" })} options={RELATIONSHIPS.map((r) => ({ value: r.id, label: r.label }))} />
            </label>
          ) : null}
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium text-strong">Account owner</span>
            <Select value={state.owner ?? ""} onValueChange={(next) => onApply({ owner: next || undefined })} options={[{ value: "none", label: "No account owner" }, ...(overview?.owners?.map((o) => ({ value: o.id, label: o.name })) ?? [])]} emptyLabel="Anyone" placeholder="Anyone" searchable="auto" />
          </label>
          <p className="text-xs text-muted-foreground">Filters are in the page address, so a filtered list can be bookmarked or shared with your team.</p>
          <Button variant="primary" onClick={onClose}>
            Show results
          </Button>
        </div>
      </SheetPopup>
    </Sheet>
  );
}

function DirectoryTable({ state, view, canManage, owners, onQuickView, openId, onBook, onAdd, onClear }: { state: DirectoryState; view: DirectoryView; canManage: boolean; owners: Overview["owners"]; onQuickView: (customerId: string) => void; openId: string | null; onBook: (customerId: string, propertyId?: string) => void; onAdd: () => void; onClear: () => void }) {
  const { companyId, timezone } = useCompany();
  const args = {
    companyId,
    view,
    ...(state.q ? { q: state.q } : {}),
    ...(relationshipArg(state, view) ? { relationship: relationshipArg(state, view)! } : {}),
    ...(state.owner ? { ownerId: state.owner as Id<"members"> | "none" } : {}),
    ...(state.attention ? { attention: state.attention as Attention } : {}),
    ...(state.sort && !state.q ? { sort: state.sort as "name" } : {}),
  };
  const paged = usePaginatedQuery(api.clients.directory, args, { initialNumItems: 25 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || paged.status === "LoadingFirstPage") return;
    restored.current = true;
    const y = takeScroll();
    if (y !== null) window.scrollTo({ top: y });
  }, [paged.status]);
  if (paged.status === "LoadingFirstPage") {
    return (
      <div className="grid gap-2 p-4" aria-busy="true" aria-label="Loading clients">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-14 rounded-xl" />
        ))}
      </div>
    );
  }
  const rows = paged.results;
  if (!rows.length) {
    const filtered = Boolean(state.q || state.owner || state.attention || (state.rel && state.rel !== "current"));
    return (
      <div className="p-4">
        {filtered ? (
          <NoMatches who="nobody" detail="Try fewer words or clear a filter. Search covers names, contacts, emails, phones and addresses." onClear={onClear} />
        ) : view === "prospects" ? (
          <EmptyState art="target" title="No prospects" detail="A lead from Google, or a client you add as a prospect, waits here until a visit is booked." />
        ) : view === "archived" ? (
          <EmptyState title="Nothing archived" detail="Archived clients keep their history and can be restored." />
        ) : view === "all" ? (
          <EmptyState title="No clients yet" action={
                                          <Button variant="primary" onClick={onAdd}>
                                            <Plus aria-hidden /> Add your first client
                                          </Button>
                                        } detail={<>Add a client with their first property, then book a visit or set up a recurring plan. Switching from other software or a spreadsheet?{" "}<Link href={MIGRATION_PATH} className="font-medium text-brand-300 underline-offset-2 hover:underline">
                                          Move to Selestial
                                        </Link>.</>} />
        ) : (
          <EmptyState title="No clients in this view" detail={VIEWS.find((v) => v.id === view)?.detail ?? RESIDENTIAL_VIEWS.find((v) => v.id === view && "detail" in v)?.label} />
        )}
      </div>
    );
  }
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const open = () => rememberScroll();
  // Bulk actions act only on loaded rows that are selected; a selection hidden by a filter change is not acted on.
  const chosen = rows.filter((r) => selected.has(r.customerId));
  const table = tableSelection({
    pageSize: rows.length,
    selectedOnPage: chosen.length,
    allMatching: false,
    unloaded: paged.status !== "Exhausted",
    noun: "clients",
    onSelectPage: () => setSelected(new Set(rows.map((r) => r.customerId))),
    onClear: () => setSelected(new Set()),
  });
  return (
    <div>
      {canManage && chosen.length ? <BulkBar rows={chosen} owners={owners} onDone={() => setSelected(new Set())} /> : null}
      {canManage && table.banner ? <div className="px-4 pt-2">{table.banner}</div> : null}
      {/* With a client open beside it, the directory uses its compact list, which fits the narrower column. */}
      {/* The table needs the width of the page, not the screen: it appears once the page itself has room (container query). */}
      <table className={cn("hidden w-full text-left text-sm", openId ? "" : "@4xl/main:table")}>
        <caption className="sr-only">Clients in this view</caption>
        <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
          <tr>
            {canManage ? (
              <th scope="col" className="w-10 py-2 pl-4">
                {table.header}
              </th>
            ) : null}
            <th scope="col" className={cn("py-2 font-medium", canManage ? "pl-2" : "pl-4")}>
              Client
            </th>
            <th scope="col" className="px-2 py-2 font-medium whitespace-nowrap">
              Relationship
            </th>
            <th scope="col" className="px-2 py-2 font-medium whitespace-nowrap">
              Attention
            </th>
            <th scope="col" className="px-2 py-2 font-medium">
              {view === "str" ? "Rentals" : view === "office" ? "Locations" : view === "commercial" ? "Sites" : "Properties"}
            </th>
            <th scope="col" className="hidden px-2 py-2 font-medium @5xl/main:table-cell">
              {view === "residential_one_time" ? "Latest service" : view === "residential_recurring" ? "Plan" : "Services"}
            </th>
            <th scope="col" className="px-2 py-2 font-medium whitespace-nowrap">
              {view === "str" ? "Next turnover" : "Next service"}
            </th>
            <th scope="col" className="hidden px-2 py-2 font-medium @5xl/main:table-cell">
              Owner
            </th>
            <th scope="col" className="w-10 py-2 pr-3">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.customerId} aria-current={openId === row.customerId || undefined} className={cn("group align-top transition-colors hover:bg-overlay/[0.03]", openId === row.customerId && "bg-brand-500/[0.06]")}>
              {canManage ? (
                <td className="py-2.5 pl-4">
                  <Checkbox aria-label={`Select ${row.name}`} checked={selected.has(row.customerId)} onCheckedChange={() => toggle(row.customerId)} className="mt-1" />
                </td>
              ) : null}
              <td className={cn("py-2.5", canManage ? "pl-2" : "pl-4")}>
                <div className="flex max-w-[17rem] items-start gap-3">
                  <ClientMark name={row.name} type={row.type} size="sm" />
                  <div className="min-w-0">
                    <Link href={clientPath(row.customerId)} onClick={open} className="font-medium text-strong underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500/50">
                      {row.name}
                    </Link>
                    <p className="truncate text-xs text-muted-foreground">{row.primaryContact ? [row.type === "business" && row.primaryContact.name !== row.name ? row.primaryContact.name : null, row.primaryContact.phone ?? row.primaryContact.email].filter(Boolean).join(" · ") : "No contact details"}</p>
                    {view === "all" ? (
                      <div className="mt-1">
                        <CategoryChips labels={row.categories} />
                      </div>
                    ) : null}
                  </div>
                </div>
              </td>
              <td className="px-2 py-2.5">
                <RelationshipBadge relationship={row.relationship} />
              </td>
              <td className="min-w-[8.5rem] max-w-[14rem] px-2 py-2.5">{row.attention ? <span className="text-sm text-warning-foreground">{row.attention.text}</span> : <span className="text-xs text-muted-foreground">—</span>}</td>
              <td className="min-w-[8.5rem] px-2 py-2.5">
                <PropertiesCell row={row} view={view} />
              </td>
              <td className="hidden min-w-[8rem] px-2 py-2.5 @5xl/main:table-cell">
                <ServicesCell row={row} view={view} timezone={timezone} />
              </td>
              <td className="px-2 py-2.5">
                {row.nextVisit ? (
                  <div className="grid gap-0.5">
                    <span className="text-strong">{day(row.nextVisit.startsAt, timezone)}</span>
                    <span className="text-xs text-muted-foreground">{row.nextVisit.service}</span>
                    <StaffingCompact staffing={row.nextVisit.staffing} />
                  </div>
                ) : (
                  <span className="text-xs text-muted-foreground">Nothing booked</span>
                )}
              </td>
              <td className="hidden px-2 py-2.5 text-sm whitespace-nowrap @5xl/main:table-cell">{row.owner ? row.owner.name : <span className="text-xs text-muted-foreground">Unassigned</span>}</td>
              <td className="py-2.5 pr-3 text-right">
                <ActionMenu
                  label={`More for ${row.name}`}
                  actions={[
                    { label: "Open beside the list", onSelect: () => onQuickView(row.customerId) },
                    { label: "Open the full profile", href: clientPath(row.customerId) },
                    { label: "Book a visit", onSelect: () => onBook(row.customerId, row.properties.main?.id) },
                    ...(row.properties.main ? [{ label: `Open ${row.properties.main.name}`, href: propertyPath(row.customerId, row.properties.main.id) }] : []),
                  ]}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className={cn("divide-y divide-border", openId ? "" : "@4xl/main:hidden")} aria-label="Clients in this view">
        {rows.map((row) => (
          <li key={row.customerId} aria-current={openId === row.customerId || undefined} className={cn("flex items-start gap-3 px-4 py-3", openId === row.customerId && "bg-brand-500/5")}>
            {canManage ? <Checkbox aria-label={`Select ${row.name}`} checked={selected.has(row.customerId)} onCheckedChange={() => toggle(row.customerId)} className="mt-2.5" /> : null}
            <button type="button" onClick={() => onQuickView(row.customerId)} className="flex min-w-0 flex-1 items-start gap-3 text-left focus-visible:outline-2 focus-visible:outline-brand-500/50">
              <ClientMark name={row.name} type={row.type} size="sm" />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-strong">{row.name}</span>
                  <RelationshipBadge relationship={row.relationship} />
                </span>
                <span className="truncate text-xs text-muted-foreground">{row.properties.main ? `${row.properties.main.name}${row.properties.count > 1 ? ` + ${row.properties.count - 1} more` : ""}` : "No property yet"}</span>
                <span className="text-xs text-strong">{row.nextVisit ? `Next: ${day(row.nextVisit.startsAt, timezone)} · ${row.nextVisit.service}` : "Nothing booked"}</span>
                {row.attention ? <span className="text-xs text-warning-foreground">{row.attention.text}</span> : null}
              </span>
            </button>
            <ActionMenu label={`More for ${row.name}`} actions={[{ label: "Open the full profile", href: clientPath(row.customerId) }, { label: "Book a visit", onSelect: () => onBook(row.customerId, row.properties.main?.id) }]} />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-sm text-muted-foreground">
        <span aria-live="polite">
          Showing {rows.length} client{rows.length === 1 ? "" : "s"}
          {paged.status === "Exhausted" ? "" : " so far"}
        </span>
        {paged.status === "CanLoadMore" || paged.status === "LoadingMore" ? (
          <Button variant="outline" size="sm" loading={paged.status === "LoadingMore"} onClick={() => paged.loadMore(25)}>
            Show more
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function StaffingCompact({ staffing }: { staffing: Row["nextVisit"] extends infer V ? (V extends { staffing: infer S } ? S : null) : null }) {
  if (!staffing?.words) return null;
  return <StaffingLine staffing={staffing} compact />;
}

function PropertiesCell({ row, view }: { row: Row; view: DirectoryView }) {
  const p = row.properties;
  if (!p.main) return <span className="text-xs text-warning-foreground">No property yet</span>;
  const noun = view === "str" ? "rental" : view === "office" ? "location" : view === "commercial" ? "site" : "property";
  const count = view === "all" || view.startsWith("residential") ? p.count : p.relevant;
  const d = p.main.details;
  const facts = view === "str" && d ? [d.beds ? `${d.beds} beds` : null, d.laundry === "on_site" ? "laundry on site" : d.laundry === "off_site" ? "laundry off site" : null].filter(Boolean).join(" · ") : view.startsWith("residential") && d ? [d.bedrooms ? `${d.bedrooms} bd` : null, d.bathrooms ? `${d.bathrooms} ba` : null].filter(Boolean).join(" · ") : "";
  return (
    <div className="grid gap-0.5">
      {/* A long street name wraps inside its column rather than running into the next one. */}
      <span className="text-strong break-words">{p.main.name}</span>
      <span className="text-xs text-muted-foreground">
        {p.main.city}
        {count > 1 ? ` · ${count} ${noun === "property" ? "properties" : `${noun}s`}` : ""}
        {facts ? ` · ${facts}` : ""}
      </span>
    </div>
  );
}

function ServicesCell({ row, view, timezone }: { row: Row; view: DirectoryView; timezone: string }) {
  if (view === "residential_one_time") return row.lastVisit ? <span className="grid gap-0.5"><span className="text-strong">{row.lastVisit.service}</span><span className="text-xs text-muted-foreground">{day(row.lastVisit.startsAt, timezone)}</span></span> : <span className="text-xs text-muted-foreground">No visit yet</span>;
  const recurring = row.plans.filter((p) => p.kind === "recurring");
  const standing = row.plans.filter((p) => p.kind === "standing");
  return (
    <div className="grid gap-0.5">
      {row.services.length ? <span className="text-strong">{row.services.slice(0, 2).join(", ")}{row.services.length > 2 ? ` +${row.services.length - 2}` : ""}</span> : <span className="text-xs text-muted-foreground">None yet</span>}
      {recurring.length ? <span className="text-xs text-muted-foreground">{recurring.map((p) => `${p.cadence ? CADENCE_LABELS[p.cadence] : "Recurring"}${p.state === "paused" ? " · paused" : p.state === "setup" ? " · being set up" : ""}`).join("; ")}</span> : null}
      {standing.length ? <span className="text-xs text-muted-foreground">Standing arrangement{standing.length > 1 ? `s (${standing.length})` : ""}</span> : null}
    </div>
  );
}

/** Assigns an account owner to the selected clients, after showing exactly which clients change. */
function BulkBar({ rows, owners, onDone }: { rows: Row[]; owners: Overview["owners"]; onDone: () => void }) {
  const { companyId } = useCompany();
  const assign = useMutation(api.clients.assignOwner);
  const { busy, error, run } = useRun();
  const [owner, setOwner] = useState("");
  const [confirming, setConfirming] = useState(false);
  const target = owner === "none" ? "no account owner" : (owners.find((o) => o.id === owner)?.name ?? "");
  return (
    <div role="region" aria-label="Selected clients" className="grid gap-2 border-b border-border bg-brand-500/[0.04] px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-strong">{rows.length} selected</span>
        <Select value={owner} onValueChange={(next) => (setOwner(next ?? ""), setConfirming(false))} options={[{ value: "none", label: "No account owner" }, ...owners.map((o) => ({ value: o.id, label: o.name }))]} emptyLabel="Assign an account owner…" placeholder="Assign an account owner…" className="min-h-9 w-auto py-1.5" aria-label="Account owner to assign" searchable="auto" />
        <Button size="sm" variant="secondary" disabled={!owner} onClick={() => setConfirming(true)}>
          Review
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Clear
        </Button>
      </div>
      {confirming && owner ? (
        <div className="grid gap-2 rounded-xl border border-border bg-card p-3">
          <p className="text-strong">
            These {rows.length} client{rows.length === 1 ? "" : "s"} will have {target === "no account owner" ? "no account owner" : `${target} as account owner`}. Nothing is sent to anyone.
          </p>
          <ul className="grid gap-0.5 text-xs text-muted-foreground">
            {rows.map((r) => (
              <li key={r.customerId}>
                {r.name}: {r.owner?.name ?? "unassigned"} → {target === "no account owner" ? "unassigned" : target}
              </li>
            ))}
          </ul>
          <FormError message={error} />
          <div className="flex gap-2">
            <Button size="sm" variant="primary" loading={busy} onClick={() => void run(async () => (await assign({ companyId, customerIds: rows.map((r) => r.customerId), accountOwnerId: owner === "none" ? null : (owner as Id<"members">) }), onDone()))}>
              Assign to {rows.length}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
