"use client";

/**
 * Everyone who applied, narrowed by a sentence whose words can be changed. Each person is one row: who they are, where they
 * are in a few words, a mark for each thing the role requires, and how they fit what it prefers. The lists beside it are the
 * same filter, kept. The address is the filter, so a list can be linked to and come back to; typed words never go into it.
 */
import { useQueries, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { Answer, FOCUS, RoundPress, Side, Who, WHITE } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { Field, TextInput } from "@/components/app/form";
import { Loading, LoadProblem } from "@/components/app/load-problem";
import { useNow } from "@/components/app/use-now";
import { ApplicantArt } from "@/components/brand/illustrations";
import { ChevronRight, FunnelIcon, Kanban, LayoutList, Search, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { NumberField } from "@/components/ui/fields";
import { Checkbox, ChoiceChips, RadioGroup, SegmentedControl, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { needOf, pointsWords, sayRow, type Person } from "@/lib/app/recruiter/front";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { COLUMNS as BOARD_COLUMNS } from "../../../../../convex/lib/recruiter/board";
import { WEEKDAYS } from "../../../../../convex/lib/recruiter/formDefinition";
import { percentWords } from "../../../../../convex/lib/recruiter/match/evaluate";
import { filterFrom, filterParams, filterWords } from "../../../../../convex/lib/recruiter/match/link";
import type { ApplicantFilter, Sort } from "../../../../../convex/lib/recruiter/match/schema";
import { AddApplicant, AddMenu } from "./add";
import { ImportPanel, OpenImports } from "./applicant-import";
import { PipelineBoard } from "./board";
import { asRow, BulkBar, FilterForm, ListPicker, UnresolvedDialog, useCount, useFound, type FoundRow } from "./finder";
import { OffersScreen } from "./offers";
import { OnboardingScreen } from "./onboarding";
import { Blank, Mark, Points, type MarkState } from "./pieces";
import { ApplicantRecord, DETAIL_TABS, type DetailTab } from "./record";
import { minuteOf, timeOf } from "./role-screening";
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


/** One person on one line. The whole line opens their page; the word at its end is what they need there. */
export function PersonLine({ row, href, showRole, choose, main }: { row: ListedPerson; href: string; showRole: boolean; /** The one to press first: its button is the page's violet one. */ main?: boolean; choose?: { on: boolean; set: (on: boolean) => void } | null }) {
  const { timezone } = useCompany();
  const said = sayRow(row, { stage: stageWords, closure: closureWords, day: dayOf(timezone) });
  const name = row.removed ? "Details removed" : (row.name ?? "Name not known");
  const act = row.yours && !row.closure && !row.hold ? needOf(row).act : null;
  const marks = row.closure ? [] : row.musts;
  return (
    <li className="flex items-center gap-1" data-testid="found-row">
      {choose ? (
        <span className="grid min-h-11 w-8 shrink-0 place-items-center">
          <Checkbox aria-label={`Choose ${row.name ?? "this applicant"}`} checked={choose.on} onCheckedChange={choose.set} />
        </span>
      ) : null}
      <Link href={href} scroll={false} className={cn("group grid min-h-18 min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 rounded-2xl py-3 @3xl/main:grid-cols-[auto_minmax(0,1.5fr)_minmax(0,.8fr)_minmax(0,.9fr)_5.5rem]", FOCUS)}>
        <Who name={name} className="size-11 text-[0.95rem]" />
        <span className="min-w-0">
          <span className="block truncate text-base leading-tight font-semibold tracking-[-0.02em] text-strong">{name}</span>
          <span className={cn("mt-0.5 line-clamp-2 block text-sm leading-snug", said.bad ? "text-destructive-foreground" : "text-muted-foreground")}>
            {said.words}
            {showRole && row.role ? <span className="text-muted-foreground">, {row.role}</span> : null}
          </span>
        </span>
        <span className="hidden gap-1.5 @3xl/main:flex">
          {marks.map((must) => (
            <Mark key={must.key} state={must.state as MarkState} label={must.label} />
          ))}
        </span>
        <span className="hidden min-w-0 @3xl/main:block">
          {row.points && !row.closure ? (
            <>
              <span className="mb-1.5 block text-sm leading-none font-semibold tabular-nums text-strong">
                {pointsWords(row.points)}
                <span className="sr-only"> role match</span>
              </span>
              <Points low={row.points.low} high={row.points.high} className="max-w-36" />
            </>
          ) : null}
        </span>
        <span className="flex flex-col items-end gap-1.5 justify-self-end">
          <span className="flex flex-col items-end gap-1.5 @3xl/main:hidden">
            {row.points && !row.closure ? <span className="text-[0.95rem] leading-none font-semibold tabular-nums text-strong">{row.points.low === row.points.high ? pointsWords(row.points) : `${percentWords(row.points.low)}%+`}</span> : null}
            {marks.length ? (
              <span className="flex gap-1">
                {marks.map((must) => (
                  <Mark key={must.key} state={must.state as MarkState} label={must.label} className="size-4.5" />
                ))}
              </span>
            ) : row.yours ? <span className="size-2.5 rounded-full bg-brand-500" aria-hidden /> : null}
          </span>
          {act ? (
            <span className={buttonClasses({ variant: main ? "primary" : "outline", className: "hidden @3xl/main:inline-flex" })}>{act}</span>
          ) : (
            <ChevronRight className="hidden size-4 text-brand-300 @3xl/main:block" aria-hidden />
          )}
        </span>
      </Link>
    </li>
  );
}

/** The page's frame, the same whether the server or this browser narrowed the list. */
function Page({ title, over = "Everyone", actions, sentence, children, lists, below }: { title: ReactNode; over?: string; actions: ReactNode; sentence: ReactNode; children: ReactNode; lists?: ReactNode; below?: ReactNode }) {
  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-4 @2xl/main:gap-5" data-testid="everyone">
      <Answer over={over} title={title} back={{ href: "/app/agents/recruiter", label: "Recruiter" }} actions={actions} />
      {below}
      {sentence}
      <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-4", lists ? "@4xl/main:grid-cols-[minmax(0,1fr)_16.5rem]" : "")}>
        <div className="min-w-0 @max-4xl/main:order-2">{children}</div>
        {lists ? <div className="min-w-0 @max-4xl/main:order-1">{lists}</div> : null}
      </div>
    </div>
  );
}

const Sentence = ({ children, after }: { children: ReactNode; after?: ReactNode }) => (
  <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-3xl px-4 py-3 @2xl/main:px-6", WHITE)}>
    <p className="min-w-0 flex-1 basis-60 text-[1.02rem] leading-[2.05] tracking-[-0.015em] text-muted-foreground @2xl/main:text-[1.1rem]">{children}</p>
    {after}
  </div>
);

const ViewLinks = ({ view }: { view: View }) => (
  <nav aria-label="Other lists" className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-sm">
    {VIEWS.filter((entry) => entry.id !== view).map((entry) => (
      <Link key={entry.id} href={entry.id === "all" ? APPLICANTS : `${APPLICANTS}?view=${entry.id}`} className="inline-flex min-h-11 items-center font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
        {entry.label}
      </Link>
    ))}
  </nav>
);

function SearchBox({ value, onChange, onClose }: { value: string; onChange: (value: string) => void; onClose: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <TextInput autoFocus type="search" aria-label="Search applicants by name or role" placeholder="Search by name or role" value={value} onChange={(event) => onChange(event.target.value)} className="h-11 min-w-0 flex-1 @2xl/main:max-w-md" />
      <RoundPress icon={X} label="Stop searching" onPress={onClose} />
    </div>
  );
}

function OtherView({ view, search, back, everyone }: { view: Exclude<View, "all">; search: string; back: ReactNode; everyone?: boolean }) {
  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-4">
      {back}
      {view === "decisions" ? <ScreeningScreen embedded search={search} everyone={everyone} /> : view === "offers" ? <OffersScreen embedded search={search} /> : <OnboardingScreen embedded search={search} />}
    </div>
  );
}

const Nobody = ({ first }: { first: boolean }) => (
  <div className="grid justify-items-center gap-2 px-5 py-12 text-center">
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
  const [searching, setSearching] = useState(() => params.get("find") !== null || Boolean(params.get("q")));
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
  const view: View = (VIEWS.find((entry) => entry.id === params.get("view"))?.id ?? "all") as View;
  const layout: "board" | "list" = params.get("layout") === "board" ? "board" : "list";
  const tab: DetailTab = (DETAIL_TABS.find((entry) => entry === params.get("tab") && (manager || entry !== "documents")) ?? "overview") as DetailTab;
  const importParam = manager ? params.get("import") : null;
  const address = (next: { filter?: ApplicantFilter; sort?: Sort; open?: string | null; layout?: "board" | "list"; tab?: DetailTab; importing?: string | null }) => {
    const query = filterParams(next.filter ?? asked.filter, next.sort ?? asked.sort);
    if ((next.layout ?? layout) === "board") query.set("layout", "board");
    const open = next.open === undefined ? openId : next.open;
    if (open) query.set("open", open);
    const nextTab = next.tab ?? (next.open === undefined ? tab : "overview");
    if (open && nextTab !== "overview") query.set("tab", nextTab);
    const importing = next.importing === undefined ? importParam : next.importing;
    if (importing) query.set("import", importing);
    const words = query.toString();
    return `${APPLICANTS}${words ? `?${words}` : ""}`;
  };
  const go = (next: Parameters<typeof address>[0]) => router.replace(address(next), { scroll: false });
  const pick = (next: ApplicantFilter, sort: Sort = asked.sort) => {
    setChosen(new Map());
    go({ filter: next, sort: sort === "score" && !next.needId ? "newest" : sort, open: null });
  };
  const set = (part: Partial<ApplicantFilter>) => pick(JSON.parse(JSON.stringify({ ...asked.filter, ...part })) as ApplicantFilter);
  const viewing = openId === null && view === "all";
  const views = useQuery(api.applicantSearch.views, viewing ? { companyId, ...(asked.filter.needId ? { needId: asked.filter.needId } : {}) } : "skip");
  const needs = useQuery(api.hiringNeeds.list, { companyId });
  if (openId) return <ApplicantRecord key={openId} applicationId={openId} now={now} timezone={timezone} tab={tab} onTab={(next) => go({ tab: next })} back={address({ open: null })} />;
  if (view !== "all") return <OtherView view={view} search={text} everyone back={<Answer over="Applicants" title={VIEWS.find((entry) => entry.id === view)!.label} back={{ href: APPLICANTS, label: "Everyone" }} actions={<RoundPress icon={Search} label="Search" onPress={() => setSearching(!searching)} />} />} />;

  const roles = (needs ?? []).filter((need) => need.status !== "closed" || need._id === asked.filter.needId);
  return (
    <Everyone
      {...{ asked, filter, address, go, pick, set, views, roles, manager, now, timezone, layout, search, setSearch, searching, setSearching, filtering, setFiltering, asking, setAsking, adding, setAdding, choosing, setChoosing, chosen, setChosen, importParam }}
    />
  );
}

type Asked = ReturnType<typeof filterFrom>;
type Role = { _id: Id<"hiringNeeds">; title: string };

function Everyone(p: {
  asked: Asked;
  filter: ApplicantFilter;
  address: (next: { open?: string | null; layout?: "board" | "list" }) => string;
  go: (next: { sort?: Sort; layout?: "board" | "list"; importing?: string | null; open?: string | null; tab?: DetailTab }) => void;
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
  searching: boolean;
  setSearching: (on: boolean) => void;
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
  const router = useRouter();
  const found = useFound(filter, asked.sort);
  const count = useCount(filter);
  const everyone = useCount(EVERYONE);
  const yours = useCount(YOURS);
  const open = asked.filter;
  // What the sentence says; the rest of a filter is said after it and changed at the side.
  const rest = filterWords({ ...open, open: true, needId: undefined, shift: undefined, jobsMin: undefined }, { stage: (value) => STAGE_WORDS[value as keyof typeof STAGE_WORDS] });
  const narrowed = filterWords(open).length > 0 || Boolean(filter.text);
  const roleTitle = p.roles.find((need) => need._id === open.needId)?.title ?? null;
  const total = count.ready ? `${n(count.matched)}${count.exact ? "" : "+"}` : null;
  const title = total === null ? (count.failed ? "Everyone who applied" : "Counting…") : !narrowed ? (count.matched === 0 && count.exact ? "Nobody yet." : `${total} ${count.matched === 1 && count.exact ? "is" : "are"} open.`) : open.open === true && everyone.ready ? `${total} of ${n(everyone.matched)}${everyone.exact ? "" : "+"} ${count.matched === 1 && count.exact ? "fits" : "fit"}.` : `${total} ${count.matched === 1 && count.exact ? "fits" : "fit"}.`;
  const choose = manager && p.choosing && open.open !== false;
  const first = found.rows.find((row) => row.standing === "ready" && !row.hold && (row.withPerson || row.nextAction?.by === "owner"))?.applicationId;
  // Who a file might belong to: asked for only while an import is being gone through.
  const { companyId } = useCompany();
  const listed = useQuery(api.applications.list, p.importParam ? { companyId } : "skip");
  const importing = p.importParam ? <ImportPanel importId={p.importParam === "new" ? null : (p.importParam as Id<"applicantImports">)} onImport={(id) => p.go({ importing: id })} onClose={() => p.go({ importing: null })} onOpenApplicant={(id) => p.go({ importing: null, open: id })} rows={listed ?? []} /> : manager ? <OpenImports onOpen={(id) => p.go({ importing: id })} /> : null;
  return (
    <Page
      title={<span data-testid="match-count">{title}</span>}
      over={roleTitle ?? "Everyone"}
      actions={
        <>
          <RoundPress icon={Search} label="Search by name" onPress={() => p.setSearching(!p.searching)} />
          <RoundPress icon={p.layout === "board" ? LayoutList : Kanban} label={p.layout === "board" ? "Show as a list" : "Show as a board"} href={p.address({ layout: p.layout === "board" ? "list" : "board" })} />
          <AddMenu onAdd={() => p.setAdding(true)} onImport={() => p.go({ importing: "new" })} />
        </>
      }
      below={
        <>
          {p.searching ? <SearchBox value={p.search} onChange={p.setSearch} onClose={() => (p.setSearch(""), p.setSearching(false))} /> : null}
          {p.adding ? <AddApplicant onClose={() => p.setAdding(false)} /> : null}
          {importing}
        </>
      }
      sentence={
        <div className="grid gap-2">
          <Sentence after={<RoundPress icon={FunnelIcon} label="More to narrow by" onPress={() => p.setFiltering(true)} />}>
            Everyone <OpenBlank filter={open} onSet={p.set} /> for <RoleBlank filter={open} roles={p.roles} onSet={p.set} /> who can work <ShiftBlank key={JSON.stringify(open.shift ?? null)} filter={open} onSet={p.set} /> and wants <JobsBlank filter={open} onSet={p.set} /> jobs a week.
          </Sentence>
          {rest.length || narrowed || asked.unread.length || count.unresolved ? (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 text-sm text-muted-foreground" aria-live="polite">
              {rest.length ? <span className="text-strong">Only: {rest.join(", ")}.</span> : null}
              {count.unresolved ? (
                <button type="button" onClick={() => p.setAsking(true)} data-testid="unresolved-count" className="min-h-8 font-medium text-brand-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-500">
                  {n(count.unresolved)} more can’t be told: an answer is missing
                </button>
              ) : null}
              {asked.unread.length ? <span role="alert">Part of this link couldn’t be read ({asked.unread.join(", ")}), so that part isn’t applied.</span> : null}
              {narrowed ? (
                <button type="button" onClick={() => (p.setSearch(""), p.setSearching(false), p.pick({ open: true }, "newest"))} className="min-h-8 font-medium text-brand-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-500">
                  Clear
                </button>
              ) : null}
            </p>
          ) : null}
        </div>
      }
      lists={
        p.layout === "board" ? undefined : (
          <div className="grid gap-2">
            {p.views ? <ListPicker views={p.views} filter={open} sort={asked.sort} onPick={p.pick} yours={yours.ready ? yours.matched : null} /> : <Skeleton className="h-11 rounded-2xl @4xl/main:h-64" />}
            <ViewLinks view="all" />
          </div>
        )
      }
    >
      {(p.layout === "board" || !found.failed) && (count.failed || everyone.failed || yours.failed) ? (
        <LoadProblem title="Not everyone could be counted." className="mb-4">
          The people below are right. The numbers beside them may be missing or too low.
        </LoadProblem>
      ) : null}
      {p.layout === "board" ? (
        <FoundBoard filter={filter} stages={count.stages} exact={count.exact} onOpen={(id) => router.push(p.address({ open: id }))} canMove={manager} />
      ) : (
        <>
          <div className={cn("rounded-3xl px-3 pt-1 pb-2 @2xl/main:px-5", WHITE)}>
            <div className="flex min-h-13 flex-wrap items-center justify-between gap-2 border-b border-strong/8 py-1.5">
              {manager && open.open !== false ? (
                <Button variant="ghost" className="-ml-2 min-h-10 px-2 text-brand-300" aria-pressed={p.choosing} onClick={() => (p.setChoosing(!p.choosing), p.setChosen(new Map()))}>
                  {p.choosing ? "Done choosing" : "Choose several"}
                </Button>
              ) : <span />}
              <span className="w-40">
                <Select density="compact" aria-label="Order" value={asked.sort} onValueChange={(next) => p.go({ sort: (next ?? "newest") as Sort })} options={[{ value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }, ...(open.open === true ? [{ value: "due", label: "Due soonest" }] : []), ...(open.needId ? [{ value: "score", label: "Best match first" }] : [])]} />
              </span>
            </div>
            {found.failed ? (
              <LoadProblem title="Part of the list didn’t load." className="my-4">
                {narrowed ? "Try again, or clear what narrows it." : "Try again."}
              </LoadProblem>
            ) : null}
            {found.failed && !found.rows.length ? null : found.loading && !found.rows.length ? (
              <Loading title="The list didn’t load."><Skeleton className="my-4 h-72 rounded-2xl" /></Loading>
            ) : found.rows.length === 0 ? (
              <Nobody first={!narrowed} />
            ) : (
              <ul className="divide-y divide-strong/8">
                {found.rows.map((row) => (
                  <PersonLine
                    key={row.applicationId}
                    main={row.applicationId === first}
                    row={fromFound(row)}
                    href={p.address({ open: row.applicationId })}
                    showRole={!open.needId && p.roles.length > 1}
                    choose={choose ? { on: p.chosen.has(row.applicationId), set: (on) => p.setChosen((current) => { const next = new Map(current); if (on) next.set(row.applicationId, row.rev); else next.delete(row.applicationId); return next; }) } : null}
                  />
                ))}
              </ul>
            )}
            {found.more || (found.loading && found.rows.length) ? (
              <div className="border-t border-strong/8 pt-2 text-center">
                <Button variant="ghost" size="lg" className="text-brand-300" loading={found.loading} onClick={found.showMore} data-testid="show-more">
                  Show more
                </Button>
              </div>
            ) : null}
          </div>
          {choose ? <BulkBar chosen={p.chosen} onClear={() => p.setChosen(new Map())} /> : null}
        </>
      )}
      <Side open={p.filtering} onClose={() => p.setFiltering(false)} title="Narrow the list" lead="Each choice is added to the sentence." wide>
        <FilterForm key={open.shift ? "shift" : "none"} filter={open} onChange={(next) => p.pick(next)} roles={p.roles.map((need) => ({ id: need._id, title: need.title }))} screening={p.views?.screening === true} />
        <Button variant="primary" size="lg" className="w-full" onClick={() => p.setFiltering(false)}>
          {total === null ? "Show them" : `Show ${total}`}
        </Button>
      </Side>
      <UnresolvedDialog open={p.asking} onClose={() => p.setAsking(false)} filter={filter} onOpen={(id) => router.push(p.address({ open: id }))} now={p.now} timezone={p.timezone} />
    </Page>
  );
}

// ── The words that can be changed ────────────────────────────────────────────────────────────────

type BlankProps = { filter: ApplicantFilter; onSet: (part: Partial<ApplicantFilter>) => void };

function OpenBlank({ filter, onSet }: BlankProps) {
  const value = filter.open === true ? "open" : filter.open === false ? "closed" : "both";
  return (
    <Blank label="Open or closed" value={value === "both" ? "open or closed" : value}>
      <RadioGroup aria-label="Open or closed" value={value} onValueChange={(next) => onSet({ open: next === "both" ? undefined : next === "open" })} options={[{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }, { value: "both", label: "Open or closed" }]} />
    </Blank>
  );
}

function RoleBlank({ filter, roles, onSet }: BlankProps & { roles: readonly Role[] }) {
  return (
    <Blank label="Role" value={roles.find((need) => need._id === filter.needId)?.title ?? "any role"}>
      <Select aria-label="Role" value={filter.needId ?? ""} onValueChange={(next) => onSet({ needId: (next || undefined) as Id<"hiringNeeds"> | undefined, ...(next ? {} : { scoreMin: undefined, scoreMax: undefined }) })} options={roles.map((need) => ({ value: need._id, label: need.title }))} emptyLabel="Any role" placeholder="Any role" />
    </Blank>
  );
}

const clock = (minute: number) => `${((Math.floor(minute / 60) + 11) % 12) + 1}${minute % 60 ? `:${String(minute % 60).padStart(2, "0")}` : ""}`;
/** "Sat and Sun, 10 to 3". */
export const shiftWords = (shift: ApplicantFilter["shift"]) =>
  !shift ? "any day" : `${shift.days.map((day) => day.slice(0, 3)).join(shift.match === "all" ? " and " : " or ")}${shift.from !== undefined ? `, ${clock(shift.from)} to ${clock(shift.to!)}` : ""}`;

function ShiftBlank({ filter, onSet }: BlankProps) {
  const shift = filter.shift;
  const [days, setDays] = useState<string[]>(shift?.days ?? []);
  const [match, setMatch] = useState<"all" | "any">(shift?.match ?? "all");
  const [from, setFrom] = useState(shift?.from !== undefined ? timeOf(shift.from) : "");
  const [to, setTo] = useState(shift?.to !== undefined ? timeOf(shift.to) : "");
  const [a, b] = [minuteOf(from), minuteOf(to)];
  // Hours narrow the list only once both are in: half a shift is never guessed at.
  const next = days.length ? { days: WEEKDAYS.filter((day) => days.includes(day)), match, ...(a !== null && b !== null && a !== b ? { from: a, to: b } : {}) } : undefined;
  return (
    <Blank label="Days and hours" value={shiftWords(shift)} wide>
      <div className="grid gap-4">
        <ChoiceChips density="compact" aria-label="Days" value={days} onValueChange={(value: string[]) => setDays(value)} options={WEEKDAYS.map((day) => ({ value: day, label: day.slice(0, 3) }))} />
        {days.length > 1 ? <SegmentedControl label="Of these days" value={match} onChange={setMatch} options={[{ id: "all", label: days.length === 2 ? "Both" : "Every one" }, { id: "any", label: "Any" }]} /> : null}
        {days.length ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="From"><TextInput type="time" value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
            <Field label="To"><TextInput type="time" value={to} onChange={(event) => setTo(event.target.value)} /></Field>
          </div>
        ) : null}
        <div className="flex gap-2">
          <Button variant="primary" className="min-h-10 flex-1" onClick={() => onSet({ shift: next })}>Use these</Button>
          {shift ? <Button variant="ghost" className="min-h-10" onClick={() => onSet({ shift: undefined })}>Any day</Button> : null}
        </div>
      </div>
    </Blank>
  );
}

function JobsBlank({ filter, onSet }: BlankProps) {
  return (
    <Blank label="Jobs a week, at least" value={filter.jobsMin === undefined ? "any" : `${filter.jobsMin} or more`}>
      <NumberField aria-label="Jobs a week, at least" value={filter.jobsMin === undefined ? "" : String(filter.jobsMin)} onChange={(value) => onSet({ jobsMin: value === "" ? undefined : Number(value) })} min={0} max={100} />
    </Blank>
  );
}

// ── The board ──────────────────────────────────────────────────────────────────────────

/** The board over the same filter: the newest cards of each column, with the column's full count beside its name. */
function FoundBoard({ filter, stages, exact, onOpen, canMove }: { filter: ApplicantFilter; stages: Record<string, number>; exact: boolean; onOpen: (id: Id<"applications">) => void; canMove: boolean }) {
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
        <PipelineBoard rows={rows} openId={null} onOpen={onOpen} canMove={canMove} totals={totals} exact={exact} />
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
  const [searching, setSearching] = useState(() => params.get("find") !== null || Boolean(params.get("q")));
  const [closed, setClosed] = useState(params.get("closed") === "yes");
  const [roleFilter, setRoleFilter] = useState("");
  const [source, setSource] = useState("");
  const asked = params.get("who") ?? params.get("next");
  const [who, setWho] = useState(WHO.some((entry) => entry === asked) ? asked! : "");
  const [adding, setAdding] = useState(params.get("add") !== null && manager);
  const openId = params.get("open") as Id<"applications"> | null;
  const view: View = (VIEWS.find((entry) => entry.id === params.get("view"))?.id ?? "all") as View;
  const layout: "board" | "list" = params.get("layout") === "board" ? "board" : "list";
  const tab: DetailTab = (DETAIL_TABS.find((entry) => entry === params.get("tab") && (manager || entry !== "documents")) ?? "overview") as DetailTab;
  const importParam = manager ? params.get("import") : null;
  const address = (next: { open?: string | null; layout?: "board" | "list"; tab?: DetailTab; importing?: string | null }) => {
    const query = new URLSearchParams();
    if ((next.layout ?? layout) === "board") query.set("layout", "board");
    const open = next.open === undefined ? openId : next.open;
    if (open) query.set("open", open);
    const nextTab = next.tab ?? (next.open === undefined ? tab : "overview");
    if (open && nextTab !== "overview") query.set("tab", nextTab);
    const importing = next.importing === undefined ? importParam : next.importing;
    if (importing) query.set("import", importing);
    const text = query.toString();
    return `${APPLICANTS}${text ? `?${text}` : ""}`;
  };
  const go = (next: Parameters<typeof address>[0]) => router.replace(address(next), { scroll: false });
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
  const WHO_WORDS: Record<string, string> = { you: "you", recruiter: "Recruiter", applicant: "them" };
  return (
    <Page
      title={<span data-testid="match-count">{narrowed ? `${n(list.length)}${closed ? "" : ` of ${n(live.length)}`} ${list.length === 1 ? "fits" : "fit"}.` : live.length ? `${n(live.length)} ${live.length === 1 ? "is" : "are"} open.` : "Nobody yet."}</span>}
      actions={
        <>
          <RoundPress icon={Search} label="Search by name" onPress={() => setSearching(!searching)} />
          <RoundPress icon={layout === "board" ? LayoutList : Kanban} label={layout === "board" ? "Show as a list" : "Show as a board"} href={address({ layout: layout === "board" ? "list" : "board" })} />
          <AddMenu onAdd={() => setAdding(true)} onImport={() => go({ importing: "new" })} />
        </>
      }
      below={
        <>
          {searching ? <SearchBox value={search} onChange={setSearch} onClose={() => (setSearch(""), setSearching(false))} /> : null}
          {adding ? <AddApplicant onClose={() => setAdding(false)} /> : null}
          {importing}
        </>
      }
      sentence={
        <Sentence>
          Everyone{" "}
          <Blank label="Open or closed" value={closed ? "closed" : "open"}>
            <RadioGroup aria-label="Open or closed" value={closed ? "closed" : "open"} onValueChange={(next) => setClosed(next === "closed")} options={[{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }]} />
          </Blank>{" "}
          for{" "}
          <Blank label="Role" value={roleFilter || "any role"}>
            <Select aria-label="Role" value={roleFilter} onValueChange={(next) => setRoleFilter(next ?? "")} options={roles.map((value) => ({ value, label: value }))} emptyLabel="Any role" placeholder="Any role" />
          </Blank>{" "}
          at{" "}
          <Blank label="Where they are" value={step === null ? "any step" : STEPS[step].label.toLowerCase()}>
            <Select aria-label="Where they are" value={step === null ? "" : String(step)} onValueChange={(next) => setStep(next ? Number(next) : null)} options={STEPS.map((entry, index) => ({ value: String(index), label: entry.label }))} emptyLabel="Any step" placeholder="Any step" />
          </Blank>
          , from{" "}
          <Blank label="Where they came from" value={source ? SOURCE_WORDS[source as keyof typeof SOURCE_WORDS] : "anywhere"}>
            <Select aria-label="Source" value={source} onValueChange={(next) => setSource(next ?? "")} options={sources.map((value) => ({ value, label: SOURCE_WORDS[value] }))} emptyLabel="Anywhere" placeholder="Anywhere" />
          </Blank>
          , waiting on{" "}
          <Blank label="Who acts next" value={who ? WHO_WORDS[who] : "anyone"}>
            <Select aria-label="Who acts next" value={who} onValueChange={(next) => setWho(next ?? "")} options={[{ value: "you", label: "You" }, { value: "recruiter", label: "Recruiter" }, { value: "applicant", label: "Them" }]} emptyLabel="Anyone" placeholder="Anyone" />
          </Blank>
          .
        </Sentence>
      }
    >
      {layout === "board" ? (
        <>
          <BoardHint />
          <PipelineBoard rows={list.filter((row) => !ended(row))} openId={null} onOpen={(id) => router.push(address({ open: id }))} canMove={manager} />
        </>
      ) : (
        <div className="grid gap-3">
          <div className={cn("rounded-3xl px-3 py-2 @2xl/main:px-5", WHITE)}>
            {list.length ? (
              <ul className="divide-y divide-strong/8">
                {list.map((row) => (
                  <PersonLine key={row.applicationId} row={fromListed(row)} href={address({ open: row.applicationId })} showRole={!roleFilter && roles.length > 1} />
                ))}
              </ul>
            ) : (
              <Nobody first={rows.length === 0} />
            )}
          </div>
          <ViewLinks view="all" />
        </div>
      )}
    </Page>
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
