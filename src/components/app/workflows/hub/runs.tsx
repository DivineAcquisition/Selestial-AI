"use client";

/**
 * Run history: each record that went into a workflow, how it came out, and, opened, the very path it took through the
 * version it was on, with when each thing happened and what shows it.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";

import { EmptyState, ListSearch, NoMatches } from "@/components/app/agentic";
import { RecordBeside } from "@/components/app/records/beside";
import { useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { Outline } from "@/components/app/workflows/studio/outline";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { dayBounds, type HubRow, type Overview } from "@/lib/app/studio/hub";
import { pathOf } from "@/lib/app/studio/playback";
import { workflowHref } from "@/lib/app/workflows";

import { api } from "../../../../../convex/_generated/api";
import { localParts } from "../../../../../convex/lib/availability";
import { addLocalDays, startOfLocalDay } from "../../../../../convex/lib/time";
import { RunningRow } from "./running-row";

export type RunFilters = { workflow: string; revision: string; agent: string; status: string; q: string; from: string; until: string };
const STATUSES = ["active", "needs_person", "held", "completed", "stopped", "skipped"] as const;
type Status = (typeof STATUSES)[number];
const STATUS: Record<Status, { label: string; tone: "success" | "warning" | "outline" | "info" }> = {
  active: { label: "Going on", tone: "info" },
  needs_person: { label: "Needs a person", tone: "warning" },
  held: { label: "On hold", tone: "warning" },
  completed: { label: "Finished", tone: "success" },
  stopped: { label: "Stopped", tone: "outline" },
  skipped: { label: "Not started", tone: "outline" },
};
const stamp = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));
/** Midnight of a calendar day where the company is. */
export function startOfDate(date: string, timezone: string): number | null {
  const noon = Date.parse(`${date}T12:00:00Z`);
  if (Number.isNaN(noon)) return null;
  let start = startOfLocalDay(noon, timezone);
  for (let i = 0; i < 2 && localParts(start, timezone).day !== date; i += 1) start = addLocalDays(start, localParts(start, timezone).day < date ? 1 : -1, timezone);
  return localParts(start, timezone).day === date ? start : null;
}

export function RunHistory({ rows, overview, filters, setFilters, openId, onOpen }: { rows: readonly HubRow[]; overview: Overview | undefined; filters: RunFilters; setFilters: (patch: Partial<RunFilters>) => void; openId: string | null; onOpen: (id: string | null) => void }) {
  const { timezone } = useCompany();
  const mine = rows.filter((row) => row.id);
  const [pages, setPages] = useState<{ key: string; before: (number | null)[] }>({ key: "", before: [null] });
  const key = JSON.stringify(filters);
  const before = pages.key === key ? pages.before : [null];
  const args = useMemo(() => {
    const from = dayBounds(filters.from, (date) => startOfDate(date, timezone))?.from;
    const until = dayBounds(filters.until, (date) => startOfDate(date, timezone))?.until;
    const revision = Number(filters.revision);
    return {
      ...(filters.workflow ? { workflowId: filters.workflow } : {}),
      ...(filters.workflow && Number.isInteger(revision) && revision > 0 ? { revision } : {}),
      ...(filters.agent ? { agent: filters.agent } : {}),
      ...((STATUSES as readonly string[]).includes(filters.status) ? { status: filters.status as Status } : {}),
      ...(filters.q.trim() ? { record: filters.q.trim() } : {}),
      ...(from !== undefined ? { from } : {}),
      ...(until !== undefined ? { until } : {}),
    };
  }, [filters, timezone]);
  const filtered = Object.keys(args).length > 0;
  const clear = () => setFilters({ workflow: "", revision: "", agent: "", status: "", q: "", from: "", until: "" });
  const running = overview?.workflows.filter((row) => row.running.length) ?? [];
  const agents = [...new Map(mine.flatMap((row) => row.agents.map((agent) => [agent.key, agent.name] as const)))];

  const list = (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <ListSearch label="Search by record" placeholder="Search by person, client or record" value={filters.q} onChange={(q) => setFilters({ q })} className="sm:max-w-none sm:min-w-60" />
        <div className="flex w-full min-w-0 gap-2 sm:w-auto sm:flex-[1_1_24rem] [&>*]:min-w-0 [&>*]:flex-1">
          <Select aria-label="Workflow" density="compact" searchable="auto" value={filters.workflow || null} emptyLabel="Any workflow" placeholder="Any workflow" options={mine.map((row) => ({ value: row.id as string, label: row.name }))} onValueChange={(workflow) => setFilters({ workflow: workflow ?? "", revision: "" })} />
          <Select aria-label="Agent" density="compact" value={filters.agent || null} emptyLabel="Any agent" placeholder="Any agent" options={agents.map(([value, label]) => ({ value, label }))} onValueChange={(agent) => setFilters({ agent: agent ?? "" })} />
          <Select aria-label="How it came out" density="compact" value={filters.status || null} emptyLabel="Any outcome" placeholder="Any outcome" options={STATUSES.map((value) => ({ value, label: STATUS[value].label }))} onValueChange={(status) => setFilters({ status: status ?? "" })} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <label className="flex items-center gap-1.5">
          Started from <TextInput type="date" value={filters.from} max={filters.until || undefined} onChange={(event) => setFilters({ from: event.target.value })} className="h-8 w-36 sm:text-xs" />
        </label>
        <label className="flex items-center gap-1.5">
          to <TextInput type="date" value={filters.until} min={filters.from || undefined} onChange={(event) => setFilters({ until: event.target.value })} className="h-8 w-36 sm:text-xs" />
        </label>
        {filters.workflow && filters.revision ? <span className="rounded-full bg-muted px-2 py-0.5 text-strong">Version {filters.revision}</span> : null}
        {filtered ? (
          <Button size="xs" variant="ghost" onClick={clear}>
            Clear
          </Button>
        ) : null}
      </div>
      <ul className="grid gap-2" aria-label="Runs">
        {before.map((at, index) => (
          <RunsPage key={at ?? "first"} args={at === null ? args : { ...args, before: at }} first={index === 0} last={index === before.length - 1} filtered={filtered} onClear={clear} openId={openId} onOpen={onOpen} onMore={(next) => setPages({ key, before: [...before, next] })} timezone={timezone} />
        ))}
      </ul>
      {running.length ? (
        <section id="built-in" aria-label="Inside the built-in workflows now" className="mt-4 grid scroll-mt-20 gap-3">
          <h2 className="text-sm font-semibold text-strong">Inside the built-in workflows now</h2>
          {running.map((row) => (
            <div key={row.name} className="grid gap-2">
              <p className="text-xs text-muted-foreground">
                <Link href={row.href} className="font-medium text-strong underline-offset-2 hover:underline">
                  {row.title}
                </Link>{" "}
                · {row.inFlight.words}
              </p>
              <ul aria-label={`Running under “${row.title}”`} className="grid gap-2">
                {row.running.map((one) => (
                  <RunningRow key={one.id} row={one} timezone={timezone} />
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
  return <RecordBeside back="Run history" openId={openId} label="Run" wide list={list} record={openId ? <RunDetail key={openId} runId={openId} timezone={timezone} /> : null} onClose={() => onOpen(null)} />;
}

type Args = { workflowId?: string; revision?: number; agent?: string; status?: Status; record?: string; from?: number; until?: number; before?: number };
function RunsPage({ args, first, last, filtered, onClear, openId, onOpen, onMore, timezone }: { args: Args; first: boolean; last: boolean; filtered: boolean; onClear: () => void; openId: string | null; onOpen: (id: string) => void; onMore: (before: number) => void; timezone: string }) {
  const { companyId } = useCompany();
  const page = useQuery(api.workflowStudio.runs, { companyId, ...args });
  if (page === undefined)
    return (
      <li aria-busy="true" aria-label="Loading runs">
        <Skeleton className="h-32 rounded-xl" />
      </li>
    );
  if (first && !page.rows.length && page.next === null)
    return <li>{filtered ? <NoMatches onClear={onClear} detail="No run fits these filters." /> : <EmptyState title="Nothing has run yet" detail="Once a workflow is live, every record that goes through it is listed here with what happened. Test runs are never counted." />}</li>;
  return (
    <>
      {page.rows.map((row) => (
        <li key={row.id}>
          <button type="button" aria-current={openId === row.id ? "true" : undefined} onClick={() => onOpen(row.id)} className={`grid w-full cursor-pointer gap-1 rounded-xl white-box px-4 py-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-brand-500 ${openId === row.id ? "border-brand-500" : "hover:border-brand-soft"}`}>
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium break-words text-strong">{row.record.label}</span>
              <Badge variant={STATUS[row.status].tone}>{STATUS[row.status].label}</Badge>
            </span>
            <span className="break-words text-strong">{row.words}</span>
            <span className="text-xs text-muted-foreground">
              {row.workflow} · version {row.revision} · {row.agent.name} · {row.endedAt ? stamp(row.endedAt, timezone) : `started ${stamp(row.startedAt, timezone)}`}
            </span>
          </button>
        </li>
      ))}
      {last && page.next !== null ? (
        <li>
          <Button size="sm" variant="outline" onClick={() => onMore(page.next!)}>
            {page.rows.length ? "Show older" : "Keep looking further back"}
          </Button>
        </li>
      ) : null}
    </>
  );
}

function RunDetail({ runId, timezone }: { runId: string; timezone: string }) {
  const { companyId } = useCompany();
  const run = useQuery(api.workflowStudio.run, { companyId, runId });
  const decide = useMutation(api.workflowStudio.decide);
  const resume = useMutation(api.workflowStudio.resumeOne);
  const { ask, element } = useConfirm();
  const acting = useRun();
  const [said, setSaid] = useState<string | null>(null);
  /** The step chosen in its path: what happened at it is marked and brought into view. */
  const [picked, setPicked] = useState<string | null>(null);
  const happened = useRef<HTMLOListElement>(null);
  if (run === undefined) return <Skeleton className="m-4 h-64 rounded-xl" />;
  const act = (choice: "retry" | "skip" | "hold") => void acting.run(async () => setSaid((await decide({ companyId, runId, choice })).words));
  const end = () =>
    void ask({
      title: `End it for ${run.record.label}?`,
      body: "Nothing more happens for this one, and it won't start again by itself. Others inside go on. What was already sent can't be taken back.",
      confirmLabel: "End it for this one",
      cancelLabel: "Keep it going",
      tone: "danger",
      action: async () => setSaid((await decide({ companyId, runId, choice: "end" })).words),
    });
  const path = run.definition ? pathOf(run.definition, run.steps.map((step) => ({ stepId: step.stepId ?? null, exit: step.exit }))) : null;
  const { can } = run;
  const at = (stepId: string) => run.steps.filter((step) => step.stepId === stepId);
  const pick = (stepId: string) => {
    setPicked(stepId);
    const last = at(stepId).at(-1);
    if (last) happened.current?.querySelector(`[data-entry="${last.id}"]`)?.scrollIntoView({ block: "center" });
  };
  return (
    <div className="grid gap-5 p-4" data-testid="run-detail">
      <header className="grid gap-1.5">
        <h2 className="text-lg font-semibold break-words text-strong">{run.href ? <Link href={run.href} className="underline-offset-2 hover:underline">{run.record.label}</Link> : run.record.label}</h2>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant={STATUS[run.status].tone}>{STATUS[run.status].label}</Badge>
          <span className="text-strong">{run.words}</span>
        </p>
        <p className="text-xs text-muted-foreground">
          <Link href={workflowHref(run.workflowId)} className="font-medium text-strong underline-offset-2 hover:underline">
            {run.workflow}
          </Link>
          , version {run.revision} · started {stamp(run.startedAt, timezone)}
          {run.nextAt && !run.endedAt ? (run.doing === "agent" ? ` · waits for the agent until ${stamp(run.nextAt, timezone)} at the latest` : ` · looks again ${stamp(run.nextAt, timezone)}`) : ""}
        </p>
      </header>
      {can.decide || can.hold || can.resume || can.end ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-2">
            {can.decide ? (
              <Button size="sm" variant="primary" disabled={acting.busy} onClick={() => act("retry")}>
                Try that step again
              </Button>
            ) : null}
            {can.decide && can.skip ? (
              <Button size="sm" variant="outline" disabled={acting.busy} onClick={() => act("skip")}>
                Skip that step
              </Button>
            ) : null}
            {can.resume ? (
              <Button size="sm" variant="primary" disabled={acting.busy} onClick={() => void acting.run(async () => setSaid((await resume({ companyId, runId })).words))}>
                Resume
              </Button>
            ) : null}
            {can.hold ? (
              <Button size="sm" variant="outline" disabled={acting.busy} onClick={() => act("hold")}>
                Hold this one
              </Button>
            ) : null}
            {can.end ? (
              <Button size="sm" variant="destructive-outline" disabled={acting.busy} onClick={end}>
                End it for this one
              </Button>
            ) : null}
          </div>
          <FormError message={acting.error} />
          {said ? (
            <p role="status" className="text-xs text-strong">
              {said}
            </p>
          ) : null}
        </div>
      ) : null}
      <section aria-label="What happened" className="grid gap-2">
        <h3 className="text-sm font-semibold text-strong">What happened</h3>
        <ol ref={happened} className="grid gap-3">
          {run.steps.map((step) => (
            <li key={step.id} data-entry={step.id} aria-current={picked !== null && step.stepId === picked ? "step" : undefined} className="grid gap-0.5 border-s-2 border-border ps-3 text-sm aria-[current=step]:border-brand-500 aria-[current=step]:bg-muted">
              <time dateTime={new Date(step.at).toISOString()} className="text-xs text-muted-foreground tabular-nums">
                {stamp(step.at, timezone)}
              </time>
              <p className="break-words text-strong">{step.words}</p>
              {step.message ? (
                <p className="text-xs text-muted-foreground">
                  {step.message.channel === "email" ? "Email" : "Text"}: {step.message.words}
                  {step.message.at ? ` at ${stamp(step.message.at, timezone)}` : ""}
                  {step.message.problem ? `. ${step.message.problem}` : ""}
                </p>
              ) : null}
              {step.conversation ? (
                <Link href={`/app/agents/conversations?open=${step.conversation}`} className="w-fit text-xs font-medium text-brand-300 underline-offset-2 hover:underline">
                  See what the agents asked each other
                </Link>
              ) : null}
              {step.approval ? (
                <Link href={`/app/approvals?open=approval:${step.approval.id}`} className="w-fit text-xs font-medium text-brand-300 underline-offset-2 hover:underline">
                  {step.approval.status === "pending" ? "Review the approval" : "See the approval"}
                </Link>
              ) : null}
            </li>
          ))}
        </ol>
      </section>
      {run.definition && path ? (
        <section aria-label="Its path" className="grid gap-1">
          <h3 className="text-sm font-semibold text-strong">Its path through version {run.revision}</h3>
          <p role="status" className="text-xs text-muted-foreground">
            {picked === null ? "Choose a step to see what happened there." : at(picked).length ? "What happened there is marked above." : "Nothing is recorded at that step for this one."}
          </p>
          <div className="-mx-4">
            <Outline definition={run.definition} selected={picked} onSelect={pick} canEdit={false} onAdd={() => undefined} onMove={() => undefined} onCopy={() => undefined} onRemove={() => undefined} marks={NO_MARKS} locked={[]} changed={[]} run={run.endedAt ? { ...path, here: null } : path} className="pb-4" />
          </div>
        </section>
      ) : null}
      {element}
    </div>
  );
}
const NO_MARKS = new Map();
