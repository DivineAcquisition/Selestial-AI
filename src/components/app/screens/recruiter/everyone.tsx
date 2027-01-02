"use client";

/**
 * Everyone who applied, laid out as every list of records is (../../records/list.tsx). Each person is one row: who they are,
 * what is happening with them, a mark for each thing the role requires, and their stage. The views are filters, kept. The
 * address is the filter, so a list can be linked to and come back to; typed words never go into it.
 */
import { useQueries, useQuery } from "convex/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { Answer, Side } from "@/components/app/agreements/look";
import { LayoutToggle } from "@/components/app/agentic/list-toolbar";
import type { MenuAction } from "@/components/app/clients/menu";
import { useCompany } from "@/components/app/company";
import { Field } from "@/components/app/form";
import { Loading, LoadProblem } from "@/components/app/load-problem";
import { RecordSplitView, useRoom } from "@/components/app/records/inspector";
import { RecordBox, RecordCount, RecordFilters, RecordHeading, RecordRow, RecordRows, RecordSearch, RecordTools, RecordViews } from "@/components/app/records/list";
import { useUnsaved, type Unsaved } from "@/components/app/records/unsaved";
import { useNow } from "@/components/app/use-now";
import { ApplicantArt } from "@/components/brand/illustrations";
import { Button } from "@/components/ui/button";
import { Checkbox, SegmentedControl, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { pointsWords, sayRow, type Person } from "@/lib/app/recruiter/front";
import { isRecordId } from "@/lib/app/record-link";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { COLUMNS as BOARD_COLUMNS } from "../../../../../convex/lib/recruiter/board";
import { filterFrom, filterParams, filterWords } from "../../../../../convex/lib/recruiter/match/link";
import type { ApplicantFilter, Sort } from "../../../../../convex/lib/recruiter/match/schema";
import { AddApplicant, AddMenu } from "./add";
import { ImportPanel, OpenImports } from "./applicant-import";
import { PipelineBoard } from "./board";
import { asRow, BulkBar, FilterForm, isNamed, ListPicker, UnresolvedDialog, useCount, useFound, type FoundRow } from "./finder";
import { OffersScreen } from "./offers";
import { OnboardingScreen } from "./onboarding";
import { ApplicantPeek, StagePill } from "./peek";
import { Mark, type MarkState } from "./pieces";
import { ApplicantRecord, DETAIL_TABS, type DetailTab } from "./record";
import { ScreeningScreen } from "./screening";
import { CLOSURE_WORDS, SOURCE_WORDS, STAGE_WORDS, STEPS, type ApplicationRow } from "./shared";

export const APPLICANTS = "/app/agents/recruiter/applicants";
const VIEWS = [
  { id: "all", label: "Everyone" },
  { id: "decisions", label: "Decisions" },
  { id: "offers", label: "Offers" },
  { id: "onboarding", label: "New cleaners" },
] as const;
type View = (typeof VIEWS)[number]["id"];
const WHO = ["you", "recruiter", "applicant"] as const;
/** The applicant open beside the list. `?open=` is their own page, which Home, chat and emails link to, and stays so. */
const PEEK = "peek";
const peekOf = (params: { get(name: string): string | null }) => (isRecordId(params.get(PEEK)) ? (params.get(PEEK) as Id<"applications">) : null);
/** How many of each stage convex/applications.ts `list` sends. */
const STAGE_CAP = 200;

const n = (value: number) => value.toLocaleString("en-US");
const dayOf = (timezone: string) => (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "long", day: "numeric" }).format(at);
const stageWords = (stage: keyof typeof STAGE_WORDS) => STAGE_WORDS[stage];
const closureWords = (reason: string) => CLOSURE_WORDS[reason as keyof typeof CLOSURE_WORDS] ?? "Closed";

// ── The rows ─────────────────────────────────────────────────────────────────────────

export type ListedPerson = Person & {
  id: Id<"applications">;
  hold?: { kind: string; dueAt: number } | null;
  closure: string | null;
  musts: readonly { key: string; label: string; state: string }[];
  points: { low: number; high: number } | null;
  yours: boolean;
  removed: boolean;
};

const fromFound = (row: FoundRow): ListedPerson => ({
  ...row,
  // Rows from a backend still on the version before this one carry no marks.
  musts: row.musts ?? [],
  id: row.applicationId,
  points: row.match,
  closure: row.closure,
  yours: row.withPerson || row.nextAction?.by === "owner",
  removed: row.detailsRemoved,
});
export const fromListed = (row: ApplicationRow): ListedPerson => ({
  name: row.name,
  role: row.role ?? row.roleSeen,
  stage: row.stage,
  nextAction: row.nextAction,
  waitingOnReply: row.waitingOnReply,
  bounced: row.contact.bounced,
  id: row.applicationId,
  closure: row.closure?.reason ?? null,
  musts: [],
  points: null,
  yours: row.withPerson || row.nextAction?.by === "owner",
  removed: row.detailsRemoved,
});


/** One person on one line, as every list of records draws one. Pressed, they open beside the list; the link is their own page. */
export function PersonLine({ row, href, on, onOpen, choose }: { row: ListedPerson; href: string; on: boolean; onOpen: () => void; choose?: { on: boolean; set: (on: boolean) => void } | null }) {
  const { timezone } = useCompany();
  const said = sayRow(row, { stage: stageWords, closure: closureWords, day: dayOf(timezone) });
  const name = row.removed ? "Details removed" : (row.name ?? "Name not known");
  const yours = row.yours && !row.closure && !row.hold;
  const now = <span className={said.bad ? "text-destructive-foreground" : yours ? "font-medium text-brand-700 dark:text-brand-300" : "text-muted-foreground"}>{said.words}</span>;
  const marks = row.closure ? [] : row.musts;
  return (
    <RecordRow
      id={row.id}
      testId="found-row"
      name={name}
      detail={row.role ?? "No role yet"}
      brief={
        <>
          {now}
          {row.points && !row.closure ? <span className="whitespace-nowrap tabular-nums"> · {pointsWords(row.points)}</span> : null}
        </>
      }
      cells={[
        { label: "Now", value: now },
        {
          label: "What the role asks",
          value:
            marks.length || row.points ? (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="flex gap-1">
                  {marks.map((must) => (
                    <Mark key={must.key} state={must.state as MarkState} label={must.label} className="size-5" />
                  ))}
                </span>
                {row.points && !row.closure ? (
                  <span className="font-semibold tabular-nums">
                    {pointsWords(row.points)}
                    <span className="sr-only"> role match</span>
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="text-muted-foreground">Nothing checked yet</span>
            ),
        },
      ]}
      status={<StagePill stage={row.stage} yours={yours} />}
      on={on}
      href={href}
      onOpen={onOpen}
      lead={choose ? <Checkbox aria-label={`Choose ${row.name ?? "this applicant"}`} checked={choose.on} onCheckedChange={choose.set} /> : undefined}
    />
  );
}

/** The other lists about applicants, each a page of its own, and every way to look at this one. */
const otherLists = (view: View): MenuAction[] => VIEWS.filter((entry) => entry.id !== view).map((entry) => ({ label: entry.label, href: entry.id === "all" ? APPLICANTS : `${APPLICANTS}?view=${entry.id}` }));

const LAYOUTS = [
  { id: "list", label: "List" },
  { id: "board", label: "Board" },
] as const;

function OtherView({ view, search, back, everyone }: { view: Exclude<View, "all">; search: string; back: ReactNode; everyone?: boolean }) {
  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-4">
      {back}
      {view === "decisions" ? <ScreeningScreen embedded search={search} everyone={everyone} /> : view === "offers" ? <OffersScreen embedded search={search} /> : <OnboardingScreen embedded search={search} />}
    </div>
  );
}

const Nobody = ({ first }: { first: boolean }) => (
  <div className="grid justify-items-center gap-2 border-t border-[rgb(33_26_53/.08)] px-5 py-12 text-center dark:border-white/10">
    {first ? <ApplicantArt className="size-20" /> : null}
    <p className="text-sm text-muted-foreground">{first ? "No applications yet. Recruiter files them from the hiring inbox, or add one by hand." : "Nobody matches."}</p>
  </div>
);

// ── Over everyone: the server finds, orders and counts ───────────────────────────────────────────

const YOURS: ApplicantFilter = { open: true, next: ["you"] };
const EVERYONE: ApplicantFilter = { open: true };

export function FoundApplicants() {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const params = useSearchParams();
  const router = useRouter();
  const manager = role !== "office";
  const asked = useMemo(() => {
    const read = filterFrom(params);
    // Links from before lists had filters of their own: ?who= and ?step=.
    const who = params.get("who");
    const step = params.get("step");
    const steps = step !== null && STEPS[Number(step)] ? STEPS[Number(step)].stages : null;
    return { ...read, filter: { ...read.filter, ...(WHO.some((entry) => entry === who) ? { next: [who as "you"] } : {}), ...(steps ? { stages: steps } : {}) } as ApplicantFilter };
  }, [params]);
  const [search, setSearch] = useState(() => (params.get("q") ?? "").slice(0, 100));
  const [text, setText] = useState(search);
  useEffect(() => {
    const wait = setTimeout(() => setText(search), 250);
    return () => clearTimeout(wait);
  }, [search]);
  const filter = useMemo<ApplicantFilter>(() => ({ ...asked.filter, ...(text.trim() ? { text: text.trim() } : {}) }), [asked, text]);
  const [filtering, setFiltering] = useState(false);
  const [asking, setAsking] = useState(false);
  const [adding, setAdding] = useState(params.get("add") !== null && manager);
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState<ReadonlyMap<string, number>>(new Map());
  const openId = params.get("open") as Id<"applications"> | null;
  const peekId = peekOf(params);
  const view: View = (VIEWS.find((entry) => entry.id === params.get("view"))?.id ?? "all") as View;
  const layout: "board" | "list" = params.get("layout") === "board" ? "board" : "list";
  const tab: DetailTab = (DETAIL_TABS.find((entry) => entry === params.get("tab") && (manager || entry !== "documents")) ?? "overview") as DetailTab;
  const importParam = manager ? params.get("import") : null;
  const address = (next: { filter?: ApplicantFilter; sort?: Sort; open?: string | null; peek?: string | null; layout?: "board" | "list"; tab?: DetailTab; importing?: string | null }) => {
    const query = filterParams(next.filter ?? asked.filter, next.sort ?? asked.sort);
    if ((next.layout ?? layout) === "board") query.set("layout", "board");
    const open = next.open === undefined ? openId : next.open;
    if (open) query.set("open", open);
    const nextTab = next.tab ?? (next.open === undefined ? tab : "overview");
    if (open && nextTab !== "overview") query.set("tab", nextTab);
    const importing = next.importing === undefined ? importParam : next.importing;
    if (importing) query.set("import", importing);
    const peek = next.peek === undefined ? peekId : next.peek;
    if (peek && !open) query.set(PEEK, peek);
    const words = query.toString();
    return `${APPLICANTS}${words ? `?${words}` : ""}`;
  };
  const go = (next: Parameters<typeof address>[0]) => router.replace(address(next), { scroll: false });
  // Opening someone beside the list adds one step to go back from. Moving to another, and closing, don't pile more on.
  const unsaved = useUnsaved();
  const peek = (id: string | null) => (id === peekId ? undefined : unsaved.guard(() => (id && !peekId ? router.push : router.replace)(address({ peek: id }), { scroll: false })));
  const pick = (next: ApplicantFilter, sort: Sort = asked.sort) => {
    setChosen(new Map());
    go({ filter: next, sort: sort === "score" && !next.needId ? "newest" : sort, open: null });
  };
  const set = (part: Partial<ApplicantFilter>) => pick(JSON.parse(JSON.stringify({ ...asked.filter, ...part })) as ApplicantFilter);
  const viewing = openId === null && view === "all";
  const views = useQuery(api.applicantSearch.views, viewing ? { companyId, ...(asked.filter.needId ? { needId: asked.filter.needId } : {}) } : "skip");
  const needs = useQuery(api.hiringNeeds.list, { companyId });
  if (openId) return <ApplicantRecord key={openId} applicationId={openId} now={now} timezone={timezone} tab={tab} onTab={(next) => go({ tab: next })} back={address({ open: null })} />;
  if (view !== "all") return <OtherView view={view} search={text} everyone back={<Answer over="Applicants" title={VIEWS.find((entry) => entry.id === view)!.label} back={{ href: APPLICANTS, label: "Everyone" }} />} />;

  const roles = (needs ?? []).filter((need) => need.status !== "closed" || need._id === asked.filter.needId);
  return (
    <Everyone
      {...{ asked, filter, address, go, peek, unsaved, peekId, find: params.get("find") !== null, pick, set, views, roles, manager, now, timezone, layout, search, setSearch, filtering, setFiltering, asking, setAsking, adding, setAdding, choosing, setChoosing, chosen, setChosen, importParam }}
    />
  );
}

type Asked = ReturnType<typeof filterFrom>;
type Role = { _id: Id<"hiringNeeds">; title: string };

function Everyone(p: {
  asked: Asked;
  filter: ApplicantFilter;
  address: (next: { open?: string | null; peek?: string | null; layout?: "board" | "list" }) => string;
  peek: (id: string | null) => void;
  unsaved: Unsaved;
  peekId: Id<"applications"> | null;
  /** A link asked for the search itself. */
  find: boolean;
  go: (next: { sort?: Sort; layout?: "board" | "list"; importing?: string | null; open?: string | null; peek?: string | null; tab?: DetailTab }) => void;
  pick: (next: ApplicantFilter, sort?: Sort) => void;
  set: (part: Partial<ApplicantFilter>) => void;
  views: Parameters<typeof ListPicker>[0]["views"] | undefined;
  roles: readonly Role[];
  manager: boolean;
  now: number;
  timezone: string;
  layout: "board" | "list";
  search: string;
  setSearch: (text: string) => void;
  filtering: boolean;
  setFiltering: (on: boolean) => void;
  asking: boolean;
  setAsking: (on: boolean) => void;
  adding: boolean;
  setAdding: (on: boolean) => void;
  choosing: boolean;
  setChoosing: (on: boolean) => void;
  chosen: ReadonlyMap<string, number>;
  setChosen: (next: ReadonlyMap<string, number> | ((current: ReadonlyMap<string, number>) => ReadonlyMap<string, number>)) => void;
  importParam: string | null;
}) {
  const { asked, filter, manager } = p;
  const { room, marker } = useRoom();
  const found = useFound(filter, asked.sort);
  const count = useCount(filter);
  const everyone = useCount(EVERYONE);
  const yours = useCount(YOURS);
  const open = asked.filter;
  const named = isNamed(p.views, open, asked.sort);
  const chips = chipsOf(open, named, p.roles, p.pick);
  const narrowed = filterWords(open).length > 0 || Boolean(filter.text);
  const clear = () => (p.setSearch(""), p.pick({ open: true }, "newest"));
  const total = count.ready ? `${n(count.matched)}${count.exact ? "" : "+"}` : null;
  const choose = manager && p.choosing && open.open !== false;
  // Who a file might belong to: asked for only while an import is being gone through.
  const { companyId } = useCompany();
  const listed = useQuery(api.applications.list, p.importParam ? { companyId } : "skip");
  const importing = p.importParam ? <ImportPanel importId={p.importParam === "new" ? null : (p.importParam as Id<"applicantImports">)} onImport={(id) => p.go({ importing: id })} onClose={() => p.go({ importing: null })} onOpenApplicant={(id) => p.go({ importing: null, open: id })} rows={listed ?? []} /> : manager ? <OpenImports onOpen={(id) => p.go({ importing: id })} /> : null;
  const board = p.layout === "board";
  const shown = found.rows.some((row) => row.applicationId === p.peekId);
  const loaded = found.rows.length;
  const tally = (
    <>
      {total === null ? (count.failed ? "Not everyone could be counted" : "Counting…") : !narrowed ? `${total} ${count.matched === 1 && count.exact ? "applicant" : "applicants"}` : open.open === true && everyone.ready ? `${total} of ${n(everyone.matched)}${everyone.exact ? "" : "+"} applicants` : `${total} ${count.matched === 1 && count.exact ? "applicant" : "applicants"}`}
      {!board && total !== null && loaded < count.matched ? `, ${n(loaded)} shown` : ""}
    </>
  );
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-4 @6xl/main:gap-5" data-testid="everyone">
      <RecordHeading path={APPLICANTS} more={[...(manager && !board && !choose && open.open !== false && loaded ? [{ label: "Choose several", onSelect: () => p.setChoosing(true) }] : []), ...otherLists("all")]} action={<AddMenu onAdd={() => p.setAdding(true)} onImport={() => p.go({ importing: "new" })} />} />
      {p.adding ? <AddApplicant onClose={() => p.setAdding(false)} /> : null}
      {importing}
      {p.views ? <ListPicker views={p.views} filter={open} sort={asked.sort} onPick={p.pick} yours={yours.ready ? yours.matched : null} /> : <Skeleton className="h-10 max-w-xl rounded-xl" />}
      <RecordSplitView
        openId={p.peekId}
        label="Applicant"
        back="Applicants"
        onClose={() => p.peek(null)}
        unsaved={p.unsaved}
        room={room}
        marker={marker}
        left={!board && !found.loading && !found.more && !found.failed && loaded > 0 && !shown ? { words: "Not in the list shown.", action: narrowed ? { label: "Show everyone", go: clear } : undefined } : null}
        list={
          <>
            <RecordBox
              label="Applicants"
              className={board ? "mb-4" : undefined}
              tools={
                <>
                  <RecordTools search={<RecordSearch label="Search applicants by name or role" placeholder="Name or role" value={p.search} onChange={p.setSearch} focus={p.find} />} filters={chips.length} onFilters={() => p.setFiltering(true)}>
                    {board ? null : (
                      <>
                        {choose ? (
                          <Button variant="ghost" className="h-10 px-2.5 text-brand-700 dark:text-brand-300" onClick={() => (p.setChoosing(false), p.setChosen(new Map()))}>
                            Done choosing
                          </Button>
                        ) : null}
                        <span className="w-38">
                          <Select density="compact" aria-label="Order" value={asked.sort} onValueChange={(next) => p.go({ sort: (next ?? "newest") as Sort })} options={[{ value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }, ...(open.open === true ? [{ value: "due", label: "Due soonest" }] : []), ...(open.needId ? [{ value: "score", label: "Best match first" }] : [])]} />
                        </span>
                      </>
                    )}
                    <LayoutToggle label="Layout" value={p.layout} options={LAYOUTS} onChange={(layout) => p.go({ layout, peek: null })} />
                  </RecordTools>
                  <RecordFilters on={chips} onClear={clear} />
                  {count.unresolved || asked.unread.length ? (
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[rgb(33_26_53/.08)] px-4 py-2 text-sm text-muted-foreground dark:border-white/10" aria-live="polite">
                      {count.unresolved ? (
                        <button type="button" onClick={() => p.setAsking(true)} data-testid="unresolved-count" className="min-h-8 font-medium text-brand-700 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-500 dark:text-brand-300">
                          {n(count.unresolved)} more can’t be told: an answer is missing
                        </button>
                      ) : null}
                      {asked.unread.length ? <span role="alert">Part of this link couldn’t be read ({asked.unread.join(", ")}), so that part isn’t applied.</span> : null}
                    </p>
                  ) : null}
                  {(board || !found.failed) && (count.failed || everyone.failed || yours.failed) ? (
                    <LoadProblem title="Not everyone could be counted." className="mx-4 mb-4">
                      The people below are right. The numbers beside them may be missing or too low.
                    </LoadProblem>
                  ) : null}
                </>
              }
            >
              {board ? (
                <RecordCount slim testId="match-count">{tally}</RecordCount>
              ) : (
                <>
                  {found.failed ? (
                    <LoadProblem title="Part of the list didn’t load." className="m-4">
                      {narrowed ? "Try again, or clear what narrows it." : "Try again."}
                    </LoadProblem>
                  ) : null}
                  {found.failed && !loaded ? null : found.loading && !loaded ? (
                    <Loading title="The list didn’t load.">
                      <Skeleton className="m-4 h-72 rounded-2xl" />
                    </Loading>
                  ) : loaded === 0 ? (
                    <Nobody first={!narrowed} />
                  ) : (
                    <RecordRows label="Applicants in this view" columns={["Applicant", "Now", "What the role asks", "Stage"]} choosing={Boolean(choose)}>
                      {found.rows.map((row) => (
                        <PersonLine
                          key={row.applicationId}
                          row={fromFound(row)}
                          href={p.address({ open: row.applicationId })}
                          on={p.peekId === row.applicationId}
                          onOpen={() => p.peek(row.applicationId)}
                          choose={choose ? { on: p.chosen.has(row.applicationId), set: (on) => p.setChosen((current) => { const next = new Map(current); if (on) next.set(row.applicationId, row.rev); else next.delete(row.applicationId); return next; }) } : null}
                        />
                      ))}
                    </RecordRows>
                  )}
                  <RecordCount
                    testId="match-count"
                    action={
                      found.more || (found.loading && loaded) ? (
                        <Button variant="outline" loading={found.loading} onClick={found.showMore} data-testid="show-more">
                          Show more
                        </Button>
                      ) : null
                    }
                  >
                    {tally}
                  </RecordCount>
                </>
              )}
            </RecordBox>
            {board ? <FoundBoard filter={filter} stages={count.stages} exact={count.exact} openId={p.peekId} onOpen={(id) => p.peek(id)} canMove={manager} /> : choose ? <BulkBar chosen={p.chosen} onClear={() => p.setChosen(new Map())} /> : null}
          </>
        }
      >
        {p.peekId ? <ApplicantPeek applicationId={p.peekId} now={p.now} timezone={p.timezone} full={p.address({ open: p.peekId })} /> : null}
      </RecordSplitView>
      <Side open={p.filtering} onClose={() => p.setFiltering(false)} title="Filters" lead="What you pick stays in the page’s address, so you can keep or share it." wide>
        <FilterForm key={open.shift ? "shift" : "none"} filter={open} onChange={(next) => p.pick(next)} roles={p.roles.map((need) => ({ id: need._id, title: need.title }))} screening={p.views?.screening === true} />
        <Button variant="primary" size="lg" className="w-full" onClick={() => p.setFiltering(false)}>
          {total === null ? "Show them" : `Show ${total}`}
        </Button>
      </Side>
      <UnresolvedDialog open={p.asking} onClose={() => p.setAsking(false)} filter={filter} onOpen={(id) => p.peek(id)} now={p.now} timezone={p.timezone} />
    </div>
  );
}

/**
 * What the list is narrowed by, each with a press to take it off. A view that is itself a few filters says so by being the one
 * in use, so only what was added to it is listed. Open applicants are what the page is for, so that is never a filter.
 */
function chipsOf(filter: ApplicantFilter, named: boolean, roles: readonly Role[], pick: (next: ApplicantFilter, sort?: Sort) => void): { label: string; clear: () => void }[] {
  const without = (...keys: (keyof ApplicantFilter)[]): ApplicantFilter => Object.fromEntries(Object.entries(filter).filter(([key]) => !keys.includes(key as keyof ApplicantFilter))) as ApplicantFilter;
  const chips: { label: string; clear: () => void }[] = [];
  if (filter.needId) chips.push({ label: roles.find((need) => need._id === filter.needId)?.title ?? "One role", clear: () => pick(without("needId", "scoreMin", "scoreMax")) });
  if (filter.open !== true) chips.push({ label: filter.open === false ? "Closed" : "Open and closed", clear: () => pick({ ...filter, open: true }) });
  if (named) return chips;
  const names = { stage: (value: string) => STAGE_WORDS[value as keyof typeof STAGE_WORDS] };
  for (const key of Object.keys(filter) as (keyof ApplicantFilter)[]) {
    if (["open", "needId", "text", "scoreMax"].includes(key) || filter[key] === undefined) continue;
    const pair = key === "scoreMin" ? { scoreMin: filter.scoreMin, scoreMax: filter.scoreMax } : { [key]: filter[key] };
    const words = filterWords({ open: true, ...pair } as ApplicantFilter, names).join(", ");
    if (words) chips.push({ label: words.charAt(0).toUpperCase() + words.slice(1), clear: () => pick(without(key, ...(key === "scoreMin" ? (["scoreMax"] as const) : []))) });
  }
  return chips;
}

// ── The board ──────────────────────────────────────────────────────────────────────────

/** The board over the same filter: the newest cards of each column, with the column's full count beside its name. */
function FoundBoard({ filter, stages, exact, openId, onOpen, canMove }: { filter: ApplicantFilter; stages: Record<string, number>; exact: boolean; openId: string | null; onOpen: (id: Id<"applications">) => void; canMove: boolean }) {
  const { companyId } = useCompany();
  const key = JSON.stringify(filter);
  const columns = BOARD_COLUMNS.filter((column) => column.id !== "closed").map((column) => ({ id: column.id, stages: (column.stages as readonly ApplicationRow["stage"][]).filter((stage) => !filter.stages || filter.stages.includes(stage)) }));
  const queries = useMemo(
    () => Object.fromEntries(columns.filter((column) => column.stages.length).map((column) => [column.id, { query: api.applicantSearch.page, args: { companyId, filter: { ...filter, open: true, stages: column.stages }, sort: "newest" as const, limit: 25 } }])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the filter by value; the columns follow from it
    [companyId, key],
  );
  const got = useQueries(queries) as Record<string, { rows: FoundRow[] } | Error | undefined>;
  const pages = Object.values(got);
  /** Every column failed: an empty board would say nobody is there. */
  const none = pages.length > 0 && pages.every((page) => page instanceof Error);
  const rows = pages.flatMap((page) => (page && !(page instanceof Error) ? page.rows.map(asRow) : []));
  const totals = Object.fromEntries(columns.map((column) => [column.id, column.stages.reduce((sum, stage) => sum + (stages[stage] ?? 0), 0)]));
  return (
    <>
      <BoardHint />
      {none ? <LoadProblem title="The board didn’t load.">Try again.</LoadProblem> : pages.some((page) => page instanceof Error) ? <LoadProblem title="Part of the board didn’t load." className="mb-4">Somebody may be missing from it.</LoadProblem> : null}
      {none ? null : pages.length && pages.every((page) => page === undefined) ? (
        <Loading title="The board didn’t load."><Skeleton className="h-96 rounded-3xl" /></Loading>
      ) : (
        <PipelineBoard rows={rows} openId={openId} onOpen={onOpen} canMove={canMove} totals={totals} exact={exact} />
      )}
    </>
  );
}
const BoardHint = () => <p className="mb-3 px-1 text-sm text-muted-foreground">Drag someone, or use “Move to”. Each move asks you first, then does what its button does.</p>;

// ── Before the searchable list: the newest of each stage, narrowed in the browser ────────────────

export function ListedApplicants() {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const params = useSearchParams();
  const router = useRouter();
  const rows = useQuery(api.applications.list, { companyId });
  const manager = role !== "office";
  const first = params.get("step");
  const [step, setStep] = useState<number | null>(first !== null && STEPS[Number(first)] ? Number(first) : null);
  // Links from Home, Recruiter's overview and chat can open the list already searched or narrowed.
  const [search, setSearch] = useState(() => (params.get("q") ?? "").slice(0, 100));
  const [filtering, setFiltering] = useState(false);
  const { room, marker } = useRoom();
  const [closed, setClosed] = useState(params.get("closed") === "yes");
  const [roleFilter, setRoleFilter] = useState("");
  const [source, setSource] = useState("");
  const asked = params.get("who") ?? params.get("next");
  const [who, setWho] = useState(WHO.some((entry) => entry === asked) ? asked! : "");
  const [adding, setAdding] = useState(params.get("add") !== null && manager);
  const openId = params.get("open") as Id<"applications"> | null;
  const peekId = peekOf(params);
  const view: View = (VIEWS.find((entry) => entry.id === params.get("view"))?.id ?? "all") as View;
  const layout: "board" | "list" = params.get("layout") === "board" ? "board" : "list";
  const tab: DetailTab = (DETAIL_TABS.find((entry) => entry === params.get("tab") && (manager || entry !== "documents")) ?? "overview") as DetailTab;
  const importParam = manager ? params.get("import") : null;
  const address = (next: { open?: string | null; peek?: string | null; layout?: "board" | "list"; tab?: DetailTab; importing?: string | null }) => {
    const query = new URLSearchParams();
    if ((next.layout ?? layout) === "board") query.set("layout", "board");
    const open = next.open === undefined ? openId : next.open;
    if (open) query.set("open", open);
    const nextTab = next.tab ?? (next.open === undefined ? tab : "overview");
    if (open && nextTab !== "overview") query.set("tab", nextTab);
    const importing = next.importing === undefined ? importParam : next.importing;
    if (importing) query.set("import", importing);
    const peek = next.peek === undefined ? peekId : next.peek;
    if (peek && !open) query.set(PEEK, peek);
    const text = query.toString();
    return `${APPLICANTS}${text ? `?${text}` : ""}`;
  };
  const go = (next: Parameters<typeof address>[0]) => router.replace(address(next), { scroll: false });
  // Opening someone beside the list adds one step to go back from. Moving to another, and closing, don't pile more on.
  const unsaved = useUnsaved();
  const peek = (id: string | null) => (id === peekId ? undefined : unsaved.guard(() => (id && !peekId ? router.push : router.replace)(address({ peek: id }), { scroll: false })));
  if (openId) return <ApplicantRecord key={openId} applicationId={openId} now={now} timezone={timezone} tab={tab} onTab={(next) => go({ tab: next })} back={address({ open: null })} />;
  if (view !== "all") return <OtherView view={view} search={search} back={<Answer over="Applicants" title={VIEWS.find((entry) => entry.id === view)!.label} back={{ href: APPLICANTS, label: "Everyone" }} />} />;
  if (!rows) return <EveryoneWaiting />;

  const ended = (row: ApplicationRow) => Boolean(row.closure) || row.stage === "closed" || row.stage === "withdrawn";
  const acts = (row: ApplicationRow) => (row.withPerson || row.nextAction?.by === "owner" ? "you" : row.waitingOnReply || row.nextAction?.by === "applicant" ? "applicant" : "recruiter");
  const needle = search.trim().toLowerCase();
  const roles = [...new Set(rows.map((row) => row.role ?? row.roleSeen).filter((value): value is string => Boolean(value)))].sort();
  const sources = [...new Set(rows.map((row) => row.source))];
  const live = rows.filter((row) => !ended(row));
  const list = (closed ? rows.filter(ended) : live)
    .filter((row) => step === null || STEPS[step].stages.includes(row.stage))
    .filter((row) => !roleFilter || (row.role ?? row.roleSeen) === roleFilter)
    .filter((row) => !source || row.source === source)
    .filter((row) => !who || acts(row) === who)
    .filter((row) => !needle || `${row.name ?? ""} ${row.role ?? ""} ${row.roleSeen ?? ""} ${row.contact.address ?? ""}`.toLowerCase().includes(needle))
    .sort((a, b) => b.appliedAt - a.appliedAt);
  const narrowed = Boolean(step !== null || roleFilter || source || who || needle || closed);
  const importing = importParam ? <ImportPanel importId={importParam === "new" ? null : (importParam as Id<"applicantImports">)} onImport={(id) => go({ importing: id })} onClose={() => go({ importing: null })} onOpenApplicant={(id) => go({ importing: null, open: id })} rows={rows} /> : manager ? <OpenImports onOpen={(id) => go({ importing: id })} /> : null;
  const WHO_WORDS: Record<string, string> = { you: "Waiting on you", recruiter: "Recruiter is on it", applicant: "Waiting on them" };
  const clear = () => (setSearch(""), setStep(null), setRoleFilter(""), setSource(""), setWho(""), setClosed(false));
  const at = closed ? null : who === "you" && step === null ? "you" : step !== null ? String(step) : who ? null : "all";
  const of = (test: (row: ApplicationRow) => boolean) => n(live.filter(test).length);
  const views = [
    { id: "you", label: "Needs you", count: of((row) => acts(row) === "you") },
    { id: "all", label: "All", count: n(live.length) },
    ...STEPS.map((entry, index) => ({ id: String(index), label: entry.label, count: of((row) => entry.stages.includes(row.stage)) })).filter((entry) => entry.count !== "0" || entry.id === at),
  ];
  const chips = [
    ...(roleFilter ? [{ label: roleFilter, clear: () => setRoleFilter("") }] : []),
    ...(source ? [{ label: `From ${SOURCE_WORDS[source as keyof typeof SOURCE_WORDS]}`, clear: () => setSource("") }] : []),
    ...(who && at !== "you" ? [{ label: WHO_WORDS[who], clear: () => setWho("") }] : []),
    ...(closed ? [{ label: "Closed", clear: () => setClosed(false) }] : []),
    ...(closed && step !== null ? [{ label: STEPS[step].label, clear: () => setStep(null) }] : []),
  ];
  // The server sends the newest 200 at each stage. A stage that is full may have more, and that is said, never counted as all.
  const capped = STEPS.some((entry) => entry.stages.some((stage) => rows.filter((row) => row.stage === stage).length >= STAGE_CAP));
  const board = layout === "board";
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-4 @6xl/main:gap-5" data-testid="everyone">
      <RecordHeading path={APPLICANTS} more={otherLists("all")} action={<AddMenu onAdd={() => setAdding(true)} onImport={() => go({ importing: "new" })} />} />
      {adding ? <AddApplicant onClose={() => setAdding(false)} /> : null}
      {importing}
      <RecordViews
        label="Applicant views"
        views={views}
        at={at}
        onPick={(id) => {
          setClosed(false);
          setWho(id === "you" ? "you" : "");
          setStep(id === "all" || id === "you" ? null : Number(id));
        }}
      />
      <RecordSplitView
        openId={peekId}
        label="Applicant"
        back="Applicants"
        onClose={() => peek(null)}
        unsaved={unsaved}
        room={room}
        marker={marker}
        left={peekId && !board && list.length > 0 && !list.some((row) => row.applicationId === peekId) ? { words: "Not in the list shown.", action: narrowed ? { label: "Show everyone", go: clear } : undefined } : null}
        list={
          <>
            <RecordBox
              label="Applicants"
              className={board ? "mb-4" : undefined}
              tools={
                <>
                  <RecordTools search={<RecordSearch label="Search applicants by name or role" placeholder="Name or role" value={search} onChange={setSearch} focus={params.get("find") !== null} />} filters={chips.length} onFilters={() => setFiltering(true)}>
                    <LayoutToggle label="Layout" value={layout} options={LAYOUTS} onChange={(next) => go({ layout: next, peek: null })} />
                  </RecordTools>
                  <RecordFilters on={chips} onClear={clear} />
                </>
              }
            >
              {board ? null : list.length ? (
                <RecordRows label="Applicants in this view" columns={["Applicant", "Now", "What the role asks", "Stage"]}>
                  {list.map((row) => (
                    <PersonLine key={row.applicationId} row={fromListed(row)} href={address({ open: row.applicationId })} on={peekId === row.applicationId} onOpen={() => peek(row.applicationId)} />
                  ))}
                </RecordRows>
              ) : (
                <Nobody first={rows.length === 0} />
              )}
              <RecordCount slim={board} testId="match-count">
                {narrowed ? `${n(list.length)}${closed ? "" : ` of ${n(live.length)}`} applicants` : `${n(live.length)} ${live.length === 1 ? "applicant" : "applicants"}`}
                {capped ? `, from the newest ${STAGE_CAP} at each stage` : ""}
              </RecordCount>
            </RecordBox>
            {board ? (
              <>
                <BoardHint />
                <PipelineBoard rows={list.filter((row) => !ended(row))} openId={peekId} onOpen={(id) => peek(id)} canMove={manager} />
              </>
            ) : null}
          </>
        }
      >
        {peekId ? <ApplicantPeek applicationId={peekId} now={now} timezone={timezone} full={address({ open: peekId })} /> : null}
      </RecordSplitView>
      <Side open={filtering} onClose={() => setFiltering(false)} title="Filters">
        <div className="grid gap-5" data-testid="applicant-filters">
          <div className="grid gap-2 text-sm">
            <p className="font-medium text-strong">Show</p>
            <SegmentedControl label="Open or closed" value={closed ? "closed" : "open"} onChange={(next) => setClosed(next === "closed")} options={[{ id: "open", label: "Open" }, { id: "closed", label: "Closed" }]} />
          </div>
          <Field label="Role"><Select value={roleFilter} onValueChange={(next) => setRoleFilter(next ?? "")} options={roles.map((value) => ({ value, label: value }))} emptyLabel="Any role" placeholder="Any role" /></Field>
          <Field label="Where they are"><Select value={step === null ? "" : String(step)} onValueChange={(next) => setStep(next ? Number(next) : null)} options={STEPS.map((entry, index) => ({ value: String(index), label: entry.label }))} emptyLabel="Any step" placeholder="Any step" /></Field>
          <Field label="Source"><Select value={source} onValueChange={(next) => setSource(next ?? "")} options={sources.map((value) => ({ value, label: SOURCE_WORDS[value] }))} emptyLabel="Any source" placeholder="Any source" /></Field>
          <Field label="Next step"><Select value={who} onValueChange={(next) => setWho(next ?? "")} options={WHO.map((value) => ({ value, label: WHO_WORDS[value] }))} emptyLabel="Any next step" placeholder="Any next step" /></Field>
          <Button variant="primary" size="lg" onClick={() => setFiltering(false)}>
            Show {n(list.length)}
          </Button>
        </div>
      </Side>
    </div>
  );
}

export const EveryoneWaiting = () => (
  <Loading title="Applicants didn’t load.">
    <div aria-busy className="mx-auto grid w-full max-w-6xl gap-5">
      <Skeleton className="h-12 w-60 rounded-xl" />
      <Skeleton className="h-96 rounded-3xl" />
    </div>
  </Loading>
);
