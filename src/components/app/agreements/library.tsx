"use client";

/**
 * Every agreement, in one list. It splits itself by whose turn it is; the finer ways to narrow it are behind Find. The addresses
 * for what is out to sign, ending and put away are this same list opened that way, so a filter or a search means one thing
 * everywhere and an older link still lands on what it named.
 */
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { EmptyState } from "@/components/app/agentic";
import { ListSearch, NoMatches, useListSearch, ViewTabs } from "@/components/app/agentic/list-toolbar";
import { Answer, FOCUS, quietLink, RoundPress, Side, WHITE, Who } from "@/components/app/agreements/look";
import { Notice } from "@/components/app/agreements/shared";
import { useCompany } from "@/components/app/company";
import { Field, TextInput } from "@/components/app/form";
import { ChevronRight, FunnelIcon, Lock, Plus, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { howOften, sayStanding, shortDay, withWhom } from "@/lib/app/agreement-words";
import { ACCESS, agreementPath, AGREEMENTS_ROOT, CATEGORY, LIFECYCLE, SORTS, VIEW_HINT, VIEW_LABEL, WORKFLOW } from "@/lib/app/agreements";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

export type Preset = "all" | "signatures" | "renewals" | "archive";
type Row = FunctionReturnType<typeof api.companyAgreements.list>["rows"][number];

const TURNS = ["you", "them", "signed"] as const;
type Turn = (typeof TURNS)[number];
const VIEWS = ["drafts", "review", "signatures", "failed", "upcoming", "renewals", "missing"] as const;
type Named = (typeof VIEWS)[number];

const PRESET: Record<Preset, { view?: Named; archived?: boolean; sort?: (typeof SORTS)[number]["id"] }> = { all: {}, signatures: { view: "signatures" }, renewals: { view: "renewals", sort: "renewal" }, archive: { archived: true } };
const NO_FILTERS = { category: "", docType: "", workflow: "", lifecycle: "", from: "", to: "" };
const LIFECYCLES = ["not_started", "in_force", "renewal_due", "expired", "terminated", "superseded"] as const;

const EMPTY: Record<string, string> = {
  all: "Start one from New agreement, or bring in one you already have.",
  you: "Nothing needs you right now.",
  them: "Nobody else has one right now.",
  signed: "A signed agreement shows here once everyone has signed.",
  away: "What you put away is kept here, not deleted.",
};

/** How far along it is: written, read, signed. Said in words beside it, so this is only a picture. */
function Dots({ standing }: { standing: Row["standing"] }) {
  const at = standing.kind === "draft" ? 0 : standing.kind === "review" ? 1 : ["approved", "with_signer", "your_signature", "not_arrived", "declined", "signing_expired", "taken_back"].includes(standing.kind) ? 2 : 3;
  return (
    <span aria-hidden className="flex shrink-0 items-center gap-1">
      {[0, 1, 2].map((step) => (
        <span key={step} className={cn("size-2 rounded-full", step < at ? "bg-brand-500" : step === at ? "border-2 border-brand-500 bg-card" : "border-2 border-[#d2c6fb] bg-card dark:border-brand-500/40")} />
      ))}
    </span>
  );
}

function AgreementLine({ row, today }: { row: Row; today: string }) {
  const { timezone } = useCompany();
  const said = sayStanding(row.standing, today, timezone);
  const name = withWhom(row);
  const often = howOften(row.money.frequency);
  const what = row.title !== name && row.title !== row.typeLabel ? row.title : row.typeLabel;
  const date = row.standing.kind === "renewal" && row.renewalOn ? `${row.standing.renewal?.renewsItself ? "Renews" : "Ends"} ${shortDay(row.renewalOn, today)}` : row.effectiveOn ? `${row.effectiveOn > today ? "Starts" : "Since"} ${shortDay(row.effectiveOn, today)}` : "";
  const say = row.standing.kind === "with_signer" ? said.sub : said.say;
  return (
    <li>
      <Link href={agreementPath(row.id)} className={cn("group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 px-4 py-3 transition-colors first-letter:uppercase hover:bg-brand-500/[.045] focus-visible:-outline-offset-2 @3xl/main:grid-cols-[auto_minmax(0,1.5fr)_minmax(0,1.1fr)_8.5rem_auto] @3xl/main:px-5", FOCUS)}>
        <Who name={name} />
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[0.95rem] font-semibold tracking-[-0.02em] text-strong">{name}</span>
            {row.access !== "company" ? <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label={ACCESS[row.access]} /> : null}
          </span>
          <span className="block truncate text-sm text-muted-foreground">
            {what}
            {often ? <span className="@max-3xl/main:hidden">, {often.toLowerCase()}</span> : null}
          </span>
        </span>
        <span className="col-start-2 row-start-2 flex min-w-0 items-center gap-2 text-sm font-medium @3xl/main:col-start-3 @3xl/main:row-start-1">
          <Dots standing={row.standing} />
          <span className={cn("min-w-0 truncate first-letter:uppercase", said.bad ? "text-destructive-foreground" : row.standing.yours ? "text-brand-700 dark:text-brand-300" : "text-muted-foreground")}>{say}</span>
        </span>
        <span className="hidden text-right text-sm text-muted-foreground @3xl/main:block">{date}</span>
        <ChevronRight className="row-span-2 size-4 text-brand-300 @3xl/main:row-span-1" aria-hidden />
      </Link>
    </li>
  );
}

export function Library({ preset }: { preset: Preset }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const params = useSearchParams();
  const config = PRESET[preset];
  const asked = params.get("view");
  const turn = TURNS.includes(asked as Turn) ? (asked as Turn) : null;
  const named = config.archived || turn ? null : VIEWS.includes(asked as Named) ? (asked as Named) : (config.view ?? null);
  const [search, setSearch] = useListSearch();
  const [debounced, setDebounced] = useState(search.trim());
  const [filters, setFilters] = useState(NO_FILTERS);
  const [finding, setFinding] = useState(params.get("find") === "1");
  const [sort, setSort] = useState<(typeof SORTS)[number]["id"]>(config.sort ?? "updated");
  const [offset, setOffset] = useState(0);
  const catalog = useQuery(api.companyAgreements.catalog, { companyId });
  const overview = useQuery(api.companyAgreements.overview, { companyId });
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const filterKey = JSON.stringify([debounced, filters, sort, turn, named, preset]);
  const [seenKey, setSeenKey] = useState(filterKey);
  if (seenKey !== filterKey) {
    setSeenKey(filterKey);
    setOffset(0);
  }

  const args = useMemo(
    () => ({
      companyId,
      search: debounced || undefined,
      view: turn ?? named ?? undefined,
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
    [companyId, debounced, turn, named, filters, config.archived, sort, offset],
  );
  const result = useStableQuery(api.companyAgreements.list, args);
  const set = (key: keyof typeof filters, value: string | null) => setFilters((current) => ({ ...current, [key]: value ?? "" }));
  const filterCount = Object.values(filters).filter(Boolean).length;
  const narrowed = Boolean(debounced || filterCount);
  const clear = () => {
    setSearch("");
    setDebounced("");
    setFilters(NO_FILTERS);
  };

  const pill = config.archived ? "away" : (turn ?? (named ? "named" : "all"));
  /** Another way to split the list keeps the search that is typed. */
  const go = (next: string) => {
    const query = new URLSearchParams();
    if (search.trim()) query.set("q", search.trim());
    if (next !== "all" && next !== "away") query.set("view", next);
    const text = query.toString();
    router.replace(`${AGREEMENTS_ROOT}/${next === "away" ? "archive" : "all"}${text ? `?${text}` : ""}`, { scroll: false });
  };
  const pills = [
    { id: "all", label: "All", count: overview?.total },
    { id: "you", label: "You", count: overview?.you.count, hint: "What needs you" },
    { id: "them", label: "Them", count: overview?.them.count, hint: "With a client, a signer or someone on your team" },
    { id: "signed", label: "Signed", count: overview?.signed.count },
    { id: "away", label: "Put away", count: overview?.archived },
  ];
  const today = overview?.today;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer
        back={{ href: AGREEMENTS_ROOT, label: "Agreements" }}
        title={result?.total ? `${result.total} ${config.archived ? "put away" : `agreement${result.total === 1 ? "" : "s"}`}.` : config.archived ? "Put away" : "Every agreement"}
        actions={
          catalog?.capabilities.includes("draft") ? (
            <Link href={`${AGREEMENTS_ROOT}/new`} className={quietLink()}>
              <Plus aria-hidden />
              <span>
                New<span className="@max-xl/main:sr-only"> agreement</span>
              </span>
            </Link>
          ) : null
        }
      />
      <div data-testid="list-toolbar" className="flex flex-wrap items-center gap-2">
        <div className="max-w-full overflow-x-auto">
          <ViewTabs label="Whose turn" value={pill} onChange={go} views={pills} />
        </div>
        <div className="flex min-w-0 flex-1 basis-60 items-center justify-end gap-2">
          <ListSearch label="Search agreements" placeholder="Name, kind or place" value={search} onChange={setSearch} />
          <RoundPress icon={FunnelIcon} label={filterCount ? `Narrow it, ${filterCount} on` : "Narrow it"} onPress={() => setFinding(true)} />
        </div>
      </div>
      {named || filterCount ? (
        <div className="flex flex-wrap items-center gap-2">
          {named ? (
            <button type="button" onClick={() => go("all")} title={VIEW_HINT[named]} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full bg-brand-500/[.09] px-3 text-sm font-medium text-brand-700 hover:bg-brand-500/15 dark:text-brand-200", FOCUS)}>
              {VIEW_LABEL[named]} <X className="size-3.5" aria-label="Show all instead" />
            </button>
          ) : null}
          {filterCount ? (
            <button type="button" onClick={() => setFilters(NO_FILTERS)} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full bg-brand-500/[.09] px-3 text-sm font-medium text-brand-700 hover:bg-brand-500/15 dark:text-brand-200", FOCUS)}>
              {filterCount} filter{filterCount === 1 ? "" : "s"} <X className="size-3.5" aria-label="Clear" />
            </button>
          ) : null}
        </div>
      ) : null}

      {!result || (result.rows.length > 0 && !today) ? (
        <Skeleton className="h-72 rounded-3xl" aria-busy />
      ) : result.rows.length === 0 ? (
        narrowed ? (
          <NoMatches detail="No agreement matches what you typed and picked." onClear={clear} />
        ) : (
          <EmptyState title={pill === "all" ? "No agreements yet" : "Nothing here"} detail={named ? `None right now. ${VIEW_HINT[named]}` : EMPTY[pill]} />
        )
      ) : (
        <section aria-label="Agreements" className={cn("overflow-hidden rounded-3xl", WHITE)}>
          <ul className="divide-y divide-[rgb(33_26_53/.07)] dark:divide-white/10">
            {result.rows.map((row) => (
              <AgreementLine key={row.id} row={row} today={today!} />
            ))}
          </ul>
          {result.total > result.limit ? (
            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[rgb(33_26_53/.07)] px-4 py-2.5 text-sm text-muted-foreground sm:px-5 dark:border-white/10">
              <span>
                {result.offset + 1} to {result.offset + result.rows.length} of {result.total}
              </span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - result.limit))}>
                  Previous
                </Button>
                <Button size="sm" variant="outline" disabled={result.nextOffset === null} onClick={() => setOffset(result.nextOffset ?? offset)}>
                  Next
                </Button>
              </span>
            </footer>
          ) : null}
        </section>
      )}
      {result?.capped ? <Notice tone="warning">This looks through the 500 agreements that changed most recently. Search to reach older ones.</Notice> : null}

      <Side open={finding} onClose={() => setFinding(false)} title="Narrow it">
        <div className="grid gap-4">
          <Field label="Show only">
            <Select value={named ?? ""} onValueChange={(next) => go(next || "all")} options={VIEWS.map((view) => ({ value: view, label: VIEW_LABEL[view] }))} emptyLabel="Everything" placeholder="Everything" />
          </Field>
          <Field label="Kind">
            <Select value={filters.category} onValueChange={(next) => set("category", next)} options={Object.entries(CATEGORY).map(([value, label]) => ({ value, label }))} emptyLabel="Any kind" placeholder="Any kind" />
          </Field>
          <Field label="Document">
            <Select value={filters.docType} onValueChange={(next) => set("docType", next)} options={(catalog?.types ?? []).map((type) => ({ value: type.key, label: type.label }))} emptyLabel="Any document" placeholder="Any document" searchable="auto" />
          </Field>
          <Field label="Where it is">
            <Select value={filters.workflow} onValueChange={(next) => set("workflow", next)} options={Object.entries(WORKFLOW).map(([value, look]) => ({ value, label: look.label }))} emptyLabel="Anywhere" placeholder="Anywhere" searchable="auto" />
          </Field>
          <Field label="In force">
            <Select value={filters.lifecycle} onValueChange={(next) => set("lifecycle", next)} options={LIFECYCLES.map((value) => ({ value, label: LIFECYCLE[value].label }))} emptyLabel="Any" placeholder="Any" searchable="auto" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Starts from">
              <TextInput type="date" value={filters.from} onChange={(event) => set("from", event.target.value)} />
            </Field>
            <Field label="Starts by">
              <TextInput type="date" value={filters.to} onChange={(event) => set("to", event.target.value)} />
            </Field>
          </div>
          <Field label="Order">
            <Select value={sort} onValueChange={(next) => setSort((next ?? "updated") as never)} options={SORTS.map((option) => ({ value: option.id, label: option.label }))} />
          </Field>
          <div className="flex gap-2 pt-1">
            <Button variant="primary" onClick={() => setFinding(false)}>
              {result ? `Show ${result.total}` : "Show"}
            </Button>
            <Button variant="ghost" disabled={!filterCount} onClick={() => setFilters(NO_FILTERS)}>
              Clear
            </Button>
          </div>
        </div>
      </Side>
    </div>
  );
}
