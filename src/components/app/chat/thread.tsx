"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { motion } from "motion/react";
import { useCalm } from "@/components/motion/preferences";
import Link from "next/link";
import { Component, useEffect, useMemo, useRef, useState } from "react";

import { useChat } from "@/components/app/chat/chat-context";
import { Composer, type Outgoing } from "@/components/app/chat/composer";
import { Markdown } from "@/components/app/chat/markdown";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { messageOf } from "@/components/app/form";
import { useAgentChat } from "@/components/app/agent-chat/panel";
import { PlanCard } from "@/components/app/plans/plan-workspace";
import { ObjectivePlanCard } from "@/components/app/objectives/plan-card";
import { Listening } from "@/components/app/chat/listening";
import { AgentOrb, SelestialOrb, type Activity } from "@/components/app/agent-chat/orb";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleSlash,
  Copy,
  FileText,
  Hand,
  Hourglass,
  Info,
  Lightbulb,
  Lock,
  RotateCcw,
  Sparkles,
  TriangleAlert,
  X,
  type LucideIcon,
} from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { newClientKey, money, SPECIALIST_NAMES, STARTERS, STEP_WORDS, toolWords, type StepStatus } from "@/lib/app/chat/session";
import { startersFor, type PageStarters } from "@/lib/app/chat/starters";
import { WORKFLOW } from "@/lib/app/agreements";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useDockLift } from "@/components/app/layout";
import { copiedLabel, useCopy } from "@/lib/app/clipboard";

type Thread = FunctionReturnType<typeof api.chat.thread>;
type Message = Thread["messages"][number];
type Part = Message["parts"][number];
type Step = { stepId: string; tool: string; agent: string | null; status: StepStatus; summary: string | null; preview: { summary: string; lines: string[] } | null; link: { href: string; label: string } | null; record: { kind: "job" | "approval" | "task"; id: string } | null; result: string | null; mine: boolean };
type AgreementCardData = { agreementId: string; title: string; workflow: string; currentVersion: number; typeLabel: string };
type Artifact = { artifactId: string; title: string; kind: string; state: string; currentVersion: number };

// ── Small pieces ─────────────────────────────────────────────────────────────────────────────────

function Avatar({ live }: { live?: boolean }) {
  return <SelestialOrb activity={live ? "working" : "idle"} size="sm" className="mt-0.5" />;
}

export function Thinking() {
  const calm = useCalm();
  return (
    <span className="inline-flex h-9 w-16 items-center justify-center gap-1 rounded-2xl rounded-tl-md bg-muted" role="status" aria-label="Thinking">
      {[0, 1, 2].map((index) => (
        <motion.span key={index} className="size-1.5 rounded-full bg-muted-foreground" animate={calm ? { opacity: 1, y: 0 } : { opacity: [0.3, 1, 0.3], y: [0, -2, 0] }} transition={calm ? { duration: 0 } : { duration: 1, repeat: Infinity, delay: index * 0.15 }} />
      ))}
    </span>
  );
}

const STEP_LOOK: Record<StepStatus, { icon: LucideIcon | null; ring: string }> = {
  running: { icon: null, ring: "border-brand-500/40 bg-brand-500/10 text-brand-300" },
  done: { icon: Check, ring: "border-success/50 bg-success/10 text-success" },
  proposed: { icon: Hourglass, ring: "border-info/50 bg-info/10 text-info" },
  awaiting_approval: { icon: Hand, ring: "border-warning/60 bg-warning/15 text-warning" },
  refused: { icon: CircleSlash, ring: "border-destructive/40 bg-destructive/10 text-destructive" },
  unavailable: { icon: Lock, ring: "border-border bg-muted text-muted-foreground" },
  rejected: { icon: X, ring: "border-border bg-muted text-muted-foreground" },
  expired: { icon: TriangleAlert, ring: "border-warning/50 bg-warning/10 text-warning" },
  failed: { icon: TriangleAlert, ring: "border-destructive/40 bg-destructive/10 text-destructive" },
  cancelled: { icon: X, ring: "border-border bg-muted text-muted-foreground" },
};

function StepMark({ status }: { status: StepStatus }) {
  const look = STEP_LOOK[status];
  const Icon = look.icon;
  return (
    <span className={cn("relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border", look.ring)} aria-hidden>
      {Icon ? <Icon className="size-3.5" /> : <Spinner className="size-3.5" />}
      {status === "running" || status === "awaiting_approval" ? <span className={cn("live-pulse absolute -inset-1 -z-10 rounded-full", status === "running" ? "bg-brand-500/20" : "bg-warning/25")} /> : null}
    </span>
  );
}

/** The calculator's result, as a table with the formulas behind it. */
function PricingResult({ raw }: { raw: string }) {
  const parsed = useMemo(() => {
    try {
      return JSON.parse(raw) as { scenarios?: { name: string; laborHours: number; elapsedHours: number | null; totalCostCents: number; priceAtMarginCents: number | null; priceAtMarkupCents: number | null; checks: { basis: string; marginPercent: number; markupPercent: number }[]; formulas: string[]; assumptions: string[]; monthly: { visits: number; priceAtMarginCents: number | null } | null }[]; value?: number; expression?: string };
    } catch {
      return null;
    }
  }, [raw]);
  if (!parsed) return null;
  if (parsed.expression !== undefined) return <p className="mt-1 font-mono text-xs text-muted-foreground">{`${parsed.expression} = ${parsed.value}`}</p>;
  if (!parsed.scenarios?.length) return null;
  return (
    <div className="mt-2 grid gap-2">
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-left text-xs tabular-nums">
          <thead className="bg-muted/60 text-muted-foreground">
            <tr>
              <th scope="col" className="px-2.5 py-1.5 font-medium">Scenario</th>
              <th scope="col" className="px-2.5 py-1.5 font-medium">Labor-hours</th>
              <th scope="col" className="px-2.5 py-1.5 font-medium">On the clock</th>
              <th scope="col" className="px-2.5 py-1.5 font-medium">Cost</th>
              <th scope="col" className="px-2.5 py-1.5 font-medium">Price</th>
              <th scope="col" className="px-2.5 py-1.5 font-medium">Margin / markup</th>
            </tr>
          </thead>
          <tbody>
            {parsed.scenarios.map((row) => {
              const price = row.priceAtMarginCents ?? row.priceAtMarkupCents;
              const check = row.checks[0];
              return (
                <tr key={row.name} className="border-t border-border">
                  <td className="px-2.5 py-1.5 font-medium text-strong">{row.name}</td>
                  <td className="px-2.5 py-1.5">{row.laborHours}</td>
                  <td className="px-2.5 py-1.5">{row.elapsedHours === null ? "—" : `${Math.round(row.elapsedHours * 100) / 100} h`}</td>
                  <td className="px-2.5 py-1.5">{money(row.totalCostCents)}</td>
                  <td className="px-2.5 py-1.5 font-semibold text-strong">
                    {price === null ? "—" : money(price)}
                    {row.monthly?.priceAtMarginCents ? <span className="block text-2xs font-normal text-muted-foreground">{money(row.monthly.priceAtMarginCents)} / month</span> : null}
                  </td>
                  <td className="px-2.5 py-1.5">{check ? `${check.marginPercent}% / ${check.markupPercent}%` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <details className="group text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none font-medium text-brand-300 hover:text-brand-200">Show the formulas and assumptions</summary>
        <ul className="mt-1.5 grid gap-0.5 font-mono text-2xs leading-relaxed">
          {parsed.scenarios.flatMap((row) => [...row.formulas, ...row.assumptions.map((line) => `Assumed: ${line}`)].map((line, index) => <li key={`${row.name}-${index}`}>{line}</li>))}
        </ul>
      </details>
    </div>
  );
}

/** A step the person must approve: the exact effect, and two buttons. The approval is bound to what is shown. */
function ApprovalCard({ step }: { step: Step }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.chat.decideStep);
  const [busy, setBusy] = useState<"approve" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answer = async (approve: boolean) => {
    setBusy(approve ? "approve" : "decline");
    setError(null);
    try {
      await decide({ companyId, stepId: step.stepId, approve });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="mt-2 rounded-xl border border-brand-500/30 bg-gradient-to-br from-brand-500/[0.08] to-transparent p-3.5">
      <p className="flex items-center gap-1.5 text-2xs font-semibold text-warning-foreground">
        <Hand className="size-3.5" aria-hidden /> Needs your approval
      </p>
      <p className="mt-1.5 text-sm font-semibold text-strong">{step.preview?.summary}</p>
      {step.preview?.lines.length ? (
        <ul className="mt-1.5 grid gap-1 text-xs leading-relaxed text-muted-foreground">
          {step.preview.lines.map((line) => (
            <li key={line} className="flex gap-2">
              <ArrowRight className="mt-1 size-3 shrink-0 text-brand-300" aria-hidden />
              {line}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {step.mine ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="gradient" size="sm" loading={busy === "approve"} disabled={busy !== null} onClick={() => void answer(true)}>
            Approve
          </Button>
          <Button variant="ghost" size="sm" loading={busy === "decline"} disabled={busy !== null} onClick={() => void answer(false)}>
            Decline
          </Button>
          <span className="text-2xs text-muted-foreground">Checked again when you approve. If anything changed, nothing is done.</span>
        </div>
      ) : null}
    </div>
  );
}

/** The work the assistant did for one reply, step by step, from the record. */
function WorkLog({ steps }: { steps: Step[] }) {
  const open = useDetail();
  const working = steps.some((step) => step.status === "running");
  const waiting = steps.some((step) => step.status === "awaiting_approval");
  const [expanded, setExpanded] = useState<boolean | null>(null);
  // Folded once the work is done, like an agent's "Worked for N steps"; open while it runs or waits on you.
  const shown = expanded ?? (working || waiting || steps.length === 1);
  const specialists = [...new Set(steps.map((step) => step.agent).filter((agent): agent is string => Boolean(agent)))];
  const handoffs = steps.filter((step) => step.tool === "hand_to_agent" && step.status === "done" && handoffOf(step));
  return (
    <div className="grid gap-2">
    <section aria-label="Work done for this answer" className="overflow-hidden rounded-2xl border border-border bg-card/70">
      <button type="button" onClick={() => setExpanded(!shown)} aria-expanded={shown} className={cn("flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-brand-500", shown && "border-b border-border")}>
        <Sparkles className="size-3.5 text-brand-300" aria-hidden />
        <span className={cn("font-medium text-strong", working && "live-shimmer-text")}>{working ? "Working" : `${steps.length} step${steps.length === 1 ? "" : "s"}`}</span>
        {specialists.length ? <span className="min-w-0 flex-1 truncate text-muted-foreground">· with {specialists.map((agent) => SPECIALIST_NAMES[agent] ?? agent).join(", ")}</span> : <span className="flex-1" />}
        <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", shown && "rotate-180")} aria-hidden />
      </button>
      {shown ? (
      <ol className="grid px-3.5 py-2.5">
        {steps.map((step, index) => (
          <li key={step.stepId} className="relative flex gap-3 pb-3 last:pb-0">
            {index < steps.length - 1 ? <span className={cn("absolute top-6 left-[11px] h-[calc(100%-1.5rem)] w-0.5", step.status === "done" ? "bg-success/40" : "bg-border")} aria-hidden /> : null}
            <StepMark status={step.status} />
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                <span className={cn("font-medium text-strong", step.status === "running" && "live-shimmer-text")}>{toolWords(step.tool, step.status)}</span>
                {step.agent ? <span className="rounded-full border border-brand-500/30 bg-brand-500/10 px-1.5 py-px text-2xs font-semibold text-brand-300">{SPECIALIST_NAMES[step.agent] ?? step.agent}</span> : null}
                <span className="text-xs text-muted-foreground">{STEP_WORDS[step.status]}</span>
              </p>
              {step.summary && step.status !== "awaiting_approval" ? <p className={cn("mt-0.5 text-xs leading-relaxed", step.status === "refused" || step.status === "unavailable" || step.status === "expired" ? "text-strong" : "text-muted-foreground")}>{step.summary}</p> : null}
              {step.result && (step.tool === "price_service" || step.tool === "calculate") ? <PricingResult raw={step.result} /> : null}
              {step.status === "awaiting_approval" ? <ApprovalCard step={step} /> : null}
              {step.record || step.link ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {step.record ? (
                    <button type="button" onClick={() => open({ kind: step.record!.kind, id: step.record!.id } as Parameters<typeof open>[0])} className="group inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                      Open the {step.record.kind === "job" ? "visit" : step.record.kind}
                      <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </button>
                  ) : null}
                  {step.link ? (
                    <Link href={step.link.href} className="group inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                      {step.link.label}
                      <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      ) : null}
    </section>
    {handoffs.map((step) => <HandoffCard key={step.stepId} handoff={handoffOf(step)!} />)}
    </div>
  );
}

type Handoff = { agent: string; name: string; threadId: string };
function handoffOf(step: Step): Handoff | null {
  if (!step.result) return null;
  try {
    const data = JSON.parse(step.result) as Partial<Handoff>;
    return data.agent && data.threadId ? { agent: data.agent, name: data.name ?? SPECIALIST_NAMES[data.agent] ?? data.agent, threadId: data.threadId } : null;
  } catch {
    return null;
  }
}

/**
 * Work Selestial AI handed to an agent: the agent's own chat, live. It shows whether the agent is working,
 * waiting on an approval or done, with the start of its answer, and opens that chat beside the page.
 */
function HandoffCard({ handoff }: { handoff: Handoff }) {
  const { companyId } = useCompany();
  const { openChat } = useAgentChat();
  const thread = useQuery(api.agentChat.thread, { companyId, threadId: handoff.threadId as Id<"agentThreads"> });
  const run = thread?.messages.map((message) => message.run).filter((row) => row !== null).at(-1) ?? null;
  const status = run?.status ?? "queued";
  const activity: Activity = status === "running" || status === "queued" ? "working" : status === "waiting_approval" ? "waiting" : "idle";
  const words = activity === "working" ? "Working on it…" : activity === "waiting" ? "Waiting on your approval" : status === "done" ? "Done" : "Stopped";
  const answer = status === "done" ? run?.result : null;
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-brand-500/25 bg-gradient-to-br from-brand-500/[0.07] to-transparent p-3">
      <AgentOrb agent={handoff.agent} activity={activity} size="md" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
          <span className="font-semibold text-strong">{handoff.name}</span>
          <span className={cn("text-xs", activity === "working" ? "live-shimmer-text text-muted-foreground" : activity === "waiting" ? "text-warning-foreground" : "text-muted-foreground")}>{words}</span>
        </p>
        {answer ? <p className="mt-0.5 line-clamp-3 text-xs leading-relaxed text-muted-foreground">{answer}</p> : thread === null ? <p className="mt-0.5 text-xs text-muted-foreground">This chat isn&apos;t yours to open.</p> : null}
        {thread ? (
          <button type="button" onClick={() => openChat(handoff.agent as never, handoff.threadId as Id<"agentThreads">)} className="group mt-2 inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
            Open chat with {handoff.name}
            <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </button>
        ) : null}
      </div>
    </div>
  );
}

const ARTIFACT_STATE: Record<string, string> = { draft: "Draft", terms_approved: "Terms approved", sent: "Sent", signed: "Signed" };

/** The agreement a tool wrote: the same record Agreements shows, opened there. */
function AgreementCard({ agreement, version }: { agreement: AgreementCardData | undefined; version: number }) {
  if (!agreement) return null;
  return (
    <Link href={`/app/agreements/${agreement.agreementId}`} className="group flex w-full items-center gap-3 rounded-xl border border-brand-500/30 bg-card px-3.5 py-3 text-left hover:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand-500/30 bg-brand-500/10 text-brand-300" aria-hidden>
        <FileText className="size-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-strong">{agreement.title}</span>
        <span className="block text-xs text-muted-foreground">
          {agreement.typeLabel} · {WORKFLOW[agreement.workflow]?.label ?? agreement.workflow} · version {version}
          {agreement.currentVersion > version ? ` (now at ${agreement.currentVersion})` : ""}
        </span>
      </span>
      <span className="inline-flex items-center gap-1 text-xs font-medium text-brand-300">
        Open in Agreements <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
      </span>
    </Link>
  );
}

function ArtifactCard({ artifact, version }: { artifact: Artifact | undefined; version: number }) {
  const { openArtifact } = useChat();
  if (!artifact) return null;
  return (
    <button type="button" onClick={() => openArtifact(artifact.artifactId)} className="group flex w-full items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-3 text-left hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand-500/30 bg-brand-500/10 text-brand-300" aria-hidden>
        <FileText className="size-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-strong">{artifact.title}</span>
        <span className="block text-xs text-muted-foreground">
          {ARTIFACT_STATE[artifact.state] ?? artifact.state} · version {version}
          {artifact.currentVersion > version ? ` (now at ${artifact.currentVersion})` : ""}
        </span>
      </span>
      <span className="inline-flex items-center gap-1 text-xs font-medium text-brand-300">
        Open <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
      </span>
    </button>
  );
}

/** A configuration plan the reply prepared; it opens beside the conversation (a sheet on a phone). */
function ThreadPlanCard({ planId }: { planId: string }) {
  const { openPlan } = useChat();
  return <PlanCard planId={planId} onOpen={() => openPlan(planId)} />;
}

function NoticeLine({ tone, text }: { tone: "info" | "warning" | "error"; text: string }) {
  const Icon = tone === "error" ? TriangleAlert : tone === "warning" ? CircleSlash : Info;
  return (
    <p role={tone === "error" ? "alert" : undefined} className={cn("flex items-start gap-2 rounded-xl border px-3 py-2 text-xs leading-relaxed", tone === "error" ? "border-destructive/30 bg-destructive/5 text-destructive-foreground" : tone === "warning" ? "border-warning/40 bg-warning/10 text-warning-foreground" : "border-border bg-muted/60 text-muted-foreground")}>
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      {text}
    </p>
  );
}

// ── Turns ────────────────────────────────────────────────────────────────────────────────────────

function UserTurn({ message }: { message: Message }) {
  return (
    <motion.li initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col items-end gap-1.5">
      {message.contextRefs.length || message.attachments.length ? (
        <div className="flex max-w-[min(34rem,85%)] flex-wrap justify-end gap-1.5">
          {message.contextRefs.map((ref) => (
            <span key={`${ref.table}:${ref.id}`} className="rounded-lg border border-border bg-card px-2 py-0.5 text-2xs text-muted-foreground">
              {ref.label}
            </span>
          ))}
          {message.attachments.map((file) => (
            <span key={file.name} className={cn("rounded-lg border px-2 py-0.5 text-2xs", file.state === "unreadable" ? "border-destructive/40 text-destructive-foreground" : "border-border text-muted-foreground")} title={file.note ?? undefined}>
              {file.name}
              {file.state === "unreadable" ? ` · could not be read${file.note ? `: ${file.note}` : ""}` : file.state === "pending" ? " · reading" : ""}
            </span>
          ))}
        </div>
      ) : null}
      <p className="max-w-[min(34rem,85%)] rounded-2xl rounded-tr-md bg-brand-500/10 px-4 py-2.5 text-base leading-[1.5625rem] whitespace-pre-wrap text-strong ring-1 ring-brand-500/20">{message.text}</p>
    </motion.li>
  );
}

function verbFor(message: Message, steps: Step[]): string {
  if (message.status === "streaming") return steps.some((step) => step.status === "running") ? "is working on it" : message.parts.length ? "is writing" : "is thinking";
  if (message.status === "failed") return "could not finish";
  if (message.status === "stopped") return "stopped";
  if (steps.some((step) => step.status === "awaiting_approval")) return "needs your approval";
  if (message.parts.some((part) => part.kind === "choices")) return "has a question";
  return steps.length ? "worked on this" : "answered";
}

function AgentTurn({ message, thread, last, onChoice, onRetry }: { message: Message; thread: Thread; last: boolean; onChoice: (text: string) => void; onRetry: () => void }) {
  const { state: copyState, copied, copy } = useCopy(1600);
  const [correcting, setCorrecting] = useState(false);
  const stepOf = (id: string) => thread.steps[id] as Step | undefined;
  const allSteps = message.parts.flatMap((part) => (part.kind === "step" ? [stepOf(part.stepId)].filter((step): step is Step => Boolean(step)) : []));
  const streaming = message.status === "streaming";
  const text = message.parts.map((part) => (part.kind === "text" ? part.text : "")).join("\n\n").trim();

  // Consecutive steps are one work log; text, drafts, questions and notices sit between them in order.
  const groups: ({ kind: "steps"; steps: Step[] } | { kind: "part"; part: Part; index: number })[] = [];
  message.parts.forEach((part, index) => {
    if (part.kind === "step") {
      const step = stepOf(part.stepId);
      if (!step) return;
      const lastGroup = groups.at(-1);
      if (lastGroup?.kind === "steps") lastGroup.steps.push(step);
      else groups.push({ kind: "steps", steps: [step] });
    } else groups.push({ kind: "part", part, index });
  });
  const lastText = [...message.parts.keys()].filter((index) => message.parts[index].kind === "text").at(-1);

  return (
    <motion.li initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex gap-3">
      <Avatar live={streaming} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
          <span className="font-semibold text-strong">Selestial AI</span>
          <span className={cn("text-muted-foreground", streaming && "live-shimmer-text")}>{verbFor(message, allSteps)}</span>
          {message.answeredBy ? <span className="text-2xs text-muted-foreground/80">· {message.answeredBy}</span> : null}
        </p>
        <div className="mt-2 grid gap-3">
          {groups.length === 0 && streaming ? <Thinking /> : null}
          {groups.map((group, index) => {
            if (group.kind === "steps") return <WorkLog key={`steps-${index}`} steps={group.steps} />;
            const { part } = group;
            if (part.kind === "text") return part.text.trim() ? <Markdown key={group.index} source={part.text} streaming={streaming && group.index === lastText} /> : null;
            if (part.kind === "agreement") return <AgreementCard key={group.index} agreement={(thread as { agreements?: Record<string, unknown> }).agreements?.[part.agreementId] as AgreementCardData | undefined} version={part.version} />;
            if (part.kind === "artifact") return <ArtifactCard key={group.index} artifact={thread.artifacts[part.artifactId] as Artifact | undefined} version={part.version} />;
            if (part.kind === "plan") return <ThreadPlanCard key={group.index} planId={part.planId} />;
            if (part.kind === "objective") return <ObjectivePlanCard key={group.index} objectiveId={part.objectiveId} compact />;
            if (part.kind === "notice") return <NoticeLine key={group.index} tone={part.tone} text={part.text} />;
            if (part.kind === "choices")
              return (
                <div key={group.index} className="grid gap-2">
                  <p className="text-sm font-medium text-strong">{part.question}</p>
                  {last && thread.conversation.state === "needs_input" ? (
                    <div className="flex flex-wrap gap-2">
                      {part.options.map((option) => (
                        <button key={option} type="button" onClick={() => onChoice(option)} className="rounded-full border border-brand-500/30 bg-card px-3 py-1.5 text-sm text-brand-300 hover:bg-brand-500/10 focus-visible:outline-2 focus-visible:outline-brand-500">
                          {option}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">Choices: {part.options.join(" · ")}</p>
                  )}
                </div>
              );
            return null;
          })}
        </div>
        {!streaming && (text || (last && thread.run?.canRetry)) ? (
          <div className="mt-2 flex items-center gap-1">
            {text ? (
              <button
                type="button"
                onClick={() => void copy(text)}
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500"
              >
                {copied ? <CheckCircle2 className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                {copiedLabel(copyState, "Copy")}
              </button>
            ) : null}
            {text && !correcting ? (
              <button type="button" onClick={() => setCorrecting(true)} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
                <Lightbulb className="size-3.5" aria-hidden /> Remember this for next time
              </button>
            ) : null}
            {last && thread.run?.canRetry ? (
              <button type="button" onClick={onRetry} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
                <RotateCcw className="size-3.5" aria-hidden /> Retry
              </button>
            ) : null}
          </div>
        ) : null}
        {correcting ? <CorrectionForm messageId={message.messageId} onDone={() => setCorrecting(false)} /> : null}
      </div>
    </motion.li>
  );
}

/**
 * "Remember this for next time": what Selestial should say instead. It becomes an entry in Company knowledge's
 * Needs review, beside what Selestial said; nothing changes until an Owner or Manager approves it.
 */
function CorrectionForm({ messageId, onDone }: { messageId: string; onDone: () => void }) {
  const { companyId } = useCompany();
  const correct = useMutation(api.knowledgeImprove.correct);
  const [corrected, setCorrected] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (saved) {
    return (
      <div role="status" className="mt-2 grid gap-1 rounded-xl border border-brand-500/30 bg-brand-500/5 p-3 text-sm">
        <p className="font-medium text-strong">Saved for review.</p>
        <p className="text-muted-foreground">An Owner or Manager approves it before Selestial uses it.</p>
        <div className="flex gap-3">
          <Link href={`/app/knowledge/${saved}`} className="text-sm font-medium text-brand-600 hover:underline">
            Open the entry
          </Link>
          <button type="button" onClick={onDone} className="text-sm text-muted-foreground hover:text-strong">
            Close
          </button>
        </div>
      </div>
    );
  }
  return (
    <form
      className="mt-2 grid gap-2 rounded-xl border border-border bg-card p-3"
      aria-label="Remember this for next time"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        correct({ companyId, messageId, corrected })
          .then((made) => setSaved(made.entryId))
          .catch((failure: unknown) => setError(messageOf(failure)))
          .finally(() => setBusy(false));
      }}
    >
      <label className="grid gap-1 text-sm">
        <span className="font-medium text-strong">What should Selestial say next time?</span>
        <textarea value={corrected} onChange={(event) => setCorrected(event.target.value)} rows={4} maxLength={4000} className="rounded-lg border border-field bg-(--field-bg) px-3 py-2 text-base sm:text-sm focus-visible:outline-2 focus-visible:outline-brand-500 placeholder:text-placeholder" />
      </label>
      <p className="text-xs text-muted-foreground">Saved to Company knowledge for review. It can&apos;t change a Playbook setting, price or pay.</p>
      {error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || !corrected.trim()}>
          Save for review
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// ── The thread ───────────────────────────────────────────────────────────────────────────────────

export function EmptyChat({ compact, onPick, pageStarters, composer, typed = "" }: { /** What is in the composer now, for the picture under it. */ typed?: string; compact?: boolean; onPick: (text: string) => void; pageStarters?: PageStarters | null; /** On the full page: the composer, centred under the greeting like a chat start page. */ composer?: React.ReactNode }) {
  const general = STARTERS.filter((starter) => !pageStarters?.starters.includes(starter)).slice(0, pageStarters ? 3 : STARTERS.length);
  if (composer) {
    return (
      <div className="mx-auto flex w-full flex-col items-center gap-6 py-8 text-center">
        <h2 className="font-heading text-[2rem] leading-tight font-semibold tracking-tight text-balance text-strong sm:text-[2.6rem]">What do you need?</h2>
        <div className="w-full">
          <div className="text-left">{composer}</div>
          <Listening text={typed} />
        </div>
        {pageStarters ? (
          <div className="grid w-full gap-2">
            <h3 className="type-meta font-semibold text-muted-foreground">For {pageStarters.label}</h3>
            <StarterChips starters={pageStarters.starters} onPick={onPick} highlight />
          </div>
        ) : null}
        <div className="grid w-full gap-2">
          {pageStarters ? <h3 className="type-meta font-semibold text-muted-foreground">Anything else</h3> : null}
          <StarterChips starters={general} onPick={onPick} />
        </div>
        <p className="type-meta text-fg-tertiary">A starter fills in the message box. You can edit it before sending.</p>
      </div>
    );
  }
  return (
    <div className={cn("flex flex-col", compact ? "gap-4 py-4" : "gap-6 py-6 sm:py-10")}>
      <div className="flex items-center gap-3">
        <SelestialOrb size="lg" />
        <div>
          <h2 className={cn("font-heading tracking-tight text-strong", compact ? "text-lg" : "text-2xl sm:text-3xl")}>What would you like to work on?</h2>
          <p className="text-sm text-muted-foreground">Ask about your business, get work done, or tell your agents what to do.</p>
        </div>
      </div>
      {pageStarters ? (
        <div className="grid gap-2">
          <h3 className="text-xs font-semibold text-muted-foreground">For {pageStarters.label}</h3>
          <StarterList starters={pageStarters.starters} compact={compact} onPick={onPick} highlight />
        </div>
      ) : null}
      <div className="grid gap-2">
        {pageStarters ? <h3 className="text-xs font-semibold text-muted-foreground">Anything else</h3> : null}
        <StarterList starters={general} compact={compact} onPick={onPick} />
      </div>
      <p className="text-xs text-muted-foreground">A starter fills in the message box. You can edit it before sending.</p>
    </div>
  );
}

/** Starters as pills under a centred composer, the way a chat start page offers them. */
function StarterChips({ starters, onPick, highlight }: { starters: readonly string[]; onPick: (text: string) => void; highlight?: boolean }) {
  return (
    <ul className="flex flex-wrap justify-center gap-2">
      {starters.map((starter) => (
        <li key={starter} className="max-w-full">
          <button type="button" onClick={() => onPick(starter)} className={cn("inline-flex max-w-full items-center gap-2 rounded-full border bg-card px-3.5 py-2 text-left type-support text-strong transition-colors duration-(--duration-fast) ease-standard hover:bg-state-hover focus-visible:outline-2 focus-visible:outline-brand-500", highlight ? "border-brand-500/40" : "border-line")}>
            <Sparkles className="size-3.5 shrink-0 text-brand-300" aria-hidden />
            <span className="min-w-0">{starter}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function StarterList({ starters, compact, onPick, highlight }: { starters: readonly string[]; compact?: boolean; onPick: (text: string) => void; highlight?: boolean }) {
  return (
    <ul className={cn("grid gap-2", compact ? "" : "sm:grid-cols-2")}>
      {starters.map((starter) => (
        <li key={starter}>
          <button type="button" onClick={() => onPick(starter)} className={cn("group flex w-full items-center gap-2.5 rounded-xl border bg-card px-3.5 py-3 text-left text-sm text-strong hover:border-brand-500/50 hover:bg-brand-500/[0.04] focus-visible:outline-2 focus-visible:outline-brand-500", highlight ? "border-brand-500/30" : "border-border")}>
            <Sparkles className="size-4 shrink-0 text-brand-300" aria-hidden />
            <span className="flex-1">{starter}</span>
            <ArrowRight className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

class Unavailable extends Component<{ children: React.ReactNode; fallback: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function ConversationBody({ conversationId, compact, onChoice }: { conversationId: string; compact?: boolean; onChoice: (text: string) => void }) {
  const { companyId } = useCompany();
  const thread = useQuery(api.chat.thread, { companyId, conversationId });
  const retry = useMutation(api.chat.retry);
  const end = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const lastSignature = thread ? `${thread.messages.length}:${JSON.stringify(thread.messages.at(-1)?.parts ?? []).length}` : "";
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [lastSignature]);
  if (thread === undefined) {
    return (
      <div className="grid gap-4 py-6" aria-busy="true" aria-label="Loading the conversation">
        <Thinking />
      </div>
    );
  }
  const live = thread.run?.status === "running" || thread.run?.status === "queued";
  const lastAssistant = thread.messages.map((message, index) => (message.role === "assistant" ? index : -1)).filter((index) => index >= 0).at(-1);
  return (
    <>
      <ol className={cn("grid", compact ? "gap-5 py-3" : "gap-7 py-6")}>
        {thread.messages.map((message, index) =>
          message.role === "user" ? (
            <UserTurn key={message.messageId} message={message} />
          ) : (
            <AgentTurn
              key={message.messageId}
              message={message}
              thread={thread}
              last={index === lastAssistant}
              onChoice={onChoice}
              onRetry={() => {
                setError(null);
                retry({ companyId, conversationId }).catch((caught: unknown) => setError(messageOf(caught)));
              }}
            />
          ),
        )}
      </ol>
      {error ? <NoticeLine tone="error" text={error} /> : null}
      <p className="sr-only" aria-live="polite">
        {live ? "Selestial AI is working on a response." : thread.conversation.state === "awaiting_approval" ? "A step needs your approval." : thread.run?.status === "failed" ? "The response failed." : thread.run?.status === "completed" ? "The response is complete." : ""}
      </p>
      <div ref={end} />
    </>
  );
}

/**
 * One conversation and its composer, used by the full page and the side panel alike. With no
 * conversation yet, it shows the empty state; the first send creates the chat.
 */
export function ChatThread({ conversationId, compact, onStarted, autoFocus }: { conversationId: string | null; compact?: boolean; onStarted: (conversationId: string) => void; autoFocus?: boolean }) {
  const { companyId } = useCompany();
  const { page, prompt, clearPrompt } = useChat();
  const send = useMutation(api.chat.send);
  const stop = useMutation(api.chat.stop);
  const setModel = useMutation(api.chat.setModel);
  const thread = useQuery(api.chat.thread, conversationId ? { companyId, conversationId } : "skip");
  // A message prepared elsewhere on the page ("Ask Selestial") waits in the composer of a new chat. Each ask has
  // its own number, so a new one replaces the draft while this chat is open (state adjusted during render, not in
  // an effect).
  /** What is in a new chat's box as it is typed, for the picture under it. */
  const [typed, setTyped] = useState("");
  const [draft, setDraft] = useState(() => (!conversationId && prompt ? prompt.text : ""));
  const [taken, setTaken] = useState(prompt?.n ?? 0);
  if (!conversationId && prompt && prompt.n !== taken) {
    setTaken(prompt.n);
    setDraft(prompt.text);
  }
  // A new chat keeps the person's pick until it is created; an existing chat shows its own.
  const [picked, setPicked] = useState<string | null>(null);
  const model = conversationId ? (thread?.modelKey ?? null) : picked;
  const live = thread?.run?.status === "running" || thread?.run?.status === "queued";

  const submit = async (outgoing: Outgoing) => {
    const result = await send({
      companyId,
      conversationId: conversationId ?? undefined,
      text: outgoing.text,
      clientKey: outgoing.clientKey,
      page: outgoing.includePage && page ? page.path : undefined,
      context: outgoing.records.map((record) => ({ table: record.table, id: record.id })),
      attachments: outgoing.files.map((file) => ({ storageId: file.storageId as Id<"_storage">, name: file.name })),
      model: model ?? undefined,
    });
    if (!conversationId) clearPrompt();
    if (!conversationId || result.conversationId !== conversationId) onStarted(result.conversationId);
  };
  // A tapped choice has no composer to hold an error, so it is said under the conversation.
  const [choiceProblem, setChoiceProblem] = useState<string | null>(null);
  const choose = (text: string) => {
    setChoiceProblem(null);
    void submit({ text, clientKey: newClientKey(), includePage: false, records: [], files: [] }).catch((caught: unknown) => setChoiceProblem(messageOf(caught)));
  };

  const composer = (
    <Composer
      key={conversationId ?? "new"}
      compact={compact}
      working={live}
      stopping={Boolean(thread?.run?.stopping)}
      seed={draft}
      onText={conversationId ? undefined : setTyped}
      autoFocus={autoFocus}
      placeholder={conversationId ? (thread?.conversation.state === "needs_input" ? "Answer, or tap a choice…" : "Reply, ask a follow-up, or ask for something new…") : "Ask anything about your business…"}
      onSend={submit}
      model={model}
      onModel={async (key) => {
        if (conversationId) await setModel({ companyId, conversationId, model: key });
        else setPicked(key);
      }}
      onStop={() => (conversationId ? stop({ companyId, conversationId }).then(() => undefined) : Promise.resolve())}
    />
  );

  // A new chat on the full page starts in the middle: greeting, composer, starters. Once it has messages the
  // composer moves to the bottom of the conversation.
  if (!conversationId && !compact) {
    return (
      <div className="flex flex-1 flex-col justify-center">
        <EmptyChat onPick={(starter) => setDraft(starter)} pageStarters={startersFor(page?.path)} composer={composer} typed={typed} />
      </div>
    );
  }

  return (
    // Not allowed to shrink below its content, so the composer sticks to the bottom of whatever scrolls.
    <div className="flex flex-1 flex-col">
      <div className={cn("flex-1", compact ? "px-4" : "")}>
        {conversationId ? (
          <Unavailable key={conversationId} fallback={<NoticeLine tone="warning" text="This chat is not available. It may have been deleted, or it belongs to someone else or another company." />}>
            <ConversationBody conversationId={conversationId} compact={compact} onChoice={choose} />
            {choiceProblem ? <NoticeLine tone="error" text={choiceProblem} /> : null}
          </Unavailable>
        ) : (
          <EmptyChat compact={compact} onPick={(starter) => setDraft(starter)} pageStarters={startersFor(page?.path)} />
        )}
      </div>
      <StickyComposer compact={compact}>{composer}</StickyComposer>
    </div>
  );
}

/**
 * The composer, stuck to the bottom of the conversation. On the full Chat page the agent chat button rises
 * above it, so it never covers the send button. In the side panel the console is closed anyway.
 */
function StickyComposer({ compact, children }: { compact?: boolean; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useDockLift(box, !compact);
  return (
    <div ref={box} className={cn("sticky bottom-0 z-raised bg-gradient-to-t from-background via-background to-transparent pt-4", compact ? "px-3 pb-3" : "pb-[max(0.5rem,env(safe-area-inset-bottom))]")}>
      {children}
    </div>
  );
}
