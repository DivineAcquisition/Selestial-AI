"use client";

import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, CircleDashed, Info, MinusCircle, PauseCircleIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

export type Readiness = FunctionReturnType<typeof api.agentReadiness.forAgent>;
type CheckRow = Readiness["checks"][number];

const STATE_ICON: Record<CheckRow["state"], { icon: typeof CheckCircle2; className: string; words: string }> = {
  ok: { icon: CheckCircle2, className: "text-success", words: "Done" },
  limited: { icon: Info, className: "text-[#6838ef] dark:text-[#C3B6FE]", words: "Limited" },
  blocked: { icon: AlertTriangle, className: "text-warning-foreground", words: "Needs a step" },
  not_needed: { icon: MinusCircle, className: "text-muted-foreground", words: "Not needed" },
  unknown: { icon: CircleDashed, className: "text-muted-foreground", words: "Can't be confirmed" },
};

/**
 * What an agent can do now and what stops more (convex/intelligence/readiness.ts), on the agent's own page. Every
 * line comes from a record; the checks behind it are one press away. Owners and Managers see it.
 */
export function ReadinessCard({ agent, className }: { agent: Readiness["agent"]; className?: string }) {
  const { companyId, role } = useCompany();
  const readiness = useQuery(api.agentReadiness.forAgent, canManage(role) ? { companyId, agent } : "skip");
  if (!readiness || readiness.status === "not_included" || readiness.status === "not_released") return null;
  return <ReadinessView readiness={readiness} className={className} />;
}

const WORK_STATE: Record<Readiness["work"][number]["status"], string> = { ready: "Works now", approval_required: "Asks you first", setup_required: "Needs a step", paused: "Paused", limit_reached: "Limit reached today", unavailable: "Not available", off: "Off" };

/** Each thing the agent does and where that one stands, the ones needing a step first (convex/intelligence/actionReadiness.ts). */
function WorkList({ work }: { work: Readiness["work"] }) {
  const { role } = useCompany();
  const first = (row: Readiness["work"][number]) => (row.status === "setup_required" ? 0 : 1);
  return (
    <li className="border-t border-[#efecf8] pt-3">
      <p className="text-sm font-medium text-strong">What it does</p>
      <ul className="mt-2 grid gap-2">
        {[...work].sort((a, b) => first(a) - first(b)).map((row) => (
          <li key={row.action} className="text-sm">
            <p className="text-strong">
              {row.label} <span className="text-muted-foreground">· {WORK_STATE[row.status]}</span>
            </p>
            {row.status === "setup_required" || row.partly ? <p className="text-muted-foreground">{row.partly ?? row.words}</p> : null}
            {row.status === "setup_required" && row.next ? (
              row.next.role === "owner" && role !== "owner" ? (
                <p className="text-muted-foreground">An Owner can do this: {row.next.label}.</p>
              ) : (
                <Link href={row.next.href} className="font-medium text-[#5126c7] underline-offset-4 hover:underline dark:text-brand-300">
                  {row.next.label}
                </Link>
              )
            ) : null}
          </li>
        ))}
      </ul>
    </li>
  );
}

export function ReadinessView({ readiness, className }: { readiness: Readiness; className?: string }) {
  const [open, setOpen] = useState(false);
  const ready = readiness.status === "ready";
  const paused = readiness.status === "paused";
  const fixes = readiness.checks.filter((row) => (row.state === "blocked" || row.state === "limited") && row.action);
  const detailsId = `readiness-${readiness.agent}`;
  const Mark = ready ? CheckCircle2 : paused ? PauseCircleIcon : readiness.status === "needs_setup" ? AlertTriangle : Info;
  return (
    <section aria-label={`${readiness.name} readiness`} data-readiness={readiness.status} className={cn("rounded-2xl border bg-card p-4 sm:p-5", readiness.status === "needs_setup" || paused ? "border-warning/35" : "border-[#e7e3f5] dark:border-border", className)}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <span aria-hidden className={cn("mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full", ready ? "bg-success/10 text-success" : readiness.status === "limited" ? "bg-[#eee8ff] dark:bg-white/10 text-[#6838ef] dark:text-[#C3B6FE]" : "bg-warning/12 text-warning-foreground")}>
          <Mark className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-medium text-strong">{readiness.headline}</h2>
          {readiness.canNow.length > 0 ? (
            <ul className="mt-1.5 grid gap-1 text-sm text-muted-foreground">
              {readiness.canNow.map((line) => (
                <li key={line} className="flex gap-2">
                  <CheckCircle2 aria-hidden className="mt-0.5 size-3.5 shrink-0 text-success" />
                  {line}
                </li>
              ))}
            </ul>
          ) : null}
          {readiness.blockers.length > (ready ? 0 : 1) ? (
            <ul className="mt-1.5 grid gap-1 text-sm text-strong">
              {readiness.blockers.slice(ready ? 0 : 1).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
        </div>
        {fixes.length > 0 ? (
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            {fixes.slice(0, 2).map((row) => (
              <Link key={row.key} href={row.action!.href} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-[#e7e3f5] dark:border-border px-3 text-sm font-medium text-[#5126c7] dark:text-[#C3B6FE] hover:bg-[#f8f6ff] dark:hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-[#6838ef]">
                {row.action!.label}
                <ArrowRight aria-hidden className="size-3.5" />
              </Link>
            ))}
          </div>
        ) : null}
      </div>
      <button type="button" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen(!open)} className="mt-3 inline-flex min-h-8 items-center gap-1 text-xs font-medium text-muted-foreground hover:text-strong">
        What&apos;s checked
        <ChevronDown aria-hidden className={cn("size-3.5 transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <ul id={detailsId} className="mt-2 grid gap-2 border-t border-[#efecf8] pt-3">
          {readiness.checks.map((row) => {
            const mark = STATE_ICON[row.state];
            return (
              <li key={row.key} className="flex items-start gap-2.5 text-sm">
                <mark.icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", mark.className)} />
                <div className="min-w-0">
                  <p className="font-medium text-strong">
                    {row.label} <span className="font-normal text-muted-foreground">· {mark.words}</span>
                  </p>
                  <p className="text-muted-foreground">{row.words}</p>
                </div>
              </li>
            );
          })}
          {readiness.work?.length ? <WorkList work={readiness.work} /> : null}
        </ul>
      ) : null}
    </section>
  );
}
