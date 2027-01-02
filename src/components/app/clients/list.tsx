"use client";

/**
 * What both Clients lists read and share: who is in view, how it is narrowed, and the words a row says. Search, filters, sort
 * and paging happen on the server; the view and filters live in the address, so a narrowed list can be kept or shared.
 */
import { usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useRef, useState } from "react";

import { FOCUS, IconTile, Side, TRACE, WHITE } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { Search, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { CADENCE_LABELS, RESIDENTIAL_VIEWS, type DirectoryView } from "@/lib/app/clients";
import { visitWhen } from "@/lib/app/client-words";
import { AlertTriangle, CalendarIcon, Home, RepeatIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { linkText, Small } from "./look";
import { takeScroll, viewOf, type DirectoryState } from "./state";

export type Overview = FunctionReturnType<typeof api.clients.overview>;
type Needs = FunctionReturnType<typeof api.clients.needYou>;
export type Row = FunctionReturnType<typeof api.clients.directory>["page"][number] & { need?: Needs["rows"][number]["need"] };
export type Attention = "followup" | "setup" | "schedule" | "issues";

/** The front page's own first view: only who needs someone. It isn't one of the directory's, so it never reaches the server. */
export const NEED_VIEW = "need";
const SORTS = [
  { id: "name", label: "Name, A to Z" },
  { id: "name_desc", label: "Name, Z to A" },
  { id: "newest", label: "Newest first" },
  { id: "updated", label: "Changed most recently" },
] as const;
const RELATIONSHIPS = [
  { id: "current", label: "Current clients" },
  { id: "active", label: "Active only" },
  { id: "paused", label: "On a break" },
  { id: "former", label: "No longer clients" },
] as const;
const ATTENTION: Record<Attention, { label: string; icon: typeof CalendarIcon }> = {
  schedule: { label: "A visit is short of cleaners", icon: CalendarIcon },
  issues: { label: "Something went wrong", icon: AlertTriangle },
  followup: { label: "A follow-up is open", icon: RepeatIcon },
  setup: { label: "Nothing set up yet", icon: Home },
};

export const relationshipOf = (state: DirectoryState, view: DirectoryView): "current" | "active" | "paused" | "former" | undefined =>
  view === "prospects" || view === "archived" ? undefined : state.rel === "active" || state.rel === "paused" || state.rel === "former" ? state.rel : "current";
/** Whether anything but the view is narrowing the list. */
export const narrowed = (state: DirectoryState) => Boolean(state.q || state.owner || state.attention || (state.rel && state.rel !== "current"));

/**
 * The rows in view. Who needs someone comes first while nothing else decides the order: a search, a filter or a sort is
 * answered exactly as asked. `clientsOnly` keeps people who aren't clients yet to their own view.
 */
export function useClientList(state: DirectoryState, clientsOnly = false) {
  const { companyId } = useCompany();
  const only = state.view === NEED_VIEW;
  const view = only ? "all" : viewOf(state);
  const plain = !narrowed(state) && !state.sort;
  const relationship = relationshipOf(state, view);
  const everyone = useQuery(api.clients.needYou, { companyId, view: "all" });
  const here = useQuery(api.clients.needYou, plain && view !== "all" && view !== "archived" ? { companyId, view } : "skip");
  const needs = view === "all" ? everyone : view === "archived" ? { total: 0, rows: [] } : here;
  const paged = usePaginatedQuery(
    api.clients.directory,
    only
      ? "skip"
      : {
          companyId,
          view,
          ...(state.q ? { q: state.q } : {}),
          ...(relationship ? { relationship } : {}),
          ...(state.owner ? { ownerId: state.owner as Id<"members"> | "none" } : {}),
          ...(state.attention ? { attention: state.attention as Attention } : {}),
          ...(state.sort && !state.q ? { sort: state.sort as "name" } : {}),
        },
    { initialNumItems: 25 },
  );
  const first: Row[] = (only || plain) && needs ? needs.rows.filter((row) => !clientsOnly || view === "prospects" || row.relationship !== "prospect") : [];
  const known = new Map((everyone?.rows ?? []).map((row) => [row.customerId, row.need]));
  const rest: Row[] = only ? [] : paged.results.filter((row) => !first.some((other) => other.customerId === row.customerId)).map((row) => ({ ...row, need: known.get(row.customerId) }));
  const loading = only ? needs === undefined : paged.status === "LoadingFirstPage" || (plain && needs === undefined);
  return {
    view,
    only,
    total: everyone?.total,
    rows: [...first, ...rest],
    loading,
    more: !only && paged.status === "CanLoadMore" ? () => paged.loadMore(25) : null,
    loadingMore: !only && paged.status === "LoadingMore",
    /** Every client in this view is on the page. */
    whole: only || paged.status === "Exhausted",
  };
}

/** Coming back from a client returns to the same place in the list, once it is drawn. */
export function useReturnScroll(ready: boolean) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !ready) return;
    done.current = true;
    const top = takeScroll();
    if (top !== null) window.scrollTo({ top });
  }, [ready]);
}

const NOT_ACTIVE: Record<string, string> = { prospect: "Not a client yet", paused: "On a break", former: "No longer a client" };
/** What a row says under the name: what it needs, or what is next. */
export function rowSays(row: Row, now: number, timezone: string): { say: string; needs: boolean } {
  if (row.need) return { say: row.need.text, needs: true };
  if (!row.nextVisit) return { say: NOT_ACTIVE[row.relationship] ?? "Nothing booked", needs: false };
  const crew = row.nextVisit.staffing;
  return { say: `${visitWhen(row.nextVisit.startsAt, now, timezone)}${crew && crew.open > 0 ? `. ${crew.accepted ? "Still filling the crew" : "No cleaner yet"}` : ""}`, needs: false };
}
/** The service they have and how often, from their plan, else from the visits on their record. */
export function rowDeal(row: Row): string {
  const plan = row.plans.find((p) => p.state !== "setup") ?? row.plans[0];
  const often = plan ? (plan.kind === "standing" ? "as needed" : plan.cadence ? CADENCE_LABELS[plan.cadence].toLowerCase() : null) : null;
  const service = row.services[0] ?? row.nextVisit?.service ?? row.lastVisit?.service;
  return [service, often].filter(Boolean).join(", ") || "Nothing booked yet";
}
/** What they have with you: the service and how often, or how many places. */
export function rowService(row: Row): string {
  const plan = row.plans.find((p) => p.state !== "setup") ?? row.plans[0];
  const often = plan ? (plan.kind === "standing" ? "as needed" : plan.cadence ? CADENCE_LABELS[plan.cadence].toLowerCase() : null) : null;
  const what = [row.services[0], often].filter(Boolean).join(", ");
  if (!row.properties.count && !what && row.need?.kind === "setup") return "";
  const places = row.properties.count > 1 ? `${row.properties.count} places` : (row.properties.main?.name ?? "No address yet");
  return [what || null, places].filter(Boolean).join(" · ");
}

export function SearchBox({ value, onChange, className }: { value: string; onChange: (value: string) => void; className?: string }) {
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
    <div className={cn("relative min-w-0", className)}>
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-4.5 z-10 size-5 -translate-y-1/2 text-brand-300" />
      <input type="search" aria-label="Search clients" placeholder="Name, phone or address" maxLength={100} value={text} onChange={(event) => setText(event.target.value)} className={cn("h-13 w-full rounded-2xl pr-4 pl-12 text-base text-strong placeholder:text-placeholder", WHITE, FOCUS)} />
    </div>
  );
}

/** What is narrowing the list besides its view, each with what takes it off. */
export function narrowings(state: DirectoryState, overview: Overview | undefined): { key: string; label: string; clear: Partial<DirectoryState> }[] {
  const chips: { key: string; label: string; clear: Partial<DirectoryState> }[] = [];
  if (state.view === "residential_recurring") chips.push({ key: "view", label: "Homes with a plan", clear: { view: "residential" } });
  if (state.view === "residential_one_time") chips.push({ key: "view", label: "Homes, one visit at a time", clear: { view: "residential" } });
  if (state.view === "office") chips.push({ key: "view", label: "Offices only", clear: { view: "commercial" } });
  if (state.rel && state.rel !== "current") chips.push({ key: "rel", label: RELATIONSHIPS.find((r) => r.id === state.rel)?.label ?? state.rel, clear: { rel: undefined } });
  if (state.owner) chips.push({ key: "owner", label: state.owner === "none" ? "Nobody looks after them" : `Looked after by ${overview?.owners.find((o) => o.id === state.owner)?.name ?? "a team member"}`, clear: { owner: undefined } });
  if (state.attention) chips.push({ key: "attention", label: ATTENTION[state.attention as Attention]?.label ?? "Needs attention", clear: { attention: undefined } });
  if (state.sort) chips.push({ key: "sort", label: SORTS.find((s) => s.id === state.sort)?.label ?? "Sorted", clear: { sort: undefined } });
  if (state.q) chips.push({ key: "q", label: `“${state.q}”`, clear: { q: undefined } });
  return chips;
}
export const NOTHING_NARROWED: Partial<DirectoryState> = { view: undefined, rel: undefined, owner: undefined, attention: undefined, sort: undefined, q: undefined };

/** What is narrowing the list, each with a press to take it off. */
export function Narrowed({ state, overview, onClear }: { state: DirectoryState; overview: Overview | undefined; onClear: (next: Partial<DirectoryState>) => void }) {
  const chips = narrowings(state, overview);
  if (!chips.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Narrowed to" role="group">
      {chips.map((chip) => (
        <button key={chip.label} type="button" onClick={() => onClear(chip.clear)} className={cn("inline-flex min-h-8 items-center gap-1.5 rounded-full bg-brand-500/[.08] px-3 text-sm font-medium text-strong hover:bg-brand-500/15 pointer-coarse:min-h-10 dark:bg-brand-500/20", FOCUS)}>
          {chip.label}
          <X aria-hidden className="size-3.5" />
          <span className="sr-only">Take this off</span>
        </button>
      ))}
      {chips.length > 1 ? (
        <button type="button" onClick={() => onClear(NOTHING_NARROWED)} className={cn(linkText, "px-2")}>
          Take all off
        </button>
      ) : null}
    </div>
  );
}

const pick = (on: boolean) => cn("flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-sm", WHITE, FOCUS, on && TRACE);

/** Every way to narrow the list, in one panel. */
export function NarrowIt({ open, onClose, state, overview, onApply, title = "Narrow it" }: { open: boolean; onClose: () => void; state: DirectoryState; overview: Overview | undefined; onApply: (next: Partial<DirectoryState>) => void; title?: string }) {
  const view = state.view === NEED_VIEW ? "all" : viewOf(state);
  const show = view === "prospects" ? "prospects" : view === "archived" ? "archived" : "clients";
  const residential = view.startsWith("residential");
  const attention = overview?.attention.filter((item) => item.count > 0) ?? [];
  return (
    <Side open={open} onClose={onClose} title={title} lead="What you pick stays in the page’s address, so you can keep or share it.">
      <div className="grid gap-6">
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-semibold text-strong">Who</legend>
          {(
            [
              { id: "clients", label: "Clients", detail: null },
              { id: "prospects", label: "Not clients yet", detail: "They become clients when a visit is booked, or when someone says so." },
              { id: "archived", label: "Put away", detail: "Kept with their history. They can come back." },
            ] as const
          ).map((option) => (
            <label key={option.id} className={cn(pick(show === option.id), "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-500")}>
              <input type="radio" name="show" className="sr-only" checked={show === option.id} onChange={() => onApply({ view: option.id === "clients" ? undefined : option.id, rel: undefined, attention: undefined })} />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-strong">{option.label}</span>
                {option.detail ? <span className="block text-muted-foreground">{option.detail}</span> : null}
              </span>
              {option.id !== "clients" && overview ? <span className="text-muted-foreground tabular-nums">{overview.counts[option.id]}</span> : null}
            </label>
          ))}
        </fieldset>
        {residential ? (
          <div role="group" aria-label="Which homes" className="grid gap-2">
            <p className="text-sm font-semibold text-strong">Which homes</p>
            {RESIDENTIAL_VIEWS.map((v) => (
              <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => onApply({ view: v.id })} className={pick(view === v.id)}>
                <span className="min-w-0 flex-1 font-semibold text-strong">{v.id === "residential" ? "All homes" : v.id === "residential_recurring" ? "With a plan" : "One visit at a time"}</span>
                <span className="text-muted-foreground tabular-nums">{overview?.counts[v.id]}</span>
              </button>
            ))}
            <Small>A home can be in both.</Small>
          </div>
        ) : null}
        {view === "commercial" || view === "office" ? (
          <button type="button" aria-pressed={view === "office"} onClick={() => onApply({ view: view === "office" ? "commercial" : "office" })} className={pick(view === "office")}>
            <span className="min-w-0 flex-1 font-semibold text-strong">Offices only</span>
            <span className="text-muted-foreground tabular-nums">{overview?.counts.office}</span>
          </button>
        ) : null}
        {attention.length ? (
          <div role="group" aria-label="Worth a look" className="grid gap-2">
            <p className="text-sm font-semibold text-strong">Worth a look</p>
            {attention.map((item) => {
              const { label, icon } = ATTENTION[item.kind];
              const on = state.attention === item.kind;
              return (
                <button key={item.kind} type="button" aria-pressed={on} title={item.detail} onClick={() => onApply({ attention: on ? undefined : item.kind, ...(on ? {} : { view: undefined }) })} className={pick(on)}>
                  <IconTile icon={icon} className="size-8" />
                  <span className="min-w-0 flex-1 font-semibold text-strong">{label}</span>
                  <span className="text-muted-foreground tabular-nums">{item.count}</span>
                </button>
              );
            })}
            <Small>These count work an agent already has in hand too.</Small>
          </div>
        ) : null}
        <div className="grid gap-4">
          {show === "clients" ? (
            <label className="grid gap-1.5 text-sm">
              <span className="font-semibold text-strong">Where they are with you</span>
              <Select value={relationshipOf(state, view) ?? "current"} onValueChange={(next) => onApply({ rel: (next ?? "current") === "current" ? undefined : (next ?? undefined) })} options={RELATIONSHIPS.map((r) => ({ value: r.id, label: r.label }))} />
            </label>
          ) : null}
          <label className="grid gap-1.5 text-sm">
            <span className="font-semibold text-strong">Who looks after them</span>
            <Select value={state.owner ?? ""} onValueChange={(next) => onApply({ owner: next || undefined })} options={[{ value: "none", label: "Nobody yet" }, ...(overview?.owners.map((o) => ({ value: o.id as string, label: o.name })) ?? [])]} emptyLabel="Anyone" placeholder="Anyone" searchable="auto" />
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="font-semibold text-strong">In what order</span>
            <Select value={state.sort ?? ""} onValueChange={(next) => onApply({ sort: next || undefined })} options={SORTS.map((s) => ({ value: s.id, label: s.label }))} emptyLabel="Who needs you first" placeholder="Who needs you first" disabled={Boolean(state.q)} aria-label="Sort" />
          </label>
        </div>
        <Button variant="primary" size="lg" onClick={onClose}>
          Show them
        </Button>
      </div>
    </Side>
  );
}

/** How many are in a view, held to what the server counts. */
export const countOf = (overview: Overview | undefined, view: DirectoryView): string | undefined => {
  const count = overview?.counts[view];
  return count === undefined ? undefined : count > (overview?.cap ?? 999) ? `${overview?.cap}+` : count.toLocaleString("en-US");
};
