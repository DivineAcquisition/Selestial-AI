"use client";

/**
 * Recruiter's plan (docs/recruiter/13-purchase-onboarding.md): the application, the agreement and the hiring messages as
 * they are prepared, on the finished screen and on Recruiter's home.
 *
 * Everything shown is read from recruiterOnboarding.state: a row is "done" only when the server says so,
 * the counts are derived from the rows, and nothing moves unless something on the server is actually in
 * progress. Motion is decoration only: with reduced motion (or the app's calm setting) every state is
 * still shown, just without movement.
 */
import { ArrowClockwise } from "@phosphor-icons/react";
import { useMutation } from "convex/react";
import { motion } from "motion/react";
import { useCalm } from "@/components/motion/preferences";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { messageOf } from "@/lib/app/request-error";

import { api } from "../../../../convex/_generated/api";
import type { OnboardingState } from "./onboarding";

type Live = Extract<OnboardingState, { exists: true }>;

// ── The plan Recruiter works through ────────────────────────────────────────────────────────────

export type PlanStatus = "pending" | "queued" | "running" | "done" | "attention" | "failed";
export type PlanRow = { id: string; label: string; status: PlanStatus; note?: string; retry?: "application" | "agreement" | "messages"; children?: PlanRow[] };

const fromTask = (state: string): PlanStatus =>
  state === "queued" ? "queued" : state === "working" || state === "retrying" ? "running" : state === "ready" ? "done" : state === "needs_info" ? "attention" : state === "failed" ? "failed" : "pending";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The plan, from the server's tasks and checklist. Nothing here guesses: a row is done when the record says so. */
export function planOf(state: Live): PlanRow[] {
  const task = (key: string) => state.tasks.find((t) => t.key === key)!;
  const app = task("application");
  const agreement = task("agreement");
  const messages = task("messages");
  const questions = state.details?.application?.sections.reduce((sum, section) => sum + section.fields.length, 0) ?? 0;
  const contractor = state.checklist.agreement ? !/employ/i.test(state.checklist.agreement.title) : state.details?.role?.engagement !== "employee";
  const decisions = state.checklist.agreement?.decisions.length ?? 0;
  const undecided = !state.checklist.agreement && state.details?.role !== undefined && state.details?.role !== null && state.details.role.engagement === null;
  const drafts = state.details?.messages.length ?? 0;
  return [
    {
      id: "application",
      label: "Build your application",
      status: fromTask(app.state),
      note: app.state === "ready" && questions ? plural(questions, "question", "questions") : app.state === "retrying" ? "trying again" : undefined,
      retry: app.state === "failed" ? "application" : undefined,
      children: [
        {
          id: "publish",
          label: "Open it to applicants",
          status: state.checklist.application.live ? "done" : "pending",
          note: state.checklist.application.live ? "live" : "at publish",
        },
      ],
    },
    {
      id: "agreement",
      // Until the Owner chooses employee or contractor there is no document, and none is assumed.
      label: undecided ? "Draft your agreement or offer letter" : contractor ? "Draft your contractor agreement" : "Draft your employee offer",
      status: fromTask(agreement.state),
      note: undecided ? "choose employee or contractor" : agreement.state === "needs_info" ? (decisions ? plural(decisions, "term for you", "terms for you") : "needs you") : agreement.state === "ready" ? "free" : undefined,
      retry: agreement.state === "failed" ? "agreement" : undefined,
    },
    {
      id: "messages",
      label: "Write your hiring messages",
      status: fromTask(messages.state),
      note: messages.state === "ready" && drafts ? plural(drafts, "draft", "drafts") : undefined,
      retry: messages.state === "failed" ? "messages" : undefined,
    },
    {
      id: "inbox",
      label: "Connect your hiring inbox",
      status: state.checklist.inbox.connected ? "done" : state.checklist.inbox.attention ? "attention" : "pending",
      note: state.checklist.inbox.connected ? (state.checklist.inbox.address ?? undefined) : state.checklist.inbox.attention ? "needs reconnecting" : "optional",
    },
  ];
}

const flat = (rows: PlanRow[]): PlanRow[] => rows.flatMap((row) => [row, ...flat(row.children ?? [])]);

// ── Rows ─────────────────────────────────────────────────────────────────────────────────────────

const VIOLET = "#6838ef";

function Mark({ status }: { status: PlanStatus }) {
  if (status === "done")
    return (
      <span aria-hidden className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-[5px] bg-[#6838ef]">
        <svg viewBox="0 0 14 14" className="size-3.5">
          <path className="plan-check" d="M3.5 7.5 L6 10 L10.5 4.5" fill="none" pathLength={1} stroke="white" strokeDasharray="1 1" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} />
        </svg>
      </span>
    );
  if (status === "running")
    return (
      <span aria-hidden className="relative mt-0.5 grid size-4 shrink-0 place-items-center">
        <span className="absolute inset-0 rounded-full border-2 border-[#6838ef]/20" />
        <span className="absolute inset-0 animate-spin rounded-full border-2 border-transparent border-t-[#6838ef] motion-reduce:animate-none" />
      </span>
    );
  if (status === "queued") return <span aria-hidden className="mt-0.5 size-4 shrink-0 rounded-full border-[1.5px] border-dashed border-[#6838ef]/60 bg-card" />;
  if (status === "attention") return <span aria-hidden className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-[5px] border-[1.5px] border-[#c48a1d] bg-[#fff6e5] dark:bg-status-warning-soft text-2xs leading-none font-bold text-[#8a5a00] dark:text-warning-foreground">!</span>;
  if (status === "failed") return <span aria-hidden className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-[5px] border-[1.5px] border-[#d0453a] bg-[#fdeceb] dark:bg-status-danger-soft text-2xs leading-none font-bold text-[#a32a20] dark:text-destructive-foreground">×</span>;
  return <span aria-hidden className="mt-0.5 size-4 shrink-0 rounded-[5px] border-[1.5px] border-control bg-card" />;
}

const SR: Record<PlanStatus, string> = { pending: "not started", queued: "queued", running: "in progress", done: "done", attention: "needs you", failed: "stopped" };

function Row({ row, depth, calm, onRetry }: { row: PlanRow; depth: number; calm: boolean; onRetry?: (key: NonNullable<PlanRow["retry"]>) => void }) {
  return (
    <motion.li
      layout={!calm}
      initial={false}
      animate={{ opacity: row.status === "done" ? 0.72 : 1 }}
      transition={calm ? { duration: 0 } : { type: "spring", bounce: 0.1, duration: 0.3 }}
      className="list-none"
      style={{ paddingLeft: depth * 22 }}
    >
      <span className="relative flex items-start gap-2.5 py-1.5">
        <Mark status={row.status} />
        <span className={`min-w-0 flex-1 text-sm leading-snug ${row.status === "running" ? "font-medium text-strong" : depth ? "text-muted-foreground" : "text-strong"}`}>
          {row.label}
          <span className="sr-only"> ({SR[row.status]})</span>
        </span>
        {row.retry && onRetry ? (
          <button type="button" onClick={() => onRetry(row.retry!)} className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[#6838ef]">
            <ArrowClockwise aria-hidden className="size-3" /> Try again
          </button>
        ) : row.status === "queued" ? (
          <span className="shrink-0 text-xs text-muted-foreground">queued</span>
        ) : row.note ? (
          <span className={`max-w-[45%] shrink-0 truncate text-xs tabular-nums ${row.status === "attention" ? "font-medium text-[#8a5a00] dark:text-warning-foreground" : "text-muted-foreground"}`}>{row.note}</span>
        ) : null}
        {row.status === "running" && !calm ? (
          // One moving thing at a time: the underline says which step is live.
          <motion.span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-px"
            style={{ backgroundImage: `linear-gradient(90deg, transparent 0%, ${VIOLET} 50%, transparent 100%)`, backgroundSize: "50% 100%", opacity: 0.6 }}
            animate={{ backgroundPositionX: ["0%", "200%"] }}
            transition={{ duration: 1.4, ease: [0.645, 0.045, 0.355, 1], repeat: Number.POSITIVE_INFINITY }}
          />
        ) : null}
      </span>
    </motion.li>
  );
}

/** The plan as a list, with derived counts. Used in the workspace, on completion and on Recruiter's home. */
export function AgentPlan({ state, title = "Recruiter's plan", bare = false }: { state: Live; title?: string; bare?: boolean }) {
  const { companyId } = useCompany();
  const retry = useMutation(api.recruiterOnboarding.retry);
  const calm = useCalm();
  const rows = planOf(state);
  const all = flat(rows);
  const done = all.filter((row) => row.status === "done").length;
  const [retryProblem, setRetryProblem] = useState<string | null>(null);
  const onRetry = state.owner
    ? (key: NonNullable<PlanRow["retry"]>) => {
        setRetryProblem(null);
        void retry({ companyId, key }).catch((caught: unknown) => setRetryProblem(messageOf(caught)));
      }
    : undefined;
  return (
    <div className={bare ? "" : "rounded-xl border border-border bg-muted/40 p-3.5"}>
      <style>{`.plan-check{stroke-dashoffset:0}@media (prefers-reduced-motion:no-preference){html:not([data-calm="true"]) .plan-check{animation:plan-check-draw .24s cubic-bezier(.23,1,.32,1) both}}@keyframes plan-check-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}`}</style>
      <div className="mb-1 flex items-baseline justify-between">
        <p className="text-xs font-semibold text-brand-300">{title}</p>
        <p className="text-xs text-muted-foreground tabular-nums" aria-label={`${done} of ${all.length} done`}>
          {done}/{all.length}
        </p>
      </div>
      <ul className="list-none">
        {rows.map((row) => (
          <AgentRows key={row.id} row={row} calm={calm} onRetry={onRetry} />
        ))}
      </ul>
      {retryProblem ? <p role="alert" className="mt-2 text-xs text-destructive-foreground">{retryProblem}</p> : null}
    </div>
  );
}

function AgentRows({ row, calm, onRetry }: { row: PlanRow; calm: boolean; onRetry?: (key: NonNullable<PlanRow["retry"]>) => void }) {
  return (
    <>
      <Row row={row} depth={0} calm={calm} onRetry={onRetry} />
      {row.children?.map((child) => (
        <Row key={child.id} row={child} depth={1} calm={calm} onRetry={onRetry} />
      ))}
    </>
  );
}
