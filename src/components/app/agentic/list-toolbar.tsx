"use client";

/**
 * The list toolbar Applicants set, shared: one row with the views first, then search, then the layout
 * choice; every way to add behind one "Add" menu in the page header; a search that stays when the view
 * changes and can arrive in the address (`?q=`); and a "nothing matches" state that reads differently
 * from a list that is truly empty, with a way to clear what hides the rows.
 */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useState, type ReactNode } from "react";

import { ActionMenu, type MenuAction } from "@/components/app/clients/menu";
import { Plus, Search } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { EmptyState } from "./empty";

/** Search text is kept short: it is a filter, not a document. */
export const SEARCH_LIMIT = 100;

/**
 * The list's search: starts from `?q=` (so Home, an overview or chat can open the list already searched),
 * stays in the address as it changes (so a copied link keeps it), and is untouched by a change of view.
 */
export function useListSearch(param = "q"): [string, (next: string) => void] {
  const params = useSearchParams();
  const [value, setValue] = useState(() => (params.get(param) ?? "").slice(0, SEARCH_LIMIT));
  const set = useCallback(
    (next: string) => {
      const text = next.slice(0, SEARCH_LIMIT);
      setValue(text);
      const url = new URL(window.location.href);
      if (text.trim()) url.searchParams.set(param, text);
      else url.searchParams.delete(param);
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    },
    [param],
  );
  return [value, set];
}

export type ListView<T extends string = string> = { id: T; label: string; count?: number | string; hint?: string };

/** The views of one list, as tabs. Each says how many it holds when the count is known. */
export function ViewTabs<T extends string>({ label, views, value, onChange }: { label: string; views: readonly ListView<T>[]; value: T; onChange: (next: T) => void }) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-1.5">
      {views.map((entry) => (
        <button
          key={entry.id}
          type="button"
          role="tab"
          aria-selected={value === entry.id}
          title={entry.hint}
          onClick={() => onChange(entry.id)}
          className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-brand-500", value === entry.id ? "border-brand-500 bg-brand-500/10 font-medium text-strong" : "border-border text-muted-foreground hover:text-strong")}
        >
          {entry.label}
          {entry.count !== undefined ? <span className="text-xs tabular-nums opacity-80">{entry.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** The search box. `label` is read aloud; `placeholder` says what it searches. */
export function ListSearch({ label, placeholder, value, onChange, className }: { label: string; placeholder: string; value: string; onChange: (next: string) => void; className?: string }) {
  return (
    <label className={cn("relative block w-full sm:w-auto sm:min-w-48 sm:max-w-72 sm:flex-1", className)}>
      <span className="sr-only">{label}</span>
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <input type="search" value={value} maxLength={SEARCH_LIMIT} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className="h-9 w-full rounded-lg border border-field bg-(--field-bg) pr-3 pl-9 text-base sm:text-sm text-strong placeholder:text-placeholder focus-visible:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500/30" />
    </label>
  );
}

/** Two or more ways to lay out the same rows (list, board, cards, table). */
export function LayoutToggle<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { id: T; label: string }[]; onChange: (next: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 rounded-lg border border-border p-0.5">
      {options.map((entry) => (
        <button key={entry.id} type="button" role="radio" aria-checked={value === entry.id} onClick={() => onChange(entry.id)} data-testid={`layout-${entry.id}`} className={cn("h-8 rounded-md px-3 text-sm", value === entry.id ? "bg-brand-500/10 font-medium text-strong" : "text-muted-foreground hover:text-strong")}>
          {entry.label}
        </button>
      ))}
    </div>
  );
}

/**
 * One row: the views, then search, then the layout choice. `filters` sit after the search for lists that
 * keep a filter or two beside it. The search narrows before anything wraps; on a phone the views wrap
 * above a full-width search.
 */
export function ListToolbar({ views, search, filters, layout, className }: { views?: ReactNode; search: ReactNode; filters?: ReactNode; layout?: ReactNode; className?: string }) {
  return (
    <div data-testid="list-toolbar" className={cn("flex flex-wrap items-center gap-2", className)}>
      {views}
      <div className="ms-auto flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:flex-1 sm:flex-nowrap">
        {search}
        {filters}
        {layout}
      </div>
    </div>
  );
}

/**
 * Every way to add to a list, behind one button in the header. Actions the person may not take are left
 * out by the caller; with none left, nothing is drawn. One action is drawn as a plain button, not a menu.
 */
export function AddMenu({ label = "Add", actions, variant = "primary" }: { label?: string; actions: (MenuAction | null | false | undefined)[]; variant?: "primary" | "outline" }) {
  const shown = actions.filter((action): action is MenuAction => Boolean(action));
  if (shown.length === 0) return null;
  if (shown.length === 1) {
    const [only] = shown;
    return only.href ? (
      <Button variant={variant} size="sm" render={<Link href={only.href} />}>
        <Plus aria-hidden /> {only.label}
      </Button>
    ) : (
      <Button variant={variant} size="sm" onClick={only.onSelect}>
        <Plus aria-hidden /> {only.label}
      </Button>
    );
  }
  return (
    <ActionMenu
      label={label}
      className={cn("h-8 gap-1.5 px-3 text-sm font-medium", variant === "primary" ? "bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground data-[popup-open]:bg-primary/90 data-[popup-open]:text-primary-foreground" : "border border-border text-strong")}
      trigger={
        <span className="inline-flex items-center gap-1.5">
          <Plus aria-hidden className="size-4" /> {label}
        </span>
      }
      actions={shown}
    />
  );
}

/**
 * What a list says when its search or filters hide every row, which is not the same as having none.
 * `who` picks "Nobody" for people and "Nothing" for things.
 */
export function NoMatches({ who = "nothing", detail, onClear, inline = false }: { who?: "nobody" | "nothing"; detail?: ReactNode; onClear?: () => void; inline?: boolean }) {
  return (
    <EmptyState
      inline={inline}
      title={who === "nobody" ? "Nobody matches" : "Nothing matches"}
      detail={detail ?? "Try fewer words, or clear the search and filters."}
      action={
        onClear ? (
          <Button size="sm" variant="outline" onClick={onClear}>
            Clear the search and filters
          </Button>
        ) : undefined
      }
    />
  );
}
