"use client";

/**
 * How one applicant fits a role's approved screening, wherever it is shown: where they stand in a word, what is preferred
 * as points or a possible range, and each rule with the applicant's own answer. Requirements are always said before points.
 * A role with no approved screening shows none of this and never a zero.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { AlertTriangle, Check, CircleDashed, Clock, Hand, TriangleAlert, X } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { matchWords, percentWords, SOURCE_NAMES, STANDING_WORDS } from "../../../../../convex/lib/recruiter/match/evaluate";
import type { RouteState } from "../../../../../convex/lib/recruiter/match/schema";
import type { Standing } from "../../../../../convex/lib/recruiter/match/shapes";
import type { ApplicationDetail } from "./shared";

const TONE: Record<Standing, "success" | "warning" | "error" | "info" | "outline"> = { ready: "success", needs_information: "warning", mismatch: "error", conflict: "warning", person: "info", not_scored: "outline" };

/** Where they stand, in words. Never a stage and never a decision. */
export const StandingBadge = ({ standing }: { standing: Standing }) => (
  <Badge variant={TONE[standing]} size="sm">
    {STANDING_WORDS[standing]}
  </Badge>
);

/** Points as a bar: what is certain, then what missing answers could still add. The words beside it say the same. */
export function MatchBar({ low, high, className }: { low: number; high: number; className?: string }) {
  return (
    <span aria-hidden className={cn("relative block h-1.5 w-full overflow-hidden rounded-full bg-border", className)}>
      {high > low ? <span className="absolute inset-y-0 left-0 rounded-full bg-[repeating-linear-gradient(135deg,#2fae8d66_0_4px,#2fae8d22_4px_8px)]" style={{ width: `${high}%` }} /> : null}
      <span className="absolute inset-y-0 left-0 rounded-full bg-[#2fae8d]" style={{ width: `${low}%` }} />
    </span>
  );
}

export const ROUTE_WORDS: Record<RouteState, string> = {
  checking: "Being checked",
  needs_information: "Needs information",
  exception: "Needs your call",
  capacity: "In line for an opening",
  offer_sending: "Offer going out",
  awaiting_acceptance: "Awaiting acceptance",
  onboarding: "Onboarding",
  needs_verification: "Needs verification",
  waiting_owner: "Waiting for the Owner",
  activated: "Active",
  manual: "Handled by a person",
  ended: "Ended",
};

const STATE: Record<string, { word: string; icon: typeof Check; tone: string }> = {
  met: { word: "Met", icon: Check, tone: "text-success-foreground" },
  unmet: { word: "Not met", icon: X, tone: "text-destructive-foreground" },
  unknown: { word: "Not answered", icon: CircleDashed, tone: "text-warning-foreground" },
  conflicting: { word: "Two answers", icon: AlertTriangle, tone: "text-warning-foreground" },
  not_applicable: { word: "Doesn't apply", icon: CircleDashed, tone: "text-muted-foreground" },
  review: { word: "For a person", icon: Hand, tone: "text-fg-secondary" },
};

type Match = NonNullable<ApplicationDetail["match"]>;
type Result = Match["current"]["results"][number];

/** The whole result with its reasons, what can be done about it, and what came before. */
export function MatchCard({ applicationId, match, open, now, timezone }: { applicationId: Id<"applications">; match: Match; open: boolean; now: number; timezone: string }) {
  const { companyId, role } = useCompany();
  const manager = role !== "office";
  const { current } = match;
  const rescreen = useMutation(api.screeningRules.rescreen);
  const ask = useMutation(api.screeningRules.ask);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState<string | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const needed = current.results.filter((row) => row.use !== "preferred");
  const preferred = current.results.filter((row) => row.use === "preferred");
  const scored = current.low !== null && current.high !== null;
  const missing = current.results.some((row) => row.state === "unknown");
  return (
    <section aria-label="Role match" className="grid gap-4 rounded-2xl border border-border bg-background p-4 text-sm" data-testid="match-card">
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {open ? <StandingBadge standing={current.standing} /> : <Badge variant="outline" size="sm">As it was when this closed</Badge>}
          {open && current.stale ? <Badge variant="warning" size="sm">Out of date</Badge> : null}
          {match.evidence.some((row) => row.kind === "override") ? <Badge variant="info" size="sm">Set aside by a person</Badge> : null}
        </div>
        {open ? <p className="text-strong">{current.nextStep}</p> : null}
        {scored ? (
          <div className="grid gap-1">
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <span>
                <span className="text-lg font-semibold tabular-nums text-strong" data-testid="match-words">{matchWords(current)}</span> <span className="text-xs text-muted-foreground">role match</span>
              </span>
              <span className="text-xs text-muted-foreground">{percentWords(current.coverage ?? 0)}% of the points can be judged from their answers</span>
            </p>
            <MatchBar low={current.low!} high={current.high!} />
          </div>
        ) : null}
      </div>
      {needed.length ? <Group title="Requirements" rows={needed} applicationId={applicationId} open={open && manager} /> : null}
      {preferred.length ? <Group title="Preferred" rows={preferred} applicationId={applicationId} open={open && manager} points /> : null}
      {manager && open ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {missing ? <Button size="xs" variant="outline" loading={busy} onClick={() => void run(async () => { const sent = await ask({ companyId, applicationId }); setNote(null); setAsked(sent.detail); })}>Ask for what&apos;s missing</Button> : null}
          <Button size="xs" variant="ghost" loading={busy} onClick={() => void run(async () => { const done = await rescreen({ companyId, applicationId }); setNote(done.screened ? (done.repeated ? "Checked again. Nothing has changed." : "Checked again with the latest answers.") : "It couldn't be checked again."); })}>Check again</Button>
          <Override applicationId={applicationId} />
          {/* That a question went out is news only until its answer is here. */}
          {note ?? (missing ? asked : null) ? <span role="status" className="text-xs text-muted-foreground">{note ?? asked}</span> : null}
        </div>
      ) : null}
      <FormError message={error} />
      {match.history.length > 1 ? (
        <details className="text-xs">
          <summary className="cursor-pointer font-semibold text-muted-foreground">Earlier results · {match.history.length - 1}</summary>
          <ol className="mt-2 grid gap-1 text-muted-foreground">
            {match.history.slice(1).map((row) => (
              <li key={row.at}>
                {whenLabel(row.at, now, timezone)}: {STANDING_WORDS[row.standing]}, {matchWords(row)}, version {row.rubricVersion}
                {row.reason ? `. ${row.reason}` : ""}
                {row.by ? ` (${row.by})` : ""}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <p className="text-xs text-muted-foreground">Points order a list for you to read. They don&apos;t decide who is interviewed, hired or turned down.</p>
    </section>
  );
}

function Group({ title, rows, applicationId, open, points }: { title: string; rows: Result[]; applicationId: Id<"applications">; open: boolean; points?: boolean }) {
  return (
    <div className="grid gap-1.5">
      <h4 className="text-xs font-semibold text-muted-foreground">{title}</h4>
      <ul className="grid gap-1.5">
        {rows.map((row) => <Line key={row.key} row={row} applicationId={applicationId} open={open} points={points} />)}
      </ul>
    </div>
  );
}

function Line({ row, applicationId, open, points }: { row: Result; applicationId: Id<"applications">; open: boolean; points?: boolean }) {
  const look = STATE[row.state];
  return (
    <li className="grid gap-1 rounded-xl border border-border bg-card px-3 py-2" data-testid={`result-${row.key}`}>
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 font-medium text-strong">{row.label}</span>
        <span className={cn("flex shrink-0 items-center gap-1 text-xs font-medium", look.tone)}>
          <look.icon aria-hidden className="size-3.5" /> {look.word}
          {points ? <span className="tabular-nums text-muted-foreground">· {row.state === "not_applicable" ? "not counted" : `${row.earned} of ${row.weight}`}</span> : null}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {row.answer ? <>They said: <span className="text-strong">{row.answer}</span>{row.source && row.source !== "form" ? ` (${SOURCE_NAMES[row.source]})` : ""}. </> : null}
        {row.why}
      </p>
      {open && row.state === "conflicting" ? <Settle applicationId={applicationId} field={row.field} /> : null}
      {open && row.state === "review" ? <CheckRow applicationId={applicationId} rule={row.key} /> : null}
    </li>
  );
}

function Settle({ applicationId, field }: { applicationId: Id<"applications">; field: string }) {
  const { companyId } = useCompany();
  const settle = useMutation(api.screeningRules.settle);
  const { busy, error, run } = useRun();
  const [stands, setStands] = useState<"submitted" | "recorded" | "">("");
  const [reason, setReason] = useState("");
  return (
    <form className="mt-1 flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (stands && reason.trim()) void run(() => settle({ companyId, applicationId, key: field, stands, reason })); }}>
      <Select density="compact" aria-label="Which answer stands" value={stands} onValueChange={(next) => setStands((next ?? "") as "submitted")} options={[{ value: "submitted", label: "What they applied with" }, { value: "recorded", label: "What was recorded since" }]} emptyLabel="Which one stands?" placeholder="Which one stands?" />
      <TextInput aria-label="Why" placeholder="Why" value={reason} onChange={(event) => setReason(event.target.value)} className="h-8 min-w-0 flex-1" />
      <Button type="submit" size="xs" variant="outline" disabled={!stands || !reason.trim()} loading={busy}>Save</Button>
      <FormError message={error} />
    </form>
  );
}

function CheckRow({ applicationId, rule }: { applicationId: Id<"applications">; rule: string }) {
  const { companyId } = useCompany();
  const record = useMutation(api.screeningRules.record);
  const { busy, error, run } = useRun();
  const say = (outcome: "met" | "unmet") => void run(() => record({ companyId, applicationId, key: rule, outcome, source: "office" }));
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2">
      <Button size="xs" variant="outline" loading={busy} onClick={() => say("met")}>I checked: it&apos;s met</Button>
      <Button size="xs" variant="ghost" loading={busy} onClick={() => say("unmet")}>It isn&apos;t met</Button>
      <FormError message={error} />
    </div>
  );
}

function Override({ applicationId }: { applicationId: Id<"applications"> }) {
  const { companyId } = useCompany();
  const override = useMutation(api.screeningRules.override);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open) return <Button size="xs" variant="ghost" onClick={() => setOpen(true)}>Set this aside</Button>;
  return (
    <form className="flex w-full flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (reason.trim()) void run(async () => { await override({ companyId, applicationId, reason }); setOpen(false); }); }}>
      <TextInput autoFocus aria-label="Why you're setting the result aside" placeholder="Why you're looking past the result" value={reason} onChange={(event) => setReason(event.target.value)} className="h-8 min-w-0 flex-1" />
      <Button type="submit" size="xs" variant="outline" disabled={!reason.trim()} loading={busy}>Save</Button>
      <Button type="button" size="xs" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      <FormError message={error} />
    </form>
  );
}

// ── The hiring path, for one person ──────────────────────────────────────────────────────────────

const CLEARABLE: Record<string, string> = { contradiction: "I checked their answers: carry on", duplicate: "They're a different person: carry on", other_role: "They can have both roles: carry on" };

/** Where one person is on the role's automatic path, what holds them and who acts, with the controls for this person only. */
export function RouteCard({ applicationId, route, now, timezone, inside }: { /** In a box that already says what is happening: only what holds it, when it is looked at next, and the controls. */ inside?: boolean; applicationId: Id<"applications">; route: NonNullable<ApplicationDetail["route"]>; now: number; timezone: string }) {
  const { companyId, role } = useCompany();
  const pause = useMutation(api.hiringPath.pauseApplicant);
  const resume = useMutation(api.hiringPath.resumeApplicant);
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  const live = !["activated", "manual", "ended"].includes(route.state);
  const clear = route.state === "exception" && route.code && CLEARABLE[route.code] && (route.code !== "other_role" || role === "owner") ? (route.code as "contradiction" | "duplicate" | "other_role") : null;
  return (
    <section aria-label="Hiring path" className={cn("grid gap-2 text-sm", !inside && "rounded-2xl border border-border bg-background p-4")} data-testid="route-card" data-state={route.state}>
      <div className={inside ? "hidden" : "flex flex-wrap items-center gap-2"}>
        <h3 className="font-semibold text-strong">Automatic hiring path</h3>
        <Badge size="sm" variant={route.state === "activated" ? "success" : route.state === "exception" || route.state === "waiting_owner" || route.state === "needs_verification" ? "warning" : "info"}>{ROUTE_WORDS[route.state]}</Badge>
      </div>
      {inside ? null : <p className="text-strong">{route.what}</p>}
      {route.blocker ? <p className="flex items-start gap-1.5 text-muted-foreground"><TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />{route.blocker}</p> : null}
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Clock aria-hidden className="size-3.5" />Checked {whenLabel(route.checkedAt, now, timezone)}{live ? `. Looked at again by ${whenLabel(route.nextCheckAt, now, timezone)}, or as soon as something changes` : ""}.</p>
      {live && role !== "office" ? (
        <div className="flex flex-wrap items-center gap-2">
          {clear ? (
            <>
              <TextInput aria-label="What you checked" placeholder="What you checked" value={reason} onChange={(event) => setReason(event.target.value)} className="h-8 min-w-0 flex-1" />
              <Button size="xs" variant="outline" disabled={!reason.trim()} loading={busy} onClick={() => void run(() => resume({ companyId, applicationId, cleared: clear, reason }))}>{CLEARABLE[clear]}</Button>
            </>
          ) : null}
          {route.paused || route.code === "delivery" ? (
            <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => resume({ companyId, applicationId }))}>{route.paused ? "Resume for this person" : "Try again"}</Button>
          ) : (
            <Button size="xs" variant="ghost" loading={busy} onClick={() => void run(() => pause({ companyId, applicationId }))}>Pause for this person</Button>
          )}
        </div>
      ) : null}
      <FormError message={error} />
    </section>
  );
}
