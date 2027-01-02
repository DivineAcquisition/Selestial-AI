"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useChat } from "@/components/app/chat/chat-context";
import { WrittenMarkdown } from "@/components/app/chat/markdown";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { messageOf } from "@/components/app/form";
import { PlanCard } from "@/components/app/plans/plan-workspace";
import { ObjectivePlanCard } from "@/components/app/objectives/plan-card";
import { ConversationCard } from "@/components/app/agent-collab/card";
import { AgentOrb, SelestialOrb, type Activity } from "@/components/app/agent-chat/orb";
import { Earlier, Time } from "@/components/app/agent-chat/messages";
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
import { Arrivals, Arrive, Fold } from "@/components/motion/arrive";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { chatLink } from "@/lib/app/chat/links";
import { money, SPECIALIST_NAMES, STEP_WORDS, toolWords, type StepStatus } from "@/lib/app/chat/session";
import { WORKFLOW } from "@/lib/app/agreements";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { copiedLabel, useCopy } from "@/lib/app/clipboard";
import { useStableQuery } from "@/lib/app/stable-query";

type Thread = FunctionReturnType<typeof api.chat.thread>;
type Message = Thread["messages"][number];
type Part = Message["parts"][number];
type Step = { stepId: string; tool: string; title: string; agent: string | null; status: StepStatus; summary: string | null; preview: { summary: string; lines: string[] } | null; link: { href: string; label: string } | null; record: { kind: "job" | "approval" | "task"; id: string } | null; result: string | null; mine: boolean };
type AgreementCardData = { agreementId: string; title: string; workflow: string; currentVersion: number; typeLabel: string };
type Artifact = { artifactId: string; title: string; kind: string; state: string; currentVersion: number };

// ── Small pieces ─────────────────────────────────────────────────────────────────────────────────

function Avatar({ hub, working }: { hub?: boolean; working: boolean }) {
  return <SelestialOrb activity={working ? "working" : "idle"} size={hub ? "md" : "sm"} className={hub ? "max-sm:size-7" : "mt-0.5"} />;
}

/** Before the first words arrive. It says so, with light passing over the words while it is true. */
export function Thinking() {
  return (
    <p role="status" className="text-base text-muted-foreground">
      <span className="live-shimmer-text">Working on a reply…</span>
    </p>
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
    <Arrive as="span" className={cn("chat-mark relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border", look.ring)} aria-hidden>
      {Icon ? <Icon className="size-3.5" /> : <Spinner className="size-3.5" />}
      {status === "running" || status === "awaiting_approval" ? <span className={cn("live-pulse absolute -inset-1 -z-10 rounded-full", status === "running" ? "bg-brand-500/20" : "bg-warning/25")} /> : null}
    </Arrive>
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
        <summary className="cursor-pointer select-none font-medium text-brand-300 hover:text-brand-200">How this was worked out</summary>
        <ul className="mt-1.5 grid gap-0.5 text-2xs leading-relaxed">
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
    <div className="mt-2 rounded-xl white-box border-brand-500/30 p-3.5">
      <p className="flex items-center gap-1.5 text-2xs font-semibold text-warning-foreground">
        <Hand className="size-3.5" aria-hidden /> Needs your approval
      </p>
      <p className="mt-1.5 text-sm font-semibold text-strong">{step.preview?.summary}</p>
      {step.preview?.lines.length ? (
        <ul className="mt-1.5 grid gap-1 text-xs leading-relaxed text-muted-foreground">
          {step.preview.lines.map((line) => (
            <li key={line} className="flex gap-2">
              <ArrowRight className="mt-1 size-3 shrink-0 text-brand-300" aria-hidden />
              {/* An email or a message is approved as it will be read, so its own line breaks stay. */}
              <span className="min-w-0 whitespace-pre-line [overflow-wrap:anywhere]">{line}</span>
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
          <span className="text-2xs text-muted-foreground">Checked again when you approve: if anything changed, nothing is done. Then I carry on, and that answer uses credits as any other.</span>
        </div>
      ) : null}
    </div>
  );
}

/** A step that couldn't be done and then was, in the same answer, is shown once: as it ended. */
function asEnded(steps: Step[]): Step[] {
  return steps.filter((step, index) => !((step.status === "refused" || step.status === "unavailable") && steps.slice(index + 1).some((later) => later.tool === step.tool && later.status !== "refused" && later.status !== "unavailable")));
}

/** The work the assistant did for one reply, step by step, from the record. */
function WorkLog({ steps: all }: { steps: Step[] }) {
  const steps = asEnded(all);
  const open = useDetail();
  const working = steps.some((step) => step.status === "running");
  const waiting = steps.some((step) => step.status === "awaiting_approval");
  const [expanded, setExpanded] = useState<boolean | null>(null);
  // Folded once the work is done, like an agent's "Worked for N steps"; open while it runs or waits on you.
  const shown = expanded ?? (working || waiting || steps.length === 1);
  const specialists = [...new Set(steps.map((step) => step.agent).filter((agent): agent is string => Boolean(agent)))];
  const handoffs = steps.filter((step) => step.tool === "hand_to_agent" && step.status === "done" && handoffOf(step));
  const shared = steps.flatMap((step) => (step.tool === "ask_team" && step.status === "done" ? (sharedOf(step) ?? []) : []));
  return (
    <div className="grid gap-2">
    <section aria-label="Work done for this answer" className="overflow-hidden rounded-2xl white-box">
      <button type="button" onClick={() => setExpanded(!shown)} aria-expanded={shown} className={cn("flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-brand-500", shown && "border-b border-border")}>
        <Sparkles className="size-3.5 text-brand-300" aria-hidden />
        <span className={cn("font-medium text-strong", working && "live-shimmer-text")}>{working ? "Working" : `${steps.length} step${steps.length === 1 ? "" : "s"}`}</span>
        {specialists.length ? <span className="min-w-0 flex-1 truncate text-muted-foreground">· with {specialists.map((agent) => SPECIALIST_NAMES[agent] ?? "Selestial").join(", ")}</span> : <span className="flex-1" />}
        <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", shown && "rotate-180")} aria-hidden />
      </button>
      <Fold open={shown}>
      <ol className="grid px-3.5 py-2.5">
        {steps.map((step, index) => (
          <Arrive as="li" key={step.stepId} className="relative flex gap-3 pb-3 last:pb-0">
            {index < steps.length - 1 ? <span className={cn("absolute top-6 left-[11px] h-[calc(100%-1.5rem)] w-0.5 transition-colors duration-(--duration-slow)", step.status === "done" ? "bg-success/40" : "bg-border")} aria-hidden /> : null}
            <StepMark key={step.status} status={step.status} />
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                <span className={cn("font-medium text-strong", step.status === "running" && "live-shimmer-text")}>{toolWords(step.tool, step.status, step.title)}</span>
                {step.agent ? <span className="rounded-full border border-brand-500/30 bg-brand-500/10 px-1.5 py-px text-2xs font-semibold text-brand-300">{SPECIALIST_NAMES[step.agent] ?? "Selestial"}</span> : null}
                <span className="text-xs text-muted-foreground">{STEP_WORDS[step.status]}</span>
              </p>
              {step.summary && step.status !== "awaiting_approval" ? <p className={cn("mt-0.5 text-xs leading-relaxed", step.status === "refused" || step.status === "unavailable" || step.status === "expired" ? "text-strong" : "text-muted-foreground")}>{step.summary}</p> : null}
              {step.result && (step.tool === "price_service" || step.tool === "calculate") ? <PricingResult raw={step.result} /> : null}
              {step.status === "awaiting_approval" ? <ApprovalCard step={step} /> : null}
              {/* Work handed to an agent has its own card below, with the one link to it. */}
              {step.record || (step.link && !handoffOf(step)) ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {step.record ? (
                    <button type="button" onClick={() => open({ kind: step.record!.kind, id: step.record!.id } as Parameters<typeof open>[0])} className="group inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                      Open the {step.record.kind === "job" ? "visit" : step.record.kind}
                      <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </button>
                  ) : null}
                  {step.link && !handoffOf(step) ? (
                    <Link href={step.link.href} className="group inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                      {step.link.label}
                      <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Arrive>
        ))}
      </ol>
      </Fold>
    </section>
    {handoffs.map((step) => <Arrive key={step.stepId}><HandoffCard handoff={handoffOf(step)!} /></Arrive>)}
    {shared.map((id) => <Arrive key={id}><ConversationCard conversationId={id} showOutcome /></Arrive>)}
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

/** The conversation a question to several agents opened (convex/lib/chat/agentTeamTools.ts, ask_team). */
function sharedOf(step: Step): string | null {
  if (!step.result) return null;
  try {
    const data = JSON.parse(step.result) as { conversationId?: unknown };
    return typeof data.conversationId === "string" ? data.conversationId : null;
  } catch {
    return null;
  }
}

/**
 * Work Selestial AI handed to an agent: the agent's own chat, live. It shows whether the agent is working,
 * waiting on an approval or done, with the start of its answer, and links to that same chat. Opening it starts nothing.
 */
function HandoffCard({ handoff }: { handoff: Handoff }) {
  const { companyId } = useCompany();
  // From Chat, the agent's conversation leads back to this one. From an editor's own conversation, to that page.
  const here = usePathname();
  const thread = useQuery(api.agentChat.thread, { companyId, threadId: handoff.threadId as Id<"agentThreads"> });
  const run = thread?.messages.map((message) => message.run).filter((row) => row !== null).at(-1) ?? null;
  const status = run?.status ?? "queued";
  const activity: Activity = status === "running" || status === "queued" ? "working" : status === "waiting_approval" || status === "waiting_reply" ? "waiting" : "idle";
  const words = activity === "working" ? "Working on it…" : status === "waiting_reply" ? "Waiting for another agent" : activity === "waiting" ? "Waiting on your approval" : status === "done" ? "Done" : "Stopped";
  const answer = status === "done" ? run?.result : null;
  return (
    <div className="flex items-start gap-3 rounded-2xl white-box p-3">
      <AgentOrb agent={handoff.agent} activity={activity} size="md" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
          <span className="font-semibold text-strong">{handoff.name}</span>
          <span className={cn("text-xs", activity === "working" ? "live-shimmer-text text-muted-foreground" : activity === "waiting" ? "text-warning-foreground" : "text-muted-foreground")}>{words}</span>
        </p>
        {answer ? <p className="mt-0.5 line-clamp-3 text-xs leading-relaxed text-muted-foreground">{answer}</p> : thread === null ? <p className="mt-0.5 text-xs text-muted-foreground">This conversation was deleted, or you no longer have access to it.</p> : null}
        {thread ? (
          <Link href={chatLink({ kind: "agent", id: handoff.threadId, from: here })} data-handoff={handoff.threadId} className="group mt-2 inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
            Open the conversation with {handoff.name}
            <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </Link>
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
    <Link href={`/app/agreements/${agreement.agreementId}`} className="group flex w-full items-center gap-3 rounded-xl white-box border-brand-500/30 px-3.5 py-3 text-left hover:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand-500/30 bg-brand-500/10 text-brand-300" aria-hidden>
        <FileText className="size-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-strong">{agreement.title}</span>
        <span className="block text-xs text-muted-foreground">
          {agreement.typeLabel} · {WORKFLOW[agreement.workflow]?.label ?? "In progress"} · version {version}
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
    <button type="button" onClick={() => openArtifact(artifact.artifactId)} className="group flex w-full items-center gap-3 rounded-xl white-box px-3.5 py-3 text-left hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand-500/30 bg-brand-500/10 text-brand-300" aria-hidden>
        <FileText className="size-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-strong">{artifact.title}</span>
        <span className="block text-xs text-muted-foreground">
          {ARTIFACT_STATE[artifact.state] ?? "Draft"} · version {version}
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
    <p role={tone === "error" ? "alert" : undefined} className={cn("flex items-start gap-2 rounded-xl border px-3 py-2 text-xs leading-relaxed", tone === "error" ? "border-destructive/30 bg-destructive/5 text-destructive-foreground" : tone === "warning" ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 text-strong" : "border-border bg-muted/60 text-muted-foreground")}>
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      {text}
    </p>
  );
}

// ── Turns ────────────────────────────────────────────────────────────────────────────────────────

function UserTurn({ message }: { message: Message }) {
  return (
    <Arrive as="li" className="chat-from-me flex flex-col items-end gap-1.5">
      <p className="flex items-baseline gap-2 text-xs">
        <span className="font-semibold text-strong">You</span>
        <Time at={message.createdAt} />
      </p>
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
      <p className="chat-said max-w-[min(36rem,88%)] px-4 py-2.5 text-base leading-relaxed whitespace-pre-wrap wrap-anywhere">{message.text}</p>
    </Arrive>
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

function AgentTurn({ message, thread, last, hub, onChoice, onRetry, onGrow }: { hub?: boolean; onGrow: () => void; message: Message; thread: Thread; last: boolean; onChoice: (text: string) => void; onRetry: () => void }) {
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

  return (
    <Arrive as="li" className="flex gap-3">
      <Avatar hub={hub} working={streaming} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
          <span className="font-semibold text-strong">Selestial AI</span>
          {streaming ? null : <Time at={message.createdAt} />}
          <span className="text-muted-foreground">{verbFor(message, allSteps)}</span>
          {message.answeredBy ? <span className="text-2xs text-muted-foreground/80">· {message.answeredBy}</span> : null}
        </p>
        <div className="mt-2 grid gap-3">
          {groups.length === 0 && streaming ? <Thinking /> : null}
          {groups.map((group, index) => {
            if (group.kind === "steps") return <Arrive key={`steps-${index}`}><WorkLog steps={group.steps} /></Arrive>;
            const { part } = group;
            if (part.kind === "text") return part.text.trim() ? <WrittenMarkdown key={group.index} source={part.text} writing={streaming && group.index === message.parts.length - 1} onGrow={onGrow} /> : null;
            if (part.kind === "agreement") return <Arrive key={group.index} className="empty:hidden"><AgreementCard agreement={(thread as { agreements?: Record<string, unknown> }).agreements?.[part.agreementId] as AgreementCardData | undefined} version={part.version} /></Arrive>;
            if (part.kind === "artifact") return <Arrive key={group.index} className="empty:hidden"><ArtifactCard artifact={thread.artifacts[part.artifactId] as Artifact | undefined} version={part.version} /></Arrive>;
            if (part.kind === "plan") return <Arrive key={group.index} className="empty:hidden"><ThreadPlanCard planId={part.planId} /></Arrive>;
            if (part.kind === "objective") return <Arrive key={group.index} className="empty:hidden"><ObjectivePlanCard objectiveId={part.objectiveId} compact /></Arrive>;
            if (part.kind === "notice") return <Arrive key={group.index}><NoticeLine tone={part.tone} text={part.text} /></Arrive>;
            if (part.kind === "choices")
              return (
                <Arrive key={group.index} className="grid gap-2">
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
                </Arrive>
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
    </Arrive>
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
      className="mt-2 grid gap-2 rounded-xl white-box p-3"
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

/** Whether the box this sits at the foot of is scrolled to about its end. */
function nearEnd(foot: HTMLElement): boolean {
  let box = foot.parentElement;
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  const page = box ?? document.documentElement;
  return page.scrollHeight - page.clientHeight - page.scrollTop < 160;
}

// ── The thread ───────────────────────────────────────────────────────────────────────────────────

/** How many earlier messages each ask brings back. */
const MORE = 300;

/** `hub`: in Chat itself, which keeps its own place on the page (hub/reading.tsx). In an editor's panel it follows the end. */
export function ConversationBody({ conversationId, compact, hub, onChoice }: { conversationId: string; compact?: boolean; hub?: boolean; onChoice: (text: string) => void }) {
  const { companyId } = useCompany();
  // How far back is shown. While more loads, what is on the page stays there.
  const [show, setShow] = useState<number | undefined>(undefined);
  const latest = useStableQuery(api.chat.thread, { companyId, conversationId, ...(show ? { show } : {}) });
  const thread = latest?.conversation.conversationId === conversationId ? latest : undefined;
  const retry = useMutation(api.chat.retry);
  const end = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  // The newest message, and how much of it there is. Not how many there are: earlier ones brought back would count as news and take the reader to the end.
  const newest = thread?.messages.at(-1);
  const lastSignature = newest ? `${newest.messageId}:${JSON.stringify(newest.parts).length}` : "";
  useEffect(() => {
    if (!hub) end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [hub, lastSignature]);
  // The words follow the record by a moment, so in a panel the end is kept in view as they come out too: for someone who is
  // there, not someone reading further up.
  const onGrow = useCallback(() => {
    if (!hub && end.current && nearEnd(end.current)) end.current.scrollIntoView({ block: "end" });
  }, [hub]);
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
    // A conversation that was only just started arrives whole: its first message is the one that was sent a moment ago.
    <Arrivals key={conversationId} fresh={live && thread.messages.length <= 2}>
      <Earlier state={thread.earlier} loading={show !== undefined && thread.messages.length <= show - MORE} onShow={() => setShow(thread.messages.length + MORE)} />
      <ol className={cn("grid", compact ? "gap-5 py-3" : "gap-7 py-6")}>
        {thread.messages.map((message, index) =>
          message.role === "user" ? (
            <UserTurn key={message.messageId} message={message} />
          ) : (
            <AgentTurn
              key={message.messageId}
              message={message}
              thread={thread}
              hub={hub}
              onGrow={onGrow}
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
    </Arrivals>
  );
}
