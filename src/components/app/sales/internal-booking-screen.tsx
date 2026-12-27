"use client";

/**
 * Sales › Internal Booking: where the company books service for a customer itself, and picks up a booking it
 * started. It opens the one booking workspace (workspace.tsx); it is not a second booking system.
 *
 * Opening this page creates nothing. A draft is made only when someone chooses New booking or New recurring
 * booking, under a key for that one click, so a double click or a retried request returns the same draft.
 */
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, messageOf } from "@/components/app/form";
import { onVioletQuiet, VioletPanel } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { HouseIcon, MapPin, Plus, RefreshCw, Search, User } from "@/components/icons";
import { EmptyState } from "@/components/app/agentic";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { ago } from "@/lib/app/format";
import { QUOTES_PATH, workspaceHref } from "@/lib/app/sales-workspace";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Mark, Parts } from "./look";

type Show = "active" | "booked" | "all";
const SHOWS: { id: Show; label: string }[] = [
  { id: "active", label: "In progress" },
  { id: "booked", label: "Booked" },
  { id: "all", label: "All" },
];
const PAGE = 20;

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const PARTS = ["Who", "What", "When", "Pay"] as const;

/** What a started booking still needs, in a few words, from the same record its bar is drawn from. */
function left(row: { status: string; label: string | null; property: string | null; parts?: { who: boolean; what: boolean; when: boolean; pay: boolean } }): string | null {
  if (row.status === "requested" || row.status === "confirmed" || !row.parts) return null;
  if (!row.label) return "Customer not chosen yet";
  if (!row.property) return "Needs an address";
  if (!row.parts.what) return "Needs a service";
  if (!row.parts.when) return "Needs a time";
  if (!row.parts.pay) return "Needs how they pay";
  return "Ready to send";
}

export function InternalBookingScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const router = useRouter();
  const start = useMutation(api.sales.startDraft);
  const [show, setShow] = useState<Show>("active");
  const drafts = usePaginatedQuery(api.sales.bookingDrafts, { companyId, show }, { initialNumItems: PAGE });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [caller, setCaller] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const wait = setTimeout(() => setQuery(caller.trim()), 200);
    return () => clearTimeout(wait);
  }, [caller]);
  const searching = query.length >= 2 && caller.trim().length >= 2;
  const found = useQuery(api.sales.findCustomers, searching ? { companyId, q: query } : "skip");
  // One key per kind of draft, or per customer, until it is made: clicking again, or a retry, asks for the same draft.
  const keys = useRef<Record<string, string>>({});

  const create = (what: string, args: { recurring?: boolean; customerId?: Id<"customers">; propertyId?: Id<"properties"> } = {}) => {
    if (busy) return;
    const clientKey = (keys.current[what] ??= newKey());
    setBusy(what);
    setError(null);
    start({ companyId, mode: "booking", ...(args.recurring ? { bookingKind: "recurring" as const } : {}), ...(args.customerId ? { customerId: args.customerId } : {}), ...(args.propertyId ? { propertyId: args.propertyId } : {}), from: "internal-booking", clientKey })
      .then((draftId) => {
        delete keys.current[what];
        router.push(workspaceHref(draftId, "internal-booking"));
      })
      .catch((caught: unknown) => {
        setError(messageOf(caught));
        setBusy(null);
      });
  };

  const rows = drafts.results;
  const loading = drafts.status === "LoadingFirstPage";

  return (
    <div className="min-w-0">
      <VioletPanel className="p-6 sm:p-8 @3xl/main:p-11">
        <p className="text-sm font-medium text-white/85">Internal Booking</p>
        <h1 className="mt-1 font-heading text-[2.4rem] leading-[1.02] font-semibold tracking-[-0.05em] @3xl/main:text-[3.75rem]">Who’s calling?</h1>
        <div className="mt-5 max-w-2xl @3xl/main:mt-7">
          <label className="relative block">
            <span className="sr-only">Find the customer by name, number or address</span>
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-5 size-6 -translate-y-1/2 text-brand-500 dark:text-brand-300" />
            <input
              type="search"
              value={caller}
              maxLength={100}
              onChange={(event) => setCaller(event.target.value)}
              placeholder="Name, number or address"
              className="h-16 w-full rounded-[1.4rem] bg-card pr-5 pl-14 text-lg text-strong placeholder:text-muted-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-white"
            />
          </label>
          {searching ? (
            <div className="mt-2 rounded-[1.4rem] bg-card p-2 text-strong" aria-live="polite">
              {found === undefined ? (
                <p className="px-3 py-3 text-sm text-muted-foreground">Looking…</p>
              ) : found.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                  <p className="text-sm text-muted-foreground">Nobody on record matches. Add them as you book.</p>
                  <Button disabled={busy !== null} loading={busy === "one_time"} onClick={() => create("one_time")}>
                    <Plus aria-hidden className="size-4" /> New customer
                  </Button>
                </div>
              ) : (
                <ul>
                  {found.slice(0, 6).map((customer) => {
                    const home = customer.properties.length === 1 ? customer.properties[0] : null;
                    return (
                      <li key={customer._id}>
                        <button type="button" disabled={busy !== null} onClick={() => create(customer._id, { customerId: customer._id, ...(home ? { propertyId: home._id } : {}) })} className="flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left hover:bg-state-hover focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-60">
                          <Mark name={customer.name} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-base font-semibold">{customer.name}</span>
                            <span className="block truncate text-sm text-muted-foreground">{home ? `${home.line1}, ${home.city}` : customer.properties.length ? `${customer.properties.length} addresses` : (customer.phone ?? customer.email ?? "No address yet")}</span>
                          </span>
                          <span className="shrink-0 text-sm font-semibold text-brand-300">{busy === customer._id ? "Starting…" : "Book"}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : null}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={onVioletQuiet} disabled={busy !== null} aria-busy={busy === "one_time" || undefined} onClick={() => create("one_time")}>
            <Plus aria-hidden className="size-4" /> New booking
          </button>
          <button type="button" className={onVioletQuiet} disabled={busy !== null} aria-busy={busy === "recurring" || undefined} onClick={() => create("recurring", { recurring: true })}>
            <RefreshCw aria-hidden className="size-4" /> New recurring booking
          </button>
        </div>
      </VioletPanel>
      <FormError message={error} />

      <section aria-labelledby="drafts-heading" className="mt-8 grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="drafts-heading" className="font-heading text-xl font-semibold tracking-[-0.03em] text-strong">
            Pick up where you left off
          </h2>
          <SegmentedControl label="Show" hideLabel value={show} options={SHOWS} onChange={setShow} />
        </div>

        {loading ? (
          <div className="grid gap-3.5 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3" aria-busy="true">
            <Skeleton className="h-44 rounded-[1.5rem]" />
            <Skeleton className="h-44 rounded-[1.5rem]" />
            <Skeleton className="h-44 rounded-[1.5rem]" />
            <span className="sr-only">Loading booking drafts</span>
          </div>
        ) : rows.length === 0 ? (
          show === "booked" ? (
            <EmptyState title="No bookings have been confirmed from here yet." detail="A booking shows here once the customer has confirmed it." />
          ) : (
            <EmptyState icon={HouseIcon} title="No booking drafts yet" detail="Start a booking when a customer calls or writes. Your progress saves as you go, and nothing is sent until you review it." />
          )
        ) : (
          <ul data-booking-drafts className="grid gap-3.5 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
            {rows.map((row) => {
              const needs = left(row);
              const done = row.parts ? [row.parts.who, row.parts.what, row.parts.when, row.parts.pay] : null;
              const finished = row.status === "confirmed" || row.status === "requested";
              return (
                <li key={row._id} className="min-w-0">
                  <Link href={workspaceHref(row._id, "internal-booking")} className="group flex h-full flex-col rounded-[1.5rem] border border-border bg-card p-5 shadow-(--elevation-xs) transition-[border-color,box-shadow] hover:border-brand-500/45 hover:shadow-[0_16px_28px_-20px_rgb(43_24_102/.55)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none">
                    <span className="flex items-center gap-3.5">
                      {row.label ? <Mark name={row.label} /> : <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full border-2 border-dashed border-line-strong text-muted-foreground"><User className="size-5" /></span>}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-lg leading-tight font-semibold tracking-[-0.025em] text-strong">{row.label ?? "Customer not chosen yet"}</span>
                        <span className="block truncate text-sm text-muted-foreground">
                          {row.kind === "recurring" ? "Recurring" : "One-time"}
                          {row.service ? ` · ${row.service}` : " · service not chosen"}
                        </span>
                      </span>
                    </span>
                    {row.property ? <span className="mt-3 flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground"><MapPin aria-hidden className="size-4 shrink-0" /><span className="truncate">{row.property}</span></span> : null}
                    {done ? <Parts label="What is filled in" parts={PARTS} done={finished ? PARTS.length : done} className="mt-4" /> : null}
                    <span className="mt-auto flex items-end justify-between gap-3 pt-4">
                      <span className="min-w-0 text-sm">
                        <span className={cn("block font-semibold", finished ? "text-success-foreground" : "text-strong")}>{finished ? row.statusWords : (needs ?? row.statusWords)}</span>
                        <span className="block text-xs text-muted-foreground">
                          {!finished && row.status === "quoted" ? `${row.statusWords}. ` : ""}
                          {ago(row.updatedAt, now, timezone)}
                          {row.by ? ` by ${row.by}` : ""}
                        </span>
                      </span>
                      <span className="inline-flex min-h-10 shrink-0 items-center rounded-xl bg-brand-soft px-3.5 text-sm font-semibold text-brand-pressed transition-colors group-hover:bg-brand-500 group-hover:text-white dark:text-brand-200">
                        {row.status === "confirmed" ? "Open" : "Continue"}
                        <span className="sr-only">{row.label ? ` booking for ${row.label}` : " booking"}</span>
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {drafts.status === "CanLoadMore" || drafts.status === "LoadingMore" ? (
          <div className="flex justify-center">
            <Button variant="secondary" size="sm" loading={drafts.status === "LoadingMore"} onClick={() => drafts.loadMore(PAGE)}>
              Show more
            </Button>
          </div>
        ) : null}

        <p className="text-sm text-muted-foreground">
          Need a commercial, office or short-term rental proposal, or a saved quote?{" "}
          <Link href={QUOTES_PATH} className="font-medium text-strong underline-offset-4 hover:underline">
            Go to Quotes &amp; Proposals
          </Link>
        </p>
      </section>
    </div>
  );
}
