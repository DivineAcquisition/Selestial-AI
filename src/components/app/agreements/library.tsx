"use client";

import { useQuery } from "convex/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { ListSearch, ListToolbar, NoMatches, useListSearch, ViewTabs } from "@/components/app/agentic/list-toolbar";
import { useCompany } from "@/components/app/company";
import { AgreementRow, Notice } from "@/components/app/agreements/shared";
import { TextInput } from "@/components/app/form";
import { Select } from "@/components/ui/selection";
import { FunnelIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/app/agentic";
import { CATEGORY, SORTS, VIEW_HINT, WORKFLOW } from "@/lib/app/agreements";

import { api } from "../../../../convex/_generated/api";

export type Preset = "all" | "signatures" | "renewals" | "archive";

const VIEWS = ["drafts", "review", "signatures", "failed", "upcoming", "renewals", "missing"] as const;
type View = (typeof VIEWS)[number];

const PRESET: Record<Preset, { views?: readonly View[]; workflow?: string; archived?: boolean; empty: string; sort?: string }> = {
  all: { empty: "No agreements yet. Start one from New agreement: build it with Selestial, use a template, or upload your own." },
  signatures: { views: ["signatures", "failed"], empty: "Nothing is out for signature.", sort: "updated" },
  renewals: { views: ["renewals", "upcoming"], empty: "No agreement is approaching renewal, expiry or a start date.", sort: "renewal" },
  archive: { archived: true, empty: "The archive is empty. Archived agreements are kept here, not deleted." },
};

/** The tab words for each view. The longer explanation is VIEW_HINT, shown when the tab is hovered. */
const VIEW_LABEL: Record<View, string> = { drafts: "Drafts", review: "To review", signatures: "Out for signature", failed: "Delivery failed", upcoming: "Starting soon", renewals: "Renewals & expiries", missing: "Missing answers" };
/** All agreements offers every view but "missing", which Home links to and gets a tab only while it is open. */
const ALL_VIEWS: readonly View[] = ["drafts", "review", "signatures", "failed", "upcoming", "renewals"];
const NO_FILTERS = { category: "", docType: "", workflow: "", lifecycle: "", from: "", to: "" };

const LIFECYCLES = ["not_started", "in_force", "renewal_due", "expired", "terminated", "superseded"] as const;

/**
 * The agreement library. All, Awaiting Signatures, Renewals & Changes and the Archive are this one list
 * with a different starting filter, so a filter, a sort or a search means the same thing everywhere.
 */
export function Library({ preset }: { preset: Preset }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const params = useSearchParams();
  const config = PRESET[preset];
  const asked = params.get("view") as View | null;
  const view = asked && VIEWS.includes(asked) ? asked : undefined;
  const [search, setSearch] = useListSearch();
  const [debounced, setDebounced] = useState(search.trim());
  const [filters, setFilters] = useState(NO_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [sort, setSort] = useState<(typeof SORTS)[number]["id"]>((config.sort as never) ?? "updated");
  const [offset, setOffset] = useState(0);
  const catalog = useQuery(api.companyAgreements.catalog, { companyId });
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const filterKey = JSON.stringify([debounced, filters, sort, view, preset]);
  const [seenKey, setSeenKey] = useState(filterKey);
  if (seenKey !== filterKey) {
    setSeenKey(filterKey);
    setOffset(0);
  }

  const args = useMemo(
    () => ({
      companyId,
      search: debounced || undefined,
      view: view && VIEWS.includes(view) ? view : undefined,
      category: (filters.category || undefined) as never,
      docType: filters.docType || undefined,
      workflow: (filters.workflow || undefined) as never,
      lifecycle: filters.lifecycle || undefined,
      from: filters.from || undefined,
      to: filters.to || undefined,
      archived: config.archived ?? false,
      sort,
      offset,
      limit: 20,
    }),
    [companyId, debounced, view, filters, config.archived, sort, offset],
  );
  const result = useQuery(api.companyAgreements.list, args);
  // A preset with several views (signatures and failures) shows the first; the others are one click away.
  const setValue = (key: keyof typeof filters, value: string) => setFilters((current) => ({ ...current, [key]: value }));
  const set = (key: keyof typeof filters) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValue(key, event.target.value);
  const filterCount = Object.values(filters).filter(Boolean).length;
  const active = Boolean(debounced || filterCount);
  // Changing the view keeps the search: only `view` changes in the address.
  const pickView = (next: string) => {
    const query = new URLSearchParams(params.toString());
    if (next === "all") query.delete("view");
    else query.set("view", next);
    router.replace(`?${query.toString()}`, { scroll: false });
  };
  const tabs: View[] = config.views ? [...config.views] : [...ALL_VIEWS, ...(view && !ALL_VIEWS.includes(view) ? [view] : [])];
  const views = [...(config.views ? [] : [{ id: "all", label: preset === "archive" ? "Everything archived" : "All" }]), ...(preset === "archive" ? [] : tabs.map((name) => ({ id: name as string, label: VIEW_LABEL[name], hint: VIEW_HINT[name] })))];
  const current = view ?? (config.views ? config.views[0] : "all");

  return (
    <div className="grid gap-4">
      <ListToolbar
        views={views.length > 1 ? <ViewTabs label="Show" value={current} onChange={pickView} views={views} /> : undefined}
        search={<ListSearch label="Search agreements" placeholder="Search by title, type, person or property" value={search} onChange={setSearch} />}
        filters={
          <Button variant="outline" size="sm" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
            <FunnelIcon aria-hidden /> Filters{filterCount ? ` · ${filterCount}` : ""}
          </Button>
        }
      />
      {showFilters ? (
        <div className="grid gap-2 rounded-2xl border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select value={filters.category} onValueChange={(next) => setValue("category", next ?? "")} options={Object.entries(CATEGORY).map(([key, label]) => ({ value: key, label: label }))} emptyLabel="Any category" placeholder="Any category" aria-label="Category" searchable="auto" />
          <Select value={filters.docType} onValueChange={(next) => setValue("docType", next ?? "")} options={[...(catalog?.types?.map((type) => ({ value: type.key, label: type.label })) ?? [])]} emptyLabel="Any document type" placeholder="Any document type" aria-label="Document type" searchable="auto" />
          <Select value={filters.workflow} onValueChange={(next) => setValue("workflow", next ?? "")} options={Object.entries(WORKFLOW).map(([key, look]) => ({ value: key, label: look.label }))} emptyLabel="Any workflow state" placeholder="Any workflow state" aria-label="Workflow state" searchable="auto" />
          <Select value={filters.lifecycle} onValueChange={(next) => setValue("lifecycle", next ?? "")} options={LIFECYCLES.map((key) => ({ value: key, label: key.replace(/_/g, " ") }))} emptyLabel="Any effective status" placeholder="Any effective status" aria-label="Effective status" searchable="auto" />
          <label className="grid gap-1 text-xs text-muted-foreground">
            Effective from
            <TextInput type="date" value={filters.from} onChange={set("from")} />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Effective to
            <TextInput type="date" value={filters.to} onChange={set("to")} />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground sm:col-span-2">
            Sort by
            <Select value={sort} onValueChange={(next) => setSort((next ?? "") as never)} options={SORTS.map((option) => ({ value: option.id, label: option.label }))} aria-label="Sort by" />
          </label>
        </div>
      ) : null}
      {!result ? (
        <Skeleton className="h-48 rounded-2xl" />
      ) : result.rows.length === 0 ? (
        active ? (
          <NoMatches
            detail={view ? `No agreement in "${VIEW_LABEL[view].toLowerCase()}" matches the search and filters.` : "No agreement matches the search and filters."}
            onClear={() => {
              setSearch("");
              setDebounced("");
              setFilters(NO_FILTERS);
            }}
          />
        ) : (
          <EmptyState title="Nothing here" detail={view && !config.views ? `No agreement in "${VIEW_LABEL[view].toLowerCase()}" right now. This view shows: ${VIEW_HINT[view].toLowerCase()}` : config.empty} />
        )
      ) : (
        <section className="overflow-hidden rounded-2xl border border-border bg-card">
          <ul className="divide-y divide-border">
            {result.rows.map((row) => (
              <AgreementRow key={row.id} row={row} show={preset === "renewals" ? "renewal" : "dates"} />
            ))}
          </ul>
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
            <span>
              {offset + 1} to {offset + result.rows.length} of {result.total}
            </span>
            <span className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - result.limit))}>
                Previous
              </Button>
              <Button size="sm" variant="secondary" disabled={result.nextOffset === null} onClick={() => setOffset(result.nextOffset ?? offset)}>
                Next
              </Button>
            </span>
          </footer>
        </section>
      )}
      {result?.capped ? <Notice tone="warning">Showing from the 500 most recently changed agreements. Narrow the search to reach older ones.</Notice> : null}
    </div>
  );
}
