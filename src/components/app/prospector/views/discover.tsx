"use client";

/**
 * Discover (docs/prospector/08-five-views.md): local businesses in the company's own area, nearest first. Looking, filtering and saving are
 * free, and need no mailbox, no data source and no setup. What is searched, filtered and opened is in the address, so a link
 * and the Back button bring the same list back.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { ListSearch, useListSearch, ViewTabs } from "@/components/app/agentic/list-toolbar";
import { useOpenRecord } from "@/components/app/agentic/record-split";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { RecordBeside } from "@/components/app/records/beside";
import { ArrowRight, MapPin, Search, Settings2, Upload } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ChoiceChips, SegmentedControl } from "@/components/ui/selection";
import { useStableQuery } from "@/lib/app/stable-query";
import { useDebounced } from "@/lib/app/use-debounced";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Building } from "../look";
import { ACCOUNTS_PATH, plural, PROSPECTOR_PATH } from "../shared";
import { UploadList } from "../upload";
import { OpenRecord } from "./business";
import { SOURCES_PATH, useShell, ViewsFrame } from "./frame";
import { Evidence, LIST, ListRow, Nothing, RowsWaiting, SaveButton, useManages } from "./parts";

type Answer = FunctionReturnType<typeof api.prospectorDiscover.businesses>;
type Row = Answer["rows"][number];
type Show = "all" | "signals" | "saved";
type Contact = "verified" | "none";
export type Filters = { kinds: string[]; miles: number | null; contact: Contact | null };

const SHOWS: { id: Show; label: string }[] = [
  { id: "all", label: "All businesses" },
  { id: "signals", label: "With signals" },
  { id: "saved", label: "Saved" },
];
const MILES = [5, 10, 25, 50];
const SETTINGS_AREA = `/app/settings/business?return=${encodeURIComponent(PROSPECTOR_PATH)}`;

/** The list's own state, in the address. A change of it starts the list again from the top and keeps the open record. */
function useFilters(): { show: Show; filters: Filters; set: (change: Record<string, string | null>) => void } {
  const params = useSearchParams();
  const show = params.get("show");
  const miles = Number(params.get("miles"));
  const contact = params.get("contact");
  const kinds = params.get("kinds") ?? "";
  const filters = useMemo<Filters>(() => ({ kinds: kinds ? kinds.split(",").slice(0, 20) : [], miles: MILES.includes(miles) ? miles : null, contact: contact === "verified" || contact === "none" ? contact : null }), [kinds, miles, contact]);
  const set = useCallback((change: Record<string, string | null>) => {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(change)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);
  return { show: show === "signals" || show === "saved" ? show : "all", filters, set };
}

export function DiscoverView() {
  return (
    <ViewsFrame view="discover">
      <Discover />
    </ViewsFrame>
  );
}

function Discover() {
  const { companyId } = useCompany();
  const { show, filters, set } = useFilters();
  const [search, setSearch] = useListSearch();
  const term = useDebounced(search.trim(), 250);
  const { openId, open, close } = useOpenRecord();
  const [dialog, setDialog] = useState<"filters" | "search" | "import" | null>(null);
  const args = useMemo(
    () => ({ view: show, ...(term ? { search: term } : {}), ...(filters.kinds.length ? { segments: filters.kinds } : {}), ...(filters.miles ? { miles: filters.miles } : {}), ...(filters.contact ? { contact: filters.contact } : {}) }),
    [show, term, filters],
  );
  const first = useStableQuery(api.prospectorDiscover.businesses, { companyId, ...args });
  const many = filters.kinds.length + Number(filters.miles !== null) + Number(filters.contact !== null);
  const clear = () => set({ kinds: null, miles: null, contact: null });
  const key = JSON.stringify(args);
  return (
    <>
      <Hero area={first?.area ?? null} />
      <RecordBeside
        openId={openId}
        label="Business"
        back="Discover"
        onClose={close}
        record={openId ? <OpenRecord id={openId} onMoved={open} /> : null}
        list={
          <div className="@container/list grid min-w-0 gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <ListSearch label="Search businesses by name" placeholder="Search by name" value={search} onChange={setSearch} className="max-sm:basis-full sm:max-w-none" />
              <Button variant="outline" className="min-h-11 max-sm:flex-1 sm:min-h-10" onClick={() => setDialog("filters")} aria-label={many ? `Filters, ${many} on` : "Filters"}>
                <Settings2 aria-hidden /> Filters{many ? <span className="rounded-full bg-brand-soft px-1.5 text-xs font-semibold text-state-selected-ink">{many}</span> : null}
              </Button>
              <Button variant="primary" className="min-h-11 max-sm:flex-1 sm:min-h-10" onClick={() => setDialog("search")}>
                <Search aria-hidden /> New search
              </Button>
            </div>
            <ViewTabs label="Which businesses" value={show} views={SHOWS} onChange={(next) => set({ show: next === "all" ? null : next })} />
            {first === undefined ? <RowsWaiting label="Loading businesses" /> : first.empty ? <WhyEmpty empty={first.empty} onClearFilters={clear} onClearSearch={() => setSearch("")} onSeeAll={() => (set({ show: null }), setSearch(""))} onImport={() => setDialog("import")} /> : <Rows key={key} args={args} first={first} openId={openId} onOpen={open} />}
          </div>
        }
      />
      <Modal open={dialog === "filters"} onClose={() => setDialog(null)} title="Filters" fade={false}>
        <FilterForm filters={filters} distance={first?.area.miles ?? false} onApply={(next) => (set({ kinds: next.kinds.join(",") || null, miles: next.miles ? String(next.miles) : null, contact: next.contact }), setDialog(null))} />
      </Modal>
      <Modal open={dialog === "search"} onClose={() => setDialog(null)} title="New search">
        <NewSearch onFilter={() => setDialog("filters")} onImport={() => setDialog("import")} onFocusName={() => (setDialog(null), document.querySelector<HTMLInputElement>('input[type="search"]')?.focus())} />
      </Modal>
      <ImportDialog open={dialog === "import"} onClose={() => setDialog(null)} />
    </>
  );
}

/** Where, and what this is for, in one line. The drawing is the app's own, and says nothing about any real building. */
function Hero({ area }: { area: Answer["area"] | null }) {
  return (
    <section aria-label="Where you look" className="relative isolate overflow-hidden rounded-3xl white-box">
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-3 -z-10 flex items-end gap-1 opacity-90 max-sm:hidden">
        {(["office", "retail", "dental", "warehouse"] as const).map((target, i) => (
          <Building key={target} target={target} className={["h-16", "h-12", "h-14 max-lg:hidden", "h-11 max-xl:hidden"][i]} />
        ))}
      </div>
      <div className="grid gap-0.5 px-4 py-3.5 sm:px-5 sm:pr-72">
        <h2 className="text-lg leading-tight font-semibold tracking-[-0.025em] text-strong">Find your next client</h2>
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          {area?.set ? (
            <>
              <span className="inline-flex items-center gap-1 font-medium text-strong">
                <MapPin aria-hidden className="size-4 text-brand-300" /> {area.words ?? "Your service area"}
              </span>
              <Link href={SETTINGS_AREA} className="inline-flex min-h-8 items-center font-medium text-brand-600 hover:underline pointer-coarse:min-h-11 dark:text-brand-300">
                Change
              </Link>
            </>
          ) : null}
          <span>
            Looking is free.<span className="max-sm:hidden"> You see a price before anything uses credits.</span>
          </span>
        </p>
        {area?.beyond ? <p className="text-xs text-muted-foreground">Shows what is within 50 miles. Search by name to reach the rest of your area.</p> : null}
      </div>
    </section>
  );
}

/** The pages of one list, each kept live. The next is asked for by pressing, or by itself when a page had nothing that fits. */
function Rows({ args, first, openId, onOpen }: { args: Record<string, unknown>; first: Answer; openId: string | null; onOpen: (id: string) => void }) {
  const [pressed, setPressed] = useState<string[]>([]);
  // A page can read a lot of the map and find nothing that fits. Then the next one is asked for by itself, a bounded number of times, rather than by a
  // press that shows nothing.
  const cursors = !first.rows.length && first.cursor && !pressed.includes(first.cursor) ? [first.cursor, ...pressed] : pressed;
  const add = useCallback((cursor: string, most = Infinity) => setPressed((all) => (all.includes(cursor) || all.length >= most ? all : [...all, cursor])), []);
  const [shown, setShown] = useState<Record<string, { rows: number; cursor: string | null }>>({});
  const report = useCallback(
    (cursor: string, state: { rows: number; cursor: string | null }) => {
      setShown((all) => (all[cursor]?.rows === state.rows && all[cursor]?.cursor === state.cursor ? all : { ...all, [cursor]: state }));
      if (!state.rows && state.cursor) add(state.cursor, 12);
    },
    [add],
  );
  const last = cursors.length ? shown[cursors.at(-1)!] : { rows: first.rows.length, cursor: first.cursor };
  const total = first.rows.length + cursors.reduce((sum, cursor) => sum + (shown[cursor]?.rows ?? 0), 0);
  const loading = cursors.length > 0 && !last;
  const next = last?.cursor ?? null;
  return (
    <div className="grid gap-3">
      <p role="status" className="sr-only">
        {plural(total, "business", "businesses")}
        {next || first.cut ? ", with more to show" : ""}
      </p>
      {total ? (
        <ul aria-label="Businesses" className={LIST}>
          {first.rows.map((row) => (
            <BusinessRow key={row.id} row={row} open={row.id === openId} onOpen={() => onOpen(row.id)} />
          ))}
          {cursors.map((cursor) => (
            <Page key={cursor} args={args} cursor={cursor} openId={openId} onOpen={onOpen} report={report} />
          ))}
        </ul>
      ) : (
        cursors.map((cursor) => <Page key={cursor} args={args} cursor={cursor} openId={openId} onOpen={onOpen} report={report} />)
      )}
      {loading ? <RowsWaiting label="Loading more businesses" /> : null}
      <p className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm text-muted-foreground">
        <span>{!total ? "Looking farther out…" : first.cut ? `The ${total.toLocaleString()} closest matches. Type more of the name to find others.` : `${total.toLocaleString()} shown${next ? (args.view === "saved" ? ", newest first" : ", roughly nearest first") : ". That is all of them"}.`}</span>
        {next && total ? (
          <Button variant="outline" className="min-h-11 sm:min-h-9" disabled={loading} onClick={() => add(next)}>
            Show more
          </Button>
        ) : null}
      </p>
    </div>
  );
}

function Page({ args, cursor, openId, onOpen, report }: { args: Record<string, unknown>; cursor: string; openId: string | null; onOpen: (id: string) => void; report: (cursor: string, state: { rows: number; cursor: string | null }) => void }) {
  const { companyId } = useCompany();
  const page = useQuery(api.prospectorDiscover.businesses, { companyId, ...args, cursor });
  const rows = page?.rows.length;
  const next = page?.cursor;
  useEffect(() => {
    if (rows !== undefined) report(cursor, { rows, cursor: next ?? null });
  }, [rows, next, cursor, report]);
  return page?.rows.map((row) => <BusinessRow key={row.id} row={row} open={row.id === openId} onOpen={() => onOpen(row.id)} />) ?? null;
}

export function BusinessRow({ row, open, onOpen }: { row: Row; open: boolean; onOpen: () => void }) {
  const { companyId } = useCompany();
  const manages = useManages();
  const save = useMutation(api.prospectorDiscover.save);
  const add = useMutation(api.prospectorWatches.add);
  const setSaved = useMutation(api.prospectorDiscover.setSaved);
  const { busy, error, run } = useRun();
  const press = () =>
    void run(async () => {
      if (row.from === "accounts") await setSaved({ companyId, organizationId: row.id as Id<"prospectorOrganizations">, saved: !row.saved });
      else if (row.from === "watch") await add({ companyId, spottedId: row.id as Id<"prospectorSpotted"> });
      else await save({ companyId, placeId: row.id as Id<"directoryPlaces"> });
    });
  const worked = row.account && row.account.stage !== "new" ? row.account.words : null;
  return (
    <>
      <ListRow
        id={row.id}
        open={open}
        segment={row.segment}
        title={row.name}
        detail={row.kind}
        place={[row.place, row.miles !== null ? `${row.miles} mi` : null].filter(Boolean).join(" · ")}
        badge={row.signal ? <Evidence>{row.signal.label}</Evidence> : worked ? <Evidence tone="quiet">{worked}</Evidence> : row.contact === "verified" ? <Evidence tone="quiet">Contact ready</Evidence> : null}
        onOpen={onOpen}
        end={manages ? <SaveButton name={row.name} saved={row.saved} busy={busy} onPress={press} /> : null}
      />
      {error ? (
        <li className="px-5 py-2">
          <FormError message={error} />
        </li>
      ) : null}
    </>
  );
}

type EmptyAnswer = NonNullable<Answer["empty"]>;
function WhyEmpty({ empty, onClearFilters, onClearSearch, onSeeAll, onImport }: { empty: EmptyAnswer; onClearFilters: () => void; onClearSearch: () => void; onSeeAll: () => void; onImport: () => void }) {
  const { role } = useCompany();
  const { watches } = useShell();
  const manage = useManages();
  const REMEDY: Record<EmptyAnswer["remedies"][number], ReactNode> = {
    clear_filters: <Button variant="primary" className="min-h-11" onClick={onClearFilters}>Clear filters</Button>,
    clear_search: <Button variant="primary" className="min-h-11" onClick={onClearSearch}>Clear the search</Button>,
    see_all: <Button variant="outline" className="min-h-11" onClick={onSeeAll}>See all businesses</Button>,
    see_accounts: <Button variant="outline" className="min-h-11" render={<Link href={ACCOUNTS_PATH} />}>See your accounts</Button>,
    edit_area: role === "owner" ? <Button variant="primary" className="min-h-11" render={<Link href={SETTINGS_AREA} />}>Set your area</Button> : null,
    import: manage ? <Button variant="outline" className="min-h-11" onClick={onImport}><Upload aria-hidden /> Import a list</Button> : null,
    watches: <Button variant="outline" className="min-h-11" onClick={watches}>See watches</Button>,
    sources: <Button variant="outline" className="min-h-11" render={<Link href={SOURCES_PATH} />}>Sources & coverage</Button>,
  };
  return (
    <Nothing title={empty.title} words={empty.words}>
      {empty.remedies.map((remedy) => <span key={remedy} className="contents">{REMEDY[remedy]}</span>)}
    </Nothing>
  );
}

function FilterForm({ filters, distance, onApply }: { filters: Filters; distance: boolean; onApply: (next: Filters) => void }) {
  const { companyId } = useCompany();
  const options = useQuery(api.prospectorDiscover.filters, { companyId });
  const [draft, setDraft] = useState(filters);
  return (
    <div className="grid gap-5">
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-semibold text-strong">Kind of business</legend>
        <ChoiceChips aria-label="Kind of business" value={draft.kinds} onValueChange={(kinds) => setDraft({ ...draft, kinds })} options={(options?.kinds ?? []).map((kind) => ({ value: kind.key, label: kind.label }))} />
      </fieldset>
      {distance ? (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-semibold text-strong">How far, in a straight line</legend>
          <SegmentedControl label="How far" hideLabel value={draft.miles ? String(draft.miles) : "any"} onChange={(value) => setDraft({ ...draft, miles: value === "any" ? null : Number(value) })} options={[{ id: "any", label: "Any" }, ...MILES.map((miles) => ({ id: String(miles), label: `${miles} mi` }))]} />
        </fieldset>
      ) : null}
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-semibold text-strong">Contact</legend>
        <SegmentedControl label="Contact" hideLabel value={draft.contact ?? "any"} onChange={(value) => setDraft({ ...draft, contact: value === "any" ? null : (value as Contact) })} options={[{ id: "any", label: "Either" }, { id: "verified", label: "Verified" }, { id: "none", label: "Nobody yet" }]} />
      </fieldset>
      <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-4">
        <Button variant="ghost" className="min-h-11" onClick={() => onApply({ kinds: [], miles: null, contact: null })}>
          Clear all
        </Button>
        <Button variant="primary" className="min-h-11" onClick={() => onApply(draft)}>
          Show businesses
        </Button>
      </div>
    </div>
  );
}

/** Every way to look for more: the free ones first, and the one that uses credits last, with who agrees to its price. */
function NewSearch({ onFilter, onImport, onFocusName }: { onFilter: () => void; onImport: () => void; onFocusName: () => void }) {
  const { companyId } = useCompany();
  const manages = useManages();
  const router = useRouter();
  const create = useMutation(api.prospectorCampaigns.create);
  const { busy, error, run } = useRun();
  const line = "flex min-h-16 w-full cursor-pointer items-center justify-between gap-4 px-4 py-3 text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500";
  const words = (title: string, detail: string) => (
    <span className="min-w-0">
      <span className="block text-sm font-semibold text-strong">{title}</span>
      <span className="block text-sm text-muted-foreground">{detail}</span>
    </span>
  );
  return (
    <div className="grid gap-3">
      <div className={LIST}>
        <button type="button" className={line} onClick={onFilter}>
          {words("By kind and distance", "Free")} <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
        <button type="button" className={line} onClick={onFocusName}>
          {words("By name", "Free")} <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
        {manages ? (
          <button type="button" className={line} onClick={onImport}>
            {words("From your own list", "Free. A spreadsheet of businesses")} <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </button>
        ) : null}
        {manages ? (
          <button type="button" disabled={busy} className={line} onClick={() => void run(async () => router.push(`${PROSPECTOR_PATH}/campaigns/${await create({ companyId, source: "find" })}?step=who`))}>
            {words("Have Prospector search the web and its data source", "Uses credits. The Owner sees the most it can use, and agrees to it, before it starts")} <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </button>
        ) : null}
      </div>
      <FormError message={error} />
    </div>
  );
}

export function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const manages = useManages();
  return (
    <Modal open={open} onClose={onClose} title="Import a list">
      <UploadList canManage={manages} />
    </Modal>
  );
}
