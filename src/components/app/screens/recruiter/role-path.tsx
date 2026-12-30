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

import { Answer, FOCUS, TRACE, WHITE } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Check, ChevronRight, ClipboardList, HandshakeIcon, PauseCircleIcon, UserCheckIcon, Users } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields";
import { Select, Switch, SwitchRow } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { filterHref } from "../../../../../convex/lib/recruiter/match/link";
import type { Path, RouteState } from "../../../../../convex/lib/recruiter/match/schema";
import { ROUTE_WORDS } from "./match";
import { Blank, Box, Mark, YesMeans } from "./pieces";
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

/** Each way in as a person says it. The approved wording (PATH_WORDS) is what the record keeps and what is shown under it. */
export const WAYS: Record<Path, { title: string; detail: string; /** Who does each step: applying, meeting, offering, letting them start. */ steps: readonly ("them" | "you" | "recruiter" | "none")[] }> = {
  interview_review: { title: "Interview first", detail: "You meet everyone, then offer.", steps: ["them", "you", "you", "you"] },
  skip_interview_review: { title: "Skip the interview", detail: "Recruiter offers. You give the last yes.", steps: ["them", "none", "recruiter", "you"] },
  skip_interview_auto: { title: "All by itself", detail: "From application to first job.", steps: ["them", "none", "recruiter", "recruiter"] },
};
const STEP_ICONS = [ClipboardList, Users, HandshakeIcon, UserCheckIcon];
const STEP_WORDS = ["They apply", "The interview", "The offer", "The last yes before work"];

export function RolePath({ needId, title, back }: { needId: Id<"hiringNeeds">; title: string; back: { href: string; label: string } }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const view = useQuery(api.hiringPath.forRole, { companyId, needId });
  const [changing, setChanging] = useState(false);
  const head = (heading: string) => <Answer over={title} title={heading} back={back} />;
  if (!view) return <>{head("How it hires.")}<Skeleton className="h-96 rounded-3xl" /></>;
  const { policy } = view;
  return (
    <>
      {head(policy && !changing ? "How it hires." : "How should people get in?")}
      {!view.companyOn ? <Box><AutoHiringSwitch available={view.available} on={false} screeningOn={view.screeningOn} /></Box> : null}
      {policy && !changing ? <Standing needId={needId} view={view} policy={policy} now={now} timezone={timezone} onChange={() => setChanging(true)} /> : <Choose needId={needId} view={view} timezone={timezone} onDone={() => setChanging(false)} onCancel={policy ? () => setChanging(false) : undefined} />}
      {view.history.length ? (
        <details className="px-1 text-sm">
          <summary className="min-h-10 cursor-pointer py-2 font-semibold text-strong">Approvals of this path · {view.history.length}</summary>
          <ul className="grid gap-1.5 text-muted-foreground">
            {view.history.map((row) => (
              <li key={row.version}>
                <span className="font-medium text-strong">Version {row.version}, {row.path}</span>: approved by {row.approvedBy} on {dayOf(row.approvedAt, timezone)}
                {row.endedAt ? `, ended ${dayOf(row.endedAt, timezone)}${row.endedBy ? ` by ${row.endedBy}` : ""}` : row.status === "paused" ? ", paused" : `, until ${dayOf(row.until, timezone)}`}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

function Steps({ path }: { path: Path }) {
  return (
    <span className="flex items-center" role="img" aria-label={WAYS[path].steps.map((who, index) => `${STEP_WORDS[index]}: ${who === "you" ? "you" : who === "recruiter" ? "Recruiter" : who === "none" ? "skipped" : "them"}`).join(", ")}>
      {WAYS[path].steps.map((who, index) => {
        const Icon = STEP_ICONS[index];
        return (
          <span key={index} aria-hidden className="flex items-center">
            {index ? <span className="h-0.5 w-3 bg-brand-500/20 @3xl/main:w-4" /> : null}
            <span className={cn("grid size-8 place-items-center rounded-full", who === "you" ? "bg-brand-500 text-white" : who === "none" ? "border-[1.5px] border-dashed border-brand-500/30 text-brand-500/40" : "border-[1.5px] border-brand-500/30 bg-white text-brand-300 dark:bg-transparent")}>
              <Icon className="size-4" />
            </span>
          </span>
        );
      })}
    </span>
  );
}

function Ways({ value, onChange, disabled, words }: { value: Path; onChange: (path: Path) => void; disabled: boolean; words: View["paths"] }) {
  return (
    <div className="grid gap-3">
      <div role="radiogroup" aria-label="Hiring path" className="grid gap-3 @3xl/main:grid-cols-3">
        {PATHS.map((path) => {
          const on = value === path;
          return (
            <button key={path} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => onChange(path)} data-testid={`way-${path}`} className={cn("grid min-w-0 grid-cols-[1fr_auto] items-start gap-x-3 gap-y-3.5 rounded-3xl p-5 text-left disabled:opacity-70", WHITE, FOCUS, on && TRACE)}>
              <Steps path={path} />
              <span aria-hidden className={cn("grid size-6.5 place-items-center rounded-full", on ? "bg-brand-500 text-white" : "border-2 border-brand-500/20")}>{on ? <Check className="size-4" /> : null}</span>
              <span className="col-span-2">
                <span className="block text-lg leading-tight font-semibold tracking-[-0.035em] text-strong">{WAYS[path].title}</span>
                <span className="mt-1 block text-sm leading-snug text-muted-foreground">{WAYS[path].detail}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="flex flex-wrap items-center gap-x-5 gap-y-1 px-1 text-sm text-muted-foreground">
        <span className="flex items-center gap-2"><span aria-hidden className="size-3 rounded-full bg-brand-500" /> You</span>
        <span className="flex items-center gap-2"><span aria-hidden className="size-3 rounded-full border-2 border-brand-500/40" /> Recruiter, or them</span>
        <span className="min-w-0 basis-full @3xl/main:basis-auto">{words[value].words}</span>
      </p>
    </div>
  );
}

/** One thing Recruiter may do by itself, off until a person turns it on. */
function Permission({ title, detail, on, onChange, disabled, testId }: { title: string; detail: React.ReactNode; on: boolean; onChange?: (on: boolean) => void; disabled?: boolean; testId: string }) {
  // A row with nothing to turn on is words, not a label for a control that isn't there.
  const Row = onChange ? "label" : "div";
  return (
    <Row className={cn("flex min-h-19 items-center gap-4 rounded-3xl px-5 py-4", WHITE, onChange && !disabled ? "cursor-pointer" : "")}>
      <span className="min-w-0 flex-1">
        <span className="block text-base leading-tight font-semibold tracking-[-0.02em] text-strong">{title}</span>
        <span className="mt-1 block text-sm leading-snug text-muted-foreground">{detail}</span>
      </span>
      {onChange ? <span data-testid={testId}><Switch checked={on} disabled={disabled} label={title} onChange={onChange} /></span> : null}
    </Row>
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
  const stopped = Boolean(policy.problem) && !paused;
  const states = SHOWN.filter((state) => policy.counts[state] > 0);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_21rem]" data-testid="path-standing">
      <div className="grid gap-4">
        <Box trace={stopped} over={paused ? "Paused" : stopped ? "Stopped" : "On"}>
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-3">
            <h2 className="min-w-0 flex-1 basis-48 text-2xl leading-tight font-semibold tracking-[-0.04em] text-strong">{WAYS[view.path].title}</h2>
            <Steps path={view.path} />
          </div>
          {stopped ? <p role="alert" className="mt-3 text-[0.95rem] leading-relaxed font-medium text-strong">{policy.problem!.words} Nothing more is offered until {policy.problem!.kind === "stale" ? "you review this path and approve it again" : "that's settled"}.</p> : null}
          {paused ? <p className="mt-3 text-sm text-muted-foreground">Paused by {policy.pausedBy}{policy.pauseReason ? `: ${policy.pauseReason}` : ""}. Offers already sent can still be accepted.</p> : null}
          <ul className="mt-5 grid gap-3">
            {policy.words.map((line) => <li key={line} className="flex items-start gap-3 text-[0.95rem] leading-snug text-strong"><Mark state="met" />{line}</li>)}
          </ul>
        </Box>
        <Box over="Where people are">
          {states.length ? (
            <ul className="mt-2 divide-y divide-strong/8">
              {states.map((state) => (
                <li key={state}>
                  <Link href={filterHref({ needId, ...(state === "activated" ? { open: false } : { open: true }), routes: [state] })} className={cn("flex min-h-13 items-center gap-3 rounded-lg text-[0.95rem] font-semibold tracking-[-0.015em] text-strong", FOCUS)}>
                    <span className="min-w-0 flex-1">{ROUTE_WORDS[state]}</span>
                    <span className="text-lg text-brand-300 tabular-nums">{policy.counts[state]}{policy.more ? "+" : ""}</span>
                    <ChevronRight aria-hidden className="size-4 text-brand-300" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-sm text-muted-foreground">Nobody yet. It starts with the next person who applies.</p>}
        </Box>
      </div>
      <div className="grid gap-4">
        <Box over="Brought in or offered">
          <p className="mt-2 flex items-baseline gap-2.5"><span className="text-[3.25rem] leading-none font-semibold tracking-[-0.055em] text-brand-300 tabular-nums">{policy.used}</span><span className="text-base text-muted-foreground">of {policy.seats}</span></p>
          <dl className="mt-5 grid gap-2.5 border-t border-strong/8 pt-4 text-sm">
            {([["Openings left", `${view.openings.left} of ${view.openings.openings}`], ["Until", dayOf(policy.until, timezone)], ["Approved by", `${policy.approvedBy}, ${dayOf(policy.approvedAt, timezone)}`], ["Last run", policy.lastRunAt ? whenLabel(policy.lastRunAt, now, timezone) : "Not yet"], ["Next check", policy.nextCheckAt ? whenLabel(policy.nextCheckAt, now, timezone) : "When someone applies"]] as const).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4"><dt className="text-muted-foreground">{label}</dt><dd className="text-right font-medium text-strong">{value}</dd></div>
            ))}
          </dl>
        </Box>
        <div className="grid gap-2.5">
          {paused ? (
            view.canApprove ? <Button size="lg" variant="primary" loading={busy} onClick={() => void run(() => resume({ companyId, needId }))}>Turn it back on</Button> : null
          ) : view.canPause ? (
            <Button size="lg" variant="outline" loading={busy} data-testid="pause-path" onClick={() => void run(() => pause({ companyId, needId }))}><PauseCircleIcon aria-hidden /> Pause</Button>
          ) : null}
          {view.canApprove ? <Button size="lg" variant={stopped ? "primary" : "outline"} onClick={onChange}>Change or approve again</Button> : null}
          {view.canApprove ? (
            leaving ? (
              <div className="grid gap-2 text-sm">
                <p className="text-muted-foreground">Offers already sent can still be accepted. Everyone else comes to you.</p>
                <Button size="lg" variant="outline" loading={busy} onClick={() => void run(async () => { await back({ companyId, needId }); setLeaving(false); })}>Go back to interviews</Button>
                <Button size="lg" variant="ghost" onClick={() => setLeaving(false)}>Keep it</Button>
              </div>
            ) : <Button size="lg" variant="ghost" className="text-brand-300" onClick={() => setLeaving(true)}>Go back to interviews…</Button>
          ) : null}
          <FormError message={error} />
        </div>
      </div>
    </div>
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
  const agreement = useQuery(api.hiringAgreement.forRole, { companyId, needId });
  const signed = agreement?.standing && !agreement.standing.problem ? agreement.standing : null;
  return (
    <div className="grid gap-5">
      <Ways value={path} disabled={!view.canApprove} words={view.paths} onChange={touch((next: Path) => setPath(next))} />
      {!skips ? (
        view.policy ? (
          <div className="flex flex-wrap gap-2.5">
            <Button size="lg" variant="primary" loading={busy} disabled={!view.canApprove} onClick={() => void run(async () => { await back({ companyId, needId }); onDone(); })}>Go back to interviews</Button>
            {onCancel ? <Button size="lg" variant="ghost" onClick={onCancel}>Keep it as it is</Button> : null}
          </div>
        ) : (
          <p className="px-1 text-sm text-muted-foreground">This is how every role starts. Nothing here needs approving.</p>
        )
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @4xl/main:grid-cols-2">
          <div className="grid gap-3">
            <Permission testId="permit-offers" title="Send the offer for me" on={offers} disabled={!view.canApprove || !shown?.binding || shown.blockers.length > 0} onChange={setOffers} detail={shown?.binding ? <>{shown.allows[0]}. Nobody reviews each one first.</> : "To everyone who meets every requirement"} />
            {agreement && (agreement.standing || (agreement.available && agreement.asked)) ? (
              <Link href={`/app/agents/recruiter/hiring-setup?role=${needId}&section=agreement#roles`} className={cn("flex min-h-19 items-center gap-4 rounded-3xl px-5 py-4", WHITE, FOCUS)}>
                <span className="min-w-0 flex-1">
                  <span className="block text-base leading-tight font-semibold tracking-[-0.02em] text-strong">Sign the agreement for me</span>
                  <span className="mt-1 block text-sm leading-snug text-muted-foreground">{signed ? `On: signed ahead by ${signed.signer}` : "Off: sign it once, ahead, to turn this on"}</span>
                </span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" />
              </Link>
            ) : null}
            {shown?.binding && !shown.binding.mayActivate ? (
              <Permission testId="permit-activate" title="The last yes stays yours" on={false} detail={`${shown.allows[1]}.`} />
            ) : (
              <Permission testId="permit-activate" title="Make them active for me" on={activate} disabled={!view.canApprove || !shown?.binding || shown.blockers.length > 0} onChange={setActivate} detail={shown?.binding ? <>{shown.allows[1]}. Recruiter never waives a check or sets aside a rehire restriction.</> : "Once every check needed for work is done"} />
            )}
          </div>
          <div className="grid gap-4">
            <div className={cn("rounded-3xl px-5 py-4", WHITE)}>
              <p className="text-[1.05rem] leading-[2.1] tracking-[-0.015em] text-muted-foreground">
                Bring in up to{" "}
                <Blank label="Most people it may bring in" value={`${seats || "0"} ${Number(seats) === 1 ? "person" : "people"}`} disabled={!view.canApprove}>
                  <Field label="People" hint={`The role has ${view.openings.openings} opening${view.openings.openings === 1 ? "" : "s"}. Offers you make yourself use the same openings.`}><NumberField value={seats} onChange={touch(setSeats)} min={1} max={view.openings.openings} /></Field>
                </Blank>{" "}
                in the next{" "}
                <Blank label="Days it lasts" value={`${days || "0"} days`} disabled={!view.canApprove}>
                  <Field label="Days" hint="Then it stops until you approve it again."><NumberField value={days} onChange={touch(setDays)} min={1} max={365} /></Field>
                </Blank>
                . They start{" "}
                <Blank label="When they start" value={startConditions.trim() ? lower(startConditions) : "when?"} disabled={!view.canApprove} wide>
                  <Field label="In the offer, exactly as written"><TextArea rows={3} value={startConditions} onChange={(event) => touch(setStart)(event.target.value)} /></Field>
                </Blank>
                , and you expect{" "}
                <Blank label="What you expect" value={expectations.trim() ? lower(expectations) : "say what"} disabled={!view.canApprove} wide>
                  <Field label="In the offer, exactly as written"><TextArea rows={3} value={expectations} onChange={(event) => touch(setExpectations)(event.target.value)} placeholder="Saturday and Sunday turnovers, 10am to 3pm." /></Field>
                </Blank>
                .
              </p>
            </div>
            {!shown ? <Skeleton className="h-40 rounded-3xl" /> : (
              <>
                {shown.blockers.length ? (
                  <div role="alert" className="grid gap-1.5 rounded-3xl border border-brand-500/25 bg-brand-500/[.06] px-5 py-4 text-sm">
                    <p className="font-semibold text-strong">Before you can approve this</p>
                    <ul className="grid gap-1 text-strong">{shown.blockers.map((row) => <li key={row.code} data-testid={`blocker-${row.code}`}>{row.words}</li>)}</ul>
                  </div>
                ) : null}
                {view.canApprove ? (
                  <div className="grid gap-3" data-testid="approve-path">
                    <HoldButton label="Hold to approve" holdingLabel="Keep holding" busy={busy} disabled={!ready} className="w-full" onConfirm={() => void run(async () => { await approve({ companyId, needId, ...asked, hash: shown.hash!, sendOffers: offers, activate }); onDone(); })} />
                    <YesMeans>
                      {shown.binding ? `the next ${shown.binding.seats === 1 ? "person" : `${shown.binding.seats} people`} who meet${shown.binding.seats === 1 ? "s" : ""} everything get${shown.binding.seats === 1 ? "s" : ""} your offer without asking you first${shown.binding.mayActivate ? ", and start once every check is done" : ". You say when they start"}. Pause it any time.` : "Recruiter offers this role by itself."}
                      {!ready && shown.binding && !shown.blockers.length ? <span className="mt-1 block font-medium text-strong">Turn on what it may do for you first. Nothing is on until you say so.</span> : null}
                    </YesMeans>
                  </div>
                ) : <p className="text-sm font-medium text-strong">Only the Owner approves a path.</p>}
              </>
            )}
            {onCancel ? <Button size="lg" variant="ghost" onClick={onCancel}>Keep it as it is</Button> : null}
            <FormError message={error} />
          </div>
          {shown?.binding ? (
            <Box over="What you’re approving, in full" className="@4xl/main:col-span-2">
              <dl className="mt-2 grid gap-x-6 text-[0.95rem] leading-snug @3xl/main:grid-cols-2">
                {([["Role", shown.binding.terms.role], ["Terms", `${shown.binding.terms.engagement === "contractor" ? "Independent contractor" : "Employee"}, ${shown.binding.terms.pay === null ? "pay shown to the Owner" : shown.binding.terms.pay.kind === "share" ? `${shown.binding.terms.pay.shareBps / 100}% of each job` : `$${(shown.binding.terms.pay.hourlyCents / 100).toFixed(2)} an hour`}`], ["Starts", shown.binding.terms.startConditions || "Not said"], ["Expects", shown.binding.terms.expectations || "Not said"], ["Who gets it", `Everyone who meets all of this (screening version ${shown.binding.rubricVersion}): ${shown.requires.join("; ")}`], ["Up to", `${shown.binding.seats} ${shown.binding.seats === 1 ? "person" : "people"}, until ${dayOf(shown.until, timezone)}`], ["From when", shown.from]] as const).map(([label, value]) => (
                  <div key={label} className="grid gap-0.5 border-b border-strong/8 py-2.5"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="font-medium text-strong">{value}</dd></div>
                ))}
              </dl>
              <div className="mt-4 grid gap-2.5 text-sm leading-relaxed text-muted-foreground">
                {shown.continues ? <p className="text-strong">{shown.continues} {shown.continues === 1 ? "person is" : "people are"} on this path now and carr{shown.continues === 1 ? "ies" : "y"} on under these terms.</p> : null}
                {shown.office.length ? (
                  <div>
                    <p className="font-medium text-strong">What your office still does for each person</p>
                    <ul className="mt-1 grid gap-1">{shown.office.map((row) => <li key={row.key}><span className="font-medium text-strong">{row.label}:</span> {row.words}</li>)}</ul>
                  </div>
                ) : <p>New cleaners finish every step needed before work by themselves. Your office has nothing to do for each person.</p>}
                {shown.notes.map((line) => <p key={line} className="text-strong">{line}</p>)}
                <p className="text-xs">
                  Rules on hiring without a person&apos;s review differ by state and city, and some need notices or an audit. Have your counsel look at this before you turn it on. Anyone who doesn&apos;t clearly meet every requirement comes to you: nobody is turned down automatically on this path.
                </p>
              </div>
            </Box>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Words written as a sentence of their own, inside one. */
const lower = (text: string) => { const clean = text.trim().replace(/[.]$/, ""); return /^[A-Z][a-z]/.test(clean) && !/^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)/.test(clean) ? clean.charAt(0).toLowerCase() + clean.slice(1) : clean; };
