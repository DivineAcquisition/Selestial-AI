"use client";

/**
 * How one outcome's real state is shown, the same in the setup wizard, on Home and on an agent's page. Everything comes
 * from the server's one read model (convex/setupStatus.ts overview): a stage, the records that exist, what is in the
 * way and the one fix for it. Nothing here estimates, counts down or animates by itself.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { StatusPill, type StatusTone } from "@/components/app/agentic/status";
import { useCompany } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { ArrowUpRight, CircleAlertIcon, Eye, RefreshCw } from "@/components/icons";
import { Button } from "@/components/ui/button";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { AgentId } from "@/components/app/agent";

export type Overview = FunctionReturnType<typeof api.setupStatus.overview>;
export type Outcome = Overview["outcomes"][number];
type Evidence = Outcome["evidence"][number];
type Retry = NonNullable<Outcome["retry"]>;

export const avatarOf = (outcome: Pick<Outcome, "agent">) => outcome.agent as AgentId;

const TONE: Record<Outcome["stage"], StatusTone> = {
  not_chosen: "neutral",
  planned: "neutral",
  queued: "neutral",
  processing: "working",
  awaiting_input: "attention",
  awaiting_connection: "attention",
  ready_for_review: "info",
  done: "done",
  checked: "done",
  removed: "attention",
  failed: "failed",
  paused: "neutral",
  needs_plan: "neutral",
  unavailable: "neutral",
  no_room: "neutral",
  deferred: "neutral",
};

export function StagePill({ outcome }: { outcome: Pick<Outcome, "stage" | "stageWords"> }) {
  return <StatusPill tone={TONE[outcome.stage]} label={outcome.stageWords} icon={outcome.stage === "ready_for_review" ? Eye : undefined} />;
}

const STATE_WORDS: Record<Evidence["state"], string> = { draft: "Private draft", reviewed: "Reviewed", published: "Live", decision: "Your decision", decided: "Decided", info: "Checked" };

/** What a record's count counts. One without words here shows no number. */
const COUNT_WORDS: Record<string, [string, string]> = { proposed_answers: ["answer", "answers"], applicants: ["applicant", "applicants"], follow_up_drafts: ["message", "messages"], coverage_plan: ["uncovered visit", "uncovered visits"], retention_cases: ["customer", "customers"], follow_up_plan: ["past customer", "past customers"], checklist_item: ["item", "items"] };

/** One record, with its own state. "New" and "already yours" are told apart, so nothing found is shown as made. */
export function EvidenceRow({ item, by, onOpen }: { item: Evidence; /** Whose it is, where rows from several agents are listed together. */ by?: string; onOpen?: (href: string, key: string) => void }) {
  const href = item.state === "decision" && item.fix ? item.fix.href : item.href;
  const label = item.state === "decision" ? (item.fix?.label ?? "Decide") : item.state === "info" ? "See it" : "Open";
  return (
    <li className="grid gap-1 rounded-lg bg-brand-subtle px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 flex-1 basis-40">
          <span className="block font-medium break-words text-strong">{item.label}</span>
          <span className="block text-xs text-muted-foreground">
            {by ? `${by} · ` : ""}
            {STATE_WORDS[item.state]}
            {item.role === "asset" ? (item.made === "new" ? " · made for you" : " · already yours, left as it was") : ""}
            {item.count && COUNT_WORDS[item.kind] ? ` · ${item.count} ${COUNT_WORDS[item.kind][item.count === 1 ? 0 : 1]}` : ""}
          </span>
        </span>
        <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" aria-label={`${label}: ${item.label}`} render={<Link href={href} />} onClick={onOpen ? (event) => { event.preventDefault(); onOpen(href, item.kind); } : undefined}>
          {label}
          <ArrowUpRight className="size-3.5" aria-hidden />
        </Button>
      </div>
      {item.notes.length ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer rounded font-medium text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-500">What to know ({item.notes.length})</summary>
          <ul className="mt-1 grid list-disc gap-0.5 pl-4">
            {item.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </li>
  );
}

/** Tries one failed or waiting part again, or makes a deleted draft again, through the worker that owns it. Finished work is never redone. */
export function RetryButton({ retry, stage, label, variant = "outline" }: { retry: Retry; stage: Outcome["stage"]; label?: string; variant?: "outline" | "primary" }) {
  const { companyId } = useCompany();
  const again = useMutation(api.setup.retryBuildItem);
  const retryTask = useMutation(api.activation.retry);
  const remake = useMutation(api.setupStatus.remake);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const taskId = retry.kind === "activation" ? (retry.taskId as Id<"activationTasks">) : null;
    const call = retry.kind === "configure" ? again({ companyId, configureKind: retry.outputKind }) : stage === "removed" ? remake({ companyId, taskId: taskId! }) : retryTask({ companyId, taskId: taskId! });
    call.catch((caught: unknown) => setError(messageOf(caught))).finally(() => setBusy(false));
  };
  return (
    <>
      <Button variant={variant} size="sm" className="min-h-11 sm:min-h-8" loading={busy} onClick={run}>
        <RefreshCw aria-hidden className="size-3.5" />
        {label ?? (stage === "removed" ? "Prepare it again" : stage === "failed" ? "Try again" : "Check again")}
      </Button>
      {error ? (
        <span role="alert" className="basis-full text-xs text-destructive-foreground">
          {error}
        </span>
      ) : null}
    </>
  );
}

/** What stands in the way of one part, with its fix. The rest of the outcome's work is unaffected and says so by being listed. */
export function IssueList({ outcome, onOpen }: { outcome: Outcome; onOpen?: (href: string, key: string) => void }) {
  if (!outcome.issues.length) return null;
  return (
    <ul className="grid gap-1.5" aria-label={`What ${outcome.agentName} needs`}>
      {outcome.issues.map((issue) => (
        <li key={issue.key} className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm">
          <CircleAlertIcon className="size-4 shrink-0 text-warning-foreground" aria-hidden />
          <span className="min-w-0 flex-1 basis-48">
            <span className="block font-medium text-strong">{issue.title}</span>
            <span className="block text-xs text-muted-foreground">{issue.words}</span>
          </span>
          {issue.action ? (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<Link href={issue.action.href} />} onClick={onOpen ? (event) => { event.preventDefault(); onOpen(issue.action!.href, issue.key); } : undefined}>
              {issue.action.label}
            </Button>
          ) : null}
          {issue.retry ? <RetryButton retry={issue.retry} stage={issue.state === "failed" ? "failed" : "awaiting_input"} /> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * Says a change of state once, when the record changes: "Sales: ready for review." Nothing is said on first load, and
 * several changes arriving together are one announcement.
 */
export function useStageAnnouncements(outcomes: readonly Pick<Outcome, "id" | "agentName" | "stage" | "stageWords" | "chosen">[] | undefined): string {
  const before = useRef<Map<string, string> | null>(null);
  const [words, setWords] = useState("");
  useEffect(() => {
    if (!outcomes) return;
    const now = new Map(outcomes.filter((row) => row.chosen).map((row) => [row.id as string, row.stage as string]));
    const last = before.current;
    before.current = now;
    if (!last) return;
    const changed = outcomes.filter((row) => row.chosen && last.has(row.id) && last.get(row.id) !== row.stage && row.stage !== "queued");
    if (!changed.length) return;
    // The announcement is for this render's change only; the next change replaces it.
    const timer = setTimeout(() => setWords(changed.map((row) => `${row.agentName}: ${row.stageWords.toLowerCase()}.`).join(" ")), 0);
    return () => clearTimeout(timer);
  }, [outcomes]);
  return words;
}
