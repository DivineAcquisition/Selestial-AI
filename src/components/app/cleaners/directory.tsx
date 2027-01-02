"use client";

/**
 * Cleaners (docs/cleaners/03-pages.md): one answer first, how many can work, or who is free on a day. Under it the same
 * people as shelves, as a week or as a table. Opening a person keeps the search, filters and view: everything is in the
 * address. Every number says what it counts, and every attention item opens the record behind it.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";

import { AskAbout, EmptyState, StatusPill } from "@/components/app/agentic";
import { MoreActions, FiltersButton } from "@/components/app/records/list";
import { RecordBeside } from "@/components/app/records/beside";
import { LayoutToggle, ListSearch, ListToolbar, NoMatches } from "@/components/app/agentic/list-toolbar";
import { canManage, useCompany } from "@/components/app/company";
import { useStableQuery } from "@/lib/app/stable-query";
import { useDetail } from "@/components/app/detail-panel";
import { useOpenRecord } from "@/components/app/agentic/record-split";
import { Headline } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { ChevronDown, Eye, Hand, Plus, Sparkles, TriangleAlert, Upload, UserPlusIcon, Users, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { clock, dayName, zonedInstant } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { AddCleanerDialog } from "./add";
import { Avatar, ENGAGEMENT_SHORT, ReadinessLine, StatusBadge, STATUS_WORDS, type EngagementStatus } from "./bits";
import { CleanerRecord } from "./drawer";
import { InviteCleanerDialog } from "./invite";
import { CleanersNav } from "./local-nav";
import { InviteManyDialog } from "./onboarding-review";
import { FreeBar, NeedsYou, parseAvail, Shelves } from "./shelves";
import { useWeekView, WeekBoard } from "./week";
import { CLEANERS_PATH, isSection, profilePath, useDirectoryState, type DirectoryState } from "./state";
import { SetupHelpCard } from "@/components/app/tutorials/setup-help";

export type Directory = FunctionReturnType<typeof api.workforce.directory>;
export type Row = Directory["rows"][number];
export type Attention = Directory["attention"][number];

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

// ── Overview ───────────────────────────────────────────────────────────────────────────────────────

const QUICK = [
  { key: "ready", label: "Ready" },
  { key: "onboarding", label: "Onboarding" },
  { key: "attention", label: "Needs attention" },
  { key: "working", label: "Working today" },
] as const;

/** The four counts as presses. Each narrows the list, and says what it counts. */
function Quick({ overview, active, onFocus }: { overview: Directory["overview"]; active?: string; onFocus: (focus: string | undefined) => void }) {
  return (
    <div role="group" aria-label="Show only" className="flex flex-wrap gap-2">
      {QUICK.map(({ key, label }) => {
        const on = active === key;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={on}
            title={overview[key].definition}
            onClick={() => onFocus(on ? undefined : key)}
            className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 max-sm:min-h-11", on ? "border-brand-500 bg-brand-soft text-brand-300" : "border-border bg-card text-strong hover:bg-state-hover")}
          >
            {label}
            <span className="tabular-nums text-muted-foreground">{overview[key].count}</span>
            <span className="sr-only">{overview[key].definition}</span>
          </button>
        );
      })}
    </div>
  );
}

// ── Attention ──────────────────────────────────────────────────────────────────────────────────────

const SEVERITY = {
  urgent: { label: "Urgent", tone: "failed", icon: TriangleAlert },
  decide: { label: "Needs a decision", tone: "attention", icon: Hand },
  look: { label: "To look at", tone: "info", icon: Eye },
} as const;

function AttentionPanel({ items, rows, onOpen }: { items: Attention[]; rows: Row[]; onOpen: (cleanerId: string, section: string) => void }) {
  const [all, setAll] = useState(false);
  const openJob = useDetail();
  const byId = useMemo(() => new Map(rows.map((row) => [row.cleanerId as string, row])), [rows]);
  const shown = all ? items : items.slice(0, 5);
  return (
    <section aria-labelledby="attention-title" className="rounded-2xl white-box">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
        <h2 id="attention-title" className="font-heading text-base tracking-tight text-strong">
          Needs attention
          <span className="ml-2 text-sm font-normal text-muted-foreground">{plural(items.length, "item")}</span>
        </h2>
        <p className="text-xs text-muted-foreground">Each item is a fact from the record. Open it to see the evidence and act.</p>
      </header>
      <ul className="divide-y divide-border">
        {shown.map((item) => {
          const person = byId.get(item.cleanerId);
          const severity = SEVERITY[item.severity];
          return (
            <li key={item.id} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:px-5">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <Avatar name={item.cleanerName} initials={person?.initials ?? "?"} photoUrl={person?.photoUrl} size="sm" />
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                    <span className="font-semibold text-strong">{item.title}</span>
                    <span className="text-muted-foreground">· {item.cleanerName}</span>
                    <StatusPill tone={severity.tone} icon={severity.icon} label={severity.label} />
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{item.detail}</p>
                  {item.selestial ? (
                    <p className="mt-1 flex items-start gap-1.5 text-xs text-strong">
                      <Sparkles className="mt-0.5 size-3.5 shrink-0 text-brand-300" aria-hidden />
                      {item.selestial}
                    </p>
                  ) : null}
                  {item.evidence.some((row) => row.jobId) ? (
                    <p className="mt-1.5 flex flex-wrap gap-1.5">
                      {item.evidence
                        .filter((row) => row.jobId)
                        .map((row) => (
                          <button key={row.jobId} type="button" onClick={() => openJob({ kind: "job", id: row.jobId as Id<"jobs"> })} className="rounded-md border border-border bg-background px-2 py-0.5 text-2xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                            {row.label}
                          </button>
                        ))}
                    </p>
                  ) : null}
                </div>
              </div>
              <Button variant="outline" size="sm" className="self-start sm:self-center" onClick={() => onOpen(item.cleanerId, item.section)}>
                Open
              </Button>
            </li>
          );
        })}
      </ul>
      {items.length > 5 ? (
        <button type="button" onClick={() => setAll(!all)} className="flex w-full items-center justify-center gap-1.5 border-t border-border px-4 py-2.5 text-sm font-medium text-brand-300 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-brand-500">
          {all ? "Show fewer" : `Show all ${items.length}`}
          <ChevronDown className={cn("size-4 transition-transform", all && "rotate-180")} aria-hidden />
        </button>
      ) : null}
    </section>
  );
}

// ── Filtering ──────────────────────────────────────────────────────────────────────────────────────

function matches(row: Row, state: DirectoryState, attentionIds: Set<string>, available: Map<string, { available: boolean; reason: string | null }> | null): boolean {
  if (state.q) {
    const q = state.q.trim().toLowerCase();
    const hay = [row.name, row.engagementWords, row.subcontractor?.name ?? "", ...row.skills, ...row.serviceAreas, ...row.crews.map((crew) => crew.name)].join(" ").toLowerCase();
    if (!hay.includes(q)) return false;
  }
  if (state.type && row.engagement !== state.type) return false;
  if (state.status && row.status !== state.status) return false;
  if (state.ready && row.readiness.state !== state.ready) return false;
  if (state.crew && !row.crews.some((crew) => crew.crewId === state.crew)) return false;
  if (state.area && !row.serviceAreas.includes(state.area)) return false;
  if (state.skill && !row.skills.includes(state.skill)) return false;
  if (state.sub && row.subcontractor?.id !== state.sub) return false;
  if (state.stage && (state.stage === "complete" ? row.stage !== null : row.stage?.key !== state.stage)) return false;
  if (state.focus === "ready" && row.readiness.state !== "ready") return false;
  if (state.focus === "onboarding" && row.status !== "onboarding") return false;
  if (state.focus === "attention" && !attentionIds.has(row.cleanerId)) return false;
  if (state.focus === "working" && !row.workingToday) return false;
  if (available && !available.get(row.cleanerId)?.available) return false;
  return true;
}

/** A filter in the cleaners filter bar: compact, with "Any" as the way back to no filter. */
function FilterSelect({ label, value, onChange, options }: { label: string; value: string | undefined; onChange: (value: string | undefined) => void; options: { value: string; label: string }[] }) {
  const id = useId();
  return (
    <div className="grid gap-1 text-xs font-medium text-muted-foreground">
      <span id={id}>{label}</span>
      <Select aria-labelledby={id} density="compact" value={value ?? null} onValueChange={(next) => onChange(next ?? undefined)} options={options} emptyLabel="Any" placeholder="Any" searchable="auto" />
    </div>
  );
}

// ── Table ────────────────────────────────────────────────────────────────────────────────

function readinessDetail(row: Row): string | null {
  if (row.readiness.state === "blocked") return `Missing: ${row.readiness.blockers.slice(0, 2).join(", ").toLowerCase()}${row.readiness.blockers.length > 2 ? ` +${row.readiness.blockers.length - 2}` : ""}`;
  if (row.readiness.state === "onboarding") return row.readiness.nextStep ? `Next: ${row.readiness.nextStep.toLowerCase()}` : null;
  if (row.readiness.state === "not_active") return `${STATUS_WORDS[row.status as EngagementStatus]}`;
  return null;
}

function CleanerTable({ rows, timezone, onOpen, openId = null }: { rows: Row[]; timezone: string; onOpen: (row: Row) => void; openId?: string | null }) {
  return (
    <div className="overflow-x-auto rounded-2xl white-box">
      <table className="w-full min-w-[760px] text-left text-sm">
        <caption className="sr-only">Cleaners</caption>
        <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">Name</th>
            <th scope="col" className="px-3 py-2.5 font-medium">Engagement</th>
            <th scope="col" className="px-3 py-2.5 font-medium">Readiness</th>
            <th scope="col" className="px-3 py-2.5 font-medium">Areas</th>
            <th scope="col" className="px-3 py-2.5 font-medium">Skills</th>
            <th scope="col" className="px-3 py-2.5 font-medium">Crew</th>
            <th scope="col" className="px-3 py-2.5 font-medium">Next</th>
            <th scope="col" className="px-3 py-2.5 text-right font-medium">
              <span className="sr-only">Attention</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.cleanerId} aria-current={openId === row.cleanerId || undefined} className={cn("cursor-pointer transition-colors hover:bg-muted/40", openId === row.cleanerId && "bg-brand-500/5")} onClick={() => onOpen(row)}>
              <td className="px-4 py-2.5">
                <button type="button" onClick={(event) => { event.stopPropagation(); onOpen(row); }} className="flex items-center gap-2.5 rounded-md text-left focus-visible:outline-2 focus-visible:outline-brand-500">
                  <Avatar name={row.name} initials={row.initials} photoUrl={row.photoUrl} size="xs" />
                  <span>
                    <span className="block font-medium text-strong">{row.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {ENGAGEMENT_SHORT[row.engagement]}
                      {row.subcontractor ? ` · ${row.subcontractor.name}` : ""}
                    </span>
                  </span>
                </button>
              </td>
              <td className="px-3 py-2.5">
                <StatusBadge status={row.status as EngagementStatus} />
              </td>
              <td className="max-w-56 px-3 py-2.5">
                <ReadinessLine state={row.readiness.state} detail={readinessDetail(row)} className="text-xs" />
              </td>
              <td className="px-3 py-2.5 text-xs text-muted-foreground">{row.serviceAreas.slice(0, 3).join(", ") || "—"}{row.serviceAreas.length > 3 ? ` +${row.serviceAreas.length - 3}` : ""}</td>
              <td className="px-3 py-2.5 text-xs text-muted-foreground">{row.skills.slice(0, 2).join(", ") || "—"}{row.skills.length > 2 ? ` +${row.skills.length - 2}` : ""}</td>
              <td className="px-3 py-2.5 text-xs text-muted-foreground">{row.crews.map((crew) => crew.name).join(", ") || "—"}</td>
              <td className="px-3 py-2.5 text-xs whitespace-nowrap text-muted-foreground">{row.next ? `${dayName(row.next.startsAt, timezone)} ${clock(row.next.startsAt, timezone)}` : row.week}</td>
              <td className="px-3 py-2.5 text-right">
                {row.attention > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-warning/12 px-1.5 py-0.5 text-2xs font-semibold text-warning-foreground" aria-label={`${plural(row.attention, "item")} need attention`}>
                    <TriangleAlert className="size-3" aria-hidden />
                    {row.attention}
                  </span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── The screen ─────────────────────────────────────────────────────────────────────────────────────

const TYPE_OPTIONS = [
  { value: "employee", label: "Employee" },
  { value: "contractor", label: "Independent contractor" },
  { value: "subcontractor", label: "Subcontractor worker" },
];
const STATUS_OPTIONS = (["onboarding", "ready", "paused", "suspended", "ended"] as const).map((value) => ({ value, label: STATUS_WORDS[value] }));
const READY_OPTIONS = [
  { value: "ready", label: "Ready for assignments" },
  { value: "blocked", label: "Active, not ready" },
  { value: "onboarding", label: "Onboarding" },
  { value: "not_active", label: "Not taking work" },
];
const FOCUS_WORDS: Record<string, string> = { ready: "Ready for assignments", onboarding: "Onboarding in progress", attention: "Needs attention", working: "Working today" };

export function CleanersScreen() {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const router = useRouter();
  const [state, update] = useDirectoryState();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [needsOpen, setNeedsOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [invitingOne, setInvitingOne] = useState(false);
  const data = useStableQuery(api.workforce.directory, now ? { companyId, asOf: now, includeEnded: state.ended === "1" } : "skip");
  const avail = parseAvail(state.avail);
  const slot = avail ? { from: zonedInstant(avail.date, avail.from, timezone), to: zonedInstant(avail.date, avail.to, timezone) } : null;
  const free = useQuery(api.workforce.availableIn, slot?.from && slot.to && slot.to > slot.from ? { companyId, from: slot.from, to: slot.to } : "skip");
  const manager = canManage(role);

  const availability = useMemo(() => (free ? new Map(free.map((row) => [row.cleanerId as string, row])) : null), [free]);
  const attentionIds = useMemo(() => new Set((data?.attention ?? []).map((item) => item.cleanerId as string)), [data]);
  const filtering = state.avail ? availability : null;
  const rows = useMemo(() => (data ? data.rows.filter((row) => matches(row, state, attentionIds, filtering)) : []), [data, state, attentionIds, filtering]);
  const view = state.view === "table" || state.view === "week" ? state.view : "people";
  const week = useWeekView(view === "week", now);
  const shownIds = useMemo(() => new Set(rows.map((row) => row.cleanerId as string)), [rows]);
  const freeRows = useMemo(() => (availability && data ? data.rows.filter((row) => availability.get(row.cleanerId)?.available) : null), [availability, data]);
  const reviewIds = useMemo(() => new Set((data?.attention ?? []).filter((item) => item.kind === "review_waiting").map((item) => item.cleanerId as string)), [data]);
  // `?open=<person>` opens them beside the directory; `?cleaner=` is the older name, still read.
  const record = useOpenRecord({ legacy: "cleaner", panelKeys: ["section"] });
  const open = (cleanerId: string, section?: string) => {
    // Under a long list on a phone the person would be far below; there they open as their own page.
    if (window.matchMedia("(max-width: 767px)").matches) {
      router.push(profilePath(cleanerId, isSection(section) ? section : undefined));
      return;
    }
    record.open(cleanerId);
    if (section && section !== "overview") update({ section });
  };

  const chips: { key: keyof DirectoryState; label: string }[] = [];
  if (state.focus) chips.push({ key: "focus", label: FOCUS_WORDS[state.focus] ?? state.focus });
  if (state.type) chips.push({ key: "type", label: TYPE_OPTIONS.find((row) => row.value === state.type)?.label ?? state.type });
  if (state.status) chips.push({ key: "status", label: STATUS_WORDS[state.status as EngagementStatus] ?? state.status });
  if (state.ready) chips.push({ key: "ready", label: READY_OPTIONS.find((row) => row.value === state.ready)?.label ?? state.ready });
  if (state.crew) chips.push({ key: "crew", label: `Crew: ${data?.filters.crews.find((row) => row.id === state.crew)?.name ?? "crew"}` });
  if (state.area) chips.push({ key: "area", label: `Area ${state.area}` });
  if (state.skill) chips.push({ key: "skill", label: `Skill: ${state.skill}` });
  if (state.sub) chips.push({ key: "sub", label: data?.filters.subcontractors.find((row) => row.id === state.sub)?.name ?? "Subcontractor" });
  if (state.stage) chips.push({ key: "stage", label: state.stage === "complete" ? "Onboarding complete" : `At: ${data?.filters.stages.find((row) => row.key === state.stage)?.label ?? state.stage}` });
  if (avail && slot?.from) chips.push({ key: "avail", label: `Free ${dayName(slot.from, timezone)}, ${clock(slot.from, timezone)}–${slot.to ? clock(slot.to, timezone) : ""}` });
  const filterCount = ["type", "status", "ready", "crew", "area", "skill", "sub", "stage"].filter((key) => state[key as keyof DirectoryState]).length;

  return (
    <>
      <Headline
        page={CLEANERS_PATH}
        title={view === "week" ? week.title : !data ? undefined : data.overview.total === 0 ? "Nobody here yet." : data.overview.ready.count === 0 ? "Nobody can work yet." : `${data.overview.ready.count} can work.`}
        actions={
          <>
            <span className="max-sm:hidden">
              <AskAbout prompt="Who is free and ready to work this week, and who needs attention?" />
            </span>
            {manager ? (
              <>
                <MoreActions label="More for cleaners" actions={[
                    { label: "Add manually", onSelect: () => setAdding(true) },
                    { label: "Import from a file", href: `${CLEANERS_PATH}/import` },
                    data ? { label: "Send portal links to several people", onSelect: () => setInviting(true) } : null,
                  ].filter((action) => action !== null)} />
                <Button variant="primary" size="sm" onClick={() => setInvitingOne(true)}>
                  <UserPlusIcon aria-hidden />
                  <span>
                    Invite<span className="max-sm:sr-only"> cleaner</span>
                  </span>
                </Button>
              </>
            ) : null}
          </>
        }
      />
      <CleanersNav />
      {manager ? <SetupHelpCard tutorialId="setup-cleaners" placement="cleaners.directory" className="mb-5" /> : null}

      {!data ? (
        <div className="grid gap-5" aria-busy="true" aria-label="Loading the workforce">
          <Skeleton className="h-20 rounded-[1.75rem]" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-6">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-40 rounded-[1.35rem]" />
            ))}
          </div>
          <Skeleton className="h-20 rounded-[1.35rem]" />
        </div>
      ) : data.overview.total === 0 && !state.ended ? (
        <EmptyWorkforce manager={manager} onAdd={() => setInvitingOne(true)} />
      ) : (
        <div className="grid gap-5">
          {view === "week" ? null : <FreeBar key={state.avail ?? "none"} value={state.avail} now={now} free={freeRows} moreOpen={filtersOpen} onMore={() => setFiltersOpen(!filtersOpen)} onApply={(value) => update({ avail: value })} />}
          <NeedsYou items={data.attention} rows={data.rows} open={needsOpen} onToggle={() => setNeedsOpen(!needsOpen)}>
            <AttentionPanel items={data.attention} rows={data.rows} onOpen={open} />
          </NeedsYou>

          <RecordBeside back="Cleaners"
            openId={record.openId}
            label="Cleaner"
            onClose={record.close}
            record={record.openId ? <CleanerRecord cleanerId={record.openId} section={state.section} onSection={(section) => update({ section })} /> : null}
            list={
              <section aria-label="Everyone" className="grid gap-4">
                <ListToolbar
                  views={<LayoutToggle label="Show cleaners as" value={view} options={[{ id: "people", label: "People" }, { id: "week", label: "Week" }, { id: "table", label: "Table" }]} onChange={(option) => update({ view: option === "people" ? undefined : option })} />}
                  search={<ListSearch label="Search cleaners" placeholder="Search by name, skill, area, crew or subcontractor" value={state.q ?? ""} onChange={(q) => update({ q: q || undefined })} className="sm:max-w-80" />}
                  filters={
                    <>
                      <FiltersButton count={filterCount} expanded={filtersOpen} controls="cleaner-filters" onPress={() => setFiltersOpen(!filtersOpen)} />
                    </>
                  }
                />

                {filtersOpen ? (
                  <div id="cleaner-filters" className="grid gap-4 rounded-[1.35rem] border border-border bg-muted/30 p-4">
                  <Quick overview={data.overview} active={state.focus} onFocus={(focus) => update({ focus })} />
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <FilterSelect label="Worker type" value={state.type} onChange={(type) => update({ type })} options={TYPE_OPTIONS} />
                    <FilterSelect label="Engagement" value={state.status} onChange={(status) => update({ status })} options={STATUS_OPTIONS} />
                    <FilterSelect label="Readiness" value={state.ready} onChange={(ready) => update({ ready })} options={READY_OPTIONS} />
                    <FilterSelect label="Onboarding stage" value={state.stage} onChange={(stage) => update({ stage })} options={[...data.filters.stages.map((row) => ({ value: row.key, label: `At: ${row.label}` })), { value: "complete", label: "Every requirement met" }]} />
                    <FilterSelect label="Crew" value={state.crew} onChange={(crew) => update({ crew })} options={data.filters.crews.map((row) => ({ value: row.id, label: row.name }))} />
                    <FilterSelect label="Service area" value={state.area} onChange={(area) => update({ area })} options={data.filters.areas.map((value) => ({ value, label: value }))} />
                    <FilterSelect label="Skill" value={state.skill} onChange={(skill) => update({ skill })} options={data.filters.skills.map((value) => ({ value, label: value }))} />
                    <FilterSelect label="Subcontractor" value={state.sub} onChange={(sub) => update({ sub })} options={data.filters.subcontractors.map((row) => ({ value: row.id, label: row.name }))} />
                  </div>
                  </div>
                ) : null}
                {chips.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {chips.map((chip) => (
                      <button key={chip.key} type="button" onClick={() => update({ [chip.key]: undefined })} className="inline-flex items-center gap-1 rounded-full border border-brand-500/30 bg-brand-500/8 py-1 pr-1.5 pl-2.5 text-xs font-medium text-brand-300 hover:bg-brand-500/15 focus-visible:outline-2 focus-visible:outline-brand-500" aria-label={`Remove filter: ${chip.label}`}>
                        {chip.label}
                        <X className="size-3.5" aria-hidden />
                      </button>
                    ))}
                    <button type="button" onClick={() => update(Object.fromEntries(chips.map((chip) => [chip.key, undefined])))} className="px-1.5 text-xs font-medium text-muted-foreground underline-offset-4 hover:underline">
                      Clear all
                    </button>
                  </div>
                ) : null}

                {avail && free === undefined ? <Skeleton className="h-10 rounded-xl" /> : null}
                {view === "week" ? (
                  <WeekBoard view={week} only={shownIds} onOpenPerson={open} />
                ) : rows.length === 0 ? (
                  avail ? (
                    <EmptyState art="calendar" title="Nobody is free then" detail="No active cleaner has given hours for that whole window without time away or other work. Try a shorter window or another day." />
                  ) : (
                    <NoMatches who="nobody" detail="Try fewer filters, or search for part of a name." onClear={() => update({ q: undefined, focus: undefined, ...Object.fromEntries(chips.map((chip) => [chip.key, undefined])) })} />
                  )
                ) : view === "people" ? (
                  <Shelves rows={rows} reviewIds={reviewIds} now={now} openId={record.openId} narrowed={chips.length > 0 || Boolean(state.q)} onOpen={open} />
                ) : (
                  <CleanerTable rows={rows} timezone={timezone} onOpen={(row) => open(row.cleanerId)} openId={record.openId} />
                )}
                {avail && free ? <NotFree free={free} rows={data.rows} /> : null}
                {data.capped ? <p className="text-xs text-muted-foreground">Showing the first 1,000 people. Search narrows the list.</p> : null}
                <p className="text-xs text-muted-foreground">
                  {state.ended ? (
                    <button type="button" className="font-medium text-brand-300 underline-offset-4 hover:underline" onClick={() => update({ ended: undefined })}>
                      Hide former cleaners
                    </button>
                  ) : (
                    <>
                      Former cleaners are kept with their history.{" "}
                      <button type="button" className="font-medium text-brand-300 underline-offset-4 hover:underline" onClick={() => update({ ended: "1" })}>
                        Show them
                      </button>
                    </>
                  )}
                </p>
              </section>
            }
          />
        </div>
      )}

      {inviting && data ? <InviteManyDialog people={data.rows.map((row) => ({ cleanerId: row.cleanerId, name: row.name, status: row.status, hasPhone: row.hasPhone }))} onClose={() => setInviting(false)} /> : null}
      {invitingOne ? <InviteCleanerDialog onClose={() => setInvitingOne(false)} onAddManually={() => { setInvitingOne(false); setAdding(true); }} onDone={(cleanerId) => { setInvitingOne(false); open(cleanerId); }} /> : null}
      {adding ? <AddCleanerDialog onClose={() => setAdding(false)} onAdded={(cleanerId) => { setAdding(false); open(cleanerId); }} /> : null}
    </>
  );
}

function NotFree({ free, rows }: { free: NonNullable<FunctionReturnType<typeof api.workforce.availableIn>>; rows: Row[] }) {
  const [open, setOpen] = useState(false);
  const names = new Map(rows.map((row) => [row.cleanerId as string, row.name]));
  const not = free.filter((row) => !row.available && names.has(row.cleanerId));
  if (not.length === 0) return null;
  return (
    <div className="rounded-xl white-box">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        Why {plural(not.length, "other is", "others are")} not free
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open ? (
        <ul className="grid gap-1 border-t border-border px-4 py-3 text-sm">
          {not.map((row) => (
            <li key={row.cleanerId}>
              <span className="font-medium text-strong">{names.get(row.cleanerId)}</span> <span className="text-muted-foreground">{row.reason}.</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function EmptyWorkforce({ manager, onAdd }: { manager: boolean; onAdd: () => void }) {
  return (
    <EmptyState
      icon={Users}
      className="py-14"
      title="Invite your first cleaner"
      detail={manager ? "Add people one at a time, or import a list. Each person gets your onboarding checklist, and nobody is offered work until a person makes them active and every requirement for work is met." : "An Owner or Manager adds cleaners. Each person gets your onboarding checklist, and nobody is offered work until a person makes them active and every requirement for work is met."}
      action={
        manager ? (
          <>
            <Button variant="primary" onClick={onAdd}>
              <Plus aria-hidden />
              Invite cleaner
            </Button>
            <Button variant="outline" render={<Link href={`${CLEANERS_PATH}/import`} />}>
              <Upload aria-hidden />
              Import cleaners
            </Button>
          </>
        ) : null
      }
    />
  );
}
