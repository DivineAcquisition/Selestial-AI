"use client";

/**
 * Running an approved Google Search campaign through Selestial (docs/marketing/02-execution.md), on the campaign's
 * Launch page: create it paused, the Owner's ad-spend authorization, turning it on, its budget, pausing, the numbers
 * and the change log. The limit, the pause and the log serve Meta campaigns too (marketing/meta-launch.tsx). Plus Stop
 * Advertising for the Overview.
 *
 * Every button calls a function that checks the step again on the server. Hiding a button here protects nothing: the
 * server decides who may do what. A campaign shows as running only once Google Ads confirmed it.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useMemo, useState } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { onVioletQuiet, VioletPanel } from "@/components/app/one-answer";
import { Parts } from "@/components/app/sales/look";
import { AlertTriangle, CheckCircle2, Minus, PauseCircleIcon, Play, Plus, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { longDay } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Execution = NonNullable<FunctionReturnType<typeof api.marketingExecution.campaign>>;
type StepRow = Execution["steps"][number];
type Operation = "activate" | "resume" | "adjust_budget";

const NA = "Not available";
const money = (cents: number | null | undefined) => (cents === null || cents === undefined ? NA : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`);
const pct = (rate: number | null | undefined) => (rate === null || rate === undefined ? NA : `${(rate * 100).toFixed(2)}%`);
const count = (n: number | null | undefined) => (n === null || n === undefined ? NA : String(n));
/** The channels Selestial can run a campaign on, so there may be something to pause, a limit and a log. */
const RUNS = new Set(["google_search", "meta_lead_form", "meta_to_booking"]);
const runs = (channel: string | null) => channel !== null && RUNS.has(channel);
/** The platform's name, from what was made there. */
const placeOf = (data: Pick<Execution, "execution"> | null | undefined) => (data?.execution?.platform === "meta" ? "Meta" : "Google Ads");
const STATE_WORDS: Record<string, string> = { creating: "Being created in Google Ads", paused: "Paused in Google Ads", active: "Running in Google Ads", failed: "Couldn't be created" };
const PAUSED_WORDS: Record<string, string> = { marketing: "Marketing paused it", person: "Someone on your team paused it", stop_advertising: "Stop Advertising paused it", emergency: "Paused automatically: a limit was reached or the authorization ended" };
const STEP_WORDS: Record<string, string> = { publish_post: "Publish a post", create_paused: "Create, paused", activate: "Turn on", resume: "Turn back on", pause: "Pause", adjust_budget: "Change the daily budget" };
const STEP_STATE: Record<string, string> = { awaiting_approval: "Waiting for approval", scheduled: "Scheduled", queued: "Starting", running: "Under way", done: "Done", failed: "Didn't happen", cancelled: "Cancelled", uncertain: "Checking with the platform" };
const OPERATION_WORDS: Record<Operation, string> = { activate: "Turn it on", resume: "Turn it back on after Marketing paused it", adjust_budget: "Change the daily budget within the range" };

const manages = (role: string) => role === "owner" || role === "manager";

/** Create it paused, allow spending, turn it on: three presses, each the Owner's, and only the one that is next is loud. */
export function RunInGoogleAds({ campaignId, approved, onLimit }: { campaignId: Id<"marketingCampaigns">; approved: boolean; onLimit: () => void }) {
  const { companyId, role, timezone } = useCompany();
  const data = useStableQuery(api.marketingExecution.campaign, { companyId, campaignId });
  const step = useMutation(api.marketingExecution.campaignStep);
  const pause = useMutation(api.marketingExecution.pauseCampaign);
  const { busy, error, run } = useRun();
  const [budget, setBudget] = useState("");
  const owner = role === "owner";
  if (data === undefined) return <Skeleton className="h-40 rounded-[1.75rem]" />;
  if (data === null) return null;
  const e = data.execution;
  const auth = data.authorization;
  const live = e?.state === "active";
  const title = live ? "It's running." : e?.state === "paused" ? (auth ? "Ready to turn on." : "Set what it may spend.") : e?.state === "creating" ? "Google is making it." : e?.state === "failed" ? "Google couldn't make it." : "Let Selestial run it.";
  const steps = [
    { label: "Make it, paused", done: Boolean(e && e.state !== "failed") },
    { label: "Set the limit", done: Boolean(auth) },
    { label: "Turn it on", done: live },
  ];
  return (
    <section aria-labelledby="run-google" className="grid gap-5 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-6">
      <div>
        <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <IntegrationMark id="google-ads" size="sm" /> Google Ads, through Selestial
        </p>
        <h2 id="run-google" className="mt-1 font-heading text-[1.9rem] leading-tight font-semibold tracking-[-0.045em] text-balance text-strong @2xl/main:text-[2.5rem]">
          {title}
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {e ? `${STATE_WORDS[e.state]}, ${money(e.dailyCents)} a day. ` : ""}
          {e?.pausedBy && e.state === "paused" ? `${PAUSED_WORDS[e.pausedBy]}. ` : ""}
          Approving the campaign authorized no spending. Or set it up by hand from the package below.
        </p>
      </div>
      <Parts label="To get it running" parts={steps.map((row) => row.label)} done={steps.map((row) => row.done)} current={steps.findIndex((row) => !row.done)} />
      <div className="flex flex-wrap gap-2.5">
        {!e && owner ? (
          <Button size="lg" variant="primary" disabled={!approved} loading={busy} className="max-sm:flex-1" onClick={() => void run(() => step({ companyId, campaignId, kind: "create_paused" }))}>
            Create it in Google Ads, paused
          </Button>
        ) : null}
        {e?.state === "paused" && owner && auth ? (
          <Button size="lg" variant="primary" loading={busy} className="max-sm:flex-1" onClick={() => void run(() => step({ companyId, campaignId, kind: e.everRan ? "resume" : "activate" }))}>
            <Play className="size-4" aria-hidden /> Turn it on
          </Button>
        ) : null}
        {live && manages(role) ? (
          <Button size="lg" variant="outline" loading={busy} className="max-sm:flex-1" onClick={() => void run(() => pause({ companyId, campaignId }))}>
            <PauseCircleIcon className="size-4" aria-hidden /> Pause it
          </Button>
        ) : null}
        <Button size="lg" variant={e?.state === "paused" && owner && !auth ? "primary" : "outline"} className="max-sm:flex-1" onClick={onLimit}>
          <ShieldCheck className="size-4" aria-hidden /> {auth ? "Spending limit" : owner ? "Set the spending limit" : "See the spending limit"}
        </Button>
      </div>
      {!owner && !live ? <p className="text-sm text-muted-foreground">Only the Owner creates it, allows spending and turns it on.</p> : null}
      {e && owner && auth ? (
        <form
          className="flex flex-wrap items-end gap-2.5 border-t border-line-subtle pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            const cents = Math.round(Number(budget) * 100);
            void run(async () => {
              await step({ companyId, campaignId, kind: "adjust_budget", dailyCents: cents });
              setBudget("");
            });
          }}
        >
          <Field label="New daily budget ($)" hint="Within the range you authorized.">
            <TextInput inputMode="decimal" value={budget} onChange={(event) => setBudget(event.target.value)} className="w-36" />
          </Field>
          <Button type="submit" variant="outline" disabled={!(Number(budget) > 0)} loading={busy} className="max-sm:h-11">
            Change budget
          </Button>
        </form>
      ) : null}
      <FormError message={error} />
      <Findings data={data} />
      <details className="border-t border-line-subtle pt-3">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-strong">The numbers and every change</summary>
        <div className="mt-2 grid gap-5">
          <Numbers data={data} />
          <Steps steps={data.steps} timezone={timezone} />
        </div>
      </details>
    </section>
  );
}

/** Pause, on the results page, for an ad Selestial runs. Nothing where there is nothing to pause. */
export function PauseAd({ campaignId, channel }: { campaignId: Id<"marketingCampaigns">; channel: string | null }) {
  const { companyId, role } = useCompany();
  const data = useQuery(api.marketingExecution.campaign, runs(channel) ? { companyId, campaignId } : "skip");
  const pause = useMutation(api.marketingExecution.pauseCampaign);
  const { busy, error, run } = useRun();
  if (data?.execution?.state !== "active" || !manages(role)) return null;
  return (
    <div className="mt-5">
      <button type="button" disabled={busy} onClick={() => void run(() => pause({ companyId, campaignId }))} className={onVioletQuiet}>
        <PauseCircleIcon className="size-4" aria-hidden /> Pause it
      </button>
      {error ? (
        <p role="alert" className="mt-2 text-sm font-medium">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const dialAt = (share: number) => {
  const angle = Math.PI * (1 - share);
  return { x: 160 + 130 * Math.cos(angle), y: 170 - 130 * Math.sin(angle) };
};
/** The most a day may cost, as a dial. The number is a field: type it, or press less and more. */
function Dial({ value, onChange, disabled }: { value: string; onChange: (next: string) => void; disabled: boolean }) {
  const amount = Math.max(0, Number(value) || 0);
  // The dial reads to $100 a day; past that it is full, and the number still says how much.
  const share = Math.min(1, Math.max(0.02, amount / 100));
  const end = dialAt(share);
  const step = (by: number) => onChange(String(Math.max(1, Math.round(amount) + by)));
  const press = "grid size-14 place-items-center rounded-[1.25rem] bg-white/16 ring-1 ring-white/35 ring-inset hover:bg-white/26 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-50";
  return (
    <VioletPanel className="flex flex-col items-center justify-center p-6 text-center @3xl/main:p-9">
      <p className="text-base font-medium text-white/90">Never more than</p>
      <div className="relative mt-3 w-full max-w-[20rem]">
        <svg viewBox="0 0 320 190" aria-hidden className="block w-full">
          <path d="M30 170a130 130 0 0 1 260 0" fill="none" stroke="rgb(255 255 255 / .22)" strokeWidth="28" strokeLinecap="round" />
          <path d={`M30 170A130 130 0 0 1 ${end.x.toFixed(1)} ${end.y.toFixed(1)}`} fill="none" stroke="#ffd666" strokeWidth="28" strokeLinecap="round" />
          <circle cx={end.x} cy={end.y} r="20" fill="#fff" />
        </svg>
        <div className="absolute inset-x-0 bottom-0">
          <label className="inline-flex items-baseline justify-center font-heading text-[3.6rem] leading-none font-semibold tracking-[-0.06em] @2xl/main:text-[4.4rem]">
            <span aria-hidden>$</span>
            <input aria-label="Daily budget, up to ($)" inputMode="decimal" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value.replace(/[^\d.]/g, "").slice(0, 6))} style={{ width: `${Math.max(1, value.length) * 0.62}em` }} className="min-w-[1ch] rounded-lg bg-transparent text-center text-inherit outline-none focus-visible:ring-2 focus-visible:ring-white" />
          </label>
          <p className="text-base text-white/90">a day</p>
        </div>
      </div>
      <div className="mt-5 flex gap-3">
        <button type="button" aria-label="Less a day" disabled={disabled || amount <= 1} onClick={() => step(-5)} className={press}>
          <Minus className="size-6" aria-hidden />
        </button>
        <button type="button" aria-label="More a day" disabled={disabled} onClick={() => step(5)} className={press}>
          <Plus className="size-6" aria-hidden />
        </button>
      </div>
    </VioletPanel>
  );
}

const dayStart = (value: string) => (value ? new Date(`${value}T00:00:00`).getTime() : Date.now());
const dayEnd = (value: string) => (value ? new Date(`${value}T23:59:59`).getTime() : 0);
const cents = (value: string) => Math.round(Number(value || "0") * 100);

const inDollars = (value: number) => String(value / 100);
const dayOf = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/**
 * What one ad may spend (docs/marketing/02-execution.md, "The ad-spend authorization"). The Owner sets the terms, reads them back
 * exactly as they will be recorded, and holds to allow them; the server refuses terms that changed since. Everyone else reads.
 */
export function SpendingLimit({ campaignId, name, onDone }: { campaignId: Id<"marketingCampaigns">; name: string; onDone: () => void }) {
  const { companyId, role, timezone } = useCompany();
  const data = useStableQuery(api.marketingExecution.campaign, { companyId, campaignId });
  if (data === undefined) return <Skeleton className="h-96 rounded-[1.75rem]" />;
  if (data === null) return null;
  return <LimitForm key={data.authorization?._id ?? "none"} campaignId={campaignId} name={name} data={data} owner={role === "owner"} timezone={timezone} onDone={onDone} />;
}

function LimitForm({ campaignId, name, data, owner, timezone, onDone }: { campaignId: Id<"marketingCampaigns">; name: string; data: Execution; owner: boolean; timezone: string; onDone: () => void }) {
  const { companyId } = useCompany();
  const authorize = useMutation(api.marketingSpend.authorize);
  const revoke = useMutation(api.marketingSpend.revoke);
  const { busy, error, run } = useRun();
  const auth = data.authorization;
  const now = auth?.terms;
  const [daily, setDaily] = useState(now ? inDollars(now.dailyCents) : "25");
  const [minDaily, setMinDaily] = useState(now ? inDollars(now.minDailyCents) : "10");
  const [monthly, setMonthly] = useState(now ? inDollars(now.monthlyCents) : "600");
  const [total, setTotal] = useState(now ? inDollars(now.totalCents) : "1000");
  const [startDay, setStartDay] = useState("");
  const [endDay, setEndDay] = useState(now ? dayOf(now.endsAt) : "");
  const [stopAt, setStopAt] = useState(now?.stopAtCostPerLeadCents ? inDollars(now.stopAtCostPerLeadCents) : "");
  const [stopAfter, setStopAfter] = useState(now?.stopAfterSpendCents ? inDollars(now.stopAfterSpendCents) : "");
  const [operations, setOperations] = useState<Operation[]>(now ? [...now.operations] : ["activate", "resume", "adjust_budget"]);
  const [startedAt] = useState(() => Date.now());
  const terms = useMemo(
    () => ({
      dailyCents: cents(daily),
      minDailyCents: cents(minDaily),
      monthlyCents: cents(monthly),
      totalCents: cents(total),
      startsAt: startDay ? dayStart(startDay) : startedAt,
      endsAt: dayEnd(endDay),
      operations,
      ...(stopAt.trim() ? { stopAtCostPerLeadCents: cents(stopAt) } : {}),
      ...(stopAfter.trim() ? { stopAfterSpendCents: cents(stopAfter) } : {}),
    }),
    [daily, minDaily, monthly, total, startDay, endDay, operations, startedAt, stopAt, stopAfter],
  );
  const preview = useQuery(api.marketingSpend.preview, owner && endDay ? { companyId, terms } : "skip");
  const ended = data.history.filter((h) => h.state !== "active").slice(0, 3);
  return (
    <div className="grid gap-5">
      <fieldset disabled={!owner || busy} className="grid min-w-0 items-stretch gap-6 @4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] @4xl/main:gap-9">
        <Dial value={daily} onChange={setDaily} disabled={!owner || busy} />
        <div className="grid min-w-0 content-start gap-4">
          <div>
            <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <IntegrationMark id={placeOf(data) === "Meta" ? "meta" : "google-ads"} size="sm" /> {name}, on {placeOf(data) === "Meta" ? "Meta" : "Google"}
            </p>
            <h2 className="mt-1 font-heading text-[2.1rem] leading-[1.04] font-semibold tracking-[-0.045em] text-balance text-strong @2xl/main:text-[3rem]">{owner ? "You set the limit." : "The Owner sets the limit."}</h2>
          </div>
          <div className="grid gap-4 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) @md/main:grid-cols-2 sm:p-5">
            <Field label="Most in a calendar month ($)">
              <TextInput inputMode="decimal" value={monthly} onChange={(event) => setMonthly(event.target.value)} />
            </Field>
            <Field label="Most in total ($)">
              <TextInput inputMode="decimal" value={total} onChange={(event) => setTotal(event.target.value)} />
            </Field>
            <Field label="Stops on" required hint="At most 92 days from the start.">
              <TextInput type="date" value={endDay} onChange={(event) => setEndDay(event.target.value)} />
            </Field>
            <Field label="Starts on" hint="Leave blank for now.">
              <TextInput type="date" value={startDay} onChange={(event) => setStartDay(event.target.value)} />
            </Field>
            <Field label="Pause it if one lead costs over ($)" hint="Optional.">
              <TextInput inputMode="decimal" value={stopAt} onChange={(event) => setStopAt(event.target.value)} />
            </Field>
            <Field label="Judge that after spending ($)" hint="At least $10.">
              <TextInput inputMode="decimal" value={stopAfter} onChange={(event) => setStopAfter(event.target.value)} />
            </Field>
          </div>
          <details className="rounded-[1.35rem] border border-border bg-card px-4 py-1.5" open={owner ? undefined : true}>
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-strong">What this lets Marketing do</summary>
            <div className="grid gap-3 pb-3">
              {(Object.keys(OPERATION_WORDS) as Operation[]).map((op) => (
                <label key={op} className="flex min-h-9 items-center gap-2.5 text-sm">
                  <Checkbox checked={operations.includes(op)} onCheckedChange={(on) => setOperations((prev) => (on ? [...new Set([...prev, op])] : prev.filter((x) => x !== op)))} />
                  {OPERATION_WORDS[op]}
                </label>
              ))}
              <Field label="Daily budget, at least ($)" hint="Marketing may move the budget between this and your limit.">
                <TextInput inputMode="decimal" value={minDaily} onChange={(event) => setMinDaily(event.target.value)} />
              </Field>
            </div>
          </details>
        </div>
      </fieldset>

      {owner ? (
        <section aria-label="What you are allowing" className="grid gap-4 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) @3xl/main:grid-cols-[minmax(0,1fr)_auto] @3xl/main:items-center sm:p-5">
          <div className="min-w-0">
            {preview?.problem ? (
              <p className="text-sm font-medium text-strong">{preview.problem}</p>
            ) : preview?.summary ? (
              <>
                <p className="text-sm font-medium text-muted-foreground">You are allowing</p>
                <p className="mt-1 text-base leading-snug whitespace-pre-wrap text-strong">{preview.summary}</p>
              </>
            ) : (
              <p className="text-sm font-medium text-strong">{endDay ? "Checking these terms…" : "Choose the day it stops, and the exact terms show here."}</p>
            )}
            <p className="mt-1.5 text-sm text-muted-foreground">{placeOf(data)} may spend up to these amounts on this ad. Stop it any time.{placeOf(data) === "Meta" ? " Meta can go over the daily amount on one day and under it on another, and Selestial reads spending every few hours, so a limit can be passed before it is seen." : ""}</p>
          </div>
          <HoldButton
            label="Hold to allow this"
            holdingLabel="Keep holding"
            disabled={!preview?.summary}
            busy={busy}
            className="w-full @3xl/main:w-auto"
            onConfirm={() => {
              const summary = preview?.summary;
              if (!summary) return;
              void run(async () => {
                await authorize({ companyId, campaignId, terms, summary });
                return true;
              }).then((ok) => (ok ? onDone() : undefined));
            }}
          />
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">Only the Owner authorizes ad spending.</p>
      )}
      <FormError message={error} />

      <section aria-labelledby="limit-now" className="rounded-[1.75rem] border border-border bg-card p-4 sm:p-5">
        <h3 id="limit-now" className="flex items-center gap-2 text-base font-semibold text-strong">
          <ShieldCheck className="size-4.5 text-brand-300" aria-hidden /> {auth ? "In force now" : "Nothing may be spent now"}
        </h3>
        {auth ? (
          <>
            <p className="mt-1.5 text-sm whitespace-pre-wrap text-strong">{auth.summary}</p>
            <p className="mt-1 text-sm text-muted-foreground">Authorized {longDay(auth.authorizedAt, timezone)}. A new approved version, or new limits, need a new authorization.</p>
            {owner ? (
              <Button variant="outline" loading={busy} className="mt-3 max-sm:h-11 max-sm:w-full" onClick={() => void run(() => revoke({ companyId, authorizationId: auth._id }))}>
                End it (pauses the ad)
              </Button>
            ) : null}
          </>
        ) : (
          <p className="mt-1.5 text-sm text-muted-foreground">Nothing can turn this campaign on or raise its budget, whatever Agent Controls say, until the Owner authorizes the spending.</p>
        )}
        {ended.length ? (
          <ul className="mt-3 grid gap-0.5 border-t border-line-subtle pt-3 text-sm text-muted-foreground">
            {ended.map((h) => (
              <li key={h._id}>
                Earlier: {h.state}
                {h.endedAt ? ` ${longDay(h.endedAt, timezone)}` : ""}
                {h.endedWhy ? ` (${h.endedWhy})` : ""}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}

function Numbers({ data }: { data: Execution }) {
  const n = data.numbers;
  const rows: [string, string, string?][] = [
    ["Spend", money(n.spendCents), `From ${placeOf(data)}`],
    [`Leads reported by ${placeOf(data) === "Meta" ? "Meta" : "Google"}`, count(n.reportedLeads)],
    ["Leads Selestial confirmed", count(n.confirmedLeads)],
    ["Bookings", count(n.confirmedBookings)],
    ["Cost per lead (reported)", money(n.reported.costPerLeadCents)],
    ["Cost per lead (confirmed)", money(n.confirmed.costPerLeadCents)],
    ["Cost per booking", money(n.confirmed.costPerBookingCents)],
    ["Lead to booking", pct(n.confirmed.leadToBooking)],
    ["Return on ad spend", n.confirmed.roas === null ? NA : `${n.confirmed.roas.toFixed(2)}×`],
  ];
  return (
    <div className="grid gap-2">
      <h4 className="text-sm font-semibold text-strong">The numbers</h4>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {rows.map(([label, value, note]) => (
          <div key={label} className="flex justify-between gap-3 border-b border-border/60 py-1">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className={value === NA ? "text-muted-foreground" : "text-strong"} title={note}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">Reported and confirmed figures are never added together. Not available means unknown, not zero.</p>
    </div>
  );
}

/** What the numbers say is worth acting on, and whether there is room for more work. */
function Findings({ data }: { data: Execution }) {
  if (!data.capacity && !data.findings.length) return null;
  return (
    <div className="grid gap-2">
      {data.capacity ? (
        <p className="text-sm text-strong">
          Room for about {data.capacity.services} more service{data.capacity.services === 1 ? "" : "s"} in the next two weeks ({data.capacity.freeCleanerHours} free cleaner-hours at {data.capacity.crewSize} per crew, {data.capacity.hoursPerService} hours each).
        </p>
      ) : null}
      {data.findings.length ? (
        <ul className="grid gap-1.5">
          {data.findings.map((f) => (
            <li key={f.key} className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-strong">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
              <span>
                {f.says}
                {f.handTo ? <span className="block text-xs text-muted-foreground">For {f.handTo === "sales" ? "Sales" : f.handTo === "recruiter" ? "Recruiter" : f.handTo === "dispatch" ? "Dispatch" : "Retention"}. More spend won&apos;t fix this.</span> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Every step Selestial took on this ad in the platform, for the results page. */
export function ChangeLog({ campaignId, channel, timezone }: { campaignId: Id<"marketingCampaigns">; channel: string | null; timezone: string }) {
  const { companyId } = useCompany();
  const data = useQuery(api.marketingExecution.campaign, runs(channel) ? { companyId, campaignId } : "skip");
  return (
    <div className="rounded-[1.75rem] border border-border bg-card p-4 sm:p-6">
      {data?.steps.length ? <Steps steps={data.steps} timezone={timezone} /> : <p className="text-sm text-muted-foreground">{runs(channel) && data === undefined ? "Loading…" : "Selestial has changed nothing on this ad. You run it in the ad platform, and what you change there isn't recorded here."}</p>}
    </div>
  );
}

function Steps({ steps, timezone }: { steps: readonly StepRow[]; timezone: string }) {
  if (!steps.length) return null;
  return (
    <div className="grid gap-2">
      <h4 className="text-sm font-semibold text-strong">Change log</h4>
      <ul className="grid gap-1.5">
        {steps.map((s) => (
          <li key={s._id} className="grid gap-0.5 rounded-lg border border-border px-3 py-2 text-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="text-strong">
                {STEP_WORDS[s.kind]}
                {s.previous || s.next ? (
                  <span className="text-muted-foreground">
                    {" "}
                    · {s.previous ?? "—"} → {s.next ?? "—"}
                  </span>
                ) : null}
              </span>
              <span className="text-xs text-muted-foreground">
                {STEP_STATE[s.state]} · {longDay(s.createdAt, timezone)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Why: {s.reason}
              {s.metrics ? ` Numbers: ${s.metrics}` : ""}
              {s.expected ? ` Expected: ${s.expected}` : ""}
            </p>
            <p className="text-xs text-muted-foreground">
              Asked by {s.requestedBy === "agent" ? "Marketing" : s.requestedBy === "member" ? "a person" : "Selestial"}
              {s.authority.level ? ` at ${s.authority.level}` : ""}
              {s.authority.approved ? ", approved" : ""}
              {s.authority.authorization ? ", under the ad-spend authorization" : ""}
              {s.result ? `. ${s.result}` : ""}
              {s.actual ? ` Result: ${s.actual}` : ""}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Pauses every campaign Selestial runs and ends every ad-spend authorization. Anyone who manages Marketing. */
export function StopAdvertising() {
  const { companyId, role } = useCompany();
  const overview = useQuery(api.marketingExecution.overview, { companyId });
  const stop = useMutation(api.marketingSpend.stopAdvertising);
  const { busy, error, run } = useRun();
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState(false);
  if (!overview || (!overview.running.length && !overview.authorizations)) return null;
  const may = manages(role);
  const on = overview.running.filter((c) => c.state === "active");
  const most = on.reduce((total, c) => total + c.dailyCents, 0);
  return (
    <section aria-labelledby="stop-ads" className="grid gap-3 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <span aria-hidden className={cn("grid size-11 shrink-0 place-items-center rounded-2xl", on.length ? "bg-success/12 text-success-foreground" : "bg-muted text-muted-foreground")}>
          {on.length ? <Play className="size-5" /> : <PauseCircleIcon className="size-5" />}
        </span>
        <span className="min-w-0 flex-1 basis-40">
          <h2 id="stop-ads" className="text-base leading-tight font-semibold tracking-[-0.015em] text-strong">
            {on.length ? `${on.length} ${on.length === 1 ? "ad" : "ads"} running in Google` : overview.running.length ? "Nothing running in Google right now" : "Spending is allowed, nothing is running"}
          </h2>
          <span className="mt-0.5 block text-sm text-muted-foreground">{on.length ? `At most ${money(most)} a day. Selestial runs these for you.` : "Ads Selestial runs for you show here."}</span>
        </span>
        {may && !confirming ? (
          <Button size="sm" variant="outline" className="border-destructive/35 text-destructive-foreground hover:bg-destructive/8 max-sm:h-11 max-sm:w-full" onClick={() => setConfirming(true)}>
            <PauseCircleIcon className="size-4" aria-hidden /> Stop advertising
          </Button>
        ) : null}
      </div>
      {overview.running.length ? (
        <ul className="grid gap-1 border-t border-line-subtle pt-3 text-sm">
          {overview.running.map((c) => (
            <li key={c._id} className="flex flex-wrap justify-between gap-x-3">
              <Link href={`/app/agents/marketing/campaigns/${c._id}?stage=results`} className="font-medium text-strong underline-offset-2 hover:underline">
                {c.name}
              </Link>
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <IntegrationMark id="google-ads" size="xs" />
                {STATE_WORDS[c.state]}, {money(c.dailyCents)} a day{c.authorized ? "" : ", no authorization"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {may && confirming ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-destructive/8 p-3">
          <span className="min-w-0 flex-1 basis-56 text-sm font-medium text-strong">Pause every campaign and end every ad-spend authorization?</span>
          <Button
            size="sm"
            variant="destructive"
            loading={busy}
            className="max-sm:h-11 max-sm:flex-1"
            onClick={() =>
              void run(async () => {
                await stop({ companyId });
                setConfirming(false);
                setDone(true);
              })
            }
          >
            Stop advertising
          </Button>
          <Button size="sm" variant="ghost" className="max-sm:h-11 max-sm:flex-1" onClick={() => setConfirming(false)}>
            Keep running
          </Button>
        </div>
      ) : null}
      {done ? (
        <p role="status" className="flex items-start gap-1.5 text-sm text-strong">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-hidden /> Pauses sent to Google Ads. Each shows as paused once Google confirms it. Turning anything back on needs a new authorization from the Owner.
        </p>
      ) : null}
      <FormError message={error} />
    </section>
  );
}
