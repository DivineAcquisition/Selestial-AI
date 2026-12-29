"use client";

/**
 * A role's hiring path: interview first, or the Owner's approved offer to everyone who meets every requirement, with or
 * without a last look before a new cleaner can work. What is approved, by whom and until when, what stops it, and who is
 * where. The two permissions are asked for one at a time and never ticked for anyone.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Check, TriangleAlert } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields";
import { Checkbox, Select, SelectionCards, SwitchRow } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { filterHref } from "../../../../../convex/lib/recruiter/match/link";
import type { Path, RouteState } from "../../../../../convex/lib/recruiter/match/schema";
import { ROUTE_WORDS } from "./match";
import { RoleAgreement } from "./role-agreement";
import { ScreeningSwitch } from "./role-screening";

type View = FunctionReturnType<typeof api.hiringPath.forRole>;
const PATHS = ["interview_review", "skip_interview_review", "skip_interview_auto"] as const;
const dayOf = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" }).format(at);

/** The company's own switch. Off stops every role at once. */
export function AutoHiringSwitch({ available, on, screeningOn }: { available: boolean; on: boolean; screeningOn: boolean }) {
  const { companyId, role } = useCompany();
  const set = useMutation(api.hiringPath.setCompany);
  const { busy, error, run } = useRun();
  return (
    <div>
      <SwitchRow
        title="Automatic hiring"
        description="Lets a role skip the interview: Recruiter sends the offer you approved to people who meet every requirement you approved. Each role still needs its own approval."
        checked={on}
        disabled={role !== "owner" || busy || (!on && (!available || !screeningOn))}
        onChange={(next) => void run(() => set({ companyId, on: next }))}
        effect="immediate"
        requirement={!available ? "Not available on Selestial yet." : !screeningOn ? "Turn on screening by rules first." : role !== "owner" ? "Only the Owner changes this." : undefined}
        consequence={on ? "Turning it off stops every new offer and activation at once. Offers already sent can still be accepted." : "Off. You interview, offer and approve everyone."}
      />
      <FormError message={error} />
    </div>
  );
}

/** Both company switches, and where a new role starts, in Recruiter's settings. Each role is shown as the role itself shows it. */
export function HiringModeSettings() {
  const { companyId, role } = useCompany();
  const view = useQuery(api.hiringPath.company, { companyId });
  const setDefault = useMutation(api.hiringPath.setNewRolePath);
  const { busy, error, run } = useRun();
  if (!view) return <Skeleton className="h-48 rounded-2xl" />;
  if (!view.screening.available && !view.screening.on) return null;
  return (
    <Panel title="Screening and automatic hiring">
      <div className="grid gap-5 text-sm">
        <ScreeningSwitch available={view.screening.available} on={view.screening.on} />
        <AutoHiringSwitch available={view.hiring.available} on={view.hiring.on} screeningOn={view.screening.on} />
        <Field label="New roles start on" hint="A starting choice only. A role that skips the interview still needs your approval on the role.">
          <Select value={view.newRolePath} disabled={role !== "owner" || busy} onValueChange={(next) => next && void run(() => setDefault({ companyId, path: next as Path }))} options={PATHS.map((key) => ({ value: key, label: view.paths[key].name }))} />
        </Field>
        {view.roles.length ? (
          <ul className="grid gap-1.5" aria-label="Roles">
            {view.roles.map((row) => (
              <li key={row.needId} className="flex flex-wrap items-center gap-2">
                <Link className="font-medium text-strong underline-offset-4 hover:underline" href={`/app/agents/recruiter/hiring-setup?role=${row.needId}&section=path#roles`}>{row.title}</Link>
                <span className="text-muted-foreground">{row.pathName}{row.paused ? ", paused" : ""} · {row.screening ? "screening by your rules" : "no screening rules"}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

export function RolePath({ needId }: { needId: Id<"hiringNeeds"> }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const view = useQuery(api.hiringPath.forRole, { companyId, needId });
  const [changing, setChanging] = useState(false);
  if (!view) return <Skeleton className="h-96 rounded-2xl" />;
  const { policy } = view;
  return (
    <div className="grid gap-4">
      <RoleAgreement needId={needId} timezone={timezone} />
      {!view.companyOn ? <Panel><AutoHiringSwitch available={view.available} on={false} screeningOn={view.screeningOn} /></Panel> : null}
      {policy ? <Standing needId={needId} view={view} policy={policy} now={now} timezone={timezone} onChange={() => setChanging(true)} /> : null}
      {!policy || changing ? <Choose needId={needId} view={view} timezone={timezone} onDone={() => setChanging(false)} onCancel={policy ? () => setChanging(false) : undefined} /> : null}
      {view.history.length ? (
        <Panel title="Approvals of this path">
          <ul className="grid gap-1.5 text-sm text-muted-foreground">
            {view.history.map((row) => (
              <li key={row.version}>
                <span className="text-strong">Version {row.version}, {row.path}</span>: approved by {row.approvedBy} on {dayOf(row.approvedAt, timezone)}
                {row.endedAt ? `, ended ${dayOf(row.endedAt, timezone)}${row.endedBy ? ` by ${row.endedBy}` : ""}` : row.status === "paused" ? ", paused" : `, until ${dayOf(row.until, timezone)}`}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}

const SHOWN: RouteState[] = ["awaiting_acceptance", "onboarding", "needs_verification", "waiting_owner", "capacity", "needs_information", "exception", "offer_sending", "activated"];

function Standing({ needId, view, policy, now, timezone, onChange }: { needId: Id<"hiringNeeds">; view: View; policy: NonNullable<View["policy"]>; now: number; timezone: string; onChange: () => void }) {
  const { companyId } = useCompany();
  const pause = useMutation(api.hiringPath.pause);
  const resume = useMutation(api.hiringPath.resume);
  const back = useMutation(api.hiringPath.interviewsAgain);
  const { busy, error, run } = useRun();
  const [leaving, setLeaving] = useState(false);
  const paused = policy.status === "paused";
  return (
    <Panel title={view.pathName} action={<Badge size="sm" variant={paused || policy.problem ? "warning" : "success"}>{paused ? "Paused" : policy.problem ? "Stopped" : "On"}</Badge>}>
      <div className="grid gap-4 text-sm" data-testid="path-standing">
        {policy.problem && !paused ? (
          <p role="alert" className="flex items-start gap-2 rounded-xl border border-warning/50 bg-warning/5 p-3 text-strong">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
            <span>{policy.problem.words} Nothing more is offered until {policy.problem.kind === "stale" ? "you review this path and approve it again" : "that's settled"}.</span>
          </p>
        ) : null}
        {paused ? <p className="text-muted-foreground">Paused by {policy.pausedBy}{policy.pauseReason ? `: ${policy.pauseReason}` : ""}. Offers already sent can still be accepted.</p> : null}
        <ul className="grid gap-1">
          {policy.words.map((line) => <li key={line} className="flex gap-2"><Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success-foreground" />{line}</li>)}
        </ul>
        <dl className="grid grid-cols-2 gap-2 @xl/main:grid-cols-4">
          {([["Approved by", `${policy.approvedBy}, ${dayOf(policy.approvedAt, timezone)}`], ["Until", dayOf(policy.until, timezone)], ["Openings left", `${view.openings.left} of ${view.openings.openings}`], ["Brought in or offered", `${policy.used} of ${policy.seats}`], ["Last run", policy.lastRunAt ? whenLabel(policy.lastRunAt, now, timezone) : "Not yet"], ["Next check", policy.nextCheckAt ? whenLabel(policy.nextCheckAt, now, timezone) : "When someone applies"]] as const).map(([label, value]) => (
            <div key={label} className="rounded-xl bg-muted/50 px-3 py-2"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-medium text-strong">{value}</dd></div>
          ))}
        </dl>
        <div>
          <p className="mb-1.5 font-medium text-strong">Where people are</p>
          <ul className="flex flex-wrap gap-2">
            {SHOWN.filter((state) => policy.counts[state] > 0).map((state) => (
              <li key={state}><Button size="xs" variant="outline" render={<Link href={filterHref({ needId, ...(state === "activated" ? { open: false } : { open: true }), routes: [state] })} />}>{ROUTE_WORDS[state]} <span className="tabular-nums">{policy.counts[state]}</span></Button></li>
            ))}
            {SHOWN.every((state) => !policy.counts[state]) ? <li className="text-muted-foreground">Nobody yet. It starts with the next person who applies.</li> : null}
          </ul>
          {policy.more ? <p className="mt-1 text-xs text-muted-foreground">There are more than shown in some of these.</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {paused ? (
            view.canApprove ? <Button size="sm" variant="primary" loading={busy} onClick={() => void run(() => resume({ companyId, needId }))}>Turn it back on</Button> : null
          ) : view.canPause ? (
            <Button size="sm" variant="outline" loading={busy} data-testid="pause-path" onClick={() => void run(() => pause({ companyId, needId }))}>Pause</Button>
          ) : null}
          {view.canApprove ? <Button size="sm" variant="ghost" onClick={onChange}>Change or approve again</Button> : null}
          {view.canApprove ? (
            leaving ? (
              <>
                <span className="text-muted-foreground">Offers already sent can still be accepted. Everyone else comes to you.</span>
                <Button size="sm" variant="outline" loading={busy} onClick={() => void run(async () => { await back({ companyId, needId }); setLeaving(false); })}>Go back to interviews</Button>
                <Button size="sm" variant="ghost" onClick={() => setLeaving(false)}>Keep it</Button>
              </>
            ) : <Button size="sm" variant="ghost" onClick={() => setLeaving(true)}>Go back to interviews…</Button>
          ) : null}
        </div>
        <FormError message={error} />
      </div>
    </Panel>
  );
}

function Choose({ needId, view, timezone, onDone, onCancel }: { needId: Id<"hiringNeeds">; view: View; timezone: string; onDone: () => void; onCancel?: () => void }) {
  const { companyId } = useCompany();
  const approve = useMutation(api.hiringPath.approve);
  const back = useMutation(api.hiringPath.interviewsAgain);
  const { busy, error, run } = useRun();
  const [path, setPath] = useState<Path>(view.policy ? view.path : (view.suggested ?? "interview_review"));
  const [startConditions, setStart] = useState(view.policy?.terms.startConditions ?? "After onboarding is complete.");
  const [expectations, setExpectations] = useState(view.policy?.terms.expectations ?? "");
  const [seats, setSeats] = useState(String(view.policy?.seats ?? view.openings.openings));
  const [days, setDays] = useState(String(view.days));
  const [offers, setOffers] = useState(false);
  const [activate, setActivate] = useState(false);
  const skips = path !== "interview_review";
  const asked = { path, startConditions, expectations, seats: Number(seats) || 0, days: Number(days) || 0 };
  const shown = useQuery(api.hiringPath.preview, skips && view.canPause ? { companyId, needId, ...asked } : "skip");
  // Anything that changes what is being approved takes the ticks away again.
  const touch = <T,>(set: (value: T) => void) => (value: T) => (set(value), setOffers(false), setActivate(false));
  const ready = shown?.binding && shown.hash && shown.blockers.length === 0 && offers && (activate || !shown.binding.mayActivate);
  return (
    <Panel title={onCancel ? "Change this path" : "How people get hired for this role"}>
      <div className="grid gap-5 text-sm">
        <SelectionCards type="single" columns={1} aria-label="Hiring path" value={path} disabled={!view.canApprove} onValueChange={touch((next: Path) => setPath(next))} options={PATHS.map((key) => ({ value: key, label: view.paths[key].name, description: view.paths[key].words }))} />
        {!skips ? (
          view.policy ? (
            <div><Button size="sm" variant="primary" loading={busy} disabled={!view.canApprove} onClick={() => void run(async () => { await back({ companyId, needId }); onDone(); })}>Go back to interviews</Button></div>
          ) : (
            <p className="text-muted-foreground">This is how every role starts. Nothing here needs approving.</p>
          )
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="When they start" hint="In the offer, exactly as written."><TextArea rows={2} value={startConditions} onChange={(event) => touch(setStart)(event.target.value)} /></Field>
              <Field label="What you expect" hint="In the offer, exactly as written."><TextArea rows={2} value={expectations} onChange={(event) => touch(setExpectations)(event.target.value)} placeholder="Saturday and Sunday turnovers, 10am to 3pm." /></Field>
              <Field label="Most people it may bring in" hint={`The role has ${view.openings.openings} opening${view.openings.openings === 1 ? "" : "s"}. Offers you make yourself use the same openings.`}><NumberField value={seats} onChange={touch(setSeats)} min={1} max={view.openings.openings} /></Field>
              <Field label="Days it lasts" hint="Then it stops until you approve it again."><NumberField value={days} onChange={touch(setDays)} min={1} max={365} /></Field>
            </div>
            {!shown ? <Skeleton className="h-32 rounded-xl" /> : (
              <>
                {shown.blockers.length ? (
                  <div role="alert" className="grid gap-1.5 rounded-xl border border-warning/50 bg-warning/5 p-3">
                    <p className="font-medium text-strong">Before you can approve this</p>
                    <ul className="grid gap-1">{shown.blockers.map((row) => <li key={row.code} data-testid={`blocker-${row.code}`}>{row.words}</li>)}</ul>
                  </div>
                ) : null}
                {shown.binding ? (
                  <div className="grid gap-3 rounded-xl border border-border bg-background p-3">
                    <p className="font-medium text-strong">What you&apos;re approving</p>
                    <dl className="grid gap-1 sm:grid-cols-[9rem_1fr]">
                      {([["Role", shown.binding.terms.role], ["Terms", `${shown.binding.terms.engagement === "contractor" ? "Independent contractor" : "Employee"}, ${shown.binding.terms.pay === null ? "pay shown to the Owner" : shown.binding.terms.pay.kind === "share" ? `${shown.binding.terms.pay.shareBps / 100}% of each job` : `$${(shown.binding.terms.pay.hourlyCents / 100).toFixed(2)} an hour`}`], ["Starts", shown.binding.terms.startConditions || "Not said"], ["Expects", shown.binding.terms.expectations || "Not said"], ["Who gets it", `Everyone who meets all of this (screening version ${shown.binding.rubricVersion}): ${shown.requires.join("; ")}`], ["Up to", `${shown.binding.seats} ${shown.binding.seats === 1 ? "person" : "people"}, until ${dayOf(shown.until, timezone)}`], ["From when", shown.from]] as const).map(([label, value]) => (
                        <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd className="text-strong">{value}</dd></div>
                      ))}
                    </dl>
                    {shown.continues ? <p>{shown.continues} {shown.continues === 1 ? "person is" : "people are"} on this path now and carr{shown.continues === 1 ? "ies" : "y"} on under these terms.</p> : null}
                    {shown.office.length ? (
                      <div>
                        <p className="font-medium text-strong">What your office still does for each person</p>
                        <ul className="mt-1 grid gap-1 text-muted-foreground">{shown.office.map((row) => <li key={row.key}><span className="text-strong">{row.label}:</span> {row.words}</li>)}</ul>
                      </div>
                    ) : <p className="text-muted-foreground">New cleaners finish every step needed before work by themselves. Your office has nothing to do for each person.</p>}
                    {shown.notes.map((line) => <p key={line} className="text-warning-foreground">{line}</p>)}
                  </div>
                ) : null}
                {shown.binding && view.canApprove ? (
                  <fieldset className="grid gap-2" disabled={shown.blockers.length > 0}>
                    <legend className="mb-1 font-medium text-strong">Say yes to each</legend>
                    <label className="flex items-start gap-2.5"><Checkbox checked={offers} onCheckedChange={(next) => setOffers(next)} className="mt-0.5" data-testid="permit-offers" /><span>{shown.allows[0]}. <span className="text-muted-foreground">Nobody reviews each one first.</span></span></label>
                    {shown.binding.mayActivate ? <label className="flex items-start gap-2.5"><Checkbox checked={activate} onCheckedChange={(next) => setActivate(next)} className="mt-0.5" data-testid="permit-activate" /><span>{shown.allows[1]}. <span className="text-muted-foreground">Recruiter never waives a check or sets aside a rehire restriction.</span></span></label> : <p className="text-muted-foreground">{shown.allows[1]}.</p>}
                  </fieldset>
                ) : null}
              </>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {view.canApprove ? (
                <Button size="sm" variant="primary" disabled={!ready} loading={busy} data-testid="approve-path" onClick={() => void run(async () => { await approve({ companyId, needId, ...asked, hash: shown!.hash!, sendOffers: offers, activate }); onDone(); })}>Approve this path</Button>
              ) : <p className="text-muted-foreground">Only the Owner approves a path.</p>}
              {onCancel ? <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button> : null}
            </div>
            <p className="text-xs text-muted-foreground">
              Rules on hiring without a person&apos;s review differ by state and city, and some need notices or an audit. Have your counsel look at this before you turn it on. Anyone who doesn&apos;t clearly meet every requirement comes to you: nobody is turned down automatically on this path.
            </p>
          </>
        )}
        <FormError message={error} />
      </div>
    </Panel>
  );
}
