"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { CheckCircle2, ChevronRight, Clock, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

type Situations = FunctionReturnType<typeof api.intelligence.api.situations>;
export type Situation = Situations["open"][number];

const CHECK_WORDS: Record<string, string> = {
  passed: "Passed",
  needs_correction: "Needs correction",
  missing_information: "Missing information",
  requires_approval: "Needs your decision",
  blocked: "Blocked",
  execution_failed: "Did not go through",
};
const KIND_WORDS: Record<string, string> = { verified: "From your records", owner_preference: "Set by you", observation: "Found by Selestial", assumption: "Assumed" };
const RELIABILITY_WORDS: Record<string, string> = { high: "Solid evidence", medium: "Some uncertainty", low: "Incomplete evidence" };

const hours = (minutes: number) => `${Math.round((minutes / 60) * 10) / 10} h`;
/** A company-local day (YYYY-MM-DD) as people say it: "Tue, Mar 2". */
const dayLabel = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!, 12)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
};

/**
 * What Selestial's checks found happening across the business (convex/intelligence). Each card answers, in order:
 * what happened, why it matters, what Selestial is doing, and whether the Owner needs to do anything. The evidence and
 * how it was decided are one press away, never in the way. Owners and Managers see them; nothing shows when nothing is
 * happening.
 */
export function SituationCards({ className }: { className?: string }) {
  const { companyId, role } = useCompany();
  const data = useQuery(api.intelligence.api.situations, canManage(role) ? { companyId } : "skip");
  if (!data || data.open.length === 0) return null;
  return (
    <section aria-label="Happening across the business" className={cn("grid gap-3", className)}>
      {data.open.map((situation) => (
        <SituationCard key={situation.situationId} situation={situation} />
      ))}
    </section>
  );
}

export function SituationCard({ situation, initiallyOpen = false }: { situation: Situation; initiallyOpen?: boolean }) {
  const { companyId, role } = useCompany();
  const decide = useMutation(api.intelligence.api.decide);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState(initiallyOpen);
  const detailsId = `situation-${situation.situationId}`;
  const urgent = situation.severity === "critical" || situation.needsOwner;
  const shortDays = situation.days.filter((day) => day.shortMinutes > 0);

  return (
    <article className={cn("rounded-2xl border bg-card p-4 sm:p-5", urgent ? "border-warning/35" : "border-border")} data-situation={situation.situationId}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <span aria-hidden className={cn("mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full", urgent ? "bg-warning/12 text-warning-foreground" : "bg-brand-500/10 text-brand-600")}>
          {urgent ? <Clock className="size-4" /> : <ShieldCheck className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-medium text-strong">{situation.title}</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{situation.summary}</p>
          <p className="mt-2 text-sm text-strong">{situation.response}</p>
          {situation.needsOwner && role !== "owner" ? <p className="mt-1 text-xs text-muted-foreground">The Owner decides this.</p> : null}
          {situation.findings ? (
            <ul className="mt-2 grid gap-1 text-sm">
              {situation.findings.items.slice(0, 3).map((item) => (
                <li key={`${item.source.table}:${item.source.id}`} className="text-muted-foreground">
                  <span className="font-medium text-strong">{item.label}</span>: {item.fact}
                </li>
              ))}
              {situation.findings.count > 3 ? <li className="text-xs text-muted-foreground">And {situation.findings.count - 3} more.</li> : null}
            </ul>
          ) : null}
          {situation.findings?.dataState === "partial" ? <p className="mt-1 text-xs text-muted-foreground">Not everything could be read: {situation.findings.missing.join(" ")}</p> : null}
        </div>
        <div className="flex w-full shrink-0 flex-wrap items-center gap-2 sm:w-auto">
          {situation.needsOwner && role === "owner" ? (
            <>
              <Button size="sm" variant="primary" loading={busy} onClick={() => void run(() => decide({ companyId, situationId: situation.situationId, decision: "send" }))}>
                Ask Recruiter to find cleaners
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => decide({ companyId, situationId: situation.situationId, decision: "dismiss" }))}>
                Dismiss
              </Button>
            </>
          ) : null}
          {situation.findings ? (
            <>
              <Button size="sm" variant="outline" asChild>
                <Link href={situation.findings.href}>Open</Link>
              </Button>
              {role === "owner" ? (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => decide({ companyId, situationId: situation.situationId, decision: "dismiss" }))}>
                  Dismiss
                </Button>
              ) : null}
            </>
          ) : null}
          <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen(!open)}>
            Why
            <ChevronRight aria-hidden className={cn("size-4 transition-transform", open && "rotate-90")} />
          </Button>
        </div>
      </div>
      <FormError message={error} />
      {open ? (
        <div id={detailsId} className="mt-4 grid gap-4 border-t border-border pt-3 text-sm">
          {shortDays.length ? (
            <div>
              <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Short days</h4>
              <table className="mt-1.5 w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1 font-normal">Day</th>
                    <th scope="col" className="py-1 font-normal">Team time</th>
                    <th scope="col" className="py-1 font-normal">Booked</th>
                    <th scope="col" className="py-1 font-normal">Short by</th>
                  </tr>
                </thead>
                <tbody>
                  {shortDays.map((day) => (
                    <tr key={day.day} className="border-t border-border/60">
                      <td className="py-1 text-strong">{dayLabel(day.day)}</td>
                      <td className="py-1">{hours(day.availableMinutes)}</td>
                      <td className="py-1">{hours(day.committedMinutes + day.openMinutes)}</td>
                      <td className="py-1 font-medium text-strong">{hours(day.shortMinutes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {situation.areas.length ? (
            <div>
              <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Short areas</h4>
              <table className="mt-1.5 w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1 font-normal">Area</th>
                    <th scope="col" className="py-1 font-normal">Day</th>
                    <th scope="col" className="py-1 font-normal">Free time</th>
                    <th scope="col" className="py-1 font-normal">Not yet accepted</th>
                    <th scope="col" className="py-1 font-normal">Short by</th>
                  </tr>
                </thead>
                <tbody>
                  {situation.areas.map((area) => (
                    <tr key={`${area.area}:${area.day}`} className="border-t border-border/60">
                      <td className="py-1 text-strong">{area.area}</td>
                      <td className="py-1">{dayLabel(area.day)}</td>
                      <td className="py-1">{hours(area.freeMinutes)}</td>
                      <td className="py-1">{hours(area.openMinutes)}</td>
                      <td className="py-1 font-medium text-strong">{hours(area.shortMinutes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {situation.skills.length ? (
            <div>
              <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Short skills</h4>
              <table className="mt-1.5 w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1 font-normal">Skill</th>
                    <th scope="col" className="py-1 font-normal">Day</th>
                    <th scope="col" className="py-1 font-normal">Free time</th>
                    <th scope="col" className="py-1 font-normal">Not yet accepted</th>
                    <th scope="col" className="py-1 font-normal">Short by</th>
                  </tr>
                </thead>
                <tbody>
                  {situation.skills.map((skill) => (
                    <tr key={`${skill.skill}:${skill.day}`} className="border-t border-border/60">
                      <td className="py-1 text-strong">{skill.skill}</td>
                      <td className="py-1">{dayLabel(skill.day)}</td>
                      <td className="py-1">{hours(skill.freeMinutes)}</td>
                      <td className="py-1">{hours(skill.openMinutes)}</td>
                      <td className="py-1 font-medium text-strong">{hours(skill.shortMinutes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {situation.options.length ? (
            <div>
              <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">What would cover it</h4>
              <ul className="mt-1.5 grid gap-1">
                {situation.assessment ? <li className="text-strong">Now: {situation.assessment.current}</li> : null}
                {situation.options.map((option) => (
                  <li key={option.kind}>
                    <span className="text-strong">{option.label}</span>
                    <span className="text-muted-foreground">
                      {option.clears ? ": the minutes would cover every short day." : `: still ${option.shortDaysLeft} short ${option.shortDaysLeft === 1 ? "day" : "days"}.`}
                      {option.moves?.length ? ` ${option.moves.map((m) => `${dayLabel(m.from)} to ${dayLabel(m.to)}`).join("; ")}.` : ""}
                    </span>
                    {option.evidenceNeeded?.length ? <span className="block text-xs text-muted-foreground">Before acting: {option.evidenceNeeded.join(" ")}</span> : null}
                  </li>
                ))}
              </ul>
              {situation.assessment ? (
                <details className="mt-1.5 text-xs text-muted-foreground">
                  <summary className="cursor-pointer">Inputs, assumptions and what isn&apos;t modeled</summary>
                  <dl className="mt-1.5 grid gap-1.5">
                    {(
                      [
                        ["Inputs", situation.assessment.inputs],
                        ["Assumed", situation.assessment.assumptions],
                        ["Counted", situation.assessment.modeled],
                        ["Not modeled", situation.assessment.notModeled],
                      ] as const
                    ).map(([label, lines]) => (
                      <div key={label}>
                        <dt className="font-medium text-strong">{label}</dt>
                        <dd>
                          <ul className="list-disc pl-4">
                            {lines.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
              ) : null}
              <p className="mt-1 text-xs text-muted-foreground">Worked out on a copy of the schedule: covering the minutes doesn&apos;t prove each visit can be assigned. Selestial doesn&apos;t move visits or hire anyone on its own; acting goes through the normal steps, which check the schedule again.</p>
            </div>
          ) : null}
          {situation.explanation ? (
            <>
              <div>
                <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">How it was decided</h4>
                <p className="mt-1 text-strong">{situation.explanation.rationale}</p>
                <ul className="mt-2 grid gap-1">
                  {situation.explanation.checks.map((check) => (
                    <li key={check.name} className="flex items-start gap-2">
                      <CheckCircle2 aria-hidden className={cn("mt-0.5 size-3.5 shrink-0", check.status === "passed" ? "text-success-foreground" : "text-warning-foreground")} />
                      <span>
                        <span className="text-strong">{check.name}:</span> {CHECK_WORDS[check.status] ?? check.status}. <span className="text-muted-foreground">{check.detail}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Evidence</h4>
                <ul className="mt-1 grid gap-1">
                  {situation.explanation.evidence.map((item, index) => (
                    <li key={index}>
                      {item.fact} <span className="text-xs text-muted-foreground">({KIND_WORDS[item.kind] ?? item.kind})</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {RELIABILITY_WORDS[situation.reliability.level]}: {situation.reliability.reasons.join(" ")}
                </p>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
