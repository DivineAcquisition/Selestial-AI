"use client";

/**
 * Onboarding as a track (docs/cleaners/03-pages.md): one line per person, a stop for each step they were asked for, and
 * one button for whoever acts next. Gold stops wait on the office. What each open step holds up, and anything else the
 * office owes them, is one press away on the same line.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { Check, ChevronDown, Eye, Hand, PenLine } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ago } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { Avatar } from "./bits";
import { profilePath } from "./state";

export type Queue = FunctionReturnType<typeof api.onboardingQueue.queue>;
export type QueueRow = Queue["rows"][number];
type StepState = QueueRow["steps"][number]["state"];

const STEP_WORDS: Record<StepState, string> = { todo: "not done yet", needs_changes: "sent back to them", office_review: "waiting for you to check", waiting_on_office: "waiting on you", done: "done", not_needed: "not needed" };

/** A person whose next step is the office's: something to check, something to record, or making them active. */
export const waitsOnYou = (row: QueueRow) => row.group === "office_review" || (row.group === "complete" && row.status === "onboarding");

export function trackTitle(queue: Queue | undefined): string {
  if (!queue) return "Onboarding";
  const yours = queue.rows.filter(waitsOnYou).length;
  if (yours > 0) return yours === 1 ? "1 is waiting on you." : `${yours} are waiting on you.`;
  if (queue.active > 0) return "Nothing is waiting on you.";
  return "Nobody is onboarding.";
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => Array.from(word)[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

/** The stops, joined by a line that is filled as far as they have come. */
function Track({ steps, next }: { steps: QueueRow["steps"]; next: number }) {
  const last = Math.max(1, steps.length - 1);
  const reached = next < 0 ? last : next;
  return (
    <ol className="relative flex h-9 w-full items-center justify-between" aria-label="Their steps">
      <li aria-hidden className="absolute inset-x-1 h-2.5 rounded-full bg-brand-soft" />
      <li aria-hidden className="absolute left-1 h-2.5 rounded-full bg-[linear-gradient(90deg,#a78bff,#5a2bdc)]" style={{ width: `calc(${(reached / last) * 100}% - .5rem)` }} />
      {steps.map((step, index) => {
        const done = step.state === "done" || step.state === "not_needed";
        const office = step.state === "office_review" || step.state === "waiting_on_office";
        const current = index === next;
        return (
          <li key={step.id} data-step={step.state} title={`${step.title}: ${STEP_WORDS[step.state]}`} className={cn("relative grid shrink-0 place-items-center rounded-full", current ? "size-9" : "size-5.5", done ? "bg-[#5a2bdc] text-white" : office ? "bg-[linear-gradient(180deg,#ffd070,#f5a623)] text-[#3a2200]" : step.state === "needs_changes" ? "bg-card text-destructive-foreground ring-3 ring-destructive/60 ring-inset" : current ? "bg-card text-brand-300 ring-3 ring-[#6838ef] ring-inset" : "bg-card ring-3 ring-brand-500/25 ring-inset")}>
            <span className="sr-only">
              {step.title}: {STEP_WORDS[step.state]}
            </span>
            {done ? <Check className="size-3" strokeWidth={3} aria-hidden /> : current ? office ? <Eye className="size-4" aria-hidden /> : <PenLine className="size-4" aria-hidden /> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** What the open items hold up, kept apart: all work, a kind of job, or pay only. */
function Holds({ row }: { row: QueueRow }) {
  const { issues } = row;
  if (row.eligibleForWork && !issues.service.length && !issues.payOnly.length)
    return (
      <p className="flex items-center gap-1.5 text-success-foreground">
        <Check className="size-4" aria-hidden /> Nothing open holds up work
      </p>
    );
  return (
    <ul className="grid gap-1">
      {issues.allWork.length ? <li className="text-destructive-foreground">Holds up all work: {issues.allWork.join(", ")}</li> : null}
      {issues.service.map((item) => (
        <li key={item.label} className="text-warning-foreground">
          Holds up {item.services.join(", ")} jobs: {item.label}
        </li>
      ))}
      {issues.payOnly.length ? <li>Pay only: {issues.payOnly.join(", ")}</li> : null}
    </ul>
  );
}

export function TrackRow({ row }: { row: QueueRow }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const setStatus = useMutation(api.cleanerProfile.setEngagementStatus);
  const remind = useMutation(api.cleanerFollowUps.sendNow);
  const { busy, error, run } = useRun();
  const [said, setSaid] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const { role } = useCompany();
  const manager = role === "owner" || role === "manager";
  const finished = row.group === "complete";
  // The stop drawn large is the step the queue names as next; when none is named, the first one still open.
  const named = row.steps.findIndex((step) => step.title === row.nextStep && step.state !== "done");
  const next = finished ? -1 : named >= 0 ? named : row.steps.findIndex((step) => step.state !== "done" && step.state !== "not_needed");
  const yours = waitsOnYou(row);
  const first = row.name.trim().split(/\s+/)[0];
  const who = finished ? "Everything is done" : yours ? "Waiting on you" : row.group === "changes_requested" ? `Sent back to ${first}` : row.progress.done === 0 ? `${first} hasn’t started` : `Waiting on ${first}`;
  const href = profilePath(row.cleanerId, "onboarding");
  const press = "w-28 max-sm:h-11";
  return (
    <li data-group={row.group} className="rounded-[1.35rem] border border-border bg-card p-4 shadow-(--elevation-xs)">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-3 @4xl/main:grid-cols-[13rem_minmax(0,1fr)_10.5rem_auto]">
        <Link href={href} className="col-span-2 flex min-w-0 items-center gap-3 @4xl/main:col-span-1 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
          <Avatar name={row.name} initials={initials(row.name)} />
          <span className="min-w-0">
            <span className="block truncate text-base leading-tight font-semibold tracking-[-0.015em] text-strong">{row.name}</span>
            <span className="mt-0.5 block truncate text-sm text-muted-foreground">{finished ? row.engagement : (row.nextStep ?? row.engagement)}</span>
          </span>
        </Link>
        <div className="col-span-2 @4xl/main:col-span-1">
          <Track steps={row.steps} next={next} />
        </div>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn("inline-flex min-h-9 items-center gap-1 rounded-lg text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand-500 @4xl/main:justify-end", yours ? "text-warning-foreground" : "text-muted-foreground")}>
          {who}
          <ChevronDown className={cn("size-4 shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
        </button>
        {finished && row.status === "onboarding" && manager ? (
          <Button variant="primary" size="sm" className={press} loading={busy} aria-label={`Make ${row.name} active`} onClick={() => void run(() => setStatus({ companyId, cleanerId: row.cleanerId, status: "ready" }))}>
            Make active
          </Button>
        ) : row.group === "office_review" ? (
          <Button variant="primary" size="sm" className={press} aria-label={`Review ${row.name}`} render={<Link href={href} />}>
            Review
          </Button>
        ) : row.remindable ? (
          <Button variant="outline" size="sm" className={press} loading={busy} disabled={said !== null} aria-label={`Remind ${row.name}`} onClick={() => void run(async () => setSaid((await remind({ companyId, cleanerId: row.cleanerId, topic: "onboarding" })).detail))}>
            Remind
          </Button>
        ) : (
          <Button variant="outline" size="sm" className={press} aria-label={`Open ${row.name}`} render={<Link href={href} />}>
            Open
          </Button>
        )}
      </div>
      {said || error ? (
        <p role="status" className={cn("mt-2 text-sm", error ? "text-destructive-foreground" : "text-muted-foreground")}>
          {error ?? said}
        </p>
      ) : null}
      {open ? (
        <div className="mt-3 grid gap-3 border-t border-border pt-3 text-sm text-muted-foreground @2xl/main:grid-cols-2">
          <ul className="grid content-start gap-1">
            {row.steps.map((step) => (
              <li key={step.id} className="flex items-center gap-2">
                <span aria-hidden className={cn("size-2 shrink-0 rounded-full", step.state === "done" || step.state === "not_needed" ? "bg-brand-500" : step.state === "office_review" || step.state === "waiting_on_office" ? "bg-warning" : step.state === "needs_changes" ? "bg-destructive" : "bg-muted-foreground/35")} />
                <span className="text-strong">{step.title}</span> {STEP_WORDS[step.state]}
              </li>
            ))}
          </ul>
          <div className="grid content-start gap-2">
            <p>{row.reason}</p>
            {row.officeTasks.length ? (
              <p className="flex items-start gap-1.5 text-strong">
                <Hand className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
                Yours to do: {row.officeTasks.join(", ")}
              </p>
            ) : null}
            <Holds row={row} />
            <p>
              {row.engagement} · {row.lastActivity ? `last change ${ago(row.lastActivity, now || row.lastActivity, timezone)}` : "no activity yet"}
            </p>
          </div>
        </div>
      ) : null}
    </li>
  );
}
