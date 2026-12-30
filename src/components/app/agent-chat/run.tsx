"use client";

import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FormError, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { WrittenMarkdown } from "@/components/app/chat/markdown";
import { AlertTriangle, Check, ChevronDown, CodeIcon as Code, ExternalLink, Hand, Hourglass, Loader2, Search, WrenchIcon as Wrench, X } from "@/components/icons";
import { Arrive, Fold } from "@/components/motion/arrive";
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

/** How each gate decision reads next to a step, and its tone. */
const DECISION: Record<string, { words: string; tone: "good" | "info" | "warn" | "bad" | "quiet" }> = {
  read: { words: "Looked up", tone: "good" },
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

type Tone = keyof typeof TONE;

/** The round marker on the timeline: a check once done, a hand when it waits on you, a spinner while it runs. */
function Marker({ tone, running, icon: Icon }: { tone: Tone; running?: boolean; icon: typeof Check }) {
  return (
    <span className={cn("relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border bg-background", running ? TONE.info : TONE[tone])}>
      {running ? <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden /> : <Icon className="size-3.5" aria-hidden />}
    </span>
  );
}

function markerIcon(decision: string | null, tone: Tone): typeof Check {
  if (decision === "read") return Search;
  if (decision === "proposed") return Hand;
  if (tone === "good" || tone === "quiet") return Check;
  if (tone === "bad") return AlertTriangle;
  return Wrench;
}

function pretty(json: string | null): string | null {
  if (!json) return null;
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
}

/** A few facts as a two-column list: "Customer · Dana Ortiz". */
function Facts({ heading, items }: { heading: string; items: { label: string; value: string }[] }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="text-xs font-semibold text-muted-foreground">{heading}</p>
      <dl className="mt-1 grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        {items.map((item, index) => (
          <div key={`${item.label}${index}`} className="contents">
            <dt className="truncate text-muted-foreground">{item.label}</dt>
            <dd className="min-w-0 break-words text-strong">{item.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * One action on the timeline, in words: what it did ("Created a task"), the result's own summary under it, and,
 * opened, what it used and what came back as plain facts. The exact JSON stays one more click away.
 */
function StepRow({ step, last }: { step: Step; last: boolean }) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState(false);
  const decision = DECISION[step.decision ?? ""] ?? { words: step.decision ?? "", tone: "quiet" as const };
  const words = step.words ?? { title: toolWords(step.tool ?? "tool"), detail: step.why, inputFacts: [], resultFacts: [] };
  const input = pretty(step.input);
  const output = pretty(step.output);
  const hasMore = words.inputFacts.length > 0 || words.resultFacts.length > 0 || !!input || !!output;
  const flagged = decision.tone === "bad" || decision.tone === "warn";
  return (
    <Arrive as="li" className="relative flex gap-2.5 pb-2.5">
      {!last ? <span className="absolute top-6 bottom-0 left-3 w-px bg-border" aria-hidden /> : null}
      <Marker tone={decision.tone} icon={markerIcon(step.decision, decision.tone)} />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={() => hasMore && setOpen((v) => !v)}
          aria-expanded={hasMore ? open : undefined}
          className={cn("flex w-full items-start gap-2 rounded-md text-left focus-visible:outline-2 focus-visible:outline-brand-500", hasMore ? "cursor-pointer" : "cursor-default")}
        >
          <span className="min-w-0 flex-1 pt-0.5">
            <span className="block text-xs leading-snug font-medium text-strong">{words.title}</span>
            {words.detail ? <span className={cn("mt-0.5 block text-xs leading-snug", flagged ? TONE[decision.tone].split(" ")[0] : "text-muted-foreground")}>{words.detail}</span> : null}
          </span>
          {flagged ? <span className={cn("mt-0.5 shrink-0 rounded-full border px-2 py-0.5 text-2xs font-medium", TONE[decision.tone])}>{decision.words}</span> : null}
          {hasMore ? <ChevronDown className={cn("mt-1 size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden /> : null}
        </button>
        {open ? (
          <div className="mt-2 grid gap-2.5 rounded-xl border border-border bg-card/60 p-2.5">
            <Facts heading="Used" items={words.inputFacts} />
            <Facts heading="Result" items={words.resultFacts} />
            {input || output ? (
              <div>
                <button type="button" onClick={() => setRaw((v) => !v)} aria-expanded={raw} className="inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground hover:text-strong">
                  <Code className="size-3" aria-hidden /> {raw ? "Hide technical details" : "Show technical details"}
                </button>
                {raw ? (
                  <div className="mt-1.5 grid gap-1.5">
                    {input ? <pre className="max-h-48 overflow-auto rounded-lg bg-background/60 p-2 font-mono text-2xs leading-relaxed text-silver">{input}</pre> : null}
                    {output ? <pre className="max-h-48 overflow-auto rounded-lg bg-background/60 p-2 font-mono text-2xs leading-relaxed text-silver">{output}</pre> : null}
                    <p className="text-2xs text-muted-foreground">Names, emails and phone numbers are shortened in this log.</p>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </Arrive>
  );
}

/** What a decision came to. Approved is not done: it is still to happen until the record says it was carried out, or that it wasn't. */
export function outcomeOf(approval: NonNullable<Step["approval"]>): { words: string; tone: Tone; icon: typeof Check } {
  if (approval.status === "pending") return { words: "Wants your approval", tone: "warn", icon: Hand };
  if (approval.status === "skipped") return { words: "Skipped. Nothing was done.", tone: "quiet", icon: X };
  if (approval.status === "expired") return { words: "Ran out of time. Nothing was done.", tone: "quiet", icon: X };
  if (!approval.carriedOut) return { words: "Approved. Not carried out yet.", tone: "info", icon: Hourglass };
  return approval.carriedOut.ok ? { words: "Approved and carried out", tone: "good", icon: Check } : { words: "Approved, but it wasn't carried out", tone: "bad", icon: AlertTriangle };
}

/** An approval the agent asked for, decided right here. "Details" opens the full card (with Edit and approve). */
function InlineApproval({ approval }: { approval: NonNullable<Step["approval"]> }) {
  const { companyId, role } = useCompany();
  const decide = useMutation(api.approvals.decide);
  const open = useDetail();
  const { busy, error, run } = useRun();
  const pending = approval.status === "pending";
  const outcome = outcomeOf(approval);
  const Icon = outcome.icon;
  return (
    <Arrive data-approval={approval.status} className={cn("rounded-2xl border p-3", pending ? "border-warning/50 bg-card shadow-[0_0_0_4px_rgba(240,180,92,0.06)]" : "border-border bg-card")}>
      <div className="flex items-start gap-2.5">
        <span className={cn("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border", TONE[outcome.tone])}>
          <Icon className="size-3.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-muted-foreground">{outcome.words}</p>
          <p className="mt-0.5 text-sm leading-relaxed whitespace-pre-wrap text-strong">{approval.summary}</p>
          {/* Approving is of all of this, so it is read here before the press, never behind "details". */}
          {pending && approval.whole ? <p className="mt-2 max-h-96 overflow-y-auto rounded-xl bg-muted/60 p-3 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground">{approval.whole}</p> : null}
          {!pending && approval.carriedOut && !approval.carriedOut.ok ? <p className="mt-1 text-sm text-destructive-foreground">{approval.carriedOut.detail}</p> : null}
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
    </Arrive>
  );
}

function seconds(from: number, to: number): string {
  const s = Math.max(1, Math.round((to - from) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/**
 * What the agent is doing right now, in words: the action it asked for that has not come back yet ("Creating a
 * task"), or "Thinking" between actions. Never the model's own interim words.
 */
export function nowDoing(run: RunView): string {
  let lastTurn = -1;
  run.steps.forEach((step, index) => {
    if (step.kind === "model") lastTurn = index;
  });
  if (run.live) return "Writing the answer";
  if (lastTurn < 0) return "Getting started";
  const asked = run.steps[lastTurn].asked ?? [];
  const back = run.steps.slice(lastTurn + 1).filter((step) => step.kind === "tool").length;
  return asked[back] ?? "Thinking";
}

/**
 * The words of the answer so far: what is being written, then the turn just recorded if it asked for nothing more (it is
 * the answer, about to be settled), then the answer itself. One text all along, so it never leaves the page and returns.
 */
export function wordsOf(run: RunView): string | null {
  if (run.result) return run.result;
  if (run.status !== "running") return null;
  const last = run.steps.at(-1);
  return run.live ?? (last?.kind === "model" && !last.asked?.length ? last.text : null);
}

/**
 * One answer: the work as a timeline of plain actions (live while it runs, collapsed once done), what its tools
 * showed and any approval it asked for in the open, then the agent's answer. The model's interim words are not
 * shown: they read as the answer before the work is done, and "I can't" right before it does is a contradiction.
 */
export function RunBlock({ run, hideResults, compactWork }: { run: RunView; hideResults?: boolean; compactWork?: boolean }) {
  const active = run.status === "queued" || run.status === "running";
  // Open while it waits on you, so you see what it did before you decide.
  const [expanded, setExpanded] = useState(run.status === "waiting_approval");
  const tools = run.steps.filter((step) => step.kind === "tool");
  const shown = run.steps.flatMap((step) => step.display as ShownItem[]).filter((item) => item.kind !== "collab");
  const approvals = run.steps.flatMap((step) => (step.approval ? [step.approval] : []));
  const answer = run.result;
  const words = wordsOf(run);
  // Beside a work preview that already shows each step, the conversation keeps only what is running now.
  const showWork = (active && !compactWork) || expanded;
  // How long it worked: to its end, or to its last step while it waits on you (never counting the wait).
  const lastAt = run.finishedAt ?? run.steps.at(-1)?.at ?? null;
  const worked = lastAt && lastAt >= run.startedAt ? seconds(run.startedAt, lastAt) : null;
  const doing = active ? nowDoing(run) : null;
  const preview = tools
    .slice(-3)
    .map((step) => step.words?.title ?? toolWords(step.tool ?? "tool"))
    .join(" · ");
  return (
    <div className="grid gap-2.5">
      {tools.length > 0 || active ? (
        <div>
          {active ? null : (
            <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={showWork} className="inline-flex max-w-full items-center gap-1.5 rounded-full px-1 py-0.5 text-xs text-muted-foreground hover:text-strong">
              <Wrench className="size-3.5 shrink-0" aria-hidden />
              <span className="shrink-0">
                Worked for {tools.length} step{tools.length === 1 ? "" : "s"}
                {worked ? ` · ${worked}` : ""}
              </span>
              {!expanded && preview ? <span className="hidden min-w-0 truncate text-muted-foreground/80 sm:inline">— {preview}</span> : null}
              <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-180")} aria-hidden />
            </button>
          )}
          {active && compactWork ? (
            <p className="flex items-center gap-2.5">
              <Marker tone="info" running icon={Wrench} />
              <span className="live-shimmer-text text-xs font-medium text-brand-300" role="status">
                {doing} · {tools.length} step{tools.length === 1 ? "" : "s"} so far, shown in the preview
              </span>
            </p>
          ) : null}
          <Fold open={showWork}>
            <ol className={cn("grid", active ? "" : "mt-2")} aria-label="What the agent did">
              {tools.map((step, index) => (
                <StepRow key={step.id} step={step} last={index === tools.length - 1 && !active} />
              ))}
              {active ? (
                <li className="relative flex items-center gap-2.5 pb-1">
                  <Marker tone="info" running icon={Wrench} />
                  <span className="live-shimmer-text text-xs font-medium text-brand-300" role="status">
                    {doing}
                  </span>
                </li>
              ) : null}
            </ol>
          </Fold>
        </div>
      ) : null}
      {!hideResults && shown.length ? <Shown items={shown} /> : null}
      {approvals.map((approval) => (
        <InlineApproval key={approval.id} approval={approval} />
      ))}
      {/* While it is being written, screen readers hear the status line above, not every word. */}
      {words ? (
        <div aria-hidden={answer ? undefined : true}>
          <WrittenMarkdown source={words} writing={!answer} className="text-[15px] leading-relaxed" />
        </div>
      ) : null}
      {run.status === "waiting_approval" && !answer ? <p className="text-sm text-muted-foreground">Waiting for your approval above. I&apos;ll carry on once you decide.</p> : null}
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
