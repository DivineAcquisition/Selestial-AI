"use client";

/**
 * One objective. The first screen answers four questions in seconds: what did I ask for, how close are we, what
 * happens next, and do you need me. Below: the team and plan, the activity with links to the records it counted,
 * a follow-up composer and the controls, usage, the evidence and the version history.
 */
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useId, useState } from "react";

import { AgentAvatar, AGENT_NAME, eyebrow } from "@/components/app/agent";
import { useChat } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { ArrowLeft, ArrowRight, Check, CircleDashed, Clock, Hand, Pause, Play, RefreshCw, SendIcon, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ObjectiveCard } from "./plan-card";
import { ago, dayLabel, daysLeft, HealthBadge, ProgressBar, ResultWords, StagePicture } from "./parts";

type Control = "pause" | "resume" | "cancel" | "archive" | "discard_change";

export function ObjectiveDetail({ objectiveId }: { objectiveId: Id<"objectives"> }) {
  const { companyId } = useCompany();
  const data = useQuery(api.objectives.detail, { companyId, objectiveId });
  const now = useNow();

  if (data === undefined) {
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="Loading the objective">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-48 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </div>
    );
  }
  if (data === null) {
    return (
      <div className="grid gap-3">
        <BackLink />
        <Panel>
          <div className="p-5">
            <h1 className="font-heading text-lg text-strong">This objective isn&apos;t available</h1>
            <p className="mt-1 text-sm text-muted-foreground">It may belong to another company, or your access doesn&apos;t include this agent&apos;s work. Ask the Owner if you need it.</p>
          </div>
        </Panel>
      </div>
    );
  }

  const { row } = data;
  const left = daysLeft(row.deadline, now);
  const due = dayLabel(row.deadlineDay, now);
  const stale = row.lifecycle === "active" && row.lastEvaluatedAt !== null && now - row.lastEvaluatedAt > 12 * 60 * 60 * 1000;

  return (
    <div className="grid gap-5">
      <BackLink />
      <header className="grid gap-2">
        <p className={eyebrow}>Objective</p>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-heading text-2xl tracking-tight text-strong">{row.title}</h1>
          <HealthBadge health={row.health} words={data.healthWords} lifecycle={row.lifecycle} />
        </div>
        <p className="text-sm text-muted-foreground">
          You asked: <q className="text-foreground">{data.request}</q>
        </p>
      </header>

      {row.lifecycle === "draft" && data.plan ? <ObjectiveCard objectiveId={row.id} revision={data.plan.revision} /> : null}

      {row.lifecycle !== "draft" ? (
        <div className="grid gap-4 @4xl/main:grid-cols-[1.4fr_1fr]">
          {/* How close are we */}
          <Panel>
            <div className="grid gap-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">{data.metric.label}</p>
                  <p className="font-heading text-4xl tracking-tight text-strong tabular-nums">
                    {row.gained}
                    <span className="text-xl text-muted-foreground"> of {row.needed}</span>
                  </p>
                </div>
                <div className="text-right text-xs text-muted-foreground tabular-nums">
                  {due ? <p>{row.lifecycle === "completed" || row.lifecycle === "cancelled" ? `Due ${due}` : left === 0 ? `Due today (${due})` : `${left} day${left === 1 ? "" : "s"} left · by ${due}`}</p> : null}
                  {data.baseline ? <p>{data.baseline.value} already in scope when it started</p> : null}
                </div>
              </div>
              <ProgressBar gained={row.gained} needed={row.needed} label={data.unitPlural} />
              {data.progress?.healthWhy ? <p className="text-sm text-foreground">{data.progress.healthWhy}</p> : null}
              {data.summary ? (
                <p className="rounded-lg bg-[#f8f9fc] px-3 py-2 text-sm text-strong dark:bg-white/5">
                  <ResultWords result={row.result} /> {data.summary}
                </p>
              ) : null}
              {data.progress?.funnel.length ? <StagePicture title="Where people are now" stages={data.progress.funnel} /> : null}
              <Freshness objectiveId={row.id} lastEvaluatedAt={row.lastEvaluatedAt} lastEvidenceAt={row.lastEvidenceAt} active={row.lifecycle === "active" || row.lifecycle === "paused"} stale={stale} now={now} />
            </div>
          </Panel>

          {/* Do you need me / what's next */}
          <div className="grid content-start gap-4">
            <NeedsYou blocker={data.row.blocker} lifecycle={row.lifecycle} pausedUntil={data.pausedUntil} stopped={data.stopped} />
            {row.lifecycle === "active" && row.nextStep ? (
              <Panel title="What happens next">
                <div className="grid gap-1 p-4 text-sm">
                  <p className="text-strong">{row.nextStep}</p>
                  {data.nextEvaluationAt ? <p className="text-xs text-muted-foreground">{nextCheckWords(data.nextEvaluationAt, now)}</p> : null}
                </div>
              </Panel>
            ) : null}
          </div>
        </div>
      ) : null}

      {data.pendingChange ? <PendingChange objectiveId={row.id} revision={data.pendingChange.revision} /> : null}

      {data.plan && row.lifecycle !== "draft" ? <TeamAndPlan plan={data.plan} agents={row.agents} /> : null}

      <div className="grid gap-4 @4xl/main:grid-cols-[1.4fr_1fr]">
        <Activity objectiveId={row.id} now={now} />
        <div className="grid content-start gap-4">
          <FollowUp title={row.title} lifecycle={row.lifecycle} />
          <Controls objectiveId={row.id} controls={data.controls} />
          <Usage usage={data.usage} />
        </div>
      </div>

      <Evidence objectiveId={row.id} now={now} />
      <History history={data.history} now={now} />
    </div>
  );
}

function nextCheckWords(at: number, now: number): string {
  if (at <= now) return "Checking again shortly, or sooner when something changes.";
  const hours = Math.max(1, Math.round((at - now) / 3600000));
  return `Next check in about ${hours} hour${hours === 1 ? "" : "s"}, or sooner when something changes.`;
}

function BackLink() {
  return (
    <Link href="/app/objectives" className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-strong">
      <ArrowLeft className="size-4" aria-hidden /> All objectives
    </Link>
  );
}

function Freshness({ objectiveId, lastEvaluatedAt, lastEvidenceAt, active, stale, now }: { objectiveId: Id<"objectives">; lastEvaluatedAt: number | null; lastEvidenceAt: number | null; active: boolean; stale: boolean; now: number }) {
  const { companyId } = useCompany();
  const refresh = useMutation(api.objectives.refresh);
  const { busy, error, run } = useRun();
  return (
    <div className="grid gap-1">
      <p className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-xs", stale ? "text-amber-800 dark:text-amber-200" : "text-muted-foreground")}>
        <span className="inline-flex items-center gap-1">
          <Clock className="size-3.5" aria-hidden /> Checked against your records {ago(lastEvaluatedAt, now)}
        </span>
        <span>Last change counted {ago(lastEvidenceAt, now)}</span>
        {active ? (
          <button type="button" disabled={busy} onClick={() => void run(() => refresh({ companyId, objectiveId }))} className="inline-flex items-center gap-1 font-medium text-brand-600 underline-offset-4 hover:underline disabled:opacity-60">
            <RefreshCw className={cn("size-3.5", busy && "animate-spin motion-reduce:animate-none")} aria-hidden /> Check now
          </button>
        ) : null}
      </p>
      {stale ? <p className="text-xs text-amber-800 dark:text-amber-200">This hasn&apos;t been checked for a while. The numbers may be out of date.</p> : null}
      <FormError message={error} />
    </div>
  );
}

function NeedsYou({ blocker, lifecycle, pausedUntil, stopped }: { blocker: { words: string; action: { label: string; href: string } | null } | null; lifecycle: string; pausedUntil: number | null; stopped: string | null }) {
  if (stopped && (lifecycle === "active" || lifecycle === "paused")) {
    return (
      <Panel title="Needs you">
        <p className="p-4 text-sm text-strong">{stopped}</p>
      </Panel>
    );
  }
  if (lifecycle === "paused") {
    return (
      <Panel title="Paused">
        <p className="p-4 text-sm text-strong">{pausedUntil ? `No new work starts until ${new Date(pausedUntil).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}.` : "No new work starts until you resume it."} Progress is still measured.</p>
      </Panel>
    );
  }
  if (lifecycle !== "active") return null;
  if (!blocker) {
    return (
      <Panel title="Needs you">
        <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
          <Check className="size-4 text-emerald-600" aria-hidden /> Nothing needs you right now.
        </p>
      </Panel>
    );
  }
  return (
    <section className="grid gap-2 rounded-2xl border border-[#6838ef]/30 bg-[#eee8ff] p-4 dark:bg-[#5126c7]/20" aria-labelledby="needs-you">
      <h2 id="needs-you" className="flex items-center gap-2 text-sm font-semibold text-[#5126c7] dark:text-[#cbbcff]">
        <Hand className="size-4" aria-hidden /> Needs you
      </h2>
      <p className="text-sm text-strong">{blocker.words}</p>
      {blocker.action ? (
        <Link href={blocker.action.href} className="inline-flex w-fit items-center gap-1.5 rounded-lg bg-[#6838ef] px-3 py-2 text-sm font-medium text-white hover:bg-[#5126c7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
          {blocker.action.label} <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      ) : null}
    </section>
  );
}

function PendingChange({ objectiveId, revision }: { objectiveId: Id<"objectives">; revision: number }) {
  const { companyId } = useCompany();
  const control = useMutation(api.objectives.control);
  const { busy, error, run } = useRun();
  return (
    <section className="grid gap-2" aria-label="A change waiting for your review">
      <ObjectiveCard objectiveId={objectiveId} revision={revision} />
      <div>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => control({ companyId, objectiveId, action: "discard_change" }))}>
          Discard this change
        </Button>
        <FormError message={error} />
      </div>
    </section>
  );
}

const STEP_LOOK: Record<string, { label: string; icon: typeof Check; tone: string }> = {
  pending: { label: "Not started", icon: CircleDashed, tone: "text-muted-foreground" },
  running: { label: "In progress", icon: RefreshCw, tone: "text-[#6838ef]" },
  waiting_owner: { label: "Waiting on you", icon: Hand, tone: "text-[#5126c7]" },
  done: { label: "Done", icon: Check, tone: "text-emerald-700 dark:text-emerald-300" },
  blocked: { label: "Blocked", icon: X, tone: "text-amber-700 dark:text-amber-300" },
  skipped: { label: "Not needed", icon: CircleDashed, tone: "text-muted-foreground" },
};

function TeamAndPlan({ plan, agents }: { plan: NonNullable<NonNullable<FunctionReturnType<typeof api.objectives.detail>>["plan"]>; agents: string[] }) {
  return (
    <Panel
      title="Team and plan"
      action={
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          {agents.map((agent) => (
            <span key={agent} className="inline-flex items-center gap-1">
              <AgentAvatar agent={agent as never} size="xs" /> {AGENT_NAME[agent as keyof typeof AGENT_NAME]}
            </span>
          ))}
        </span>
      }
    >
      <ol className="grid gap-0 p-2">
        {plan.steps.map((step) => {
          const look = STEP_LOOK[step.state] ?? STEP_LOOK.pending;
          const Icon = look.icon;
          return (
            <li key={step.key} className="grid grid-cols-[1.75rem_1fr_auto] items-start gap-2 rounded-lg px-2 py-2.5">
              <Icon className={cn("mt-0.5 size-4", look.tone)} aria-hidden />
              <span>
                <span className="block text-sm font-medium text-strong">{step.title}</span>
                <span className="block text-xs text-muted-foreground">{step.detail}</span>
                <details className="mt-1 text-xs text-muted-foreground">
                  <summary className="cursor-pointer select-none">How it&apos;s done</summary>
                  <p className="mt-1">Done when: {step.completion}</p>
                  {step.dependsOn.length ? <p>After: {step.dependsOn.map((key) => plan.steps.find((s) => s.key === key)?.title ?? key).join(", ")}</p> : null}
                </details>
              </span>
              <span className={cn("text-xs font-medium whitespace-nowrap", look.tone)}>{look.label}</span>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

function Activity({ objectiveId, now }: { objectiveId: Id<"objectives">; now: number }) {
  const { companyId } = useCompany();
  const { results, status, loadMore } = usePaginatedQuery(api.objectives.activity, { companyId, objectiveId }, { initialNumItems: 15 });
  return (
    <Panel title="Activity">
      {status === "LoadingFirstPage" ? (
        <div className="grid gap-2 p-4">
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      ) : results.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Nothing has happened yet.</p>
      ) : (
        <ol className="grid divide-y divide-border" aria-live="polite">
          {results.map((item) => (
            <li key={item.id} className="grid grid-cols-[1.25rem_1fr] gap-2 px-4 py-2.5">
              <span className={cn("mt-1.5 size-2 rounded-full", item.milestone ? "bg-[#6838ef]" : "bg-[#d9d2f3]")} aria-hidden />
              <span className="min-w-0">
                <span className={cn("block text-sm", item.milestone ? "font-medium text-strong" : "text-foreground")}>{item.words}</span>
                <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  <time dateTime={new Date(item.at).toISOString()}>{ago(item.at, now)}</time>
                  {item.actor.kind === "agent" && item.actor.agent ? <span>{AGENT_NAME[item.actor.agent]}</span> : null}
                  {item.href ? (
                    <Link href={item.href} className="font-medium text-brand-600 underline-offset-4 hover:underline">
                      Open the record
                    </Link>
                  ) : null}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
      {status === "CanLoadMore" ? (
        <div className="border-t border-border p-2">
          <Button size="sm" variant="ghost" onClick={() => loadMore(20)}>
            Show earlier
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}

function FollowUp({ title, lifecycle }: { title: string; lifecycle: string }) {
  const chat = useChat();
  const [text, setText] = useState("");
  const id = useId();
  if (lifecycle === "archived") return null;
  return (
    <Panel title="Ask or change something">
      <form
        className="grid gap-2 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!text.trim()) return;
          chat.ask(`About my objective "${title}": ${text.trim()}`);
          setText("");
        }}
      >
        <label htmlFor={id} className="sr-only">
          Ask about or change this objective
        </label>
        <textarea id={id} rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Why are we behind? · Move the date to April 2 · Pause until Monday" className="block w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-strong placeholder:text-muted-foreground/70 focus-visible:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500/30" />
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">Opens in Selestial AI. Questions change nothing; changes wait for your review.</p>
          <Button type="submit" size="sm" disabled={!text.trim()}>
            <SendIcon aria-hidden /> Ask
          </Button>
        </div>
      </form>
    </Panel>
  );
}

const CONTROL_LOOK: Record<Control, { label: string; confirm: string; icon: typeof Pause; variant: "outline" | "destructive-outline" }> = {
  pause: { label: "Pause", confirm: "Pause it", icon: Pause, variant: "outline" },
  resume: { label: "Resume", confirm: "Resume it", icon: Play, variant: "outline" },
  cancel: { label: "Stop objective", confirm: "Stop the objective", icon: X, variant: "destructive-outline" },
  archive: { label: "Archive", confirm: "Archive it", icon: X, variant: "outline" },
  discard_change: { label: "Discard change", confirm: "Discard", icon: X, variant: "outline" },
};

function Controls({ objectiveId, controls }: { objectiveId: Id<"objectives">; controls: Control[] }) {
  const [asking, setAsking] = useState<Control | null>(null);
  if (!controls.length) return null;
  return (
    <Panel title="Controls">
      <div className="grid gap-3 p-4">
        <div className="flex flex-wrap gap-2">
          {controls.map((action) => {
            const look = CONTROL_LOOK[action];
            const Icon = look.icon;
            return (
              <Button key={action} size="sm" variant={look.variant} onClick={() => setAsking(asking === action ? null : action)} aria-expanded={asking === action}>
                <Icon aria-hidden /> {look.label}
              </Button>
            );
          })}
        </div>
        {asking ? <ConfirmControl objectiveId={objectiveId} action={asking} onDone={() => setAsking(null)} /> : null}
      </div>
    </Panel>
  );
}

function ConfirmControl({ objectiveId, action, onDone }: { objectiveId: Id<"objectives">; action: Control; onDone: () => void }) {
  const { companyId } = useCompany();
  const effects = useQuery(api.objectives.controlEffects, { companyId, objectiveId, action });
  const control = useMutation(api.objectives.control);
  const [until, setUntil] = useState("");
  const { busy, error, run } = useRun();
  const look = CONTROL_LOOK[action];
  return (
    <div className="grid gap-2 rounded-xl border border-border bg-[#f8f9fc] p-3 dark:bg-white/5" role="group" aria-label={`Confirm: ${look.label}`}>
      <p className="text-sm font-medium text-strong">What happens</p>
      <ul className="list-disc pl-5 text-sm text-foreground">{effects === undefined ? <li>Loading…</li> : effects.map((line) => <li key={line}>{line}</li>)}</ul>
      {action === "pause" ? (
        <label className="grid gap-1 text-xs text-muted-foreground">
          Until (optional)
          <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className="min-h-9 w-fit rounded-lg border border-border bg-card px-2 text-sm text-strong" />
        </label>
      ) : null}
      <FormError message={error} />
      <div className="flex gap-2">
        <Button
          size="sm"
          variant={action === "cancel" ? "destructive" : "default"}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await control({ companyId, objectiveId, action, ...(action === "pause" && until ? { until: new Date(`${until}T00:00:00`).getTime() } : {}) });
              onDone();
            })
          }
        >
          {look.confirm}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Keep it as it is
        </Button>
      </div>
    </div>
  );
}

function Usage({ usage }: { usage: { runs: number; done: number; working: number; creditsUsed: number; cap: number | null; words: string | null } }) {
  return (
    <Panel title="Usage">
      <dl className="grid grid-cols-3 gap-2 p-4 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Agent runs</dt>
          <dd className="font-medium text-strong tabular-nums">{usage.runs}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Working now</dt>
          <dd className="font-medium text-strong tabular-nums">{usage.working}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Credits used</dt>
          <dd className="font-medium text-strong tabular-nums">
            {usage.creditsUsed}
            {usage.cap !== null ? <span className="text-muted-foreground"> of up to {usage.cap}</span> : null}
          </dd>
        </div>
      </dl>
      {usage.words ? <p className="px-4 pb-4 text-xs text-muted-foreground">{usage.words}</p> : null}
    </Panel>
  );
}

function Evidence({ objectiveId, now }: { objectiveId: Id<"objectives">; now: number }) {
  const { companyId } = useCompany();
  const rows = useQuery(api.objectives.evidence, { companyId, objectiveId });
  if (!rows?.length) return null;
  const counted = rows.filter((row) => row.counted);
  const other = rows.filter((row) => !row.counted && row.milestone !== "baseline");
  const baseline = rows.filter((row) => row.milestone === "baseline");
  return (
    <Panel title="Evidence">
      <div className="grid gap-4 p-4 text-sm">
        <EvidenceList title={`Counted (${counted.filter((r) => !r.reversedAt).length})`} rows={counted} now={now} />
        {other.length ? <EvidenceList title={`Progress along the way (${other.length})`} rows={other} now={now} /> : null}
        {baseline.length ? (
          <details>
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Already in scope when it started ({baseline.length})</summary>
            <EvidenceList title="" rows={baseline} now={now} />
          </details>
        ) : null}
      </div>
    </Panel>
  );
}

function EvidenceList({ title, rows, now }: { title: string; rows: { id: string; label: string; reason: string; eventAt: number; reversedAt: number | null; reversedReason: string | null }[]; now: number }) {
  return (
    <div className="grid gap-1.5">
      {title ? <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3> : null}
      {rows.length === 0 ? <p className="text-muted-foreground">Nothing yet.</p> : null}
      <ul className="grid gap-1.5">
        {rows.map((row) => (
          <li key={row.id} className={cn("grid gap-0.5", row.reversedAt && "opacity-70")}>
            <span className={cn("text-strong", row.reversedAt && "line-through")}>{row.label}</span>
            <span className="text-xs text-muted-foreground">
              {row.reversedAt ? `No longer counted: ${row.reversedReason ?? ""}` : row.reason} · {ago(row.eventAt, now)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function History({ history, now }: { history: { revision: number; state: string; reason: string; createdAt: number; activatedAt: number | null; title: string }[]; now: number }) {
  if (history.length < 2) return null;
  return (
    <Panel title="Versions">
      <ol className="grid divide-y divide-border">
        {history.map((item) => (
          <li key={item.revision} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
            <span>
              <span className="font-medium text-strong">Version {item.revision}</span> · {item.reason}
            </span>
            <span className="text-xs text-muted-foreground">
              {item.state === "active" ? "Running" : item.state === "draft" ? "Waiting for review" : item.state === "superseded" ? "Replaced" : "Discarded"} · {ago(item.activatedAt ?? item.createdAt, now)}
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
