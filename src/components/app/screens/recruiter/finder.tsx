"use client";

/**
 * Finding applicants: the filter, ready-made and kept lists, the rows, and acting on the people chosen. The server
 * answers over everyone and says when it is still counting; the address is the filter, so a list can be linked to,
 * reloaded and come back to. Typed words are never put in the address.
 */
import { useMutation, useQueries, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo, useState } from "react";

import { ClientMark } from "@/components/app/clients/bits";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Clock, FunnelIcon, X } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields";
import { Checkbox, ChoiceChips, SegmentedControl, Select } from "@/components/ui/selection";
import { focusRing } from "@/components/ui/selection/tokens";
import { Skeleton } from "@/components/ui/skeleton";
import { until } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { WEEKDAYS } from "../../../../../convex/lib/recruiter/formDefinition";
import { matchWords, STANDING_WORDS } from "../../../../../convex/lib/recruiter/match/evaluate";
import { filterWords } from "../../../../../convex/lib/recruiter/match/link";
import type { ApplicantFilter, Pending, Sort } from "../../../../../convex/lib/recruiter/match/schema";
import type { Standing } from "../../../../../convex/lib/recruiter/match/shapes";
import { MatchBar, ROUTE_WORDS, StandingBadge } from "./match";
import { minuteOf, timeOf } from "./role-screening";
import { CLOSURE_WORDS, SOURCE_WORDS, STAGE_WORDS, WhoActs, type ApplicationRow } from "./shared";

export type FoundRow = FunctionReturnType<typeof api.applicantSearch.page>["rows"][number];

/** A found row as the board and the older pieces of this page read one. */
export const asRow = (row: FoundRow): ApplicationRow =>
  ({ ...row, applicantId: row.applicationId, roleStatus: null, contact: { status: row.contactStatus ?? "missing", words: "", address: null, bounced: row.bounced }, completion: { invitedAt: null, startedAt: null, submittedAt: row.submittedAt }, closure: row.closure ? { reason: row.closure } : null }) as unknown as ApplicationRow;

export const PENDING_WORDS: Record<Pending, string> = { missing_answer: "Missing an answer", conflict: "Two answers disagree", person_check: "A person has to check", delivery_problem: "A message didn't reach them", reply_waiting: "Waiting for your reply", follow_up_overdue: "Past due", hold_due: "Hold is due" };

/**
 * Pages of one list. Each page keeps the edges it was first shown with, so the list can change underneath without anyone
 * appearing twice or dropping out between pages.
 */
export function useFound(filter: ApplicantFilter, sort: Sort, limit = 25) {
  const { companyId } = useCompany();
  const key = JSON.stringify([filter, sort]);
  const [stops, setStops] = useState<{ key: string; at: string[] }>({ key, at: [] });
  const at = stops.key === key ? stops.at : NONE;
  const queries = useMemo(
    () => Object.fromEntries([null, ...at].map((after, index) => [String(index), { query: api.applicantSearch.page, args: { companyId, filter, sort, after, limit, ...(at[index] !== undefined ? { through: at[index] } : {}) } }])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the filter and the sort by value
    [companyId, key, at, limit],
  );
  const pages = useQueries(queries) as Record<string, FunctionReturnType<typeof api.applicantSearch.page> | Error | undefined>;
  const got = [...at, null].map((_, index) => pages[String(index)]);
  const failed = got.find((page): page is Error => page instanceof Error) ?? null;
  const loaded = got.filter((page): page is Exclude<typeof page, Error | undefined> => page !== undefined && !(page instanceof Error));
  const last = got[got.length - 1];
  const next = last && !(last instanceof Error) ? last.next : null;
  return {
    rows: loaded.flatMap((page) => page.rows),
    loading: loaded.length < got.length && !failed,
    failed,
    more: next !== null && next !== undefined,
    showMore: () => (next ? setStops({ key, at: [...at, next] }) : undefined),
  };
}
const NONE: string[] = [];

/** Counts everyone who matches, a stretch at a time, and says when it isn't finished. */
export function useCount(filter: ApplicantFilter) {
  const { companyId } = useCompany();
  const key = JSON.stringify(filter);
  const [stops, setStops] = useState<{ key: string; at: string[] }>({ key, at: [] });
  const at = stops.key === key ? stops.at : NONE;
  const queries = useMemo(
    () => Object.fromEntries([null, ...at].map((after, index) => [String(index), { query: api.applicantSearch.count, args: { companyId, filter, after } }])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the filter by value
    [companyId, key, at],
  );
  const parts = useQueries(queries) as Record<string, FunctionReturnType<typeof api.applicantSearch.count> | Error | undefined>;
  const got = [null, ...at].map((_, index) => parts[String(index)]);
  const good = got.filter((part): part is Exclude<typeof part, Error | undefined> => part !== undefined && !(part instanceof Error));
  // Each stretch starts where the one before it ended. When someone applies, those ends move: from the first that moved
  // on, the rest are asked for again, so nobody is counted twice or left out.
  let ends = at;
  let exact = false;
  for (const [index, part] of got.entries()) {
    if (part === undefined || part instanceof Error) break;
    if (part.done || part.next === null) {
      exact = index === got.length - 1;
      if (!exact) ends = at.slice(0, index);
      break;
    }
    if (at[index] !== part.next) {
      ends = [...at.slice(0, index), part.next];
      break;
    }
  }
  if (ends !== at) setStops({ key, at: ends });
  const sum = (pick: (part: (typeof good)[number]) => Record<string, number | undefined>) => {
    const out: Record<string, number> = {};
    for (const part of good) for (const [name, count] of Object.entries(pick(part))) out[name] = (out[name] ?? 0) + (count ?? 0);
    return out;
  };
  return { ready: good.length > 0, matched: good.reduce((total, part) => total + part.matched, 0), unresolved: good.reduce((total, part) => total + part.unresolved, 0), exact, stages: sum((part) => part.stages), standings: sum((part) => part.standings) };
}

const n = (value: number) => value.toLocaleString("en-US");

// ── Ready-made and kept lists ────────────────────────────────────────────────────────────────────

type Views = FunctionReturnType<typeof api.applicantSearch.views>;
/** The ready-made lists shown whatever their count; the hiring path's appear once someone is on one. */
const ALWAYS = ["all", "ready", "needs_information", "mismatch", "hold_due", "waitlist", "stale"];

export function ListPicker({ views, filter, sort, onPick }: { views: Views; filter: ApplicantFilter; sort: Sort; onPick: (filter: ApplicantFilter, sort: Sort) => void }) {
  const { companyId } = useCompany();
  const change = useMutation(api.applicantSearch.changeView);
  const save = useMutation(api.applicantSearch.saveView);
  const { busy, error, run } = useRun();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [share, setShare] = useState(false);
  const role = filter.needId;
  const now = JSON.stringify([strip(filter), sort]);
  const within = (preset: ApplicantFilter): ApplicantFilter => ({ ...preset, ...(role ? { needId: role } : {}) });
  const presets = views.presets.filter((row) => (ALWAYS.includes(row.key) ? views.screening || !["ready", "needs_information", "mismatch"].includes(row.key) : (row.count ?? 0) > 0));
  const chip = (on: boolean) => cn("inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap transition-colors", on ? "border-brand-500 bg-brand-soft font-medium text-strong" : "border-border bg-card text-fg-secondary hover:bg-state-hover", focusRing);
  const isOn = (target: ApplicantFilter, order: Sort) => JSON.stringify([strip(target), order]) === now;
  const kept = views.saved.find((row) => isOn(row.filter as ApplicantFilter, row.sort));
  const known = kept || presets.some((row) => isOn(within(row.filter), row.sort)) || (views.ready && isOn(views.ready.filter, views.ready.sort));
  return (
    <div className="mb-3 grid gap-2">
      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Lists" data-testid="list-picker">
        {presets.map((row) => (
          <button key={row.key} type="button" title={row.words} aria-pressed={isOn(within(row.filter), row.sort)} onClick={() => onPick(within(row.filter), row.sort)} className={chip(isOn(within(row.filter), row.sort))}>
            {row.name} {row.count !== null ? <span className="text-xs tabular-nums text-muted-foreground">{n(row.count)}{views.done ? "" : "+"}</span> : null}
          </button>
        ))}
        {views.ready ? (
          <button type="button" title={`Everything required is met, nothing is missing${views.ready.sort === "score" ? `, and the role match is ${views.ready.threshold} or more` : ""}. It only sorts a list.`} aria-pressed={isOn(views.ready.filter, views.ready.sort)} onClick={() => onPick(views.ready!.filter, views.ready!.sort)} className={chip(isOn(views.ready.filter, views.ready.sort))}>
            {views.ready.name}
          </button>
        ) : null}
        {views.saved.map((row) => (
          <button key={row.viewId} type="button" title={row.shared ? "Shared with your team" : "Only you see this list"} aria-pressed={isOn(row.filter as ApplicantFilter, row.sort)} onClick={() => onPick(row.filter as ApplicantFilter, row.sort)} className={chip(isOn(row.filter as ApplicantFilter, row.sort))}>
            {row.name}{row.shared ? <span className="text-xs text-muted-foreground">Team</span> : null}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {kept && (kept.mine || views.canShare) ? (
          <>
            {views.canShare ? <Button size="xs" variant="ghost" loading={busy} onClick={() => void run(() => change({ companyId, viewId: kept.viewId, shared: !kept.shared }))}>{kept.shared ? "Stop sharing this list" : "Share this list with the team"}</Button> : null}
            <Button size="xs" variant="ghost" loading={busy} onClick={() => void run(async () => { await change({ companyId, viewId: kept.viewId, remove: true }); onPick({ open: true }, "newest"); })}>Remove this list</Button>
          </>
        ) : !known && !saving ? (
          <Button size="xs" variant="outline" onClick={() => setSaving(true)}>Save this list</Button>
        ) : null}
        {saving ? (
          <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); void run(async () => { await save({ companyId, name, filter: strip(filter), sort, shared: share }); setSaving(false); setName(""); setShare(false); }); }}>
            <TextInput autoFocus aria-label="Name this list" placeholder="Name this list" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} className="h-9 w-48" />
            {views.canShare ? <label className="flex items-center gap-1.5"><Checkbox checked={share} onCheckedChange={setShare} /> Share with the team</label> : null}
            <Button type="submit" size="xs" variant="primary" disabled={!name.trim()} loading={busy}>Save</Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => setSaving(false)}>Cancel</Button>
          </form>
        ) : null}
        <FormError message={error} />
      </div>
    </div>
  );
}

const strip = (filter: ApplicantFilter): ApplicantFilter => {
  const { text, ...rest } = filter;
  void text;
  return JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1))))) as ApplicantFilter;
};

// ── The filter ───────────────────────────────────────────────────────────────────────────────────

export function FilterForm({ filter, onChange, roles, screening }: { filter: ApplicantFilter; onChange: (filter: ApplicantFilter) => void; roles: { id: string; title: string }[]; screening: boolean }) {
  const set = (part: Partial<ApplicantFilter>) => onChange(JSON.parse(JSON.stringify({ ...filter, ...part })) as ApplicantFilter);
  const shift = filter.shift;
  const [times, setTimes] = useState({ from: shift?.from !== undefined ? timeOf(shift.from) : "", to: shift?.to !== undefined ? timeOf(shift.to) : "" });
  const setShift = (days: string[], match: "all" | "any", from = times.from, to = times.to) => {
    const [a, b] = [minuteOf(from), minuteOf(to)];
    // Hours narrow the list only once both are in: half a shift is never guessed at.
    set({ shift: days.length ? { days: WEEKDAYS.filter((day) => days.includes(day)), match, ...(a !== null && b !== null && a !== b ? { from: a, to: b } : {}) } : undefined });
  };
  const number = (value: number | undefined) => (value === undefined ? "" : String(value));
  const read = (text: string) => (text === "" ? undefined : Number(text));
  return (
    <div id="applicant-filters" className="mb-4 grid gap-4 rounded-2xl border border-border bg-card p-4 text-sm" data-testid="applicant-filters">
      <fieldset className="grid gap-2">
        <legend className="mb-1 font-medium text-strong">Can work</legend>
        <ChoiceChips density="compact" aria-label="Days" value={shift?.days ?? []} onValueChange={(days: string[]) => setShift(days, shift?.match ?? "all")} options={WEEKDAYS.map((day) => ({ value: day, label: day.slice(0, 3) }))} />
        {shift ? (
          <div className="flex flex-wrap items-end gap-3">
            {shift.days.length > 1 ? <SegmentedControl label="Of these days" value={shift.match} onChange={(match) => setShift(shift.days, match)} options={[{ id: "all", label: shift.days.length === 2 ? "Both" : "Every one" }, { id: "any", label: "Any" }]} /> : null}
            <Field label="From"><TextInput type="time" value={times.from} onChange={(event) => { setTimes({ ...times, from: event.target.value }); setShift(shift.days, shift.match, event.target.value, times.to); }} className="w-32" /></Field>
            <Field label="To"><TextInput type="time" value={times.to} onChange={(event) => { setTimes({ ...times, to: event.target.value }); setShift(shift.days, shift.match, times.from, event.target.value); }} className="w-32" /></Field>
          </div>
        ) : null}
      </fieldset>
      <div className="grid gap-3 @xl/main:grid-cols-3">
        <Field label="Role"><Select value={filter.needId ?? ""} onValueChange={(next) => set({ needId: (next || undefined) as Id<"hiringNeeds"> | undefined, ...(next ? {} : { scoreMin: undefined, scoreMax: undefined }) })} options={roles.map((row) => ({ value: row.id, label: row.title }))} emptyLabel="Any role" placeholder="Any role" /></Field>
        <Field label="Jobs a week, at least"><NumberField value={number(filter.jobsMin)} onChange={(text) => set({ jobsMin: read(text) })} min={0} max={100} /></Field>
        <Field label="Years of experience, at least"><NumberField value={number(filter.experienceMin)} onChange={(text) => set({ experienceMin: read(text) })} min={0} max={60} /></Field>
        {screening ? (
          <>
            <Field label="Role match, at least" hint={filter.needId ? undefined : "Choose a role first. Results are only compared within one role."}><NumberField value={number(filter.scoreMin)} disabled={!filter.needId} onChange={(text) => set({ scoreMin: read(text) })} min={0} max={100} /></Field>
            <Field label="Result"><Select value={filter.standings?.length === 1 ? filter.standings[0] : ""} onValueChange={(next) => set({ standings: next ? [next as Standing] : undefined })} options={(Object.keys(STANDING_WORDS) as Standing[]).map((value) => ({ value, label: STANDING_WORDS[value] }))} emptyLabel="Any result" placeholder={filter.standings && filter.standings.length > 1 ? "Several" : "Any result"} /></Field>
          </>
        ) : null}
        <Field label="Needs"><Select value={filter.pending?.values.length === 1 ? filter.pending.values[0] : ""} onValueChange={(next) => set({ pending: next ? { values: [next as Pending], match: "any" } : undefined })} options={(Object.keys(PENDING_WORDS) as Pending[]).map((value) => ({ value, label: PENDING_WORDS[value] }))} emptyLabel="Anything" placeholder="Anything" /></Field>
        <Field label="Next step"><Select value={filter.next?.length === 1 ? filter.next[0] : ""} onValueChange={(next) => set({ next: next ? [next as "you"] : undefined })} options={[{ value: "you", label: "Needs you" }, { value: "recruiter", label: "Recruiter is on it" }, { value: "applicant", label: "Waiting on applicant" }]} emptyLabel="Any next step" placeholder="Any next step" /></Field>
        <Field label="Source"><Select value={filter.sources?.length === 1 ? filter.sources[0] : ""} onValueChange={(next) => set({ sources: next ? [next as "indeed"] : undefined })} options={Object.entries(SOURCE_WORDS).map(([value, label]) => ({ value, label }))} emptyLabel="Any source" placeholder="Any source" /></Field>
      </div>
    </div>
  );
}

/** What the list is narrowed to, one removable piece at a time, and how many match. */
export function FilterSummary({ filter, role, count, onChange, onUnresolved, unread }: { filter: ApplicantFilter; role: string | null; count: ReturnType<typeof useCount>; onChange: (filter: ApplicantFilter) => void; onUnresolved: () => void; unread: string[] }) {
  const parts = filterWords(filter, { role, stage: (value) => STAGE_WORDS[value as keyof typeof STAGE_WORDS], standing: (value) => STANDING_WORDS[value as Standing] });
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm" aria-live="polite">
      <span className="font-medium text-strong tabular-nums" data-testid="match-count">{count.ready ? `${n(count.matched)}${count.exact ? "" : " so far"} ${count.matched === 1 && count.exact ? "applicant" : "applicants"}` : "Counting…"}</span>
      {count.unresolved ? (
        <button type="button" onClick={onUnresolved} className="font-medium text-warning-foreground underline underline-offset-4" data-testid="unresolved-count">
          {n(count.unresolved)} more can&apos;t be told: an answer is missing
        </button>
      ) : null}
      {parts.length ? <span className="text-muted-foreground">{parts.join(" · ")}</span> : null}
      {parts.length ? <Button size="xs" variant="ghost" onClick={() => onChange({ open: true })}>Clear</Button> : null}
      {unread.length ? <span role="alert" className="text-warning-foreground">Part of this link couldn&apos;t be read ({unread.join(", ")}), so that part isn&apos;t applied.</span> : null}
    </div>
  );
}

// ── Rows ─────────────────────────────────────────────────────────────────────────────────────────

export function FoundList({ rows, openId, onOpen, now, timezone, chosen, onChoose }: { rows: FoundRow[]; openId: string | null; onOpen: (id: Id<"applications">) => void; now: number; timezone: string; chosen: ReadonlyMap<string, number>; onChoose: ((row: FoundRow, on: boolean) => void) | null }) {
  return (
    <ul className="divide-y divide-border">
      {rows.map((row) => (
        <li key={row.applicationId} className={cn("flex items-start", openId === row.applicationId && "bg-brand-soft")} data-testid="found-row">
          {onChoose ? (
            <span className="grid min-h-11 place-items-center py-3 ps-3 sm:ps-4">
              <Checkbox aria-label={`Choose ${row.name ?? "this applicant"}`} checked={chosen.has(row.applicationId)} onCheckedChange={(on) => onChoose(row, on)} />
            </span>
          ) : null}
          <button type="button" onClick={() => onOpen(row.applicationId)} aria-current={openId === row.applicationId} className="grid min-w-0 flex-1 grid-cols-[2rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1.5 px-3 py-3 text-left text-sm transition-colors duration-(--duration-fast) ease-standard hover:bg-state-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:grid-cols-[2rem_minmax(0,1fr)_auto] sm:px-4">
            <ClientMark name={row.detailsRemoved ? "?" : (row.name ?? "?")} type="person" size="sm" />
            <span className="grid min-w-0 gap-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium break-words text-strong">{row.detailsRemoved ? "Details removed" : (row.name ?? "Name not known")}</span>
                <span className="rounded-md bg-surface-secondary px-1.5 py-px text-2xs font-medium text-fg-secondary">{STAGE_WORDS[row.stage]}</span>
                {/* What a result asks for is over once the application is. */}
                {row.standing !== "not_scored" && row.stage !== "closed" && row.stage !== "withdrawn" ? <StandingBadge standing={row.standing} /> : null}
                {row.stale && row.stage !== "closed" && row.stage !== "withdrawn" ? <Badge variant="warning" size="sm">Result out of date</Badge> : null}
              </span>
              <span className="text-xs text-muted-foreground">
                {row.role ?? (row.roleSeen ? `“${row.roleSeen}” (not matched to a role)` : "No role yet")} · {SOURCE_WORDS[row.source]} · applied {new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(row.appliedAt)}
                {row.closure ? ` · ${CLOSURE_WORDS[row.closure]}` : ""}
              </span>
              {row.match ? (
                <span className="flex max-w-xs items-center gap-2 text-xs">
                  <MatchBar low={row.match.low} high={row.match.high} className="w-24 shrink-0" />
                  <span className="whitespace-nowrap tabular-nums text-fg-secondary">{matchWords(row.match)} <span className="sr-only">role match</span></span>
                </span>
              ) : null}
              {row.route && !["manual", "ended"].includes(row.route) ? <span className="text-xs text-fg-secondary">Hiring path: {ROUTE_WORDS[row.route]}</span> : null}
              {row.hold ? (
                <span className="flex items-center gap-1 text-xs text-fg-secondary"><Clock aria-hidden className="size-3.5" />{row.hold.kind === "waitlist" ? "On the waitlist" : "On hold"} · {until(row.hold.dueAt, now).text}{row.hold.missing ? ` · waiting for ${row.hold.missing}` : ""}{row.hold.assignee ? ` · ${row.hold.assignee}` : ""}</span>
              ) : row.nextAction ? (
                <span className="text-xs text-fg-secondary"><span className="text-muted-foreground">Next:</span> {row.nextAction.what}{row.nextAction.dueAt ? <span className="text-muted-foreground"> · {until(row.nextAction.dueAt, now).text}</span> : null}</span>
              ) : null}
              {row.bounced ? <span className="text-xs font-medium text-destructive-foreground">An email to this address bounced.</span> : null}
            </span>
            <span className="col-start-2 justify-self-start sm:col-start-3 sm:row-start-1 sm:justify-self-end"><WhoActs row={asRow(row)} /></span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Everyone the filter can't rule in or out, to ask rather than forget. */
export function UnresolvedDialog({ open, onClose, filter, onOpen, now, timezone }: { open: boolean; onClose: () => void; filter: ApplicantFilter; onOpen: (id: Id<"applications">) => void; now: number; timezone: string }) {
  const { companyId } = useCompany();
  const found = useQuery(api.applicantSearch.unresolved, open ? { companyId, filter } : "skip");
  return (
    <Modal open={open} onClose={onClose} title="An answer is missing" description="These people match everything known about them. Part of what you asked for was never answered, so they are neither in the list nor out of it.">
      {!found ? <Skeleton className="h-40 rounded-xl" /> : <div className="-mx-2"><FoundList rows={found.rows} openId={null} onOpen={(id) => (onClose(), onOpen(id))} now={now} timezone={timezone} chosen={EMPTY} onChoose={null} />{found.total > found.rows.length || !found.done ? <p className="px-3 pt-2 text-xs text-muted-foreground">The first {found.rows.length} are shown. Use “Needs: Missing an answer” to work through everyone.</p> : null}</div>}
    </Modal>
  );
}
const EMPTY: ReadonlyMap<string, number> = new Map();

// ── Acting on the people chosen ──────────────────────────────────────────────────────────────────

const ACTIONS = { ask: "Ask for what's missing", hold: "Put on hold", waitlist: "Add to the waitlist", release: "Take off hold" } as const;
type Action = keyof typeof ACTIONS;

export function BulkBar({ chosen, onClear }: { chosen: ReadonlyMap<string, number>; onClear: () => void }) {
  const [action, setAction] = useState<Action | null>(null);
  // The people as they were when the review opened: what is done is done to exactly them.
  const [reviewed, setReviewed] = useState<{ applicationId: Id<"applications">; rev: number }[]>([]);
  const [told, setTold] = useState<string | null>(null);
  if (!chosen.size && !told) return null;
  return (
    <div className="sticky bottom-3 z-20 mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-3 text-sm shadow-lg" role="region" aria-label="Chosen applicants" data-testid="bulk-bar">
      {told ? <p role="status" className="min-w-0 flex-1 text-strong">{told}</p> : <span className="font-medium text-strong tabular-nums">{chosen.size} chosen</span>}
      {chosen.size ? (Object.keys(ACTIONS) as Action[]).map((key) => <Button key={key} size="sm" variant="outline" onClick={() => { setReviewed([...chosen].slice(0, 50).map(([applicationId, rev]) => ({ applicationId: applicationId as Id<"applications">, rev }))); setTold(null); setAction(key); }}>{ACTIONS[key]}</Button>) : null}
      <Button size="sm" variant="ghost" onClick={() => (onClear(), setTold(null))} aria-label="Clear the choice"><X aria-hidden /></Button>
      {chosen.size > 50 ? <span className="w-full text-xs text-muted-foreground">The first 50 at a time.</span> : null}
      {action ? <BulkDialog action={action} picked={reviewed} onClose={() => setAction(null)} onDone={(words) => { setAction(null); setTold(words); onClear(); }} /> : null}
    </div>
  );
}

function BulkDialog({ action, picked, onClose, onDone }: { action: Action; picked: { applicationId: Id<"applications">; rev: number }[]; onClose: () => void; onDone: (words: string) => void }) {
  const { companyId } = useCompany();
  const shown = useQuery(api.applicantSearch.bulkPreview, { companyId, action, picked });
  const go = useMutation(api.applicantSearch.bulkRun);
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState("");
  const [due, setDue] = useState("");
  const [again, setAgain] = useState(false);
  const holds = action === "hold" || action === "waitlist";
  return (
    <Modal open onClose={onClose} title={ACTIONS[action]} description="Look at who this is for. Anyone who changed since is left out, and nobody can be turned down here.">
      {!shown ? <Skeleton className="h-40 rounded-xl" /> : (
        <div className="grid gap-4 text-sm">
          <div>
            <p className="font-medium text-strong">{shown.included.length} {shown.included.length === 1 ? "person" : "people"}</p>
            <p className="text-muted-foreground">{shown.included.map((row) => row.name ?? "Name not known").join(", ") || "Nobody"}</p>
            {action === "ask" ? [...new Set(shown.included.map((row) => row.question).filter(Boolean))].slice(0, 3).map((question) => <blockquote key={question} className="mt-2 border-l-2 border-brand-500/40 pl-2 whitespace-pre-line text-strong">{question}</blockquote>) : null}
          </div>
          {shown.excluded.length ? (
            <div>
              <p className="font-medium text-strong">Left out · {shown.excluded.length}</p>
              <ul className="grid gap-0.5 text-muted-foreground">{shown.excluded.map((row) => <li key={row.applicationId}>{row.name ?? "Name not known"}: {row.why}</li>)}</ul>
            </div>
          ) : null}
          {holds ? (
            <div className="grid gap-3">
              <Field label="Reason" required><TextInput value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Look again on" hint="Empty: in 7 days."><TextInput type="date" value={due} onChange={(event) => setDue(event.target.value)} /></Field>
                {action === "hold" ? <Field label="What's missing"><TextInput value={missing} onChange={(event) => setMissing(event.target.value)} maxLength={300} /></Field> : null}
              </div>
              {action === "waitlist" ? <label className="flex items-center gap-2"><Checkbox checked={again} onCheckedChange={setAgain} /> They said we may get back in touch</label> : null}
            </div>
          ) : null}
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button size="sm" variant="primary" loading={busy} disabled={!shown.included.length || (holds && !reason.trim())} data-testid="bulk-confirm" onClick={() => void run(async () => {
              const done = await go({ companyId, action, picked, ...(holds ? { reason, ...(missing ? { missing } : {}), ...(due ? { dueAt: new Date(`${due}T12:00`).getTime() } : {}), mayReconnect: again } : {}) });
              onDone(`${ACTIONS[action]}: done for ${done.done}.${done.skipped.length ? ` ${done.skipped.length} left out.` : ""}`);
            })}>{action === "ask" ? `Email ${shown.included.length}` : ACTIONS[action]}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export const FilterButton = ({ open, active, onClick }: { open: boolean; active: number; onClick: () => void }) => (
  <Button variant="outline" size="sm" className="h-9" aria-expanded={open} aria-controls="applicant-filters" onClick={onClick}>
    <FunnelIcon aria-hidden />
    Filters{active ? ` · ${active}` : ""}
  </Button>
);
