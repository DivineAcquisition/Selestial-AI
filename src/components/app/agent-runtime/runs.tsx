"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { agentName } from "@/components/app/agent-runtime/settings";
import { useCompany } from "@/components/app/company";
import { Brain, CheckCircle2, CircleDashed, Hand, LightningIcon, LoaderCircle, XCircle } from "@/components/icons";
import { LiveList, LiveRow, LiveStatus, useTransition } from "@/components/motion/live";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const STATUS: Record<string, { words: string; variant: "success" | "info" | "warning" | "error" | "outline" }> = {
  queued: { words: "Queued", variant: "outline" },
  running: { words: "Working", variant: "info" },
  waiting_approval: { words: "Waiting for you", variant: "warning" },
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
  if (to === "running" && from === "waiting_approval") return { tone: "info", words: "Your decision is in. It carried on." };
  return null;
}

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
  if (trigger.kind === "event") return `the event ${trigger.name}`;
  if (trigger.kind === "schedule") return "the daily check";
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
              <Link href={`/app/agents/runs/${run.runId}`} className={cn("grid gap-1 rounded-xl border bg-card px-4 py-3 hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500", arrived.has(run.runId) ? "border-brand-500/40" : "border-border")}>
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium text-strong">{agentName(run.agent)}</span>
                  <RunStatus status={run.status} />
                  <span className="text-xs text-muted-foreground">
                    {when(run.createdAt, timezone)} · {startedBy(run.trigger)} · {run.turns} steps · ${run.costDollars.toFixed(2)}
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

/** The node on the timeline for one step: what kind of step it was and how the gate decided. */
function stepMark(step: Step): { Icon: typeof Brain; tone: string; words: string } {
  if (step.kind === "model") return { Icon: Brain, tone: "border-border bg-card text-muted-foreground", words: "Thinking" };
  if (step.kind !== "tool") return { Icon: CircleDashed, tone: "border-border bg-card text-muted-foreground", words: "Note" };
  if (step.decision === "proposed") return { Icon: Hand, tone: "border-warning/60 bg-warning/10 text-warning-foreground", words: "Asked you" };
  if (step.decision && !(step.decision.startsWith("executed") || step.decision === "read" || step.decision === "repeated")) return { Icon: XCircle, tone: "border-destructive/50 bg-destructive/10 text-destructive-foreground", words: DECISION[step.decision] ?? step.decision };
  return { Icon: step.decision === "read" ? CheckCircle2 : LightningIcon, tone: "border-success/50 bg-success/10 text-success-foreground", words: DECISION[step.decision ?? ""] ?? "Done" };
}

function StepBody({ step }: { step: Step }) {
  if (step.kind === "model") {
    return (
      <>
        <span className="text-xs font-semibold text-muted-foreground">Thinking</span>
        <p className="whitespace-pre-wrap break-words">{step.text || "(called tools)"}</p>
      </>
    );
  }
  if (step.kind !== "tool") return <p className="text-muted-foreground">{step.text}</p>;
  return (
    <>
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-strong">{step.words?.title ?? step.tool}</span>
        <span className="font-mono text-2xs text-muted-foreground">{step.tool}</span>
        {step.decision ? <Badge variant={step.decision.startsWith("executed") || step.decision === "read" ? "success" : step.decision === "proposed" ? "warning" : "error"}>{DECISION[step.decision] ?? step.decision}</Badge> : null}
        {step.level ? <span className="text-xs text-muted-foreground">at {step.level.replace(/_/g, " ")}</span> : null}
        {step.approvalId ? (
          <Link href="/app/approvals" className="text-xs font-medium text-brand-600 underline-offset-2 hover:underline">
            In Approvals
          </Link>
        ) : null}
      </span>
      {step.words?.detail ? <p className="text-muted-foreground">{step.words.detail}</p> : step.why ? <p className="text-muted-foreground">{step.why}</p> : null}
      {step.input ? (
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">Input and result</summary>
          <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-muted/60 p-2 text-xs whitespace-pre-wrap break-words">{JSON.stringify({ input: step.input, output: step.output }, null, 2)}</pre>
        </details>
      ) : null}
    </>
  );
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
 * One run: its goal, then every model turn and tool call on a timeline, with the gate's decision and why.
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
  const live = LIVE.has(run.status) || run.status === "waiting_approval";
  return (
    <main className="mx-auto grid w-full max-w-4xl gap-4 px-4 py-6 sm:px-6">
      <Link href="/app/agents/runs" className="text-sm font-medium text-brand-600 underline-offset-2 hover:underline">
        All runs
      </Link>
      <div className="grid gap-1">
        <h1 className="flex flex-wrap items-center gap-2 font-heading text-[1.625rem] leading-8 text-strong">
          {agentName(run.agent)} <RunStatus status={run.status} />
        </h1>
        <p className="text-sm text-muted-foreground">
          Started {when(run.createdAt, timezone)} by {startedBy(run.trigger)} · {run.turns} model steps · {run.inputTokens + run.outputTokens} tokens · ${run.costDollars.toFixed(2)}
        </p>
        <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm">{run.goal}</p>
        {run.result || run.error ? <p className="text-sm font-medium text-strong">{run.result ?? run.error}</p> : null}
      </div>
      <p role="status" aria-live="polite" className="empty:hidden">
        {outcome ? (
          <span key={change!.at} data-run-outcome={outcome.tone} className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium animate-in fade-in-0 slide-in-from-top-1 motion-reduce:animate-none", outcome.tone === "done" ? "border-success/40 bg-success/10 text-success-foreground" : outcome.tone === "failed" ? "border-destructive/40 bg-destructive/10 text-destructive-foreground" : "border-border bg-muted/60 text-strong")}>
            {outcome.tone === "done" ? <CheckCircle2 aria-hidden className="size-4" /> : outcome.tone === "failed" ? <XCircle aria-hidden className="size-4" /> : null}
            {outcome.words}
          </span>
        ) : null}
      </p>
      <section aria-label="Steps" className="relative">
        {/* The rail behind the step marks. */}
        <span aria-hidden className="absolute top-3.5 bottom-3.5 left-3.5 w-px -translate-x-1/2 bg-border" />
        <LiveList ids={run.steps.map((step) => String(step.index))} className="relative grid gap-3">
          {(arrived) =>
            run.steps.map((step) => {
              const mark = stepMark(step);
              return (
                <LiveRow key={step.index} arrived={arrived.has(String(step.index))} className="flex gap-3" data-step={String(step.index)}>
                  <span title={mark.words} className={cn("relative z-10 mt-2 flex size-7 shrink-0 items-center justify-center rounded-full border", mark.tone)}>
                    <mark.Icon aria-hidden className="size-4" />
                    <span className="sr-only">{mark.words}</span>
                  </span>
                  <div className={cn("grid min-w-0 flex-1 gap-1 rounded-xl border bg-card px-4 py-3 text-sm", arrived.has(String(step.index)) ? "border-brand-500/40" : "border-(--panel-border)")}>
                    <StepBody step={step} />
                  </div>
                </LiveRow>
              );
            })
          }
        </LiveList>
        {live ? <div className="mt-3"><Tail status={run.status} /></div> : null}
        {run.steps.length === 0 && !live ? <p className="pl-10 text-sm text-muted-foreground">This run recorded no steps.</p> : null}
      </section>
    </main>
  );
}
