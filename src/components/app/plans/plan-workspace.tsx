"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { ArrowRight, CheckCircle2, Circle, CircleSlash, Clock, ListChecks, Loader2, PenLine, TriangleAlert, X, XCircle } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useRetryKey } from "@/lib/app/retry-key";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Plan = NonNullable<FunctionReturnType<typeof api.configurationPlans.get>>;
type Step = Plan["steps"][number];

/** How a host chat sends the person's answer to a plan's question, or their requested edit, as their own message. */
export const PlanAnswerContext = createContext<((text: string) => void) | null>(null);

export const PLAN_STATE_WORDS: Record<Plan["state"], string> = {
  preparing: "Preparing",
  needs_information: "Needs information",
  ready_for_review: "Ready for review",
  approved: "Approved",
  running: "Running",
  paused: "Paused",
  partially_completed: "Partially completed",
  completed: "Completed",
  blocked: "Blocked",
  failed: "Failed",
  canceled: "Canceled",
};

const STEP_WORDS: Record<Step["state"], string> = {
  proposed: "Not approved yet",
  approved: "Approved, waiting its turn",
  running: "Applying now",
  done: "Done",
  blocked: "Stopped",
  failed: "Failed",
  canceled: "Canceled",
  skipped: "Left out",
};

const AGENT_NAMES: Record<string, string> = { recruiter: "Recruiter" };

function StepIcon({ state }: { state: Step["state"] }) {
  const look = "size-4 shrink-0";
  if (state === "done") return <CheckCircle2 className={cn(look, "text-success")} aria-hidden />;
  if (state === "running") return <Loader2 className={cn(look, "animate-spin text-brand-500 dark:text-brand-300")} aria-hidden />;
  if (state === "approved") return <Clock className={cn(look, "text-brand-500 dark:text-brand-300")} aria-hidden />;
  if (state === "blocked") return <TriangleAlert className={cn(look, "text-warning-foreground")} aria-hidden />;
  if (state === "failed") return <XCircle className={cn(look, "text-destructive")} aria-hidden />;
  if (state === "canceled" || state === "skipped") return <CircleSlash className={cn(look, "text-muted-foreground")} aria-hidden />;
  return <Circle className={cn(look, "text-muted-foreground")} aria-hidden />;
}

function stateTone(state: Plan["state"]): string {
  if (state === "completed") return "border-success/30 bg-success/10 text-success";
  if (state === "blocked" || state === "failed" || state === "partially_completed") return "border-warning/40 bg-warning/10 text-warning-foreground";
  if (state === "running" || state === "approved") return "border-brand-500/30 bg-brand-500/10 text-brand-600";
  return "border-border bg-muted text-muted-foreground";
}

/** Steps a person may pick now: not yet done, previewed exactly or planned, and theirs to approve. */
function selectable(plan: Plan, step: Step): boolean {
  const open = ["ready_for_review", "partially_completed", "blocked", "failed"].includes(plan.state) && !plan.questions.some((row) => !row.answer);
  return open && (step.state === "proposed" || step.state === "failed") && step.preview.kind !== "after_dependencies" && step.mayApprove;
}

/** A step and everything it needs that isn't done yet, or a step and everything that needs it. */
function withDependencies(steps: Step[], key: string, direction: "needs" | "needed_by"): string[] {
  const out = new Set<string>([key]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const step of steps) {
      if (direction === "needs" && out.has(step.key)) {
        for (const dep of step.dependsOn) {
          const before = steps.find((row) => row.key === dep);
          if (before && before.state !== "done" && !out.has(dep)) {
            out.add(dep);
            grew = true;
          }
        }
      }
      if (direction === "needed_by" && !out.has(step.key) && step.dependsOn.some((dep) => out.has(dep))) {
        out.add(step.key);
        grew = true;
      }
    }
  }
  return [...out];
}

function Effects({ step }: { step: Step }) {
  const { effects } = step.preview;
  const facts = [effects.becomesPublic ? "Becomes public" : null, effects.sendsMessages ? "Sends messages" : null, effects.spendsMoney ? "Spends money" : null].filter(Boolean) as string[];
  return (
    <div className="mt-2 grid gap-1">
      <div className="flex flex-wrap gap-1.5">
        {facts.length ? (
          facts.map((fact) => (
            <span key={fact} className="rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-2xs font-medium text-warning-foreground">
              {fact}
            </span>
          ))
        ) : (
          <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-2xs text-muted-foreground">Private · sends nothing · no money</span>
        )}
      </div>
      {effects.affects.length ? <p className="text-xs text-muted-foreground">Affects: {effects.affects.join("; ")}</p> : null}
      {effects.irreversible.length ? <p className="text-xs font-medium text-destructive">Can&apos;t be undone: {effects.irreversible.join("; ")}</p> : null}
    </div>
  );
}

function StepRow({ plan, step, checked, onToggle }: { plan: Plan; step: Step; checked: boolean; onToggle: (on: boolean) => void }) {
  const id = `plan-step-${step.key}`;
  const can = selectable(plan, step);
  const ownerOnly = step.approverRole === "owner" && !step.mayApprove && (step.state === "proposed" || step.state === "failed");
  const needs = step.dependsOn.map((key) => plan.steps.find((row) => row.key === key)).filter((row): row is Step => Boolean(row));
  return (
    <li className={cn("rounded-xl border bg-card", checked ? "border-brand-500/50" : "border-border")}>
      <div className="flex items-start gap-3 px-3.5 py-3">
        {can ? (
          <input id={id} type="checkbox" checked={checked} onChange={(event) => onToggle(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand-500" />
        ) : (
          <span className="mt-0.5">
            <StepIcon state={step.state} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <label htmlFor={can ? id : undefined} className={cn("block text-sm font-semibold text-strong", can && "cursor-pointer")}>
            {step.preview.summary}
          </label>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span>{STEP_WORDS[step.state]}</span>
            {step.agent ? <span>· {AGENT_NAMES[step.agent] ?? step.agent}&apos;s work</span> : null}
            {step.approvedBy && step.state !== "proposed" ? <span>· approved by {step.approvedBy}</span> : null}
            {ownerOnly ? <span className="font-medium text-strong">· The Owner approves this</span> : null}
          </p>
          {step.preview.lines.length ? (
            <ul className="mt-2 grid gap-0.5 text-xs leading-relaxed text-foreground">
              {step.preview.lines.map((line, index) => (
                <li key={index} className="break-words">
                  {line}
                </li>
              ))}
            </ul>
          ) : null}
          {step.state !== "done" ? <Effects step={step} /> : null}
          {needs.length && step.state !== "done" ? (
            <p className="mt-1.5 text-xs text-muted-foreground">
              Needs first: {needs.map((row) => row.preview.summary).join(", ")}. {step.dependencyNote ?? ""}
            </p>
          ) : null}
          {step.why && step.state !== "done" ? (
            <p role={step.state === "failed" || step.state === "blocked" ? "alert" : undefined} className="mt-2 rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-2.5 py-1.5 text-xs text-strong">
              {step.why}
            </p>
          ) : null}
          {step.result ? (
            <div className="mt-2 grid gap-1 rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-2.5 py-2 text-xs">
              <p className="font-medium text-strong">{step.result.summary}</p>
              {step.result.verified ? (
                <p className={step.result.verified.ok ? "text-success" : "text-destructive"}>
                  {step.result.verified.ok ? "Checked: " : "Check failed: "}
                  {step.result.verified.detail}
                </p>
              ) : null}
              {step.result.link ? (
                <Link href={step.result.link.href} className="inline-flex items-center gap-1 font-medium text-brand-600 hover:underline">
                  {step.result.link.label} <ArrowRight className="size-3" aria-hidden />
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/**
 * One configuration plan beside the conversation: what each step will change (before and after, and whether it
 * becomes public, sends anything or spends money), the decisions still open, and, once approved, each step's real
 * progress and verified result. Every state shown is read from the plan's records; nothing here is animated ahead
 * of what happened.
 */
export function PlanWorkspace({ planId, onClose }: { planId: string; onClose: () => void }) {
  const { companyId } = useCompany();
  const plan = useQuery(api.configurationPlans.get, {
    companyId,
    planId: planId as Id<"configurationPlans">,
  });
  const approve = useMutation(api.configurationPlans.approve);
  const pause = useMutation(api.configurationPlans.pause);
  const resume = useMutation(api.configurationPlans.resume);
  const cancel = useMutation(api.configurationPlans.cancel);
  const sendChat = useMutation(api.chat.send);
  // The same message tried again after an error keeps its key, so it is answered once (audit finding 06).
  const answerKey = useRetryKey("plan-answer");
  const hostAnswer = useContext(PlanAnswerContext);
  const [picked, setPicked] = useState<{
    version: number;
    keys: string[];
  } | null>(null);
  const [editing, setEditing] = useState(false);
  const [edit, setEdit] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [planId]);

  // By default every step the person may approve is selected; a new version starts the selection again.
  const defaults = useMemo(() => (plan ? plan.steps.filter((step) => selectable(plan, step)).map((step) => step.key) : []), [plan]);
  const keys = plan && picked?.version === plan.version ? picked.keys : defaults;

  if (plan === undefined) return <div data-loading className="p-6 text-sm text-muted-foreground">Opening the plan…</div>;
  if (plan === null)
    return (
      <div className="flex items-start justify-between gap-3 p-6 text-sm text-muted-foreground">
        This plan isn&apos;t available to you.
        <button type="button" onClick={onClose} aria-label="Close the plan" className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-muted">
          <X className="size-4" aria-hidden />
        </button>
      </div>
    );

  const answer = async (text: string) => {
    setError(null);
    try {
      if (hostAnswer) hostAnswer(text);
      else if (plan.answerTo)
        await sendChat({
          companyId,
          conversationId: plan.answerTo,
          text,
          clientKey: answerKey.key(`${plan.answerTo}:${text}`),
        });
      answerKey.done();
      setSent(text);
    } catch (caught) {
      setError(messageOf(caught));
    }
  };
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };
  const toggle = (key: string, on: boolean) => {
    const next = new Set(keys);
    if (on) for (const k of withDependencies(plan.steps, key, "needs")) next.add(k);
    else for (const k of withDependencies(plan.steps, key, "needed_by")) next.delete(k);
    setPicked({
      version: plan.version,
      keys: plan.steps.filter((step) => next.has(step.key) && selectable(plan, step)).map((step) => step.key),
    });
  };

  const open = plan.questions.filter((row) => !row.answer);
  const approvable = plan.steps.some((step) => selectable(plan, step));
  const ownerWaiting = plan.steps.some((step) => step.approverRole === "owner" && !step.mayApprove && step.state === "proposed" && step.preview.kind !== "after_dependencies");
  const live = plan.state === "running" || plan.state === "approved";
  const done = plan.steps.filter((step) => step.state === "done").length;
  const isFinal = plan.state === "completed" || plan.state === "canceled";

  return (
    <section aria-label={`Plan: ${plan.goal}`} className="flex h-full min-h-0 flex-col bg-card">
      <header className="flex items-start gap-3 border-b border-border px-4 py-3">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand-500/30 bg-brand-500/10 text-brand-600" aria-hidden>
          <ListChecks className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 ref={heading} tabIndex={-1} className="font-heading text-base tracking-tight text-strong outline-none">
            {plan.goal}
          </h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className={cn("rounded-full border px-2 py-0.5 font-medium", stateTone(plan.state))} role="status">
              {PLAN_STATE_WORDS[plan.state]}
            </span>
            <span>
              {done} of {plan.steps.length} done · version {plan.version} · asked by {plan.requestedBy.isYou ? "you" : plan.requestedBy.name}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the plan"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          <X className="size-4" aria-hidden />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="grid gap-4">
          {plan.note ? <p className="rounded-xl border border-border bg-muted/60 px-3 py-2 text-xs text-muted-foreground">{plan.note}</p> : null}

          {open.length ? (
            <div className="grid gap-3 rounded-xl border border-brand-500/30 bg-brand-500/5 p-3">
              <p className="text-xs font-semibold text-brand-600">Decisions for you</p>
              {open.map((row) => (
                <div key={row.key} className="grid gap-2">
                  <p className="text-sm font-medium text-strong">{row.question}</p>
                  <div className="flex flex-wrap gap-2">
                    {row.options.map((option) => (
                      <button
                        key={option}
                        type="button"
                        disabled={Boolean(sent)}
                        onClick={() => void answer(`${row.question} ${option}`)}
                        className="rounded-full border border-brand-500/30 bg-card px-3 py-1.5 text-sm text-brand-600 hover:bg-brand-500/10 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50"
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {sent ? <p className="text-xs text-muted-foreground">Sent: &ldquo;{sent}&rdquo;. The plan updates once Selestial answers.</p> : null}
            </div>
          ) : null}

          <ol className="grid gap-2" aria-label="Steps">
            {plan.steps.map((step) => (
              <StepRow key={step.key} plan={plan} step={step} checked={keys.includes(step.key)} onToggle={(on) => toggle(step.key, on)} />
            ))}
          </ol>

          {plan.remains.length && isFinal ? (
            <div className="grid gap-1.5 rounded-xl border border-border px-3 py-2.5">
              <p className="text-xs font-semibold text-strong">{plan.state === "canceled" ? "Done before canceling, and still in effect" : "In effect now"}</p>
              <ul className="grid gap-1 text-xs text-muted-foreground">
                {plan.remains.map((row) => (
                  <li key={row.step}>
                    <span className="text-strong">{row.summary}.</span> To undo: {row.reversal}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <p className="text-xs text-muted-foreground">{plan.usage.note}</p>
        </div>
      </div>

      {!isFinal ? (
        <footer className="grid gap-2 border-t border-border px-4 py-3">
          {error ? (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {ownerWaiting ? <p className="text-xs text-muted-foreground">Steps marked for the Owner wait for them to approve here.</p> : null}
          {editing ? (
            <form
              className="grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!edit.trim()) return;
                void answer(`Change the plan: ${edit.trim()}`).then(() => {
                  setEdit("");
                  setEditing(false);
                });
              }}
            >
              <label htmlFor="plan-edit" className="text-xs font-medium text-strong">
                What should change?
              </label>
              <textarea
                id="plan-edit"
                value={edit}
                onChange={(event) => setEdit(event.target.value)}
                rows={2}
                className="w-full resize-none rounded-lg border border-field bg-(--field-bg) px-3 py-2 text-base sm:text-sm focus-visible:outline-2 focus-visible:outline-brand-500 placeholder:text-placeholder"
              />
              <div className="flex gap-2">
                <Button type="submit" size="sm" variant="primary" disabled={!edit.trim()}>
                  Send to chat
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            {approvable ? (
              <Button
                variant="primary"
                loading={busy}
                disabled={keys.length === 0}
                onClick={() =>
                  void run(() =>
                    approve({
                      companyId,
                      planId: plan._id,
                      version: plan.version,
                      stepKeys: keys,
                    }),
                  )
                }
              >
                <CheckCircle2 className="size-4" aria-hidden />
                Approve selected ({keys.length})
              </Button>
            ) : null}
            {live ? (
              <Button variant="outline" loading={busy} onClick={() => void run(() => pause({ companyId, planId: plan._id }))}>
                Pause
              </Button>
            ) : null}
            {plan.state === "paused" ? (
              <Button variant="primary" loading={busy} onClick={() => void run(() => resume({ companyId, planId: plan._id }))}>
                Resume
              </Button>
            ) : null}
            {!live && !editing ? (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <PenLine className="size-4" aria-hidden />
                Edit
              </Button>
            ) : null}
            {!live ? (
              <Button variant="ghost" disabled={busy} onClick={() => void run(() => cancel({ companyId, planId: plan._id }))} className="ml-auto text-muted-foreground">
                Cancel plan
              </Button>
            ) : null}
          </div>
          {approvable ? <p className="text-2xs text-muted-foreground">Approval covers this version and the steps you select. Each step is checked again right before it runs.</p> : null}
        </footer>
      ) : null}
    </section>
  );
}

/** The plan in the conversation: its state from the records, and the way into the plan panel. */
export function PlanCard({ planId, onOpen }: { planId: string; onOpen: () => void }) {
  const { companyId } = useCompany();
  const plan = useQuery(api.configurationPlans.get, {
    companyId,
    planId: planId as Id<"configurationPlans">,
  });
  if (plan === undefined) return <Skeleton className="h-16 rounded-xl" />;
  if (!plan) return null;
  const done = plan.steps.filter((step) => step.state === "done").length;
  const action = plan.state === "ready_for_review" || plan.state === "needs_information" ? "Review changes" : "Open";
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex w-full items-center gap-3 rounded-xl border border-brand-500/30 bg-card px-3.5 py-3 text-left hover:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand-500/30 bg-brand-500/10 text-brand-600" aria-hidden>
        <ListChecks className="size-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-strong">{plan.goal}</span>
        <span className="block text-xs text-muted-foreground">
          {PLAN_STATE_WORDS[plan.state]} · {plan.steps.length} step
          {plan.steps.length === 1 ? "" : "s"}
          {done ? ` · ${done} done` : ""}
        </span>
      </span>
      <span className="inline-flex items-center gap-1 text-xs font-medium text-brand-600">
        {action} <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
      </span>
    </button>
  );
}
