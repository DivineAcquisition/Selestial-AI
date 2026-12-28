"use client";

/**
 * Prospector's Accounts: the one list of businesses (docs/prospector/06-calls-and-visits.md). Who to call and which doors to
 * knock on are views of it, beside the plain filters on where each stands; there is no second list of the same businesses.
 * Opening one from Call or Visit opens what is needed for that; from anywhere else, its record: research, people and
 * thread. What the watches found on their own is a view too (spotted.tsx). People who wrote back are in Conversations, which the row of views links to.
 */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useDeferredValue, useState } from "react";

import { useCompany } from "@/components/app/company";
import { TextInput } from "@/components/app/form";
import { Headline } from "@/components/app/one-answer";
import { ReturnBanner } from "@/components/app/shell";
import { ChevronRight, Search } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { AccountDrawer } from "./account";
import { CallList, CallOne } from "./calls";
import { BuildingThumb } from "./look";
import { Spotted } from "./spotted";
import { ACCOUNTS_PATH, NotSetUp, plural, PROSPECTOR_PATH, StageBadge, useAccountParam } from "./shared";
import { VisitList, VisitOne } from "./visits";

const FILTERS = ["all", "working", "sales", "set_aside"] as const;
type Filter = (typeof FILTERS)[number];
type View = Filter | "call" | "visit" | "spotted";
const VIEWS: { id: View | "replied"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "call", label: "Call" },
  { id: "visit", label: "Visit" },
  { id: "spotted", label: "Spotted" },
  { id: "replied", label: "Replied" },
  { id: "working", label: "Working on" },
  { id: "sales", label: "With Sales" },
  { id: "set_aside", label: "Set aside" },
];
const viewOf = (value: string | null): View => (value === "call" || value === "visit" || value === "spotted" || (FILTERS as readonly string[]).includes(value ?? "") ? (value as View) : "all");

const HEAD: Record<Filter, (n: number) => string> = {
  all: (n) => `${plural(n, "business", "businesses")}.`,
  working: (n) => (n ? `Working on ${n}.` : "Working on none yet."),
  sales: (n) => (n ? `${n} with Sales.` : "None with Sales yet."),
  set_aside: (n) => (n ? `${n} set aside.` : "None set aside."),
};
const EMPTY: Record<Filter, string> = {
  all: "They appear here as Prospector finds them, or when you add your own list on its home.",
  working: "Businesses that fit and are being researched, emailed or called show here.",
  sales: "A business goes to Sales when someone there asks for a walkthrough or a price.",
  set_aside: "Ones that don't fit, finished with no reply, or asked not to be contacted. Those are never contacted again.",
};

export function ProspectorAccountsScreen() {
  const { companyId } = useCompany();
  const params = useSearchParams();
  const view = viewOf(params.get("view"));
  const { openId, open, close } = useAccountParam();
  const [search, setSearch] = useState("");
  const term = useDeferredValue(search.trim());
  const filter: Filter = view === "call" || view === "visit" || view === "spotted" ? "all" : view;
  const result = useStableQuery(api.prospectorAccounts.accounts, { companyId, view: filter, search: term || undefined });
  const today = useStableQuery(api.prospectorTouches.today, { companyId });
  const watches = useStableQuery(api.prospectorWatches.view, { companyId });

  if (result && !result.started) return <NotSetUp title="Accounts" />;
  // One business, from the call list or the trip: the page is that call or that door.
  if (openId && view === "call") return <CallOne id={openId} />;
  if (openId && view === "visit") return <VisitOne id={openId} />;

  const count = (id: View | "replied"): number | undefined => (id === "call" ? (today?.started ? today.call.count : undefined) : id === "visit" ? (today?.started ? today.visit.count : undefined) : id === "spotted" ? (watches?.started ? watches.spotted.length : undefined) : result?.started ? result.counts[id] : undefined);
  const rows = result?.started ? result.rows : [];
  return (
    <div className="grid min-w-0 gap-5">
      <ReturnBanner />
      <nav aria-label="Which businesses" className="-mx-1 flex min-w-0 gap-1.5 overflow-x-auto overscroll-x-contain px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {VIEWS.map(({ id, label }) => {
          const on = id === view;
          const n = count(id);
          return (
            <Link
              key={id}
              href={id === "replied" ? `${PROSPECTOR_PATH}/conversations` : id === "all" ? ACCOUNTS_PATH : `${ACCOUNTS_PATH}?view=${id}`}
              aria-current={on ? "page" : undefined}
              className={cn("inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500", on ? "bg-[#6838ef] text-white" : "bg-card text-foreground ring-1 ring-border ring-inset hover:ring-brand-500/45")}
            >
              {label}
              {n !== undefined ? <span className={cn("tabular-nums", on ? "text-white/85" : "text-muted-foreground")}>{n.toLocaleString()}</span> : null}
            </Link>
          );
        })}
      </nav>

      {view === "call" ? (
        <CallList />
      ) : view === "visit" ? (
        <VisitList />
      ) : view === "spotted" ? (
        <Spotted />
      ) : (
        <div className="min-w-0">
          <Headline
            over="Accounts"
            title={result?.started ? HEAD[filter](result.counts[filter]) : "Accounts"}
            actions={
              <div className="relative w-64 max-w-full">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <TextInput value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, website or city" aria-label="Search accounts" className="pl-9" maxLength={80} />
              </div>
            }
          />
          {result === undefined ? (
            <div className="grid gap-2" aria-busy="true" aria-label="Loading accounts">
              {Array.from({ length: 6 }, (_, index) => (
                <Skeleton key={index} className="h-20 rounded-[1.35rem]" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <p className="rounded-[1.5rem] border border-dashed border-border bg-card px-5 py-10 text-center text-base text-muted-foreground">{term ? "Nothing matches." : EMPTY[filter]}</p>
          ) : (
            <>
              <ul className="overflow-hidden rounded-[1.5rem] border border-border bg-card shadow-(--elevation-xs)">
                {rows.map((row) => (
                  <li key={row.id} className="border-b border-border last:border-b-0">
                    <button type="button" onClick={() => open(row.id)} className="group flex w-full min-w-0 items-center gap-3 px-3.5 py-3 text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:gap-4 sm:px-5">
                      <BuildingThumb target={row.kind} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base leading-tight font-semibold tracking-[-0.015em] text-strong">{row.name}</span>
                        <span className="mt-0.5 block truncate text-sm text-muted-foreground">{[row.contact?.name, row.place].filter(Boolean).join(", ") || row.target}</span>
                        {row.nextAction ? <span className="mt-0.5 hidden truncate text-sm text-foreground sm:block">{row.nextAction}</span> : null}
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <StageBadge stage={row.stage} words={row.stageWords} />
                        {row.paused ? (
                          <Badge variant="warning" size="sm">
                            Paused
                          </Badge>
                        ) : row.qualified ? (
                          <Badge variant="success" size="sm">
                            Qualified reply
                          </Badge>
                        ) : null}
                      </span>
                      <ChevronRight className="hidden size-4.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none sm:block" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
              {result.started && (result.more || result.capped) ? (
                <p className="mt-3 text-sm text-muted-foreground">
                  Showing {plural(rows.length, "account")}
                  {result.capped ? " from the 1,000 most recently updated" : ""}. Search to find one that isn&apos;t shown.
                </p>
              ) : null}
            </>
          )}
        </div>
      )}
      <AccountDrawer organizationId={openId} onClose={close} />
    </div>
  );
}
