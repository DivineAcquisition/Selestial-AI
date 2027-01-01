"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { AgentAvatar, AGENT_NAME, type AgentId } from "@/components/app/agent";
import { ConversationsOnRecord } from "@/components/app/agent-collab/on-record";
import { useCompany } from "@/components/app/company";
import { FormError, messageOf } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { amountWords, freshness, HealthBadge, Progress } from "./parts";
import { ObjectivePlanCard } from "./plan-card";

const RUN_WORDS: Record<string, string> = { queued: "Starting", running: "Working", waiting_approval: "Waiting for your approval", waiting_reply: "Waiting for another agent", done: "Finished", failed: "Couldn't finish", stopped: "Stopped" };

function when(at: number, timezone: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: timezone }).format(new Date(at));
}

/**
 * One objective. The first screen answers: what did I ask for, how close are we, what happens next, and do you need
 * me. Below: the team and its plan, what happened (with links to the records), usage, and the controls.
 */
export function ObjectiveDetail({ objectiveId }: { objectiveId: Id<"objectives"> }) {
  const { companyId } = useCompany();
  const now = useNow();
  const [cursor, setCursor] = useState<number | undefined>(undefined);
  const data = useQuery(api.objectives.detail, { companyId, objectiveId, activityCursor: cursor });
  const pause = useMutation(api.objectives.pause);
  const resume = useMutation(api.objectives.resume);
  const cancel = useMutation(api.objectives.cancel);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [pauseUntil, setPauseUntil] = useState("");

  if (data === undefined) return <Skeleton className="h-[60vh] rounded-2xl" />;
  const act = async (key: string, work: () => Promise<unknown>, done: string) => {
    setBusy(key);
    setError(null);
    setStatus(null);
    try {
      await work();
      setStatus(done);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  };

  const crumbs = [{ label: "Objectives", href: "/app/objectives" }, { label: data.title }];
  if (data.state === "draft") {
    return (
      <div className="mx-auto w-full min-w-0 max-w-(--app-width-detail)">
        <PageHeader title="Review plan" crumbs={crumbs} lead={`You asked: “${data.request}”`} />
        <ObjectivePlanCard objectiveId={objectiveId} />
        <ChangePanel open={changing} onOpen={setChanging} objectiveId={objectiveId} revision={data.revision} current={{ target: data.target, scope: data.plan?.scope ?? null }} timezone={data.timezone} />
      </div>
    );
  }

  const live = data.state === "active" || data.state === "paused";
  const pipeline = data.pipeline;
  return (
    <div className="mx-auto grid w-full min-w-0 max-w-(--app-width-detail) gap-4">
      <PageHeader title={data.title} crumbs={crumbs} lead={`You asked: “${data.request}”`} actions={<HealthBadge row={data} />} />
      <p role="status" aria-live="polite" className="sr-only">
        {status ?? ""}
      </p>
      {status ? <p className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-sm text-strong">{status}</p> : null}
      <FormError message={error} />

      <div className="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Panel title="How close are we?">
          <Progress actual={data.actual} target={data.target} unit={data.unit} />
          <p className="mt-2 text-xs text-muted-foreground">
            {data.deadlineWords ? `By ${data.deadlineWords}` : "No deadline"} · Starting point {data.amountsHidden ? "shown to the Owner only" : data.baseline ? amountWords(data.baseline.value, data.unit) : "—"} · {freshness(data.measuredAt, now)}
          </p>
          {pipeline ? (
            <ol className="mt-4 grid grid-cols-3 gap-2 text-center" aria-label="Hiring funnel">
              <li className="rounded-xl bg-muted/50 p-3">
                <p className="text-xl font-semibold tabular-nums text-strong">{pipeline.onboardingInScope}</p>
                <p className="text-xs text-muted-foreground">In onboarding</p>
              </li>
              <li className="rounded-xl bg-brand-500/8 p-3">
                <p className="text-xl font-semibold tabular-nums text-strong">{data.actual}</p>
                <p className="text-xs text-muted-foreground">Newly ready</p>
              </li>
              <li className="rounded-xl bg-muted/50 p-3">
                <p className="text-xl font-semibold tabular-nums text-strong">{Math.max(0, data.target - data.actual)}</p>
                <p className="text-xs text-muted-foreground">Still to go</p>
              </li>
            </ol>
          ) : null}
          {data.stages ? (
            <ol className={cn("mt-4 grid gap-2 text-center", data.stages.length === 3 ? "grid-cols-3" : "grid-cols-2")} aria-label="Where things stand">
              {data.stages.map((stage, index) => (
                <li key={stage.label} className={index === data.stages!.length - 1 ? "rounded-xl bg-brand-500/8 p-3" : "rounded-xl bg-muted/50 p-3"}>
                  <p className="text-xl font-semibold tabular-nums text-strong">{stage.unit ? amountWords(stage.value, stage.unit) : stage.value}</p>
                  <p className="text-xs text-muted-foreground">{stage.label}</p>
                </li>
              ))}
            </ol>
          ) : null}
          {data.unit === "cents" ? (
            <ol className="mt-4 grid grid-cols-2 gap-2 text-center" aria-label="Verified so far and still to go">
              <li className="rounded-xl bg-brand-500/8 p-3">
                <p className="text-xl font-semibold tabular-nums text-strong">{amountWords(data.actual, data.unit)}</p>
                <p className="text-xs text-muted-foreground">{data.kind === "sales.net_recurring" ? "Net change a month" : "Booked after outreach"}</p>
              </li>
              <li className="rounded-xl bg-muted/50 p-3">
                <p className="text-xl font-semibold tabular-nums text-strong">{amountWords(Math.max(0, data.target - data.actual), data.unit)}</p>
                <p className="text-xs text-muted-foreground">Still to go</p>
              </li>
            </ol>
          ) : null}
          {data.standing ? (
            <>
              <ol className="mt-4 grid grid-cols-3 gap-2 text-center" aria-label={standingWords(data.kind).label}>
                <li className="rounded-xl bg-brand-500/8 p-3">
                  <p className="text-xl font-semibold tabular-nums text-strong">
                    {data.standing.counted}/{data.standing.eligible}
                  </p>
                  <p className="text-xs text-muted-foreground">{standingWords(data.kind).counted}</p>
                </li>
                <li className="rounded-xl bg-muted/50 p-3">
                  <p className="text-xl font-semibold tabular-nums text-strong">{data.standing.excluded}</p>
                  <p className="text-xs text-muted-foreground">{standingWords(data.kind).excluded}</p>
                </li>
                <li className={data.standing.exceptions ? "rounded-xl bg-brand-500/[.06] dark:bg-brand-500/15 p-3" : "rounded-xl bg-muted/50 p-3"}>
                  <p className="text-xl font-semibold tabular-nums text-strong">{data.standing.exceptions}</p>
                  <p className="text-xs text-muted-foreground">{standingWords(data.kind).exceptions}</p>
                </li>
              </ol>
              <CoverageStrip evidence={data.evidence} kind={data.kind} />
            </>
          ) : null}
          {data.state === "closed" ? <p className="mt-3 text-sm">{data.activity.find((row) => row.type === "closed")?.words}</p> : null}
        </Panel>

        <Panel title="Do you need me?">
          {data.blocker ? (
            <div className="grid gap-2">
              <p className="text-sm font-medium text-strong">{data.blocker.words}</p>
              {data.blocker.href ? (
                <Button size="sm" variant="primary" render={<Link href={data.blocker.href} />}>
                  Open
                </Button>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{live ? "Nothing right now. You'll be told when a decision is yours." : "No."}</p>
          )}
          {data.recommendation ? <Suggestion objectiveId={objectiveId} revision={data.revision} suggestion={data.recommendation} canChange={!data.amountsHidden} /> : null}
          {data.nextCheckAt && data.state === "active" ? <p className="mt-3 text-xs text-muted-foreground">Next check {when(data.nextCheckAt, data.timezone)}, or sooner when something changes.</p> : null}
          {data.report ? <p className="mt-1 text-xs text-muted-foreground">You get an update {data.report.words}; the next one {when(data.report.nextAt, data.timezone)}.</p> : null}
          {data.resumeAt ? <p className="mt-3 text-xs text-muted-foreground">Paused until {when(data.resumeAt, data.timezone)}; it resumes by itself then.</p> : null}
        </Panel>
      </div>

      {data.why.length ? (
        <Panel title="Why is it here?">
          <ul className="grid gap-1 text-sm">
            {data.why.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel title="The team and its plan">
        <ol className="grid gap-3" aria-label="Steps, each after what it waits on">
          {stepsInOrder(data.steps).map((step) => (
            <li key={step.step} className="flex gap-3">
              <AgentAvatar agent={step.agent as AgentId} size="sm" />
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-strong">
                  {AGENT_NAME[step.agent as AgentId]}
                  {step.order ? <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", ORDER_TONE[step.order.state])}>{ORDER_WORDS[step.order.state]}</span> : null}
                  {step.conditional ? <span className="rounded-full border border-border px-2 py-0.5 text-xs font-normal text-muted-foreground">Conditional</span> : null}
                </p>
                <p className="text-sm">{step.words}</p>
                {step.dependsOn?.length ? (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Waits on {step.dependsOn.map((key) => stepName(data.steps, key)).join(" and ")}
                  </p>
                ) : null}
                {step.order && step.order.state !== "ready" ? <p className="mt-0.5 text-xs text-muted-foreground">{step.order.why}</p> : null}
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {step.last ? `${RUN_WORDS[step.last.status] ?? step.last.status} · ${when(step.last.at, data.timezone)}` : "Not started yet"}
                </p>
                {step.last?.result ? <p className="mt-1 rounded-lg bg-muted/40 px-2 py-1 text-xs">{step.last.result}</p> : null}
              </div>
            </li>
          ))}
        </ol>
        {data.plan ? <p className="mt-3 text-xs text-muted-foreground">Stays with you: {data.plan.withYou.join(" ")}</p> : null}
      </Panel>

      <ConversationsOnRecord table="objectives" id={objectiveId} />

      <Panel title="What happened">
        <ol className="grid gap-2">
          {data.activity.map((row) => (
            <li key={row.id} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 text-sm">
              <time className="text-xs text-muted-foreground tabular-nums">{when(row.at, data.timezone)}</time>
              <span>
                {row.words}
                {row.ref?.table === "cleaners" ? (
                  <>
                    {" "}
                    <Link className="text-brand-700 hover:underline dark:text-brand-300" href={`/app/cleaners/${row.ref.id}`}>
                      View
                    </Link>
                  </>
                ) : null}
                {row.ref?.table === "jobs" ? (
                  <>
                    {" "}
                    <Link className="text-brand-700 hover:underline dark:text-brand-300" href="/app/schedule">
                      Schedule
                    </Link>
                  </>
                ) : null}
                {row.ref?.table === "approvals" ? (
                  <>
                    {" "}
                    <Link className="text-brand-700 hover:underline dark:text-brand-300" href="/app/approvals">
                      Approvals
                    </Link>
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
        {data.activityCursor ? (
          <Button className="mt-3" size="sm" variant="ghost" onClick={() => setCursor(data.activityCursor ?? undefined)}>
            Show earlier
          </Button>
        ) : null}
      </Panel>

      <Panel title="Evidence and usage">
        <ul className="grid gap-1 text-sm">
          {data.evidence.length === 0 ? <li className="text-muted-foreground">{data.unit === "%" ? standingWords(data.kind).empty : data.kind === "sales.net_recurring" ? "No recurring plan has changed since the start yet. New, grown, shrunk, paused and ended plans show here." : data.kind === "retention.recovered_bookings" ? "No booking from a past customer yet. Bookings that follow return outreach show here, counted or not, with the reason." : data.kind === "marketing.campaign_bookings" ? "No booking through a campaign yet. Bookings that came through a launched campaign's link show here, each once." : data.kind === "prospector.walkthroughs" ? "No walkthrough booked yet. Each business shows here once, when its first walkthrough after the handoff to Sales is on the calendar." : "Nothing counted yet. Only records that meet the objective count: a cleaner a person has marked ready, in your area and availability."}</li> : null}
          {data.evidence.map((row) => (
            <li key={row.id} className={row.active ? "" : "text-muted-foreground line-through"}>
              {row.words} {row.via ? <span className="text-xs text-muted-foreground">({row.via})</span> : null}
              {row.correction ? <span className="ml-1 text-xs no-underline">· {row.correction.words}</span> : null}
            </li>
          ))}
        </ul>
        <ul className="mt-3 grid gap-0.5 text-xs text-muted-foreground">
          {data.usage.map((row) => (
            <li key={row.step}>
              {AGENT_NAME[row.agent as AgentId]}: {row.runs} of up to {row.maxRuns} runs used. Each is charged like any other agent run on your plan.
            </li>
          ))}
        </ul>
      </Panel>

      {live ? (
        <Panel title="Change or stop">
          <div className="flex flex-wrap gap-2">
            {data.state === "active" ? (
              <>
                <Button size="sm" loading={busy === "pause"} disabled={busy !== null} onClick={() => void act("pause", () => pause({ companyId, objectiveId }), "Paused. Agent work for it stops at its next step.")}>
                  Pause
                </Button>
                <label className="flex items-center gap-1.5 text-sm">
                  <span className="text-muted-foreground">or until</span>
                  <input type="date" className="h-8 rounded-lg border border-field bg-background px-2 text-sm" value={pauseUntil} onChange={(event) => setPauseUntil(event.target.value)} aria-label="Pause until this date" />
                </label>
                {pauseUntil ? (
                  <Button size="sm" loading={busy === "pauseUntil"} disabled={busy !== null} onClick={() => void act("pauseUntil", () => pause({ companyId, objectiveId, until: pauseUntil }), "Paused. It resumes by itself on the date you chose.")}>
                    Pause until then
                  </Button>
                ) : null}
              </>
            ) : (
              <Button size="sm" variant="primary" loading={busy === "resume"} disabled={busy !== null} onClick={() => void act("resume", () => resume({ companyId, objectiveId }), "Resumed.")}>
                Resume
              </Button>
            )}
            {data.amountsHidden ? null : (
              <Button size="sm" onClick={() => setChanging((open) => !open)} aria-expanded={changing}>
                {data.unit === "%" ? "Change the standard" : data.unit === "cents" ? "Change amount, date or discounts" : "Change target or date"}
              </Button>
            )}
            {confirmStop ? (
              <>
                <Button size="sm" variant="destructive" loading={busy === "stop"} disabled={busy !== null} onClick={() => void act("stop", () => cancel({ companyId, objectiveId }), "Stopped. Nothing else was cancelled.")}>
                  Yes, stop it
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmStop(false)}>
                  Keep it
                </Button>
              </>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setConfirmStop(true)}>
                Stop objective
              </Button>
            )}
          </div>
          {data.amountsHidden ? <p className="mt-2 text-xs text-muted-foreground">Only the Owner changes a revenue objective. You can pause or stop it.</p> : null}
          {confirmStop ? <p className="mt-2 text-xs text-muted-foreground">Stopping ends the objective only. Bookings, recurring plans, applicants, cleaners and anything already sent stay as they are.</p> : null}
          <ChangePanel open={changing} onOpen={setChanging} objectiveId={objectiveId} revision={data.revision} current={{ target: data.target, scope: data.plan?.scope ?? null }} timezone={data.timezone} />
          {data.revisions.length > 1 ? (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-brand-700 dark:text-brand-300">Version history</summary>
              <ol className="mt-2 grid gap-1 text-xs text-muted-foreground">
                {data.revisions.map((row) => (
                  <li key={row.revision}>
                    Version {row.revision}: target {row.target === null ? "shown to the Owner only" : amountWords(row.target, data.unit)}
                    {row.deadlineAt ? `, by ${when(row.deadlineAt - 1, data.timezone)}` : ""} · {row.reason}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </Panel>
      ) : null}
    </div>
  );
}

/** How each standard names its parts: what counts, what's left out, what's open now, and the empty state. */
function standingWords(kind: string): { label: string; counted: string; excluded: string; exceptions: string; empty: string; strip: string } {
  if (kind === "care.first_response") return { label: "First replies to routine requests", counted: "Answered in time", excluded: "Left out: complaints, urgent, entered by your team", exceptions: "Past the time with no reply now", empty: "No routine request has been judged yet. Each one is judged when it's answered, or when its time runs out.", strip: "Recent requests: answered in time or not" };
  if (kind === "quality.review_coverage") return { label: "Visit reviews at each visit's check", counted: "Reviewed in time, evidence complete", excluded: "Left out: imported visits", exceptions: "Still missing a complete review", empty: "No done visit has reached its check yet.", strip: "Recent visits: reviewed in time or not" };
  return { label: "Coverage at each visit's mark", counted: "Covered at the mark", excluded: "Booked late", exceptions: "Not covered now, inside the window", empty: "No visit has reached its mark yet.", strip: "Recent visits at their mark" };
}

/** Each check at its mark, newest last: filled when met, hollow when missed. Numbers are listed beside it too. */
function CoverageStrip({ evidence, kind }: { evidence: { id: string; role: string; words: string; eventAt: number; active: boolean; met: boolean | null }[]; kind: string }) {
  const checks = evidence.filter((row) => row.role === "counted" && row.active).sort((a, b) => a.eventAt - b.eventAt).slice(-60);
  const named = standingWords(kind);
  if (!checks.length) return <p className="mt-3 text-xs text-muted-foreground">{named.empty}</p>;
  return (
    <ul className="mt-3 flex flex-wrap gap-1" aria-label={named.strip}>
      {checks.map((row) => {
        const covered = row.met === true;
        return (
          <li key={row.id} title={row.words} className={covered ? "size-3 rounded-sm bg-brand-500" : "size-3 rounded-sm border-2 border-warning"}>
            <span className="sr-only">{row.words}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Change the target, date or availability rule: preview what changes first, then confirm with a reason. */
type Scope =
  | { kind: "recruiter.ready_cleaners"; zips: string[]; minWeekdays: number }
  | { kind: "dispatch.coverage"; leadHours: number; windowDays: number }
  | { kind: "sales.net_recurring"; mode: "add" | "reach"; allowDiscounts: boolean; area?: string; zips?: string[]; team?: boolean; adCeilingCents?: number }
  | { kind: "retention.recovered_bookings"; inactiveDays: number; discountCeiling: number }
  | { kind: "care.first_response"; minutes: number; windowDays: number }
  | { kind: "quality.review_coverage"; hours: number; windowDays: number }
  | { kind: "marketing.campaign_bookings" }
  | { kind: "prospector.walkthroughs" }
  | { kind: "research.assessment"; topic: string; location: string; questions: string[]; sections: string[] };

function ChangePanel({ open, onOpen, objectiveId, revision, current }: { open: boolean; onOpen: (open: boolean) => void; objectiveId: Id<"objectives">; revision: number; current: { target: number; scope: Scope | null }; timezone: string }) {
  const coverage = current.scope?.kind === "dispatch.coverage";
  const care = current.scope?.kind === "care.first_response";
  const reviews = current.scope?.kind === "quality.review_coverage";
  const standard = coverage || care || reviews;
  const hiring = current.scope?.kind === "recruiter.ready_cleaners";
  const sales = current.scope?.kind === "sales.net_recurring";
  const winBack = current.scope?.kind === "retention.recovered_bookings";
  const money = sales || winBack;
  const was = {
    minWeekdays: current.scope?.kind === "recruiter.ready_cleaners" ? current.scope.minWeekdays : 0,
    leadHours: current.scope?.kind === "dispatch.coverage" ? current.scope.leadHours : 48,
    allowDiscounts: current.scope?.kind === "sales.net_recurring" ? current.scope.allowDiscounts : false,
    discountCeiling: current.scope?.kind === "retention.recovered_bookings" ? current.scope.discountCeiling : 0,
    adCeiling: current.scope?.kind === "sales.net_recurring" && current.scope.adCeilingCents !== undefined ? String(current.scope.adCeilingCents / 100) : "",
    minutes: current.scope?.kind === "care.first_response" ? current.scope.minutes : 30,
    hours: current.scope?.kind === "quality.review_coverage" ? current.scope.hours : 24,
  };
  const { companyId } = useCompany();
  const revise = useMutation(api.objectives.revise);
  // Money is entered in dollars and kept in whole cents.
  const [target, setTarget] = useState(String(money ? current.target / 100 : current.target));
  const [allowDiscounts, setAllowDiscounts] = useState(was.allowDiscounts);
  const [discountCeiling, setDiscountCeiling] = useState(String(was.discountCeiling));
  const [adCeiling, setAdCeiling] = useState(was.adCeiling);
  // Only a team plan has a Marketing part whose ad planning the Owner bounds.
  const teamPlan = current.scope?.kind === "sales.net_recurring" && Boolean(current.scope.team);
  const [date, setDate] = useState("");
  const [minWeekdays, setMinWeekdays] = useState(String(was.minWeekdays));
  const [leadHours, setLeadHours] = useState(String(was.leadHours));
  const [minutes, setMinutes] = useState(String(was.minutes));
  const [hours, setHours] = useState(String(was.hours));
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<{ changes: string[]; effects: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  const change = {
    ...((money ? Math.round(Number(target) * 100) : Number(target)) !== current.target ? { target: money ? Math.round(Number(target) * 100) : Number(target) } : {}),
    ...(date ? { deadline: { kind: "date" as const, date } } : {}),
    ...(hiring && Number(minWeekdays) !== was.minWeekdays ? { minWeekdays: Number(minWeekdays) } : {}),
    ...(sales && allowDiscounts !== was.allowDiscounts ? { allowDiscounts } : {}),
    ...(winBack && Number(discountCeiling) !== was.discountCeiling ? { discountCeiling: Number(discountCeiling) } : {}),
    ...(teamPlan && adCeiling.trim() !== "" && adCeiling !== was.adCeiling ? { adCeilingCents: Math.round(Number(adCeiling) * 100) } : {}),
    ...(coverage && Number(leadHours) !== was.leadHours ? { leadHours: Number(leadHours) } : {}),
    ...(care && Number(minutes) !== was.minutes ? { minutes: Number(minutes) } : {}),
    ...(reviews && Number(hours) !== was.hours ? { hours: Number(hours) } : {}),
  };
  const go = async (confirm: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const result = await revise({ companyId, objectiveId, revision, change, reason: reason || "Changed on the objective page", confirm });
      if (confirm && result.confirmed) {
        setPreview(null);
        onOpen(false);
      } else setPreview({ changes: result.changes, effects: result.effects });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };
  const field = "h-9 rounded-lg border border-input bg-background px-2 text-sm";
  return (
    <form
      className="mt-3 grid gap-3 rounded-xl border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void go(false);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1 text-sm">
          {standard ? "Standard (%)" : money ? "Amount ($)" : "Target"}
          <input className={field} type="number" min={standard ? 50 : 1} max={standard ? 100 : money ? 1000000 : 200} step={standard ? 0.5 : 1} value={target} onChange={(event) => setTarget(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">
          {standard ? "End date (optional)" : "New date (optional)"}
          <input className={field} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        {sales ? (
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" checked={allowDiscounts} onChange={(event) => setAllowDiscounts(event.target.checked)} />
            Allow discounts inside your rules
          </label>
        ) : winBack ? (
          <label className="grid gap-1 text-sm">
            Discount ceiling (%)
            <input className={field} type="number" min={0} max={50} step={1} value={discountCeiling} onChange={(event) => setDiscountCeiling(event.target.value)} />
          </label>
        ) : care ? (
          <label className="grid gap-1 text-sm">
            Business minutes to a first reply
            <input className={field} type="number" min={5} max={480} value={minutes} onChange={(event) => setMinutes(event.target.value)} />
          </label>
        ) : reviews ? (
          <label className="grid gap-1 text-sm">
            Hours after a visit is done
            <input className={field} type="number" min={1} max={168} value={hours} onChange={(event) => setHours(event.target.value)} />
          </label>
        ) : coverage ? (
          <label className="grid gap-1 text-sm">
            Hours ahead
            <input className={field} type="number" min={1} max={168} value={leadHours} onChange={(event) => setLeadHours(event.target.value)} />
          </label>
        ) : hiring ? (
          <label className="grid gap-1 text-sm">
            Weekdays available
            <select className={field} value={minWeekdays} onChange={(event) => setMinWeekdays(event.target.value)}>
              <option value="0">Any availability</option>
              <option value="1">Any weekday</option>
              <option value="3">At least 3 weekdays</option>
              <option value="5">Monday to Friday</option>
            </select>
          </label>
        ) : null}
        {teamPlan ? (
          <label className="grid gap-1 text-sm">
            Ad planning ceiling ($)
            <input className={field} type="number" min={0} max={100000} step={50} value={adCeiling} placeholder="None set" onChange={(event) => setAdCeiling(event.target.value)} />
            <span className="text-xs text-muted-foreground">What Marketing may plan within. Turning ads on and spending still need their own authorization.</span>
          </label>
        ) : null}
      </div>
      <label className="grid gap-1 text-sm">
        Why
        <input className={field} value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} placeholder="For example: we only need two now" />
      </label>
      {preview ? (
        <div className="rounded-lg bg-muted/50 p-3 text-sm">
          <ul className="grid gap-0.5">
            {preview.changes.map((line) => (
              <li key={line} className="font-medium">
                {line}
              </li>
            ))}
          </ul>
          <ul className="mt-2 grid gap-0.5 text-muted-foreground">
            {preview.effects.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          Preview change
        </Button>
        <Button type="button" size="sm" variant="primary" disabled={busy || !preview || preview.changes.length === 0} onClick={() => void go(true)}>
          Confirm change
        </Button>
      </div>
    </form>
  );
}

/**
 * A change Selestial suggests when an objective is behind (lib/objectives/reassess.ts). Nothing changes until the
 * person previews it here and confirms; the change goes through the same path as any other, with its permissions.
 */
function Suggestion({ objectiveId, revision, suggestion, canChange }: { objectiveId: Id<"objectives">; revision: number; suggestion: { words: string; change: { deadline?: { kind: "date"; date: string }; allowDiscounts?: boolean } | null }; canChange: boolean }) {
  const { companyId } = useCompany();
  const revise = useMutation(api.objectives.revise);
  const [preview, setPreview] = useState<{ changes: string[]; effects: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const change = suggestion.change;
  const go = async (confirm: boolean) => {
    if (!change) return;
    setBusy(true);
    setError(null);
    try {
      const result = await revise({ companyId, objectiveId, revision, change, reason: "Suggested by Selestial when it fell behind", confirm });
      if (confirm && result.confirmed) setDone(true);
      else setPreview({ changes: result.changes, effects: result.effects });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };
  if (done) return <p className="mt-3 text-sm text-success-foreground">Changed. The next round follows the new plan.</p>;
  return (
    <div className="mt-3 grid gap-2 rounded-xl border border-border p-3">
      <p className="text-sm">
        <span className="font-medium text-strong">Suggested: </span>
        {suggestion.words}
      </p>
      {preview ? (
        <ul className="grid gap-0.5 text-sm">
          {[...preview.changes, ...preview.effects].map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      <FormError message={error} />
      {change && canChange ? (
        <div className="flex flex-wrap gap-2">
          {preview ? (
            <Button size="sm" variant="primary" loading={busy} disabled={busy || preview.changes.length === 0} onClick={() => void go(true)}>
              Confirm change
            </Button>
          ) : (
            <Button size="sm" loading={busy} disabled={busy} onClick={() => void go(false)}>
              Review this change
            </Button>
          )}
        </div>
      ) : null}
      {change && !canChange ? <p className="text-xs text-muted-foreground">Only the Owner changes a revenue objective.</p> : null}
    </div>
  );
}

// ── Step order (lib/objectives/graph.ts on the server decides it; this only shows it) ──

type OrderState = "ready" | "waiting" | "completed" | "blocked" | "skipped";

/** Static labels: only a running run animates anywhere, and these are states, not activity. */
const ORDER_WORDS: Record<OrderState, string> = { ready: "Working", waiting: "Waiting", completed: "Done", blocked: "Blocked", skipped: "Skipped" };
const ORDER_TONE: Record<OrderState, string> = {
  ready: "bg-brand-950 text-brand-300",
  waiting: "bg-muted text-foreground",
  completed: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200",
  blocked: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  skipped: "bg-muted text-muted-foreground",
};

type OrderedStep = { step: string; agent: string; dependsOn?: string[] };

/** Each step after the steps it waits on, otherwise in plan order. */
function stepsInOrder<T extends OrderedStep>(steps: readonly T[]): T[] {
  const placed = new Set<string>();
  const out: T[] = [];
  let moved = true;
  while (out.length < steps.length && moved) {
    moved = false;
    for (const step of steps) {
      if (placed.has(step.step) || !(step.dependsOn ?? []).every((key) => placed.has(key))) continue;
      placed.add(step.step);
      out.push(step);
      moved = true;
    }
  }
  return out.length === steps.length ? out : [...steps];
}

function stepName(steps: readonly OrderedStep[], key: string): string {
  const step = steps.find((candidate) => candidate.step === key);
  return step ? `${AGENT_NAME[step.agent as AgentId]}'s step` : "an earlier step";
}
