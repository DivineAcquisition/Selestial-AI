"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { agentName } from "@/components/app/agent-runtime/settings";
import { useCompany } from "@/components/app/company";
import { Badge } from "@/components/ui/badge";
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
        <ul className="grid gap-2">
          {runs.map((run) => (
            <li key={run.runId}>
              <Link href={`/app/agents/runs/${run.runId}`} className="grid gap-1 rounded-xl border border-border bg-card px-4 py-3 hover:border-brand-500/40">
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium text-strong">{agentName(run.agent)}</span>
                  <Badge variant={STATUS[run.status]?.variant ?? "outline"}>{STATUS[run.status]?.words ?? run.status}</Badge>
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
    </main>
  );
}

/** One run: its goal, then every model turn and tool call, with the gate's decision and why. Personal details are redacted. */
export function RunDetail({ runId }: { runId: Id<"agentRuns"> }) {
  const { companyId, timezone, role } = useCompany();
  const run = useQuery(api.agentRuntime.run, role === "office" ? "skip" : { companyId, runId });
  if (role === "office") return <p className="p-6 text-sm text-muted-foreground">Owners and Managers see agent runs.</p>;
  if (!run) return <Skeleton className="m-6 h-64" />;
  return (
    <main className="mx-auto grid w-full max-w-4xl gap-4 px-4 py-6 sm:px-6">
      <Link href="/app/agents/runs" className="text-sm font-medium text-brand-600 underline-offset-2 hover:underline">
        All runs
      </Link>
      <div className="grid gap-1">
        <h1 className="flex flex-wrap items-center gap-2 font-heading text-[1.625rem] leading-8 text-strong">
          {agentName(run.agent)} <Badge variant={STATUS[run.status]?.variant ?? "outline"}>{STATUS[run.status]?.words ?? run.status}</Badge>
        </h1>
        <p className="text-sm text-muted-foreground">
          Started {when(run.createdAt, timezone)} by {startedBy(run.trigger)} · {run.turns} model steps · {run.inputTokens + run.outputTokens} tokens · ${run.costDollars.toFixed(2)}
        </p>
        <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm">{run.goal}</p>
        {run.result || run.error ? <p className="text-sm font-medium text-strong">{run.result ?? run.error}</p> : null}
      </div>
      <ol className="grid gap-2">
        {run.steps.map((step) => (
          <li key={step.index} className="grid gap-1 rounded-xl border border-border bg-card px-4 py-3 text-sm">
            {step.kind === "model" ? (
              <>
                <span className="text-xs font-semibold text-muted-foreground">Thinking</span>
                <p className="whitespace-pre-wrap break-words">{step.text || "(called tools)"}</p>
              </>
            ) : step.kind === "tool" ? (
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
            ) : (
              <p className="text-muted-foreground">{step.text}</p>
            )}
          </li>
        ))}
      </ol>
    </main>
  );
}
