"use client";

/**
 * The agentic parts of Recruiter's guided setup (docs/recruiter/13-purchase-onboarding.md): Recruiter's
 * workspace, where the Owner watches the application, the agreement and the hiring messages being prepared
 * while they answer, and the stepper that joins the four stages.
 *
 * Everything shown is read from recruiterOnboarding.state: a row is "done" only when the server says so,
 * the counts are derived from the rows, and nothing moves unless something on the server is actually in
 * progress. Motion is decoration only: with reduced motion (or the app's calm setting) every state is
 * still shown, just without movement.
 */
import { ArrowClockwise, Check } from "@phosphor-icons/react";
import { useMutation } from "convex/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Image from "next/image";
import { useState, useSyncExternalStore } from "react";

import { useCompany } from "@/components/app/company";
import { messageOf } from "@/lib/app/request-error";

import { api } from "../../../../convex/_generated/api";
import type { OnboardingState } from "./onboarding";

type Live = Extract<OnboardingState, { exists: true }>;

/** Reduced motion from the system, or the app's own calm setting (globals.css, html[data-calm]). */
export function useCalm(): boolean {
  const reduced = useReducedMotion();
  const calm = useSyncExternalStore(
    (change) => {
      const observer = new MutationObserver(change);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-calm"] });
      return () => observer.disconnect();
    },
    () => document.documentElement.dataset.calm === "true",
    () => false,
  );
  return Boolean(reduced) || calm;
}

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
      label: contractor ? "Draft your contractor agreement" : "Draft your employee offer",
      status: fromTask(agreement.state),
      note: agreement.state === "needs_info" ? plural(decisions, "term for you", "terms for you") : agreement.state === "ready" ? "free" : undefined,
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

/** One short line for what Recruiter is doing right now. */
export function presence(rows: PlanRow[]): { line: string; busy: boolean } {
  const running = flat(rows).find((row) => row.status === "running");
  const queued = flat(rows).find((row) => row.status === "queued");
  if (!running && queued) return { line: "Getting started on your drafts…", busy: true };
  if (running) return { line: `${running.label.replace(/^(\w)/, (c) => c.toUpperCase()).replace(/^Build/, "Building").replace(/^Draft/, "Drafting").replace(/^Write/, "Writing")}…`, busy: true };
  const top = rows.filter((row) => row.id !== "inbox");
  if (top.every((row) => row.status === "pending")) return { line: "Waiting for your answers to start.", busy: false };
  if (flat(rows).some((row) => row.status === "failed")) return { line: "Something stopped. You can try it again.", busy: false };
  return { line: "Your drafts are ready for review.", busy: false };
}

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
  if (status === "queued") return <span aria-hidden className="mt-0.5 size-4 shrink-0 rounded-full border-[1.5px] border-dashed border-[#6838ef]/60 bg-white" />;
  if (status === "attention") return <span aria-hidden className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-[5px] border-[1.5px] border-[#c48a1d] bg-[#fff6e5] text-[10px] leading-none font-bold text-[#8a5a00]">!</span>;
  if (status === "failed") return <span aria-hidden className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-[5px] border-[1.5px] border-[#d0453a] bg-[#fdeceb] text-[10px] leading-none font-bold text-[#a32a20]">×</span>;
  return <span aria-hidden className="mt-0.5 size-4 shrink-0 rounded-[5px] border-[1.5px] border-[#cfc8e8] bg-white" />;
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
          <button type="button" onClick={() => onRetry(row.retry!)} className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[#6838ef]">
            <ArrowClockwise aria-hidden className="size-3" /> Try again
          </button>
        ) : row.status === "queued" ? (
          <span className="shrink-0 text-xs text-muted-foreground">queued</span>
        ) : row.note ? (
          <span className={`max-w-[45%] shrink-0 truncate text-xs tabular-nums ${row.status === "attention" ? "font-medium text-[#8a5a00]" : "text-muted-foreground"}`}>{row.note}</span>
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
    <div className={bare ? "" : "rounded-xl border border-[#ece8f8] bg-[#fcfbff] p-3.5"}>
      <style>{`.plan-check{stroke-dashoffset:0}@media (prefers-reduced-motion:no-preference){html:not([data-calm="true"]) .plan-check{animation:plan-check-draw .24s cubic-bezier(.23,1,.32,1) both}}@keyframes plan-check-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}`}</style>
      <div className="mb-1 flex items-baseline justify-between">
        <p className="text-xs font-semibold tracking-[0.12em] text-[#5126c7] uppercase">{title}</p>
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

// ── The workspace beside the form ───────────────────────────────────────────────────────────────

/** Recruiter at work: who it is, what it is doing now, its plan, and the address applicants will use. */
export function AgentWorkspace({ state }: { state: Live }) {
  const calm = useCalm();
  const rows = planOf(state);
  const { line, busy } = presence(rows);
  const handle = state.details?.handle.current ?? null;
  const url = state.checklist.application.url;
  return (
    <section aria-labelledby="recruiter-workspace" className="relative overflow-hidden rounded-2xl border border-[#e7e3f5] bg-white shadow-[0_24px_60px_-48px_rgba(81,38,199,0.5)]">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-[radial-gradient(120%_100%_at_0%_0%,#eee8ff_0%,rgba(238,232,255,0)_70%)]" />
      <div className="relative grid gap-4 p-4 sm:p-5">
        <div className="flex items-center gap-3">
          <span className="relative shrink-0">
            {busy && !calm ? (
              <motion.span aria-hidden className="absolute -inset-1 rounded-full bg-[#6838ef]/25" animate={{ scale: [1, 1.25], opacity: [0.55, 0] }} transition={{ duration: 1.6, repeat: Number.POSITIVE_INFINITY, ease: "easeOut" }} />
            ) : null}
            <Image src="/agents/recruiter.webp" alt="" width={96} height={96} className="relative size-11 rounded-full ring-2 ring-white" />
            <span aria-hidden className={`absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full border-2 border-white ${busy ? "bg-[#6838ef]" : "bg-[#2fa36b]"}`} />
          </span>
          <div className="min-w-0">
            <h2 id="recruiter-workspace" className="text-sm font-semibold text-strong">
              Recruiter&apos;s workspace
            </h2>
            <AnimatePresence mode="wait" initial={false}>
              <motion.p
                key={line}
                role="status"
                initial={calm ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={calm ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className={`truncate text-xs ${busy ? "live-shimmer-text font-medium" : "text-muted-foreground"}`}
              >
                {line}
              </motion.p>
            </AnimatePresence>
          </div>
        </div>
        <AgentPlan state={state} />
        <div className="grid gap-1 rounded-xl border border-dashed border-[#d9d2f3] bg-[#f8f9fc] px-3.5 py-3">
          <p className="text-[11px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">Your application link</p>
          {url ? (
            <p className="truncate font-mono text-xs text-strong">{url.replace(/^https?:\/\//, "")}</p>
          ) : handle ? (
            <p className="truncate font-mono text-xs text-strong">
              selestial.io/apply/<span className="text-[#5126c7]">{handle}</span>/…
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">You choose the address in the last step.</p>
          )}
          <p className="text-[11px] text-muted-foreground">{state.checklist.application.live ? "Live: applicants can apply now." : "Opens only when you publish."}</p>
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">Preparing this uses no AI credits. Nothing is sent to anyone, and nothing is signed, until you choose.</p>
      </div>
    </section>
  );
}

/** On a phone: one line for Recruiter's progress above the form, with the full plan a tap away. */
export function AgentStrip({ state }: { state: Live }) {
  const rows = planOf(state);
  const { line, busy } = presence(rows);
  const all = flat(rows);
  const done = all.filter((row) => row.status === "done").length;
  return (
    <details className="group rounded-2xl border border-[#e7e3f5] bg-white open:pb-3">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-3.5 py-3 focus-visible:outline-2 focus-visible:outline-[#6838ef] [&::-webkit-details-marker]:hidden">
        <span className="relative shrink-0">
          <Image src="/agents/recruiter.webp" alt="" width={64} height={64} className="size-8 rounded-full" />
          <span aria-hidden className={`absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-white ${busy ? "bg-[#6838ef]" : "bg-[#2fa36b]"}`} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold text-strong">Recruiter&apos;s workspace</span>
          <span className={`block truncate text-xs ${busy ? "live-shimmer-text font-medium" : "text-muted-foreground"}`}>{line}</span>
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{done}/{all.length}</span>
      </summary>
      <div className="px-3.5">
        <AgentPlan state={state} bare />
      </div>
    </details>
  );
}

// ── The stepper ─────────────────────────────────────────────────────────────────────────────────

export type Step = { key: string; label: string };

/**
 * Four connected steps. A finished step turns into a check and the line after it fills; the current step
 * carries a soft ring. Steps already reached can be revisited; later ones stay closed until reached.
 */
export function SetupStepper({ steps, current, reached, onPick }: { steps: readonly Step[]; current: string; reached: number; onPick: (key: string) => void }) {
  const calm = useCalm();
  const at = steps.findIndex((step) => step.key === current);
  return (
    <nav aria-label="Recruiter setup steps" className="rounded-2xl border border-[#e7e3f5] bg-white px-3 py-3.5 sm:px-5">
      <ol className="flex items-start">
        {steps.map((step, index) => {
          const isCurrent = index === at;
          const done = index < reached && !isCurrent;
          const open = index <= reached;
          const last = index === steps.length - 1;
          return (
            <li key={step.key} className={`flex items-start ${last ? "" : "flex-1"}`}>
              <button
                type="button"
                disabled={!open}
                aria-current={isCurrent ? "step" : undefined}
                onClick={() => onPick(step.key)}
                className="group flex w-16 flex-col items-center gap-1.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] disabled:cursor-not-allowed sm:w-24"
              >
                <motion.span
                  initial={false}
                  animate={{ scale: isCurrent && !calm ? 1.06 : 1 }}
                  transition={{ type: "spring", stiffness: 400, damping: 22 }}
                  className={`relative grid size-8 place-items-center rounded-full border text-xs font-semibold transition-colors duration-300 ${
                    done ? "border-[#6838ef] bg-[#6838ef] text-white" : isCurrent ? "border-[#6838ef] bg-white text-[#5126c7]" : "border-[#e2ddf2] bg-white text-[#9a94b3]"
                  }`}
                >
                  {isCurrent ? <span aria-hidden className="absolute -inset-1 rounded-full ring-4 ring-[#6838ef]/10" /> : null}
                  <AnimatePresence mode="popLayout" initial={false}>
                    {done ? (
                      <motion.span key="check" initial={calm ? false : { scale: 0, rotate: -45 }} animate={{ scale: 1, rotate: 0 }} exit={calm ? undefined : { scale: 0 }} transition={{ type: "spring", stiffness: 500, damping: 24 }}>
                        <Check weight="bold" aria-hidden className="size-3.5" />
                      </motion.span>
                    ) : (
                      <motion.span key="n" initial={calm ? false : { scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={calm ? undefined : { scale: 0.4, opacity: 0 }} className="tabular-nums">
                        {index + 1}
                      </motion.span>
                    )}
                  </AnimatePresence>
                </motion.span>
                <span className={`text-center text-[11px] leading-tight font-medium sm:text-xs ${isCurrent ? "text-[#3b1d97]" : done ? "text-strong" : "text-[#9a94b3]"}`}>
                  {step.label}
                  <span className="sr-only">{done ? " (done)" : isCurrent ? " (current step)" : ""}</span>
                </span>
              </button>
              {last ? null : (
                <div aria-hidden className="relative mx-[-18px] mt-[15px] h-0.5 flex-1 overflow-hidden rounded-full bg-[#ece8f8] sm:mx-[-26px]">
                  <motion.div
                    className="absolute inset-y-0 left-0 rounded-full bg-[#6838ef]"
                    initial={false}
                    animate={{ width: index < reached ? "100%" : "0%" }}
                    transition={calm ? { duration: 0 } : { duration: 0.45, ease: [0.65, 0, 0.35, 1] }}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** A stage enters with a short fade and slide; with reduced motion it just appears. */
export function StagePanel({ stage, children }: { stage: string; children: React.ReactNode }) {
  const calm = useCalm();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={stage} initial={calm ? false : { opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={calm ? undefined : { opacity: 0, x: -24 }} transition={{ type: "spring", stiffness: 320, damping: 32 }}>
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/** The moment Recruiter goes live: a check that draws itself inside a soft pulse. */
export function LiveBurst() {
  const calm = useCalm();
  return (
    <span className="relative inline-grid size-14 place-items-center">
      {calm ? null : <motion.span aria-hidden className="absolute inset-0 rounded-full bg-[#6838ef]/30" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: [0.6, 1.7], opacity: [0.5, 0] }} transition={{ duration: 1.1, ease: "easeOut", delay: 0.15 }} />}
      <motion.span initial={calm ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 300, damping: 16, delay: 0.1 }} className="relative grid size-14 place-items-center rounded-full bg-[#6838ef] text-white shadow-[0_10px_28px_-8px_rgba(104,56,239,0.65)]">
        <svg viewBox="0 0 24 24" className="size-7" fill="none" aria-hidden>
          <motion.path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={20} initial={calm ? false : { strokeDashoffset: 20 }} animate={{ strokeDashoffset: 0 }} transition={{ duration: 0.45, delay: 0.35, ease: "easeOut" }} />
        </svg>
      </motion.span>
    </span>
  );
}
