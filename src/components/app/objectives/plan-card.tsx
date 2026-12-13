"use client";

/**
 * The objective card in a chat reply (Company Chat and every agent's own chat). For a plan to review it shows what
 * Selestial read, what it will do first, what stays with the owner, what's missing and what it may cost, with one
 * question at a time and the explicit Start objective button. Nothing starts from chat text. A card for a version
 * that has been replaced says so and can't start. For a running objective it shows its progress and links to it.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useId, useState } from "react";

import { AgentAvatar, AGENT_NAME, eyebrow } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { ArrowRight, Check, ChevronDown, Info, Target } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { HealthBadge, ProgressBar } from "./parts";

export function ObjectiveCard({ objectiveId, revision }: { objectiveId: string; revision: number }) {
  // Revision 0: the objective as it is now (a read or a control in chat). Otherwise the plan of that revision.
  if (revision === 0) return <ObjectiveRowCard objectiveId={objectiveId as Id<"objectives">} />;
  return <PlanCard objectiveId={objectiveId as Id<"objectives">} revision={revision} />;
}

function ObjectiveRowCard({ objectiveId }: { objectiveId: Id<"objectives"> }) {
  const { companyId } = useCompany();
  const plan = useQuery(api.objectives.plan, { companyId, objectiveId });
  if (plan === undefined) return <Skeleton className="h-16 rounded-xl" />;
  if (plan === null) return <p className="rounded-xl border border-border px-3.5 py-3 text-sm text-muted-foreground">This objective isn&apos;t available to you.</p>;
  const { row } = plan;
  return (
    <Link href={`/app/objectives/${row.id}`} className="group grid gap-2 rounded-xl border border-border bg-card px-3.5 py-3 hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
      <span className="flex items-center gap-2">
        <AgentAvatar agent={row.lead} size="xs" />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-strong">{row.title}</span>
        <HealthBadge health={row.health} words={row.healthWords} lifecycle={row.lifecycle} />
      </span>
      {row.lifecycle !== "draft" ? <ProgressBar gained={row.gained} needed={row.needed} label={plan.unitPlural} /> : null}
      <span className="inline-flex items-center gap-1 text-xs font-medium text-brand-600">
        Open the objective <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
      </span>
    </Link>
  );
}

function PlanCard({ objectiveId, revision }: { objectiveId: Id<"objectives">; revision: number }) {
  const { companyId } = useCompany();
  // After Adjust, the card follows the newest version it made.
  const [shownRevision, setShownRevision] = useState(revision);
  const plan = useQuery(api.objectives.plan, { companyId, objectiveId, revision: shownRevision });
  const activate = useMutation(api.objectives.activate);
  const answer = useMutation(api.objectives.answer);
  const { busy, error, run } = useRun();
  const [adjusting, setAdjusting] = useState(false);
  const [kept, setKept] = useState(false);
  const status = useId();

  if (plan === undefined) return <Skeleton className="h-64 rounded-2xl" aria-label="Loading the plan" />;
  if (plan === null) return <p className="rounded-xl border border-border px-3.5 py-3 text-sm text-muted-foreground">This plan isn&apos;t available to you.</p>;
  const { row, shown } = plan;
  const started = row.lifecycle !== "draft" && plan.row.lifecycle !== "cancelled" && shown.state !== "draft";
  const agent = AGENT_NAME[row.lead];

  return (
    <article className="grid gap-4 rounded-2xl border border-[#e7e3f5] bg-white p-4 shadow-[0_1px_0_rgba(17,12,46,0.04)] sm:p-5 dark:border-white/10 dark:bg-card" aria-labelledby={`${status}-title`} aria-describedby={status}>
      <header className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#eee8ff] text-[#5126c7] dark:bg-[#5126c7]/25 dark:text-[#cbbcff]" aria-hidden>
          <Target className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className={eyebrow}>{plan.superseded ? "Earlier version" : row.lifecycle === "draft" ? "Plan to review" : "Change to review"}</p>
          <h3 id={`${status}-title`} className="mt-0.5 font-heading text-lg leading-snug tracking-tight text-strong">
            {shown.title}
          </h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            {shown.deadlineWords ? <span>By {shown.deadlineWords}</span> : null}
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1">
              <AgentAvatar agent={row.lead} size="xs" /> {agent} leads
            </span>
          </p>
        </div>
      </header>

      {plan.superseded ? (
        <p className="flex items-start gap-2 rounded-lg bg-[#f8f9fc] px-3 py-2 text-sm text-muted-foreground dark:bg-white/5">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> A newer version of this plan exists, so this one can&apos;t be started.
          <button type="button" className="font-medium text-brand-600 underline-offset-4 hover:underline" onClick={() => setShownRevision(plan.latestRevision)}>
            Show the latest
          </button>
        </p>
      ) : null}

      {shown.facts.length ? (
        <dl className="grid gap-x-4 gap-y-2 rounded-xl bg-[#f8f9fc] p-3 text-sm sm:grid-cols-2 dark:bg-white/5">
          {shown.facts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{fact.label}</dt>
              <dd className="font-medium text-strong tabular-nums">{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <section className="grid gap-1">
        <h4 className="text-sm font-semibold text-strong">What {agent} will do first</h4>
        <p className="text-sm text-foreground">{shown.firstActions}</p>
      </section>
      <section className="grid gap-1">
        <h4 className="text-sm font-semibold text-strong">What stays with you</h4>
        <ul className="grid gap-0.5 text-sm text-foreground">
          {shown.ownerKeeps.map((keep) => (
            <li key={keep} className="flex items-start gap-1.5">
              <Check className="mt-0.5 size-3.5 shrink-0 text-brand-600" aria-hidden />
              {keep}
            </li>
          ))}
        </ul>
      </section>

      {shown.gaps.length ? (
        <ul className="grid gap-1.5" aria-label="Worth knowing before you start">
          {shown.gaps.map((gap) => (
            <li key={gap} className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> {gap}
            </li>
          ))}
        </ul>
      ) : null}

      {shown.question && !plan.superseded ? (
        <fieldset className="grid gap-2 rounded-xl border border-[#6838ef]/25 p-3">
          <legend className="px-1 text-sm font-semibold text-strong">{shown.question.text}</legend>
          <div className="flex flex-wrap gap-2">
            {shown.question.choices.map((choice) => (
              <Button
                key={choice}
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const next = await answer({ companyId, objectiveId, revision: shown.revision, choice });
                    setShownRevision(next.revision);
                  })
                }
              >
                {choice}
              </Button>
            ))}
          </div>
        </fieldset>
      ) : null}

      <details className="group rounded-xl border border-border">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          Steps, approvals and usage
          <ChevronDown className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
        </summary>
        <div className="grid gap-3 border-t border-border px-3 py-3 text-sm">
          <ol className="grid gap-2">
            {shown.steps.map((step, index) => (
              <li key={step.key} className="grid grid-cols-[1.5rem_1fr] gap-2">
                <span className="flex size-6 items-center justify-center rounded-full bg-[#eee8ff] text-xs font-semibold text-[#5126c7] tabular-nums dark:bg-[#5126c7]/25 dark:text-[#cbbcff]">{index + 1}</span>
                <span>
                  <span className="block font-medium text-strong">{step.title}</span>
                  <span className="block text-muted-foreground">{step.detail}</span>
                  {step.dependsOn.length ? <span className="block text-xs text-muted-foreground">After: {step.dependsOn.map((key) => shown.steps.find((s) => s.key === key)?.title ?? key).join(", ")}</span> : null}
                </span>
              </li>
            ))}
          </ol>
          <div>
            <p className="font-medium text-strong">Waits for your approval</p>
            <ul className="list-disc pl-5 text-muted-foreground">
              {shown.approvals.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <div>
            <p className="font-medium text-strong">Usage</p>
            <p className="text-muted-foreground">{shown.usage.words}</p>
          </div>
        </div>
      </details>

      {adjusting && !plan.superseded ? (
        <AdjustForm
          objectiveId={objectiveId}
          kind={row.kind}
          request={plan.request}
          target={shown.target}
          deadlineDay={shown.deadlineDay}
          onDone={(next) => {
            setAdjusting(false);
            if (next) setShownRevision(next);
          }}
        />
      ) : null}

      <FormError message={error} />
      <p id={status} className="sr-only" role="status" aria-live="polite">
        {started ? `${shown.title} has started.` : busy ? "Working…" : ""}
      </p>

      {started ? (
        <Link href={`/app/objectives/${row.id}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 underline-offset-4 hover:underline">
          <Check className="size-4" aria-hidden /> Started. Open the objective <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      ) : plan.superseded ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="default"
            disabled={!plan.canStart || busy}
            data-loading={busy || undefined}
            onClick={() => void run(() => activate({ companyId, objectiveId, revision: shown.revision, bindsTo: shown.bindsTo }))}
          >
            {row.lifecycle === "draft" ? "Start objective" : "Approve change"}
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => setAdjusting((open) => !open)} aria-expanded={adjusting}>
            Adjust
          </Button>
          {row.lifecycle === "draft" ? (
            <Button variant="ghost" disabled={busy} onClick={() => setKept(true)}>
              {kept ? "Saved as a draft" : "Keep as draft"}
            </Button>
          ) : null}
          {plan.stopped ? <p className="w-full text-xs text-muted-foreground">{plan.stopped}</p> : null}
          {!plan.canStart && shown.question ? <p className="w-full text-xs text-muted-foreground">Answer the question above to start.</p> : null}
        </div>
      )}
    </article>
  );
}

/** Change the number, the kind of target or the date before starting (or as a change to review). */
function AdjustForm({ objectiveId, kind, request, target, deadlineDay, onDone }: { objectiveId: Id<"objectives">; kind: string; request: string; target: { mode: "add" | "reach"; amount: number }; deadlineDay: string | null; onDone: (revision: number | null) => void }) {
  const { companyId } = useCompany();
  const prepare = useMutation(api.objectives.prepare);
  const [amount, setAmount] = useState(String(target.amount));
  const [mode, setMode] = useState(target.mode);
  const [date, setDate] = useState(deadlineDay ?? "");
  const [submission] = useState(() => Math.random().toString(36).slice(2));
  const { busy, error, run } = useRun();
  return (
    <form
      className="grid gap-3 rounded-xl border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const next = await prepare({ companyId, kind, request, mode, amount: Number(amount), date: date || undefined, objectiveId, reason: "Adjusted on the plan card", submission });
          onDone(next.revision);
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="How many">
          <TextInput type="number" min={1} max={200} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </Field>
        <Field label="Counted as">
          <select className="block min-h-10 w-full rounded-lg border border-border bg-card px-3 text-sm" value={mode} onChange={(e) => setMode(e.target.value as "add" | "reach")}>
            <option value="add">More than today</option>
            <option value="reach">Total</option>
          </select>
        </Field>
        <Field label="By">
          <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </Field>
      </div>
      <FormError message={error} />
      <div className={cn("flex gap-2")}>
        <Button type="submit" size="sm" disabled={busy}>
          Update the plan
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
