"use client";

import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FormError, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { Markdown } from "@/components/app/chat/markdown";
import { AlertTriangle, Check, ChevronDown, ExternalLink, Hand, Search, WrenchIcon as Wrench, X } from "@/components/icons";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { Shown, type ShownItem } from "./display";

export type ThreadView = NonNullable<FunctionReturnType<typeof api.agentChat.thread>>;
export type RunView = NonNullable<ThreadView["messages"][number]["run"]>;
type Step = RunView["steps"][number];

/** "list_waiting_opportunities" → "List waiting opportunities". */
export function toolWords(name: string): string {
  const words = name.replace(/^t_/, "").replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const DECISION: Record<string, { words: string; tone: "good" | "info" | "warn" | "bad" | "quiet" }> = {
  read: { words: "Looked up", tone: "quiet" },
  executed: { words: "Done", tone: "good" },
  executed_reported: { words: "Done · in your feed", tone: "good" },
  proposed: { words: "Needs your approval", tone: "warn" },
  refused: { words: "Not allowed", tone: "bad" },
  blocked: { words: "Blocked", tone: "bad" },
  invalid: { words: "Couldn't use", tone: "bad" },
  error: { words: "Failed, nothing kept", tone: "bad" },
  repeated: { words: "Already done", tone: "quiet" },
};

const TONE = {
  good: "text-success bg-success/10 border-success/30",
  info: "text-brand-300 bg-brand-500/10 border-brand-500/30",
  warn: "text-warning-foreground bg-warning/10 border-warning/40",
  bad: "text-destructive bg-destructive/10 border-destructive/30",
  quiet: "text-muted-foreground bg-muted border-border",
} as const;

function ToolIcon({ step }: { step: Step }) {
  const tone = DECISION[step.decision ?? ""]?.tone ?? "quiet";
  const Icon = step.decision === "read" ? Search : step.decision === "proposed" ? Hand : tone === "good" ? Check : tone === "bad" ? AlertTriangle : Wrench;
  return (
    <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-md border", TONE[tone])}>
      <Icon className="size-3.5" aria-hidden />
    </span>
  );
}

function pretty(json: string | null): string | null {
  if (!json) return null;
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
}

/** One tool call: what it was, what the gate decided, and, opened, exactly what went in and came out. */
function ToolCard({ step }: { step: Step }) {
  const [open, setOpen] = useState(false);
  const decision = DECISION[step.decision ?? ""] ?? { words: step.decision ?? "", tone: "quiet" as const };
  const input = pretty(step.input);
  const output = pretty(step.output);
  return (
    <li className="live-enter">
      <div className="rounded-xl border border-border bg-card/60">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-brand-500">
          <ToolIcon step={step} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium text-strong">{toolWords(step.tool ?? "tool")}</span>
            {step.why && decision.tone !== "quiet" ? <span className="block truncate text-xs text-muted-foreground">{step.why}</span> : null}
          </span>
          <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium", TONE[decision.tone])}>{decision.words}</span>
          <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
        </button>
        {open ? (
          <div className="grid gap-2 border-t border-border px-2.5 py-2">
            {input ? (
              <div>
                <p className="text-[11px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">Input</p>
                <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-background/60 p-2 font-mono text-[11px] leading-relaxed text-silver">{input}</pre>
              </div>
            ) : null}
            {output ? (
              <div>
                <p className="text-[11px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">Result</p>
                <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-background/60 p-2 font-mono text-[11px] leading-relaxed text-silver">{output}</pre>
              </div>
            ) : null}
            <p className="text-[11px] text-muted-foreground">Names, emails and phone numbers are shortened in this log.</p>
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** An approval the agent asked for, decided right here. "Details" opens the full card (with Edit and approve). */
function InlineApproval({ approval }: { approval: NonNullable<Step["approval"]> }) {
  const { companyId, role } = useCompany();
  const decide = useMutation(api.approvals.decide);
  const open = useDetail();
  const { busy, error, run } = useRun();
  const pending = approval.status === "pending";
  return (
    <div className={cn("live-enter rounded-2xl border p-3", pending ? "border-warning/50 bg-warning/5 shadow-[0_0_0_4px_rgba(240,180,92,0.06)]" : "border-border bg-card/60")}>
      <div className="flex items-start gap-2.5">
        <span className={cn("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border", pending ? TONE.warn : approval.status === "approved" ? TONE.good : TONE.quiet)}>
          {pending ? <Hand className="size-3.5" aria-hidden /> : approval.status === "approved" ? <Check className="size-3.5" aria-hidden /> : <X className="size-3.5" aria-hidden />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-muted-foreground">{pending ? "Wants your approval" : approval.status === "approved" ? "You approved" : "Decided"}</p>
          <p className="mt-0.5 text-sm leading-relaxed whitespace-pre-wrap text-strong">{approval.summary}</p>
        </div>
      </div>
      {pending ? (
        canManage(role) ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <HoldButton label="Hold to approve" holdingLabel="Keep holding" busy={busy} onConfirm={() => void run(() => decide({ companyId, approvalId: approval.id, decision: "approved" }))} />
            <button type="button" disabled={busy} onClick={() => void run(() => decide({ companyId, approvalId: approval.id, decision: "skipped" }))} className="h-9 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-strong disabled:opacity-50">
              Skip
            </button>
            <button type="button" onClick={() => open({ kind: "approval", id: approval.id })} className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-brand-300 hover:bg-brand-500/10">
              Edit or see details <ExternalLink className="size-3.5" aria-hidden />
            </button>
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">Owners and Managers decide approvals.</p>
        )
      ) : null}
      <FormError message={error} />
    </div>
  );
}

function seconds(from: number, to: number): string {
  const s = Math.max(1, Math.round((to - from) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** What the agent is saying right now, in words, while it works. */
function liveLine(run: RunView): string {
  const last = run.steps.at(-1);
  if (!last) return "Thinking";
  if (last.kind === "tool" && last.tool) return `${toolWords(last.tool)}`;
  return "Thinking";
}

/**
 * One answer: the work (collapsed into "Worked for N steps" once done) above the agent's words, with what its
 * tools showed and any approval it asked for in the open, never hidden in the work.
 */
export function RunBlock({ run }: { run: RunView }) {
  const active = run.status === "queued" || run.status === "running";
  const [expanded, setExpanded] = useState(false);
  const tools = run.steps.filter((step) => step.kind === "tool");
  const shown = run.steps.flatMap((step) => step.display as ShownItem[]);
  const approvals = run.steps.flatMap((step) => (step.approval ? [step.approval] : []));
  const narration = run.steps.filter((step) => step.kind === "model" && step.text).map((step) => step.text!);
  // While working the agent's own words so far are its answer in progress; once done its last words are.
  const answer = run.result ?? (active ? (narration.at(-1) ?? null) : null);
  const showWork = active || expanded;
  // How long it worked: to its end, or to its last step while it waits on you (never counting the wait).
  const lastAt = run.finishedAt ?? run.steps.at(-1)?.at ?? null;
  const worked = lastAt && lastAt >= run.startedAt ? seconds(run.startedAt, lastAt) : null;
  return (
    <div className="grid gap-2.5">
      {tools.length > 0 || active ? (
        <div>
          <button type="button" onClick={() => setExpanded((v) => !v)} disabled={active} aria-expanded={showWork} className="inline-flex items-center gap-1.5 rounded-full px-1 py-0.5 text-xs text-muted-foreground hover:text-strong disabled:hover:text-muted-foreground">
            {active ? (
              <>
                <span className="agent-typing inline-flex items-center gap-0.5 text-brand-300" aria-hidden>
                  <span />
                  <span />
                  <span />
                </span>
                <span className="live-shimmer-text font-medium" role="status">
                  {liveLine(run)}
                </span>
              </>
            ) : (
              <>
                <Wrench className="size-3.5" aria-hidden />
                <span>
                  Worked for {tools.length} step{tools.length === 1 ? "" : "s"}
                  {worked ? ` · ${worked}` : ""}
                </span>
                <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} aria-hidden />
              </>
            )}
          </button>
          {showWork && tools.length > 0 ? (
            <ol className="mt-2 grid gap-1.5 border-l border-border pl-3">
              {run.steps.map((step) =>
                step.kind === "tool" ? (
                  <ToolCard key={step.id} step={step} />
                ) : step.text && !active ? (
                  <li key={step.id} className="text-xs leading-relaxed text-muted-foreground">
                    {step.text}
                  </li>
                ) : null,
              )}
            </ol>
          ) : null}
        </div>
      ) : null}
      {shown.length ? <Shown items={shown} /> : null}
      {approvals.map((approval) => (
        <InlineApproval key={approval.id} approval={approval} />
      ))}
      {answer ? <Markdown source={answer} streaming={active} className="text-[15px] leading-relaxed" /> : null}
      {run.status === "waiting_approval" && !answer ? <p className="text-sm text-muted-foreground">I&apos;ll go on once you decide.</p> : null}
      {(run.status === "failed" || run.status === "stopped") && run.error ? (
        <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {run.status === "stopped" ? "Stopped: " : "Couldn't finish: "}
          {run.error}
        </p>
      ) : null}
    </div>
  );
}
