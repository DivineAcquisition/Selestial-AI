"use client";

import { ApplicantArt } from "@/components/brand/illustrations";
import { useMutation, useQueries, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { Select } from "@/components/ui/selection";
import { focusRing, trayGroup, trayItem } from "@/components/ui/selection/tokens";
import { PageHeader, Panel } from "@/components/app/shell";
import { formatPhone } from "@/components/app/texting/context";
import { useNow } from "@/components/app/use-now";
import { AgentBust, AgentPanel, agentWash } from "@/components/app/agent-panel";
import { ArrowRight, BriefcaseBusiness, Clock, FunnelIcon, Mail, MapPin, MessageSquareText, Paperclip, Phone as PhoneIcon, Plus, X } from "@/components/icons";
import { ActionMenu } from "@/components/app/clients/menu";
import { ClientMark } from "@/components/app/clients/bits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { until, whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { COLUMNS as BOARD_COLUMNS } from "../../../../../convex/lib/recruiter/board";
import { filterFrom, filterParams, filterWords } from "../../../../../convex/lib/recruiter/match/link";
import type { ApplicantFilter, Sort } from "../../../../../convex/lib/recruiter/match/schema";
import { FindingCard } from "./findings";
import { asRow, BulkBar, FilterButton, FilterForm, FilterSummary, FoundList, ListPicker, UnresolvedDialog, useCount, useFound, type FoundRow } from "./finder";
import { GuidedCall } from "./guided-call";
import { HoldCard, HoldForm, ReopenButton } from "./hold";
import { MatchCard, RouteCard } from "./match";
import { OffersScreen } from "./offers";
import { OnboardingScreen } from "./onboarding";
import { ScreeningScreen } from "./screening";
import { CLOSURE_WORDS, CriteriaList, EvidenceTrace, JourneyTimeline, PipelineFlow, RECOMMENDATION, SOURCE_WORDS, STAGE_WORDS, STEPS, stepOf, WhoActs, type ApplicationDetail, type ApplicationRow, type TraceStep } from "./shared";
import { FileCheckNote } from "@/components/app/file-check";
import { ContactFix, FileLink, MoreActions, RoleFix } from "./applicant-actions";
import { EmailInput } from "@/components/ui/fields";
import { SendApplicationDialog } from "@/components/app/recruiter-forms/send-dialog";
import { PipelineBoard } from "./board";
import { BriefCard, BriefHistory, BriefWorkspace } from "./applicant-brief";
import { ImportPanel, OpenImports } from "./applicant-import";

const VIEWS = [
  { id: "all", label: "Everyone" },
  { id: "decisions", label: "Needs a decision" },
  { id: "offers", label: "Offers" },
  { id: "onboarding", label: "Onboarding" },
] as const;
type View = (typeof VIEWS)[number]["id"];

const WHO: { value: string; label: string }[] = [
  { value: "you", label: "Needs you" },
  { value: "recruiter", label: "Recruiter is on it" },
  { value: "applicant", label: "Waiting on applicant" },
];

function whoActs(row: ApplicationRow): "you" | "recruiter" | "applicant" {
  if (row.withPerson || row.nextAction?.by === "owner") return "you";
  if (row.waitingOnReply || row.nextAction?.by === "applicant") return "applicant";
  return "recruiter";
}

/**
 * Applicants: everyone Recruiter is working with, searchable and filtered by stage, role, source and who
 * acts next, with one opened beside the list. Decisions, offers and onboarding are views of the same people.
 */
export function ApplicantsScreen() {
  const { companyId } = useCompany();
  const state = useQuery(api.applicantSearch.state, { companyId });
  const ensure = useMutation(api.applicantSearch.ensure);
  const building = state?.offered === true && !state.ready;
  // The searchable list is prepared once per company, in the background. Until it's whole, the page shows what it always did.
  useEffect(() => {
    if (building) void ensure({ companyId }).catch(() => undefined);
  }, [building, companyId, ensure]);
  if (!state) {
    return (
      <>
        <PageHeader title="Applicants" />
        <Skeleton className="h-96 rounded-2xl" />
      </>
    );
  }
  return state.ready ? <FoundApplicants /> : <ListedApplicants />;
}

/** The list over everyone: the server finds, orders and counts, and the address is the filter. */
function FoundApplicants() {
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
    return { ...read, filter: { ...read.filter, ...(WHO.some((entry) => entry.value === who) ? { next: [who as "you"] } : {}), ...(steps ? { stages: steps } : {}) } as ApplicantFilter };
  }, [params]);
  const [search, setSearch] = useState(() => (params.get("q") ?? "").slice(0, 100));
  const [text, setText] = useState(search);
  useEffect(() => {
    const wait = setTimeout(() => setText(search), 250);
    return () => clearTimeout(wait);
  }, [search]);
  const filter = useMemo<ApplicantFilter>(() => ({ ...asked.filter, ...(text.trim() ? { text: text.trim() } : {}) }), [asked, text]);
  const [filtering, setFiltering] = useState(params.get("who") !== null || params.get("step") !== null);
  const [asking, setAsking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<ReadonlyMap<string, number>>(new Map());
  const openId = params.get("open") as Id<"applications"> | null;
  const view: View = (VIEWS.find((entry) => entry.id === params.get("view"))?.id ?? "all") as View;
  const layout: "board" | "list" = params.get("layout") === "board" ? "board" : "list";
  const tab: DetailTab = (DETAIL_TABS.find((entry) => entry === params.get("tab") && (manager || entry !== "documents")) ?? "overview") as DetailTab;
  const importParam = manager ? params.get("import") : null;
  const go = (next: { filter?: ApplicantFilter; sort?: Sort; open?: string | null; layout?: "board" | "list"; tab?: DetailTab; importing?: string | null; view?: View }) => {
    const query = filterParams(next.filter ?? asked.filter, next.sort ?? asked.sort);
    if ((next.layout ?? layout) === "board") query.set("layout", "board");
    const open = next.open === undefined ? openId : next.open;
    if (open) query.set("open", open);
    const nextTab = next.tab ?? (next.open === undefined ? tab : "overview");
    if (open && nextTab !== "overview") query.set("tab", nextTab);
    const importing = next.importing === undefined ? importParam : next.importing;
    if (importing) query.set("import", importing);
    if (next.view && next.view !== "all") query.set("view", next.view);
    const words = query.toString();
    router.replace(`/app/agents/recruiter/applicants${words ? `?${words}` : ""}`, { scroll: false });
  };
  const pick = (next: ApplicantFilter, sort: Sort = asked.sort) => {
    setChosen(new Map());
    go({ filter: next, sort: sort === "score" && !next.needId ? "newest" : sort, open: null });
  };
  const setOpen = (id: Id<"applications"> | null) => go({ open: id });
  const views = useQuery(api.applicantSearch.views, { companyId, ...(asked.filter.needId ? { needId: asked.filter.needId } : {}) });
  const needs = useQuery(api.hiringNeeds.list, { companyId });
  const found = useFound(filter, asked.sort);
  const count = useCount(filter);
  const waiting = useFound(WAITING, "due", 5);
  const everyone = useCount(EVERYONE);
  const yours = useCount(WAITING);
  const listed = useQuery(api.applications.list, importParam ? { companyId } : "skip");
  const active = filterWords(asked.filter).length;
  const roleTitle = needs?.find((need) => need._id === asked.filter.needId)?.title ?? null;

  const viewTabs = (
    <div role="tablist" aria-label="Applicant views" className={trayGroup}>
      {VIEWS.map((entry) => (
        <button key={entry.id} type="button" role="tab" aria-selected={view === entry.id} onClick={() => go({ filter: { open: true }, sort: "newest", view: entry.id, open: null, layout: "list" })} className={cn(trayItem(view === entry.id, "default"), focusRing)}>
          {entry.label}
        </button>
      ))}
    </div>
  );
  const toolbar = (extra?: ReactNode) => (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {viewTabs}
      <div className="ms-auto flex w-full flex-wrap items-center gap-2 sm:w-auto">
        <TextInput type="search" aria-label="Search applicants by name or role" placeholder="Search by name or role" value={search} onChange={(event) => setSearch(event.target.value)} className="h-9 w-full sm:w-56" />
        {extra}
      </div>
    </div>
  );
  const header = (
    <>
      <PageHeader title="Applicants" actions={<AddMenu onAdd={() => setAdding(true)} onImport={() => go({ importing: "new" })} />} />
      {adding ? <AddApplicant onClose={() => setAdding(false)} /> : null}
    </>
  );
  if (view !== "all") {
    return (
      <>
        {header}
        {toolbar()}
        {view === "decisions" ? <ScreeningScreen embedded search={search} everyone /> : view === "offers" ? <OffersScreen embedded search={search} /> : <OnboardingScreen embedded search={search} />}
      </>
    );
  }
  const detail = (id: Id<"applications">) => <ApplicantDetail applicationId={id} now={now} timezone={timezone} tab={tab} onTab={(next) => go({ tab: next })} onClose={() => setOpen(null)} />;
  const importing = importParam ? <ImportPanel importId={importParam === "new" ? null : (importParam as Id<"applicantImports">)} onImport={(id) => go({ importing: id })} onClose={() => go({ importing: null })} onOpenApplicant={(id) => go({ open: id, importing: null })} rows={listed ?? []} /> : manager ? <OpenImports onOpen={(id) => go({ importing: id })} /> : null;
  const layoutToggle = (
    <div role="radiogroup" aria-label="Show applicants as" className={trayGroup}>
      {(["list", "board"] as const).map((entry) => (
        <button key={entry} type="button" role="radio" aria-checked={layout === entry} onClick={() => go({ layout: entry })} data-testid={`layout-${entry}`} className={cn(trayItem(layout === entry, "default"), focusRing)}>
          {entry === "list" ? "List" : "Board"}
        </button>
      ))}
    </div>
  );
  const narrowing = (
    <>
      {views ? <ListPicker views={views} filter={asked.filter} sort={asked.sort} onPick={pick} /> : null}
      {filtering ? <FilterForm key={asked.filter.shift ? "shift" : "none"} filter={asked.filter} onChange={(next) => pick(next)} roles={(needs ?? []).map((need) => ({ id: need._id, title: need.title }))} screening={views?.screening === true} /> : null}
      <FilterSummary filter={asked.filter} role={roleTitle} count={count} onChange={(next) => pick(next, "newest")} onUnresolved={() => setAsking(true)} unread={asked.unread} />
      <UnresolvedDialog open={asking} onClose={() => setAsking(false)} filter={filter} onOpen={setOpen} now={now} timezone={timezone} />
    </>
  );
  const controls = toolbar(
    <>
      <FilterButton open={filtering} active={active} onClick={() => setFiltering(!filtering)} />
      {layoutToggle}
    </>,
  );
  if (layout === "board") {
    return (
      <>
        {header}
        {controls}
        {importing}
        {narrowing}
        <p className="mb-3 text-xs text-muted-foreground">Drag a card, or use &quot;Move to&quot; on it. Each move does what its button does, after you confirm. Applying, Screening and Onboarding fill up by themselves as applicants finish steps.</p>
        <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-5", openId && tab !== "documents" ? "@4xl/main:grid-cols-[minmax(0,1fr)_minmax(22rem,28rem)]" : "")}>
          <div className="min-w-0">
            <FoundBoard filter={filter} stages={count.stages} exact={count.exact} openId={openId} onOpen={setOpen} canMove={manager} />
          </div>
          {openId ? (
            <aside aria-label="Applicant" className={tab === "documents" ? "min-w-0" : "min-w-0 @4xl/main:sticky @4xl/main:top-20 @4xl/main:max-h-[calc(100dvh-6rem)] @4xl/main:overflow-y-auto"}>
              {detail(openId)}
            </aside>
          ) : null}
        </div>
      </>
    );
  }
  return (
    <>
      {header}
      {openId || importParam || active || !yours.ready || !everyone.ready || waiting.loading ? null : <Spotlight rows={waiting.rows.map(asRow)} canDecide={manager} onOpen={setOpen} onAll={() => (setFiltering(true), pick(WAITING, "due"))} totals={{ waiting: yours.matched, all: everyone.matched }} />}
      {controls}
      {importing}
      {narrowing}
      <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-5", openId && tab !== "documents" ? "@4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]" : "")}>
        <div className={openId && tab === "documents" ? "hidden" : "min-w-0"}>
          <Panel
            title={asked.filter.open === false ? "Closed" : asked.filter.open === undefined ? "Everyone" : "In the pipeline"}
            flush
            action={
              <div className="flex items-center gap-2 [&>*:first-child]:w-36 [&>button:last-child]:shrink-0">
                <Select density="compact" aria-label="Order" value={asked.sort} onValueChange={(next) => go({ sort: (next ?? "newest") as Sort })} options={[{ value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }, { value: "due", label: "Due soonest" }, ...(asked.filter.needId && views?.screening ? [{ value: "score", label: "Role match" }] : [])]} />
                <Button size="xs" variant="ghost" onClick={() => pick({ ...asked.filter, open: asked.filter.open === false }, asked.sort === "due" ? "newest" : asked.sort)}>
                  {asked.filter.open === false ? "Show open" : "Show closed"}
                </Button>
              </div>
            }
          >
            {found.failed ? <p role="alert" className="px-5 py-8 text-center text-sm text-destructive-foreground">The list couldn&apos;t be read. Clear the filter and try again.</p> : found.loading && !found.rows.length ? <Skeleton className="m-4 h-64 rounded-xl" /> : found.rows.length === 0 && !found.more ? (
              <div className="grid justify-items-center gap-2 px-5 py-10 text-center">
                {active === 0 && !text ? <ApplicantArt className="size-20" /> : null}
                <p className="text-sm text-muted-foreground">{active === 0 && !text && asked.filter.open !== false ? "No applications yet. Recruiter files them from the hiring inbox, or add one by hand." : "Nobody matches."}</p>
              </div>
            ) : (
              <>
                <FoundList rows={found.rows} openId={openId} onOpen={setOpen} now={now} timezone={timezone} chosen={chosen} onChoose={manager && asked.filter.open !== false ? (row, on) => setChosen((current) => { const next = new Map(current); if (on) next.set(row.applicationId, row.rev); else next.delete(row.applicationId); return next; }) : null} />
                {found.more || found.loading ? (
                  <div className="border-t border-border p-3 text-center">
                    <Button size="sm" variant="outline" loading={found.loading} onClick={found.showMore} data-testid="show-more">Show more</Button>
                  </div>
                ) : null}
              </>
            )}
          </Panel>
          {manager ? <BulkBar chosen={chosen} onClear={() => setChosen(new Map())} /> : null}
        </div>
        {openId ? detail(openId) : null}
      </div>
    </>
  );
}
const WAITING: ApplicantFilter = { open: true, next: ["you"] };
const EVERYONE: ApplicantFilter = { open: true };

/** The board over the same filter: the newest cards of each column, with the column's full count beside its name. */
function FoundBoard({ filter, stages, exact, openId, onOpen, canMove }: { filter: ApplicantFilter; stages: Record<string, number>; exact: boolean; openId: string | null; onOpen: (id: Id<"applications">) => void; canMove: boolean }) {
  const { companyId } = useCompany();
  const key = JSON.stringify(filter);
  const columns = BOARD_COLUMNS.filter((column) => column.id !== "closed").map((column) => ({ id: column.id, stages: (column.stages as readonly ApplicationRow["stage"][]).filter((stage) => !filter.stages || filter.stages.includes(stage)) }));
  const queries = useMemo(
    () => Object.fromEntries(columns.filter((column) => column.stages.length).map((column) => [column.id, { query: api.applicantSearch.page, args: { companyId, filter: { ...filter, open: true, stages: column.stages }, sort: "newest" as const, limit: 50 } }])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the filter by value; the columns follow from it
    [companyId, key],
  );
  const got = useQueries(queries) as Record<string, { rows: FoundRow[] } | Error | undefined>;
  const rows = Object.values(got).flatMap((page) => (page && !(page instanceof Error) ? page.rows.map(asRow) : []));
  const totals = Object.fromEntries(columns.map((column) => [column.id, column.stages.reduce((sum, stage) => sum + (stages[stage] ?? 0), 0)]));
  return <PipelineBoard rows={rows} openId={openId} onOpen={onOpen} canMove={canMove} totals={totals} exact={exact} />;
}

/** As the page was before the searchable list: the newest of each stage, filtered in the browser. */
function ListedApplicants() {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const params = useSearchParams();
  const router = useRouter();
  const rows = useQuery(api.applications.list, { companyId });
  const initialStep = params.get("step");
  const [step, setStep] = useState<number | null>(initialStep !== null && Number.isInteger(Number(initialStep)) ? Number(initialStep) : null);
  // Links from Home, Recruiter's overview and chat can open the list already searched or filtered.
  const [search, setSearch] = useState(() => (params.get("q") ?? "").slice(0, 100));
  const [showClosed, setShowClosed] = useState(false);
  // Open from the start when a link arrives already narrowed, so what is hiding people is in view.
  const [filtering, setFiltering] = useState(initialStep !== null || params.get("who") !== null);
  const [roleFilter, setRoleFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [whoFilter, setWhoFilter] = useState(() => (WHO.some((entry) => entry.value === params.get("who")) ? params.get("who")! : ""));
  const openId = params.get("open") as Id<"applications"> | null;
  const view: View = (VIEWS.find((entry) => entry.id === params.get("view"))?.id ?? "all") as View;
  const layout: "board" | "list" = params.get("layout") === "board" ? "board" : "list";
  const manager = role !== "office";
  const tab: DetailTab = (DETAIL_TABS.find((entry) => entry === params.get("tab") && (manager || entry !== "documents")) ?? "overview") as DetailTab;
  // Import applicants: "new" until the first file starts a batch, then the batch's id, so it can be come back to.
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
    return `/app/agents/recruiter/applicants${text ? `?${text}` : ""}`;
  };
  const setOpen = (id: Id<"applications"> | null) => router.replace(address({ open: id }), { scroll: false });
  const setTab = (next: DetailTab) => router.replace(address({ tab: next }), { scroll: false });
  const setImporting = (next: string | null) => router.replace(address({ importing: next }), { scroll: false });
  const setLayout = (next: "board" | "list") => router.replace(address({ layout: next }), { scroll: false });
  const setView = (next: View) => router.replace(next === "all" ? "/app/agents/recruiter/applicants" : `/app/agents/recruiter/applicants?view=${next}`, { scroll: false });
  const [adding, setAdding] = useState(false);
  const header = (
    <>
      <PageHeader title="Applicants" actions={<AddMenu onAdd={() => setAdding(true)} onImport={() => setImporting("new")} />} />
      {adding ? <AddApplicant onClose={() => setAdding(false)} /> : null}
    </>
  );

  if (!rows) {
    return (
      <>
        <PageHeader title="Applicants" />
        <Skeleton className="h-96 rounded-2xl" />
      </>
    );
  }
  const closed = (row: ApplicationRow) => Boolean(row.closure) || row.stage === "closed" || row.stage === "withdrawn";
  const live = rows.filter((row) => !closed(row));
  const counts = STEPS.map((_, index) => live.filter((row) => stepOf(row.stage) === index).length);
  const active = [step !== null, roleFilter, sourceFilter, whoFilter].filter(Boolean).length;
  const needle = search.trim().toLowerCase();
  const roles = [...new Set(rows.map((row) => row.role ?? row.roleSeen).filter((value): value is string => Boolean(value)))].sort();
  const sources = [...new Set(rows.map((row) => row.source))];
  const list = rows
    .filter((row) => (showClosed ? closed(row) : !closed(row)))
    .filter((row) => step === null || stepOf(row.stage) === step)
    .filter((row) => !roleFilter || (row.role ?? row.roleSeen) === roleFilter)
    .filter((row) => !sourceFilter || row.source === sourceFilter)
    .filter((row) => !whoFilter || whoActs(row) === whoFilter)
    .filter((row) => !needle || `${row.name ?? ""} ${row.role ?? ""} ${row.roleSeen ?? ""} ${row.contact.address ?? ""}`.toLowerCase().includes(needle))
    .sort((a, b) => b.appliedAt - a.appliedAt);

  const searchBox = <TextInput type="search" aria-label="Search applicants by name or role" placeholder="Search by name or role" value={search} onChange={(event) => setSearch(event.target.value)} className="h-9 w-full sm:w-56" />;
  const viewTabs = (
    <div role="tablist" aria-label="Applicant views" className={trayGroup}>
      {VIEWS.map((entry) => (
        <button key={entry.id} type="button" role="tab" aria-selected={view === entry.id} onClick={() => setView(entry.id)} className={cn(trayItem(view === entry.id, "default"), focusRing)}>
          {entry.label}
        </button>
      ))}
    </div>
  );
  // One toolbar: the views, then search (kept across views), then the list or board choice.
  const toolbar = (extra?: ReactNode) => (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {viewTabs}
      <div className="ms-auto flex w-full flex-wrap items-center gap-2 sm:w-auto">
        {searchBox}
        {extra}
      </div>
    </div>
  );
  if (view !== "all") {
    return (
      <>
        {header}
        {toolbar()}
        {view === "decisions" ? <ScreeningScreen embedded search={search} /> : view === "offers" ? <OffersScreen embedded search={search} /> : <OnboardingScreen embedded search={search} />}
      </>
    );
  }

  const importing = importParam ? <ImportPanel importId={importParam === "new" ? null : (importParam as Id<"applicantImports">)} onImport={(id) => setImporting(id)} onClose={() => setImporting(null)} onOpenApplicant={(id) => router.replace(address({ open: id, importing: null }), { scroll: false })} rows={rows} /> : manager ? <OpenImports onOpen={(id) => setImporting(id)} /> : null;
  const detail = (id: Id<"applications">) => <ApplicantDetail applicationId={id} now={now} timezone={timezone} tab={tab} onTab={setTab} onClose={() => setOpen(null)} />;

  const layoutToggle = (
    <div role="radiogroup" aria-label="Show applicants as" className={trayGroup}>
      {(["list", "board"] as const).map((entry) => (
        <button key={entry} type="button" role="radio" aria-checked={layout === entry} onClick={() => setLayout(entry)} data-testid={`layout-${entry}`} className={cn(trayItem(layout === entry, "default"), focusRing)}>
          {entry === "list" ? "List" : "Board"}
        </button>
      ))}
    </div>
  );

  if (layout === "board") {
    const onBoard = live
      .filter((row) => !roleFilter || (row.role ?? row.roleSeen) === roleFilter)
      .filter((row) => !sourceFilter || row.source === sourceFilter)
      .filter((row) => !needle || `${row.name ?? ""} ${row.role ?? ""} ${row.roleSeen ?? ""} ${row.contact.address ?? ""}`.toLowerCase().includes(needle));
    return (
      <>
        {header}
        {toolbar(layoutToggle)}
        {importing}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <div className="mb-4 grid grid-cols-1 items-center gap-2 sm:grid-cols-[11rem_11rem]">
            <Select density="compact" value={roleFilter} onValueChange={(next) => setRoleFilter(next ?? "")} options={roles.map((value) => ({ value, label: value }))} emptyLabel="Any role" placeholder="Any role" aria-label="Filter by role" />
            <Select density="compact" value={sourceFilter} onValueChange={(next) => setSourceFilter(next ?? "")} options={sources.map((value) => ({ value, label: SOURCE_WORDS[value] }))} emptyLabel="Any source" placeholder="Any source" aria-label="Filter by source" />
          </div>
        </div>
        <p className="mb-3 text-xs text-muted-foreground">Drag a card, or use &quot;Move to&quot; on it. Each move does what its button does, after you confirm. Applying, Screening and Onboarding fill up by themselves as applicants finish steps.</p>
        {/* On a wide screen the applicant opens beside the board, which keeps its own sideways scroll; on a
            narrower one, or on its wide Documents tab, it opens below it, as before. */}
        <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-5", openId && tab !== "documents" ? "@4xl/main:grid-cols-[minmax(0,1fr)_minmax(22rem,28rem)]" : "")}>
          <div className="min-w-0">
            <PipelineBoard rows={onBoard} openId={openId} onOpen={(id) => setOpen(id)} canMove={role !== "office"} />
          </div>
          {openId ? (
            <aside aria-label="Applicant" className={tab === "documents" ? "min-w-0" : "min-w-0 @4xl/main:sticky @4xl/main:top-20 @4xl/main:max-h-[calc(100dvh-6rem)] @4xl/main:overflow-y-auto"}>
              {detail(openId)}
            </aside>
          ) : null}
        </div>
      </>
    );
  }

  return (
    <>
      {header}
      {openId || importParam ? null : <Spotlight rows={live} canDecide={manager} onOpen={setOpen} onAll={() => (setWhoFilter("you"), setStep(null), setShowClosed(false), setFiltering(true))} />}
      {toolbar(
        <>
          <Button variant="outline" size="sm" className="h-9" aria-expanded={filtering} aria-controls="applicant-filters" onClick={() => setFiltering(!filtering)}>
            <FunnelIcon aria-hidden />
            Filters{active ? ` · ${active}` : ""}
          </Button>
          {layoutToggle}
        </>,
      )}
      {importing}
      {filtering ? (
        <div id="applicant-filters" className="mb-5 grid gap-3">
          <PipelineFlow rows={live} counts={counts} selected={step} onSelect={(index) => setStep(step === index ? null : index)} />
          <div className="flex flex-wrap items-center gap-2 [&>*]:w-44 [&>button:last-child]:w-auto">
            <Select density="compact" value={roleFilter} onValueChange={(next) => setRoleFilter(next ?? "")} options={roles.map((value) => ({ value, label: value }))} emptyLabel="Any role" placeholder="Any role" aria-label="Filter by role" />
            <Select density="compact" value={sourceFilter} onValueChange={(next) => setSourceFilter(next ?? "")} options={sources.map((value) => ({ value, label: SOURCE_WORDS[value] }))} emptyLabel="Any source" placeholder="Any source" aria-label="Filter by source" />
            <Select density="compact" value={whoFilter} onValueChange={(next) => setWhoFilter(next ?? "")} options={WHO} emptyLabel="Any next step" placeholder="Any next step" aria-label="Filter by who acts next" />
            {active ? (
              <Button variant="ghost" size="sm" onClick={() => (setStep(null), setRoleFilter(""), setSourceFilter(""), setWhoFilter(""))}>
                Clear
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-5", openId && tab !== "documents" ? "@4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]" : "")}>
        <Panel
          className={openId && tab === "documents" ? "hidden" : undefined}
          title={`${showClosed ? "Closed" : step === null ? "In the pipeline" : STEPS[step].label} · ${list.length}`}
          flush
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Button size="xs" variant="ghost" onClick={() => setShowClosed(!showClosed)}>
                {showClosed ? "Show open" : "Show closed"}
              </Button>
            </div>
          }
        >
          {list.length === 0 ? (
            <div className="grid justify-items-center gap-2 px-5 py-10 text-center">
              {rows.length === 0 ? <ApplicantArt className="size-20" /> : null}
              <p className="text-sm text-muted-foreground">{rows.length === 0 ? "No applications yet. Recruiter files them from the hiring inbox, or add one by hand." : "Nobody matches."}</p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {list.map((row) => (
                <li key={row.applicationId}>
                  <button type="button" onClick={() => setOpen(row.applicationId)} aria-current={openId === row.applicationId} className={cn("grid w-full grid-cols-[2rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1.5 px-4 py-3 text-left text-sm transition-colors duration-(--duration-fast) ease-standard hover:bg-state-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:grid-cols-[2rem_minmax(0,1fr)_auto] sm:px-5", openId === row.applicationId && "bg-brand-soft hover:bg-brand-soft")}>
                    <ClientMark name={row.detailsRemoved ? "?" : (row.name ?? "?")} type="person" size="sm" />
                    <span className="grid min-w-0 gap-0.5">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-medium break-words text-strong">{row.detailsRemoved ? "Details removed" : (row.name ?? "Name not known")}</span>
                        <span className="rounded-md bg-surface-secondary px-1.5 py-px text-2xs font-medium text-fg-secondary">{STAGE_WORDS[row.stage]}</span>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {row.role ?? (row.roleSeen ? `“${row.roleSeen}” (not matched to a role)` : "No role yet")} · {SOURCE_WORDS[row.source]} · applied {new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(row.appliedAt)}
                        {row.closure ? ` · ${CLOSURE_WORDS[row.closure.reason]}` : ""}
                      </span>
                      {row.nextAction ? (
                        <span className="text-xs text-fg-secondary">
                          <span className="text-muted-foreground">Next:</span> {row.nextAction.what}
                          {row.nextAction.dueAt ? <span className="text-muted-foreground"> · {until(row.nextAction.dueAt, now).text}</span> : null}
                        </span>
                      ) : null}
                      {closed(row) ? null : (
                        <span className="mt-1.5 block w-full max-w-md">
                          <StageBar stage={row.stage} />
                        </span>
                      )}
                      {row.contact.bounced ? <span className="text-xs font-medium text-destructive-foreground">An email to this address bounced.</span> : null}
                    </span>
                    <span className="col-start-2 justify-self-start sm:col-start-3 sm:row-start-1 sm:justify-self-end">
                      <WhoActs row={row} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        {openId ? detail(openId) : null}
      </div>
    </>
  );
}

/** How far along someone is, as the eight steps with the ones behind them filled. The stage beside it says it in a word. */
export function StageBar({ stage }: { stage: ApplicationRow["stage"] }) {
  const at = stepOf(stage);
  return (
    <span aria-hidden className="flex gap-1">
      {STEPS.map((step, index) => (
        <span key={step.id} className={cn("h-1.5 flex-1 rounded-full", index <= at ? "bg-[#2fae8d]" : "bg-border")} />
      ))}
    </span>
  );
}

const firstName = (name: string | null) => (name ?? "").trim().split(/\s+/)[0] || null;

/** Who needs the owner, soonest first. */
export function waitingOnYou(rows: ApplicationRow[]) {
  return rows.filter((row) => !row.detailsRemoved && whoActs(row) === "you").sort((a, b) => (a.nextAction?.dueAt ?? Infinity) - (b.nextAction?.dueAt ?? Infinity) || a.appliedAt - b.appliedAt);
}

/**
 * The person who needs the owner most, in Recruiter's panel: what they said about themselves, what is next, and the one
 * thing to press. With nobody waiting the panel stays and says so; before anyone has applied, it is where to start.
 */
function Spotlight({ rows, canDecide, onOpen, onAll, totals }: { rows: ApplicationRow[]; canDecide: boolean; onOpen: (id: Id<"applications">) => void; onAll: () => void; /** Everyone, when `rows` is only the first of them. */ totals?: { waiting: number; all: number } }) {
  const { companyId } = useCompany();
  const waiting = waitingOnYou(rows);
  const row = waiting[0] ?? null;
  const detail = useQuery(api.applications.get, row ? { companyId, applicationId: row.applicationId } : "skip");
  const decide = useMutation(api.applications.decide);
  const { busy, error, run } = useRun();
  if (!row) {
    const busyWith = totals?.all ?? rows.length;
    return (
      <AgentPanel agent="recruiter" title={busyWith ? "Nobody’s waiting on you." : "Nobody’s applied yet."} className="mb-5">
        {busyWith ? `I’m working with ${busyWith === 1 ? "one person" : `${busyWith.toLocaleString("en-US")} people`}. You’ll see anyone who needs your answer here first.` : "Share your application link, or send your hiring email to me, and I’ll take it from there."}
      </AgentPanel>
    );
  }
  const name = firstName(row.name) ?? "Someone";
  const ready = detail?.screening?.recommendation === "advance" && (row.stage === "screening" || row.stage === "decision_pending");
  const summary = detail?.screening?.summary;
  const facts = [
    { key: "experience", icon: BriefcaseBusiness, value: summary?.experience || detail?.facts.find((fact) => fact.field === "experience")?.value },
    { key: "availability", icon: Clock, value: summary?.availability || detail?.facts.find((fact) => fact.field === "availability")?.value },
    { key: "location", icon: MapPin, value: detail?.applicant?.location || detail?.facts.find((fact) => fact.field === "location")?.value },
  ].filter((fact) => fact.value);
  return (
    <section aria-label="Waiting on you" className="@container/spot relative isolate mb-5 overflow-hidden rounded-3xl p-3 @2xl/main:p-4" style={agentWash("recruiter")} data-agent-panel="recruiter">
      <div className="grid gap-3 @3xl/spot:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] @3xl/spot:items-stretch">
        <div className="relative min-h-36 overflow-hidden px-3 pt-3 @3xl/spot:min-h-72 @3xl/spot:px-4 @3xl/spot:pt-4">
          <p role="status" className="max-w-[min(13ch,58%)] font-heading text-2xl leading-[1.08] @sm/spot:text-[1.75rem] @3xl/spot:max-w-[13ch] font-semibold tracking-[-0.035em] text-balance @3xl/spot:text-[2.25rem]">
            {ready ? `${name} fits what you asked for.` : `${name}’s waiting on you.`}
          </p>
          {(totals?.waiting ?? waiting.length) > 1 ? (
            <button type="button" onClick={onAll} className="mt-2 inline-flex min-h-11 items-center gap-1 rounded text-sm font-semibold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-current">
              And {(totals?.waiting ?? waiting.length) - 1} more
              <ArrowRight aria-hidden className="size-4" />
            </button>
          ) : null}
          <AgentBust agent="recruiter" className="absolute -right-2 -bottom-3 -z-10 h-30 @sm/spot:h-36 @3xl/spot:right-0 @3xl/spot:-bottom-4 @3xl/spot:h-52" />
        </div>
        <div className="grid content-start gap-4 rounded-2xl bg-card p-4 text-foreground shadow-[0_24px_50px_-34px_rgb(6_53_39/.7)] @2xl/main:p-6">
          <div className="flex items-center gap-3.5">
            <ClientMark name={row.name ?? "?"} type="person" size="lg" />
            <div className="min-w-0">
              <h2 className="truncate font-heading text-2xl leading-tight font-semibold tracking-tight text-strong">{row.name ?? "Name not known"}</h2>
              <p className="truncate text-sm text-muted-foreground">
                {row.role ?? row.roleSeen ?? "No role yet"} · {STAGE_WORDS[row.stage]}
              </p>
            </div>
          </div>
          {detail === undefined ? (
            <Skeleton className="h-20 rounded-xl" />
          ) : facts.length ? (
            <ul className="grid gap-2.5">
              {facts.map((fact) => (
                <li key={fact.key} className="flex items-start gap-3 text-[0.9375rem] leading-snug text-strong">
                  <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-xl bg-[#d8f6e8] text-[#0c6b52] dark:bg-[#123a2e] dark:text-[#9fe9cd]">
                    <fact.icon className="size-4" />
                  </span>
                  <span className="line-clamp-2 min-w-0 self-center">{fact.value}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {row.nextAction ? (
            <p className="text-sm text-muted-foreground">
              <span className="font-semibold text-strong">Next:</span> {row.nextAction.what}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2.5">
            {ready && canDecide ? (
              <Button variant="primary" className="min-h-11 max-sm:w-full" loading={busy} onClick={() => void run(() => decide({ companyId, applicationId: row.applicationId, decision: "interview" }))}>
                Invite {name} to interview
              </Button>
            ) : null}
            <Button variant={ready && canDecide ? "outline" : "primary"} className="min-h-11 max-sm:w-full" onClick={() => onOpen(row.applicationId)}>
              {ready && canDecide ? "See everything" : `Open ${name}`}
            </Button>
          </div>
          <FormError message={error} />
        </div>
      </div>
    </section>
  );
}

/** Every way to add applicants, behind one button: by hand, from a file, or by sending the application link. */
function AddMenu({ onAdd, onImport }: { onAdd: () => void; onImport: () => void }) {
  const { companyId, role } = useCompany();
  const needs = useQuery(api.hiringNeeds.list, role === "office" ? "skip" : { companyId, status: "open" });
  const [sending, setSending] = useState(false);
  if (role === "office") return null;
  return (
    <>
      <ActionMenu
        label="Add applicants"
        className="h-8 gap-1.5 border border-border px-3 text-sm font-medium text-strong"
        trigger={
          <span className="inline-flex items-center gap-1.5">
            <Plus aria-hidden className="size-4" /> Add applicants
          </span>
        }
        actions={[
          { label: "Add one by hand", onSelect: onAdd },
          { label: "Import from a file", onSelect: onImport },
          { label: "Send the application link", onSelect: () => setSending(true) },
        ]}
      />
      <SendApplicationDialog open={sending} onClose={() => setSending(false)} roles={(needs ?? []).map((need) => ({ id: need._id, title: need.title }))} />
    </>
  );
}

function AddApplicant({ onClose }: { onClose: () => void }) {
  const { companyId, role } = useCompany();
  const needs = useQuery(api.hiringNeeds.list, { companyId, status: "open" });
  const add = useMutation(api.applications.addManually);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState({ needId: "", name: "", email: "", phone: "" });
  if (role === "office") return null;
  return (
    <form
      aria-label="Add an applicant"
      className="mb-4 flex flex-wrap items-end gap-2 rounded-xl border border-border bg-card p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await add({ companyId, needId: form.needId as Id<"hiringNeeds">, name: form.name, email: form.email, phone: form.phone || undefined });
          onClose();
        });
      }}
    >
      <Select value={form.needId} onValueChange={(next) => setForm({ ...form, needId: next ?? "" })} options={[...(needs?.map((need) => ({ value: need._id, label: need.title })) ?? [])]} emptyLabel="Role…" placeholder="Role…" required aria-label="Role" searchable="auto" />
      <TextInput aria-label="Name" placeholder="Name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
      <EmailInput aria-label="Email" placeholder="Email" value={form.email} onChange={(text) => setForm({ ...form, email: text })} required />
      <TextInput aria-label="Phone" placeholder="Phone (optional)" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
      <Button type="submit" size="sm" variant="primary" loading={busy}>
        Add
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onClose}>
        Cancel
      </Button>
      <FormError message={error} />
    </form>
  );
}

/** How Recruiter got from the email to here, each step with its evidence. */
function traceFor(detail: ApplicationDetail): TraceStep[] {
  const steps: TraceStep[] = [];
  const firstIn = detail.conversation.find((row) => row.direction === "in");
  steps.push({
    id: "found",
    title: firstIn ? `Found in the hiring inbox${firstIn.direction === "in" && firstIn.source ? ` (${SOURCE_WORDS[firstIn.source]})` : ""}` : detail.source === "manual" ? "Added by hand" : "Filed",
    status: "done",
    summary: firstIn && firstIn.direction === "in" ? `${MESSAGE_KIND[firstIn.classification] ?? "An email"}${firstIn.subject ? `: “${firstIn.subject}”` : ""}.` : undefined,
    detail: firstIn && firstIn.direction === "in" && firstIn.excerpt ? <p className="whitespace-pre-line text-muted-foreground">{firstIn.excerpt}</p> : undefined,
  });
  steps.push({
    id: "contact",
    title: "Way to reach them",
    status: detail.contact.status === "direct" ? "done" : detail.contact.status === "missing" || detail.contact.status === "conflict" ? "attention" : "pending",
    summary: detail.contact.words,
    detail: detail.contactEvidence.length ? (
      <ul className="grid gap-1">
        {detail.contactEvidence.map((row) => (
          <li key={`${row.address}${row.where}`}>
            <span className="font-medium text-strong">{row.address}</span> <span className="text-muted-foreground">· {EVIDENCE_WORDS[row.kind] ?? row.kind} · found in {row.where.replace(/^header: /, "the email's ").replace(/^body: /, "the email text, ").replace(/^model: /, "")}</span>
          </li>
        ))}
      </ul>
    ) : undefined,
  });
  if (detail.facts.length)
    steps.push({
      id: "facts",
      title: `${detail.facts.length} ${detail.facts.length === 1 ? "fact" : "facts"} noted`,
      status: "done",
      summary: "Each with where it came from.",
      detail: (
        <dl className="grid gap-1">
          {detail.facts.map((fact) => (
            <div key={`${fact.field}${fact.where}`} className="grid grid-cols-[8rem_1fr] gap-2">
              <dt className="text-muted-foreground">{FACT_WORDS[fact.field] ?? fact.field.replace(/_/g, " ")}</dt>
              <dd className="text-strong">
                {fact.value} <span className="text-xs text-muted-foreground">(they reported it in {fact.from === "resume" ? "a resume" : fact.from === "form" ? "the application form" : fact.from === "owner" ? "a note from you" : "the email"})</span>
              </dd>
            </div>
          ))}
        </dl>
      ),
    });
  steps.push({
    id: "form",
    title: detail.form?.submittedAt ? "Application submitted" : detail.completion.startedAt ? "Application started" : detail.completion.invitedAt ? "Invited to apply" : "Not invited yet",
    status: detail.form?.submittedAt ? "done" : detail.completion.invitedAt ? "pending" : "pending",
    summary: detail.form ? `${detail.form.answered} of ${detail.form.required} required answers${detail.remindersSent ? ` · ${detail.remindersSent} reminder${detail.remindersSent === 1 ? "" : "s"} sent` : ""}` : undefined,
    detail: detail.form?.answers.length ? (
      <dl className="grid gap-1.5">
        {detail.form.answers.map((answer) => (
          <div key={answer.key}>
            <dt className="text-xs text-muted-foreground">{answer.label}</dt>
            <dd className="text-strong">{answer.answer}</dd>
          </div>
        ))}
      </dl>
    ) : undefined,
  });
  if (detail.screening)
    steps.push({
      id: "screening",
      title: RECOMMENDATION[detail.screening.recommendation].label,
      status: detail.screening.recommendation === "advance" ? "done" : "attention",
      summary: detail.screening.summary.suggestedNextStep,
      detail: (
        <div className="grid gap-2">
          <CriteriaList results={detail.screening.results} />
          {detail.screening.missing.length ? <p className="text-xs text-warning-foreground">Missing: {detail.screening.missing.join(", ")}</p> : null}
          {detail.screening.contradictions.length ? <p className="text-xs text-warning-foreground">Contradictions: {detail.screening.contradictions.join("; ")}</p> : null}
        </div>
      ),
    });
  for (const decision of detail.decisions) steps.push({ id: `decision-${decision._id}`, title: `Decided: ${decision.decision}${decision.automatic ? " (automatic, by a published requirement)" : ""}`, status: decision.decision === "reject" ? "failed" : "done", summary: decision.reason ?? undefined });
  return steps;
}

const DETAIL_TABS = ["overview", "documents", "activity"] as const;
type DetailTab = (typeof DETAIL_TABS)[number];
const TAB_WORDS: Record<DetailTab, string> = { overview: "Overview", documents: "Documents", activity: "Activity" };

function ApplicantDetail({ applicationId, now, timezone, tab, onTab, onClose }: { applicationId: Id<"applications">; now: number; timezone: string; tab: DetailTab; onTab: (tab: DetailTab) => void; onClose: () => void }) {
  const { companyId, role } = useCompany();
  const detail = useQuery(api.applications.get, { companyId, applicationId });
  const { busy, error, run } = useRun();
  const takeOver = useMutation(api.applications.takeOver);
  const handBack = useMutation(api.applications.handBack);
  const inviteAgain = useMutation(api.applications.inviteAgain);
  const answered = useMutation(api.applications.markReplyAnswered);
  const ask = useMutation(api.applications.askApplicant);
  const close = useMutation(api.applications.close);
  const decide = useMutation(api.applications.decide);
  const [question, setQuestion] = useState("");
  const [calling, setCalling] = useState(false);
  const [holding, setHolding] = useState(false);
  const [closing, setClosing] = useState<"" | "not_selected" | "requirement_not_met" | "no_response" | "duplicate" | "other">("");
  if (detail === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  if (detail === null) return <Panel title="Applicant">This applicant is not available.</Panel>;
  const manager = role !== "office";
  const open = !detail.closure && detail.stage !== "closed" && detail.stage !== "withdrawn";
  return (
    <Panel
      title={detail.detailsRemoved ? "Details removed" : (detail.applicant?.name ?? detail.name ?? "Applicant")}
      action={
        <Button size="xs" variant="ghost" onClick={onClose} aria-label="Close">
          <X aria-hidden />
        </Button>
      }
    >
      <div className="grid gap-5">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <WhoActs row={detail} />
          <span className="text-muted-foreground">
            {detail.role ?? detail.roleSeen ?? "No role yet"} · {SOURCE_WORDS[detail.source]} · applied {whenLabel(detail.appliedAt, now, timezone)}
          </span>
        </div>
        <div role="tablist" aria-label="Applicant sections" className="flex gap-1 border-b border-border">
          {DETAIL_TABS.filter((entry) => manager || entry !== "documents").map((entry) => (
            <button key={entry} type="button" role="tab" aria-selected={tab === entry} onClick={() => onTab(entry)} className={cn("-mb-px border-b-2 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-brand-500", tab === entry ? "border-[#6838ef] font-medium text-strong" : "border-transparent text-muted-foreground hover:text-strong")}>
              {TAB_WORDS[entry]}
            </button>
          ))}
        </div>
        {tab === "documents" && manager && !detail.detailsRemoved ? <BriefWorkspace applicationId={applicationId} now={now} timezone={timezone} /> : null}
        {tab === "documents" && detail.detailsRemoved ? <p className="text-sm text-muted-foreground">This applicant&apos;s details were removed, with their files.</p> : null}
        {tab === "activity" ? (
          <>
            <section>
              <h3 className="mb-2 text-xs font-semibold text-muted-foreground">How Recruiter got here</h3>
              <EvidenceTrace steps={traceFor(detail)} />
            </section>
            <Conversation detail={detail} now={now} timezone={timezone} />
            {manager ? (
              <section>
                <h3 className="mb-2 text-xs font-semibold text-muted-foreground">Changes to the brief</h3>
                <BriefHistory applicationId={applicationId} now={now} timezone={timezone} />
              </section>
            ) : null}
          </>
        ) : null}
        {tab === "overview" ? (
          <>
        <PreparedStep applicationId={applicationId} fallback={detail.nextAction ? `${detail.nextAction.what}${detail.nextAction.dueAt ? ` · ${until(detail.nextAction.dueAt, now).text}` : ""}` : null} />
        {manager && !detail.detailsRemoved ? <ContactFix detail={detail} /> : null}
        {manager && !detail.detailsRemoved ? <RoleFix detail={detail} /> : null}
        {detail.hold ? <HoldCard applicationId={applicationId} hold={detail.hold} canChange={manager && open} now={now} timezone={timezone} /> : null}
        {detail.route ? <RouteCard applicationId={applicationId} route={detail.route} now={now} timezone={timezone} /> : null}
        {detail.match ? <MatchCard applicationId={applicationId} match={detail.match} open={open} now={now} timezone={timezone} /> : null}
        {detail.reopenedFrom ? <p className="text-sm text-muted-foreground">Looked at again. <Link className="font-medium text-strong underline underline-offset-4" href={`/app/agents/recruiter/applicants?open=${detail.reopenedFrom}`}>See the earlier application</Link>, kept as it was decided.</p> : null}
        <JourneyTimeline stage={detail.stage} times={detail.completion} />
        {manager && !detail.detailsRemoved ? <BriefCard applicationId={applicationId} onOpen={() => onTab("documents")} /> : null}

        {detail.applicant ? (
          <section className="grid gap-1 text-sm">
            <h3 className="text-xs font-semibold text-muted-foreground">Contact</h3>
            <p className="text-strong">
              {detail.applicant.email ?? "No email"} {detail.applicant.phone ? `· ${formatPhone(detail.applicant.phone)}` : ""} {detail.applicant.location ? `· ${detail.applicant.location}` : ""}
            </p>
            <p className="text-xs text-muted-foreground">{detail.applicant.mayBeTexted ? "Agreed to texts." : "Has not agreed to texts; email only."}</p>
            {detail.applicant.doNotContact ? <p className="text-xs font-medium text-destructive-foreground">Asked not to be contacted: {detail.applicant.doNotContact.reason}</p> : null}
          </section>
        ) : null}

        {detail.attachments.length ? (
          <section>
            <h3 className="mb-1 text-xs font-semibold text-muted-foreground">Files</h3>
            <ul className="grid gap-1 text-sm">
              {detail.attachments.map((file) => (
                <li key={file.attachmentId} className="flex min-w-0 items-center gap-2">
                  {manager && file.check?.usable !== false ? <FileLink attachmentId={file.attachmentId} fileName={file.fileName} /> : <><Paperclip className="size-4 text-muted-foreground" aria-hidden /> {file.fileName}</>} <span className="text-xs text-muted-foreground">· {file.kind} · not verified</span>
                  <FileCheckNote check={file.check} companyId={companyId} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {manager && open ? (
          <section className="grid gap-3 border-t border-border pt-4">
            {detail.byRules && ["screening", "decision_pending"].includes(detail.stage) && !detail.hold ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="primary" loading={busy} onClick={() => void run(() => decide({ companyId, applicationId, decision: "interview" }))}>
                  Invite to interview
                </Button>
                <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => decide({ companyId, applicationId, decision: "offer" }))}>
                  Make an offer
                </Button>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {detail.withPerson ? (
                <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => handBack({ companyId, applicationId }))}>
                  Hand back to Recruiter
                </Button>
              ) : (
                <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => takeOver({ companyId, applicationId }))}>
                  Take over
                </Button>
              )}
              {detail.byRules && detail.form?.submittedAt && ["screening", "interview", "decision_pending"].includes(detail.stage) ? (
                <>
                  <Button size="sm" variant="outline" onClick={() => setCalling(true)} data-testid="start-call">
                    <PhoneIcon aria-hidden /> Call with a guide
                  </Button>
                  {detail.hold ? null : (
                    <Button size="sm" variant="outline" aria-expanded={holding} onClick={() => setHolding(!holding)}>
                      Hold or waitlist
                    </Button>
                  )}
                </>
              ) : null}
              {detail.stage === "invited" || detail.stage === "application_started" ? (
                <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => inviteAgain({ companyId, applicationId }))}>
                  Invite again
                </Button>
              ) : null}
              {detail.waitingOnReply ? (
                <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => answered({ companyId, applicationId }))}>
                  Mark reply answered
                </Button>
              ) : null}
              {detail.screening ? (
                <Button size="sm" variant="ghost" render={<Link href="/app/agents/recruiter/applicants?view=decisions" />}>
                  Screening and decision
                </Button>
              ) : null}
            </div>
            {holding && !detail.hold ? <HoldForm applicationId={applicationId} onDone={() => setHolding(false)} /> : null}
            {calling ? <GuidedCall applicationId={applicationId} timezone={timezone} onClose={() => setCalling(false)} /> : null}
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  await ask({ companyId, applicationId, question });
                  setQuestion("");
                });
              }}
            >
              <TextInput aria-label="Ask the applicant" placeholder="Ask the applicant something" value={question} onChange={(event) => setQuestion(event.target.value)} className="min-w-0 flex-1" />
              <Button type="submit" size="sm" variant="outline" disabled={!question.trim()} loading={busy}>
                Ask
              </Button>
            </form>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={closing} onValueChange={(next) => setClosing((next ?? "") as typeof closing)} options={[{ value: "not_selected", label: "Not selected" }, { value: "requirement_not_met", label: "A requirement is not met" }, { value: "no_response", label: "No response" }, { value: "duplicate", label: "Duplicate" }, { value: "other", label: "Other" }]} emptyLabel="Close the application…" placeholder="Close the application…" aria-label="Close the application" />
              {closing ? (
                <Button size="sm" variant="destructive-outline" loading={busy} onClick={() => void run(async () => (await close({ companyId, applicationId, reason: closing }), setClosing("")))}>
                  Close it
                </Button>
              ) : null}
              <span className="text-xs text-muted-foreground">A person decides every decline.</span>
            </div>
          </section>
        ) : null}
        {manager && detail.byRules && detail.stage === "closed" && detail.closure?.reason !== "hired" && !detail.detailsRemoved && !detail.applicant?.doNotContact ? <ReopenButton applicationId={applicationId} /> : null}
        {manager && !detail.detailsRemoved ? <MoreActions detail={detail} doNotContact={Boolean(detail.applicant?.doNotContact)} /> : null}
          </>
        ) : null}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

/** Every message sent and received about this application, oldest first. */
function Conversation({ detail, now, timezone }: { detail: ApplicationDetail; now: number; timezone: string }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold text-muted-foreground">Conversation</h3>
      {detail.conversation.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing sent or received yet.</p>
      ) : (
        <ol className="grid gap-2">
          {detail.conversation.map((row, index) => (
            <li key={index} className={cn("min-w-0 max-w-[85%] rounded-2xl px-3 py-2 text-sm [overflow-wrap:anywhere]", row.direction === "out" ? "ml-auto bg-brand-500/10" : "bg-muted")}>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {row.direction === "out" ? (row.channel === "sms" ? <MessageSquareText className="size-3.5" aria-hidden /> : <Mail className="size-3.5" aria-hidden />) : <Mail className="size-3.5" aria-hidden />}
                {row.direction === "out" ? `${PURPOSE_WORDS[row.purpose] ?? "Message"} · ${STATUS_WORDS[row.status] ?? row.status}` : `${MESSAGE_KIND[row.classification] ?? "Email"}`} · {whenLabel(row.at, now, timezone)}
              </p>
              {row.subject ? <p className="font-medium text-strong">{row.subject}</p> : null}
              {row.direction === "in" && row.excerpt ? <p className="mt-0.5 line-clamp-4 whitespace-pre-line text-strong">{row.excerpt}</p> : null}
              {row.direction === "in" && row.flag ? <Badge variant="warning" size="sm">{row.flag}</Badge> : null}
              {row.direction === "out" && row.problem ? <p className="text-xs text-destructive-foreground">{row.problem}</p> : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** What an incoming email was, in the owner's words. */
const MESSAGE_KIND: Record<string, string> = {
  new_application: "Application",
  employment_inquiry: "Asked about work",
  applicant_reply: "Their reply",
  duplicate_notification: "Another notice about the same application",
  status_update: "Status update from the job board",
  possibly_hiring: "Possibly about hiring",
};
const EVIDENCE_WORDS: Record<string, string> = { direct: "their own address", relay: "job board forwarding address", notification: "a notice-only address", unknown: "not confirmed as theirs" };
const FACT_WORDS: Record<string, string> = { name: "Name", role: "Role", phone: "Phone", location: "Location", experience: "Experience", availability: "Availability", resume: "Resume", applied_at: "Applied" };
const PURPOSE_WORDS: Record<string, string> = {
  application_invitation: "Application link",
  application_follow_up: "Reminder",
  information_request: "Question to them",
  interview_invitation: "Interview times",
  interview_confirmation: "Interview confirmed",
  interview_reminder: "Interview reminder",
  hiring_offer: "Offer",
  application_decline: "Decline",
  urgent_outreach: "Staffing outreach",
  applicant_reply: "Reply",
  worker_welcome: "Welcome",
};
const STATUS_WORDS: Record<string, string> = { queued: "waiting to send", held: "waiting for sending hours", sending: "sending", sent: "sent, delivery not confirmed", delivered: "delivered", failed: "didn't go through", not_sent: "not sent", unconfirmed: "not known whether it went" };

/** The application's prepared next step, as a finding card; what was done before, below it. */
function PreparedStep({ applicationId, fallback }: { applicationId: Id<"applications">; fallback: string | null }) {
  const { companyId } = useCompany();
  const rows = useQuery(api.recruiterFindings.forApplication, { companyId, applicationId });
  if (rows === undefined) return <Skeleton className="h-24 rounded-2xl" />;
  const current = rows.find((row) => row.status === "ready" || row.status === "needs_attention" || row.status === "scheduled") ?? null;
  const earlier = rows.filter((row) => row !== current).slice(0, 5);
  return (
    <section aria-label="Next step" className="grid gap-2">
      {current ? (
        <FindingCard finding={current} />
      ) : fallback ? (
        <div className="rounded-xl border border-border bg-muted/30 px-3 py-2.5 text-sm">
          <span className="font-medium text-strong">Next:</span> <span className="text-strong">{fallback}</span>
        </div>
      ) : null}
      {earlier.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">Done before · {earlier.length}</summary>
          <ul className="mt-2 grid gap-1.5">
            {earlier.map((row) => (
              <li key={row.findingId} className="rounded-lg bg-muted/40 px-3 py-1.5">
                <span className="text-strong">{row.headline}</span> <span className="text-xs text-muted-foreground">· {row.outcome ?? row.next}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
