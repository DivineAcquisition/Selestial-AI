"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { agentName } from "@/components/app/agent-runtime/settings";
import { ConversationsLine } from "@/components/app/agent-collab/on-record";
import { useCompany } from "@/components/app/company";
import { ArrowDown, Brain, CheckCircle2, ChevronDown, CircleDashed, Eye, Hand, LightningIcon, LoaderCircle, XCircle } from "@/components/icons";
import { LiveList, LiveRow, LiveStatus, useTransition } from "@/components/motion/live";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const STATUS: Record<string, { words: string; variant: "success" | "info" | "warning" | "error" | "outline" }> = {
  queued: { words: "Queued", variant: "outline" },
  running: { words: "Working", variant: "info" },
  waiting_approval: { words: "Waiting for you", variant: "warning" },
  waiting_reply: { words: "Waiting for an agent", variant: "outline" },
  done: { words: "Done", variant: "success" },
  failed: { words: "Failed", variant: "error" },
  stopped: { words: "Stopped", variant: "outline" },
};

/** Still going: the run's own state says so, so its badge turns. */
const LIVE = new Set(["queued", "running"]);

/** A run's state as a badge that changes in place when the run moves on. */
function RunStatus({ status }: { status: string }) {
  const look = STATUS[status];
  return (
    <LiveStatus value={status}>
      <Badge variant={look?.variant ?? "outline"}>
        {status === "running" ? <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" /> : null}
        {look?.words ?? status}
      </Badge>
    </LiveStatus>
  );
}

/**
 * What changed while this page was open, said once: the run finished, failed, stopped, or went on after a
 * decision. Nothing is said for the state the page opened on.
 */
export function runOutcome(from: string, to: string): { tone: "done" | "failed" | "info"; words: string } | null {
  if (to === "done") return { tone: "done", words: "Finished just now." };
  if (to === "failed") return { tone: "failed", words: "Stopped with an error just now." };
  if (to === "stopped") return { tone: "info", words: "Stopped just now." };
  if (to === "waiting_approval") return { tone: "info", words: "Now waiting for your decision in Approvals." };
  if (to === "waiting_reply") return { tone: "info", words: "Now waiting for another agent's answer. The work goes on in a run of its own." };
  if (to === "running" && from === "waiting_approval") return { tone: "info", words: "Your decision is in. It carried on." };
  return null;
}

/** The step's own time of day; the run's date is in its header. */
const clockTime = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(at));

const DECISION: Record<string, string> = {
  read: "Read",
  executed: "Done",
  executed_reported: "Done, you were told",
  proposed: "Asked you",
  refused: "Refused",
  blocked: "Blocked",
  invalid: "Invalid input",
  error: "Error",
  repeated: "Already done",
};

const AGENT_FILTER = ["sales", "recruiter", "dispatch", "customer-care", "retention", "quality", "marketing", "prospector"] as const;

const when = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));

/** Every run, newest first: which agent, why it started, what it did, and what it cost. */
/** What started a run, in words: never the internal kind ("manual", "resume"). */
function startedBy(trigger: { kind: string; name: string }): string {
  if (trigger.kind === "event") return `a change in the records (${trigger.name.replace(/[._]+/g, " ")})`;
  if (trigger.kind === "schedule") return "the daily check";
  if (trigger.name === "agent.reply") return "another agent's answer";
  if (trigger.name === "agent.clarify") return "a detail another agent needed";
  if (trigger.name === "agent.ask") return "another agent";
  if (trigger.name === "agent.watch") return "a change it asked to hear about";
  if (trigger.kind === "resume") return "a decision on its proposal";
  if (trigger.name === "chat") return "a chat with the agent";
  if (trigger.name === "selestial_ai") return "Selestial AI";
  return "a person";
}

export function RunList() {
  const { companyId, timezone, role } = useCompany();
  const [agent, setAgent] = useState<(typeof AGENT_FILTER)[number] | "all">("all");
  const runs = useQuery(api.agentRuntime.runs, role === "office" ? "skip" : { companyId, ...(agent === "all" ? {} : { agent }), limit: 100 });
  if (role === "office") return <p className="p-6 text-sm text-muted-foreground">Owners and Managers see agent runs.</p>;
  return (
    <main className="mx-auto grid w-full max-w-5xl gap-4 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-[1.625rem] leading-8 text-strong">Agent runs</h1>
          <p className="text-sm text-muted-foreground">
            What each agent did, step by step, and why.{" "}
            <Link href="/app/settings/agents" className="font-medium text-brand-600 underline-offset-2 hover:underline">
              Agent settings
            </Link>
          </p>
          <ConversationsLine className="mt-1" />
        </div>
        <div className="w-48">
          <Select aria-label="Agent" value={agent} onValueChange={(value) => setAgent((value ?? "all") as typeof agent)} options={[{ value: "all", label: "All agents" }, ...AGENT_FILTER.map((a) => ({ value: a, label: agentName(a) }))]} />
        </div>
      </div>
      {runs === undefined ? (
        <Skeleton className="h-64" />
      ) : runs.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">No runs yet. Turn an agent on in Agent settings and its work shows up here.</p>
      ) : (
        <LiveList as="ul" ids={runs.map((run) => run.runId)} className="grid gap-2">
          {(arrived) => runs.map((run) => (
            <LiveRow key={run.runId} arrived={arrived.has(run.runId)}>
              <Link href={`/app/agents/runs/${run.runId}`} className={cn("grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-2xl border bg-card px-4 py-3 hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500", arrived.has(run.runId) ? "border-brand-500/40" : "border-(--panel-border)")}>
                <AgentAvatar agent={run.agent as AgentId} size="md" className="row-span-2 mt-0.5" />
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <span className="font-medium text-strong">{agentName(run.agent)}</span>
                  <RunStatus status={run.status} />
                  <span className="text-xs text-muted-foreground">
                    {when(run.createdAt, timezone)} · {startedBy(run.trigger)} · {run.steps} {run.steps === 1 ? "step" : "steps"} · ${run.costDollars.toFixed(2)}
                  </span>
                </span>
                <span className="line-clamp-2 text-sm text-foreground">{run.result ?? run.error ?? run.goal}</span>
              </Link>
            </LiveRow>
          ))}
        </LiveList>
      )}
    </main>
  );
}

/**
 * One agent's runs, newest first, inside its operations page (the Activity view): the full log, each opening its
 * steps. Owners and Managers; Office is told who sees it.
 */
export function AgentRunList({ agent, limit = 50 }: { agent: (typeof AGENT_FILTER)[number]; limit?: number }) {
  const { companyId, timezone, role } = useCompany();
  const runs = useQuery(api.agentRuntime.runs, role === "office" ? "skip" : { companyId, agent, limit });
  return (
    <section aria-labelledby={`${agent}-runs`} className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id={`${agent}-runs`} className="font-heading type-section text-strong">
            Everything {agentName(agent)} did
          </h2>
          <p className="text-sm text-muted-foreground">Every run, step by step, with why it started and what it cost.</p>
        </div>
        {role !== "office" ? (
          <Link href="/app/agents/runs" className="text-xs font-medium text-brand-300 underline-offset-4 hover:underline">
            All agents&apos; runs
          </Link>
        ) : null}
      </div>
      {role === "office" ? (
        <p className="text-sm text-muted-foreground">Owners and Managers see the run log.</p>
      ) : runs === undefined ? (
        <Skeleton className="h-40" />
      ) : runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No runs yet. When {agentName(agent)} works, each step shows here as it happens.</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {runs.map((run) => (
            <li key={run.runId}>
              <Link href={`/app/agents/runs/${run.runId}`} className="grid gap-1 px-4 py-3 hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:px-5">
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <RunStatus status={run.status} />
                  <span className="text-xs text-muted-foreground">
                    {when(run.createdAt, timezone)} · {startedBy(run.trigger)} · {run.turns} steps · ${run.costDollars.toFixed(2)}
                  </span>
                </span>
                <span className="line-clamp-2 text-sm text-foreground">{run.result ?? run.error ?? run.goal}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type Step = NonNullable<ReturnType<typeof useRunQuery>>["steps"][number];
function useRunQuery(companyId: Id<"companies">, runId: Id<"agentRuns">, skip: boolean) {
  return useQuery(api.agentRuntime.run, skip ? "skip" : { companyId, runId });
}

type Mark = { Icon: typeof Brain; tone: string; words: string; badge: "success" | "warning" | "error" | "outline" };
const QUIET = "border-border bg-card text-muted-foreground";
const DONE = "border-success/50 bg-success/10 text-success-foreground";
const ASKED = "border-warning/60 bg-warning/10 text-warning-foreground";
const STOPPED = "border-destructive/50 bg-destructive/10 text-destructive-foreground";

/**
 * What one step was, in the record's own terms: something the agent looked at, something it did, something it only
 * proposed, or something that did not happen. A proposal waits only while the run still waits on that approval; after
 * it is decided the step stays a proposal, and what was carried out is a later step of its own.
 */
export function stepMark(step: Pick<Step, "kind" | "decision" | "approvalId">, waiting: boolean): Mark {
  if (step.kind === "model") return { Icon: Brain, tone: QUIET, words: "Note", badge: "outline" };
  if (step.kind !== "tool") return { Icon: CircleDashed, tone: QUIET, words: "Update", badge: "outline" };
  if (step.decision === "proposed") return waiting ? { Icon: Hand, tone: ASKED, words: "Waiting for approval", badge: "warning" } : { Icon: Hand, tone: QUIET, words: "Proposed", badge: "outline" };
  if (step.decision === "read") return { Icon: Eye, tone: QUIET, words: "Checked", badge: "outline" };
  if (step.decision === "repeated") return { Icon: CheckCircle2, tone: QUIET, words: DECISION.repeated!, badge: "outline" };
  if (step.decision?.startsWith("executed")) return { Icon: LightningIcon, tone: DONE, words: DECISION[step.decision] ?? "Done", badge: "success" };
  if (!step.decision) return { Icon: CircleDashed, tone: QUIET, words: "Recorded", badge: "outline" };
  return { Icon: XCircle, tone: STOPPED, words: DECISION[step.decision] ?? "Not done", badge: "error" };
}

/** What the owner's setting for the action was when the step ran. */
const LEVEL: Record<string, string> = { propose: "Set to ask you first", execute_and_report: "Set to act, then tell you", execute: "Set to act on its own", off: "Turned off" };

function Facts({ title, rows }: { title: string; rows: readonly { label: string; value: string }[] }) {
  if (!rows.length) return null;
  return (
    <div className="min-w-0">
      <p className="text-xs font-semibold text-muted-foreground">{title}</p>
      <dl className="mt-1 grid gap-1">
        {rows.map((row, index) => (
          <div key={`${row.label}${index}`} className="grid gap-x-3 sm:grid-cols-[8rem_minmax(0,1fr)]">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="min-w-0 wrap-anywhere text-strong">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** One step. Its evidence is the readable facts the server drew from it (stepFacts): never the raw call or its answer. */
function StepBody({ step, mark, name, timezone }: { step: Step; mark: Mark; name: string; timezone: string }) {
  const time = (
    <time dateTime={new Date(step.at).toISOString()} className="shrink-0 text-xs tabular-nums text-muted-foreground">
      {clockTime(step.at, timezone)}
    </time>
  );
  if (step.kind === "model")
    return (
      <details className="group">
        <summary className="flex min-h-7 cursor-pointer list-none items-center justify-between gap-3 text-muted-foreground [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 items-center gap-1.5">
            <ChevronDown aria-hidden className="size-3.5 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
            {name}&rsquo;s note
          </span>
          {time}
        </summary>
        <p className="mt-1 whitespace-pre-wrap wrap-anywhere text-foreground">{step.text}</p>
      </details>
    );
  if (step.kind !== "tool")
    return (
      <div className="flex justify-between gap-3">
        <p className="min-w-0 wrap-anywhere text-muted-foreground">{step.text}</p>
        {time}
      </div>
    );
  const evidence = !!(step.words?.inputFacts?.length || step.words?.resultFacts?.length || (step.level && LEVEL[step.level]));
  const detail = step.decision === "proposed" && mark.badge !== "warning" ? "What happened after the decision is a step of its own." : (step.words?.detail ?? step.why);
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 text-sm font-semibold wrap-anywhere text-strong">{step.words?.title ?? "A step of its work"}</h3>
        {time}
      </div>
      {detail ? <p className="wrap-anywhere text-foreground">{detail}</p> : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Badge variant={mark.badge}>{mark.words}</Badge>
        {step.approvalId && mark.badge === "warning" ? (
          <Link href="/app/approvals" className="inline-flex min-h-7 items-center text-xs font-medium text-brand-600 underline-offset-2 hover:underline">
            Decide in Approvals
          </Link>
        ) : null}
      </div>
      {evidence ? (
        <details className="group">
          <summary className="flex min-h-7 w-fit cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground hover:text-strong [&::-webkit-details-marker]:hidden">
            <ChevronDown aria-hidden className="size-3.5 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
            Details
          </summary>
          <div className="mt-1 grid gap-3 rounded-xl bg-muted/60 p-3 text-xs leading-relaxed">
            <Facts title="What it used" rows={step.words?.inputFacts ?? []} />
            <Facts title="What came back" rows={step.words?.resultFacts ?? []} />
            {step.level && LEVEL[step.level] ? <p className="text-muted-foreground">{LEVEL[step.level]} at the time.</p> : null}
          </div>
        </details>
      ) : null}
    </>
  );
}

/**
 * "New activity" once a step is recorded below what the person can see. The page never scrolls by itself, and an
 * opened step stays open: this offers the way down and goes away once they are there.
 */
function useStepsBelow(count: number) {
  const end = useRef<HTMLSpanElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const [seen, setSeen] = useState(count);
  if (atEnd && seen !== count) setSeen(count);
  useEffect(() => {
    if (!end.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setAtEnd(entry!.isIntersecting));
    observer.observe(end.current);
    return () => observer.disconnect();
  }, []);
  return { end, below: atEnd ? 0 : Math.max(0, count - seen) };
}

/** The end of the timeline while the run is still going: only what its state says is happening. */
function Tail({ status }: { status: string }) {
  if (status === "queued" || status === "running") {
    return (
      <div className="relative flex gap-3 pb-1" data-run-tail={status}>
        <span className="relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full border border-brand-500/50 bg-brand-950 text-brand-300">
          {status === "running" ? <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : <CircleDashed aria-hidden className="size-4" />}
        </span>
        <p className="self-center text-sm text-muted-foreground">{status === "running" ? "Working on the next step. New steps appear here as they happen." : "Waiting to start."}</p>
      </div>
    );
  }
  if (status === "waiting_approval") {
    return (
      <div className="relative flex gap-3 pb-1" data-run-tail={status}>
        <span className="relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full border border-warning/60 bg-warning/10 text-warning-foreground">
          <Hand aria-hidden className="size-4" />
        </span>
        <p className="self-center text-sm text-strong">
          Waiting for your decision.{" "}
          <Link href="/app/approvals" className="font-medium text-brand-600 underline-offset-2 hover:underline">
            Open Approvals
          </Link>
        </p>
      </div>
    );
  }
  return null;
}

/**
 * One run: its goal, its outcome, then each step on a timeline with its time, what it was and the evidence to open.
 * Personal details are redacted. The page follows the run live: a step that is recorded while it is open
 * steps onto the timeline, the badge changes in place, and a finish, failure or decision is said once.
 */
export function RunDetail({ runId }: { runId: Id<"agentRuns"> }) {
  const { companyId, timezone, role } = useCompany();
  const run = useRunQuery(companyId, runId, role === "office");
  const change = useTransition(run?.status);
  const outcome = change ? runOutcome(change.from, change.to) : null;
  if (role === "office") return <p className="p-6 text-sm text-muted-foreground">Owners and Managers see agent runs.</p>;
  if (!run) return <Skeleton className="m-6 h-64" />;
  return <RunView run={run} timezone={timezone} outcome={outcome} changedAt={change?.at} />;
}

type Run = NonNullable<ReturnType<typeof useRunQuery>>;

function RunView({ run, timezone, outcome, changedAt }: { run: Run; timezone: string; outcome: ReturnType<typeof runOutcome>; changedAt: number | undefined }) {
  const live = LIVE.has(run.status) || run.status === "waiting_approval";
  const name = agentName(run.agent);
  // A turn that only called tools recorded no words: its tool steps say what it did.
  const steps = run.steps.filter((step) => step.kind !== "model" || step.text?.trim());
  const { end, below } = useStepsBelow(steps.length);
  const waitsOn = (step: Step) => run.status === "waiting_approval" && !!step.approvalId && (run.waitingOn.length === 0 || run.waitingOn.includes(step.approvalId));
  return (
    <main className="mx-auto grid w-full max-w-4xl gap-4 px-4 py-6 sm:px-6">
      <Link href="/app/agents/runs" className="inline-flex min-h-8 w-fit items-center text-sm font-medium text-brand-600 underline-offset-2 hover:underline">
        All runs
      </Link>
      <header className="grid gap-3 rounded-2xl border border-(--panel-border) bg-card p-4 shadow-(--panel-shadow) sm:p-5">
        <div className="flex items-start gap-3">
          <AgentAvatar agent={run.agent as AgentId} size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="flex flex-wrap items-center gap-2 font-heading type-page text-strong">
              {name} <RunStatus status={run.status} />
            </h1>
            <p className="text-sm text-muted-foreground">
              Started {when(run.createdAt, timezone)} by {startedBy(run.trigger)}
              {run.finishedAt ? ` · ended ${when(run.finishedAt, timezone)}` : ""} · ${run.costDollars.toFixed(2)}
            </p>
          </div>
        </div>
        <p className="text-sm wrap-anywhere text-foreground">{run.goal}</p>
        {run.result || run.error ? (
          <div className={cn("rounded-xl px-3 py-2.5 text-sm", run.error && !run.result ? "bg-destructive/8" : "bg-muted/60")}>
            <p className="text-xs font-semibold text-muted-foreground">{run.error && !run.result ? "Why it stopped" : "Outcome"}</p>
            <p className="font-medium wrap-anywhere text-strong">{run.result ?? run.error}</p>
          </div>
        ) : null}
      </header>
      <p role="status" aria-live="polite" className="empty:hidden">
        {outcome ? (
          <span key={changedAt} data-run-outcome={outcome.tone} className={cn("flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium animate-in fade-in-0 slide-in-from-top-1 motion-reduce:animate-none", outcome.tone === "done" ? "border-success/40 bg-success/10 text-success-foreground" : outcome.tone === "failed" ? "border-destructive/40 bg-destructive/10 text-destructive-foreground" : "border-border bg-muted/60 text-strong")}>
            {outcome.tone === "done" ? <CheckCircle2 aria-hidden className="size-4" /> : outcome.tone === "failed" ? <XCircle aria-hidden className="size-4" /> : null}
            {outcome.words}
          </span>
        ) : null}
      </p>
      <section aria-labelledby="run-steps" className="relative">
        <h2 id="run-steps" className="mb-3 type-section text-strong">
          Timeline
        </h2>
        <div className="relative" data-timeline>
          {/* The rail behind the step marks. */}
          <span aria-hidden className="absolute top-3.5 bottom-3.5 left-3.5 w-px -translate-x-1/2 bg-border" />
          <LiveList ids={steps.map((step) => String(step.index))} className="relative grid gap-3">
            {(arrived) =>
              steps.map((step) => {
                const mark = stepMark(step, waitsOn(step));
                const fresh = arrived.has(String(step.index));
                const plain = step.kind !== "tool";
                return (
                  <LiveRow key={step.index} arrived={fresh} className="flex gap-3" data-step={String(step.index)}>
                    <span className={cn("relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full border", plain ? "mt-0" : "mt-2.5", mark.tone, plain && "bg-card")}>
                      <mark.Icon aria-hidden className="size-4" />
                      <span className="sr-only">{mark.words}</span>
                    </span>
                    <div className={cn("grid min-w-0 flex-1 gap-1.5 text-sm", plain ? "py-0.5" : "rounded-2xl border bg-card px-4 py-3", !plain && (fresh ? "border-brand-500/40" : "border-(--panel-border)"))}>
                      <StepBody step={step} mark={mark} name={name} timezone={timezone} />
                    </div>
                  </LiveRow>
                );
              })
            }
          </LiveList>
          {live ? <div className="mt-3"><Tail status={run.status} /></div> : null}
          {steps.length === 0 && !live ? <p className="pl-10 text-sm text-muted-foreground">This run recorded no steps.</p> : null}
        </div>
        <span ref={end} aria-hidden className="block h-px" />
        {below ? (
          <div className="sticky bottom-[calc(var(--app-bottom-bar,0px)+5rem)] z-20 flex justify-center">
            <Button size="sm" variant="primary" data-new-activity onClick={() => end.current?.scrollIntoView({ block: "end" })}>
              <ArrowDown aria-hidden /> New activity
            </Button>
          </div>
        ) : null}
      </section>
    </main>
  );
}
