"use client";

/**
 * Running an approved Google Search campaign through Selestial (docs/marketing/02-execution.md), on the campaign's
 * Launch page: create it paused, the Owner's ad-spend authorization, turning it on, its budget, pausing, the numbers
 * and the change log. Plus Stop Advertising for the Overview.
 *
 * Every button calls a function that checks the step again on the server. Hiding a button here protects nothing: the
 * server decides who may do what. A campaign shows as running only once Google Ads confirmed it.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { AlertTriangle, CheckCircle2, PauseCircleIcon, Play, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { longDay } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Execution = NonNullable<FunctionReturnType<typeof api.marketingExecution.campaign>>;
type StepRow = Execution["steps"][number];
type Operation = "activate" | "resume" | "adjust_budget";

const NA = "Not available";
const money = (cents: number | null | undefined) => (cents === null || cents === undefined ? NA : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const pct = (rate: number | null | undefined) => (rate === null || rate === undefined ? NA : `${(rate * 100).toFixed(2)}%`);
const count = (n: number | null | undefined) => (n === null || n === undefined ? NA : String(n));
const STATE_WORDS: Record<string, string> = { creating: "Being created in Google Ads", paused: "Paused in Google Ads", active: "Running in Google Ads", failed: "Couldn't be created" };
const PAUSED_WORDS: Record<string, string> = { marketing: "Marketing paused it", person: "Someone on your team paused it", stop_advertising: "Stop Advertising paused it", emergency: "Paused automatically: a limit was reached or the authorization ended" };
const STEP_WORDS: Record<string, string> = { publish_post: "Publish a post", create_paused: "Create, paused", activate: "Turn on", resume: "Turn back on", pause: "Pause", adjust_budget: "Change the daily budget" };
const STEP_STATE: Record<string, string> = { awaiting_approval: "Waiting for approval", scheduled: "Scheduled", queued: "Starting", running: "Under way", done: "Done", failed: "Didn't happen", cancelled: "Cancelled", uncertain: "Checking with Google" };
const OPERATION_WORDS: Record<Operation, string> = { activate: "Turn it on", resume: "Turn it back on after Marketing paused it", adjust_budget: "Change the daily budget within the range" };

export function RunInGoogleAds({ campaignId, approved }: { campaignId: Id<"marketingCampaigns">; approved: boolean }) {
  const { companyId, role, timezone } = useCompany();
  const data = useStableQuery(api.marketingExecution.campaign, { companyId, campaignId });
  const step = useMutation(api.marketingExecution.campaignStep);
  const pause = useMutation(api.marketingExecution.pauseCampaign);
  const { busy, error, run } = useRun();
  const [budget, setBudget] = useState("");
  const owner = role === "owner";
  const manages = owner || role === "manager";
  if (data === undefined) return <Skeleton className="h-40 rounded-2xl" />;
  if (data === null) return null;
  const e = data.execution;
  const auth = data.authorization;
  return (
    <section aria-labelledby="run-google" className="grid gap-4 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="run-google" className="text-sm font-semibold text-strong">
            Run it in Google Ads through Selestial
          </h3>
          <p className="text-xs text-muted-foreground">Or set it up by hand from the package below. Approving the campaign authorized no spending.</p>
        </div>
        <span className="text-xs font-medium text-muted-foreground">{e ? STATE_WORDS[e.state] : "Not created"}</span>
      </div>
      {e ? (
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div>
            <dt className="inline text-muted-foreground">Daily budget: </dt>
            <dd className="inline text-strong">{money(e.dailyCents)}</dd>
          </div>
          {e.pausedBy && e.state === "paused" ? (
            <div>
              <dt className="inline text-muted-foreground">Why paused: </dt>
              <dd className="inline text-strong">{PAUSED_WORDS[e.pausedBy]}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {!e && owner ? (
          <Button size="sm" disabled={!approved} loading={busy} onClick={() => void run(() => step({ companyId, campaignId, kind: "create_paused" }))}>
            Create it in Google Ads, paused
          </Button>
        ) : null}
        {e?.state === "paused" && owner ? (
          <Button size="sm" disabled={!auth} loading={busy} title={auth ? undefined : "Authorize spending first."} onClick={() => void run(() => step({ companyId, campaignId, kind: e.pausedBy === "marketing" ? "resume" : "activate" }))}>
            <Play className="size-4" aria-hidden /> Turn it on
          </Button>
        ) : null}
        {e?.state === "active" && manages ? (
          <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => pause({ companyId, campaignId }))}>
            <PauseCircleIcon className="size-4" aria-hidden /> Pause it
          </Button>
        ) : null}
      </div>
      {e && owner && auth ? (
        <form
          className="flex flex-wrap items-end gap-2"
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
            <TextInput inputMode="decimal" value={budget} onChange={(event) => setBudget(event.target.value)} className="w-32" />
          </Field>
          <Button size="sm" type="submit" variant="outline" disabled={!(Number(budget) > 0)} loading={busy}>
            Change budget
          </Button>
        </form>
      ) : null}
      <FormError message={error} />
      <Authorization campaignId={campaignId} auth={auth} history={data.history} owner={owner} timezone={timezone} />
      <Numbers data={data} />
      <ChangeLog steps={data.steps} timezone={timezone} />
    </section>
  );
}

function Authorization({ campaignId, auth, history, owner, timezone }: { campaignId: Id<"marketingCampaigns">; auth: Execution["authorization"]; history: Execution["history"]; owner: boolean; timezone: string }) {
  const { companyId } = useCompany();
  const revoke = useMutation(api.marketingSpend.revoke);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState(false);
  const ended = history.filter((h) => h.state !== "active").slice(0, 3);
  return (
    <div className="grid gap-2 rounded-xl border border-border bg-muted/30 p-3">
      <h4 className="flex items-center gap-1.5 text-sm font-semibold text-strong">
        <ShieldCheck className="size-4" aria-hidden /> Ad-spend authorization
      </h4>
      {auth ? (
        <>
          <p className="text-sm whitespace-pre-wrap text-strong">{auth.summary}</p>
          <p className="text-xs text-muted-foreground">Authorized {longDay(auth.authorizedAt, timezone)}. A new approved version, or new limits, need a new authorization.</p>
          {owner ? (
            <div className="flex flex-wrap gap-2">
              <Button size="xs" variant="outline" onClick={() => setOpen(true)}>
                Change the limits
              </Button>
              <Button size="xs" variant="ghost" loading={busy} onClick={() => void run(() => revoke({ companyId, authorizationId: auth._id }))}>
                Revoke (pauses it)
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">None. Nothing can turn this campaign on or raise its budget, whatever Agent Controls say, until the Owner authorizes the spending.</p>
          {owner ? (
            <Button size="xs" className="justify-self-start" onClick={() => setOpen(true)}>
              Authorize spending
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">Only the Owner authorizes ad spending.</p>
          )}
        </>
      )}
      {ended.length ? (
        <ul className="grid gap-0.5 text-xs text-muted-foreground">
          {ended.map((h) => (
            <li key={h._id}>
              Earlier: {h.state}
              {h.endedAt ? ` ${longDay(h.endedAt, timezone)}` : ""}
              {h.endedWhy ? ` (${h.endedWhy})` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      <FormError message={error} />
      {open ? <AuthorizeForm campaignId={campaignId} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

const dayStart = (value: string) => (value ? new Date(`${value}T00:00:00`).getTime() : Date.now());
const dayEnd = (value: string) => (value ? new Date(`${value}T23:59:59`).getTime() : 0);
const cents = (value: string) => Math.round(Number(value || "0") * 100);

/** The Owner reads the exact terms back before authorizing them; the server refuses terms that changed since. */
function AuthorizeForm({ campaignId, onClose }: { campaignId: Id<"marketingCampaigns">; onClose: () => void }) {
  const { companyId } = useCompany();
  const authorize = useMutation(api.marketingSpend.authorize);
  const { busy, error, run } = useRun();
  const [daily, setDaily] = useState("25");
  const [minDaily, setMinDaily] = useState("10");
  const [monthly, setMonthly] = useState("600");
  const [total, setTotal] = useState("1000");
  const [startDay, setStartDay] = useState("");
  const [endDay, setEndDay] = useState("");
  const [operations, setOperations] = useState<Operation[]>(["activate", "resume", "adjust_budget"]);
  const [read, setRead] = useState(false);
  const [startedAt] = useState(() => Date.now());
  const terms = useMemo(
    () => ({ dailyCents: cents(daily), minDailyCents: cents(minDaily), monthlyCents: cents(monthly), totalCents: cents(total), startsAt: startDay ? dayStart(startDay) : startedAt, endsAt: dayEnd(endDay), operations }),
    [daily, minDaily, monthly, total, startDay, endDay, operations, startedAt],
  );
  const preview = useQuery(api.marketingSpend.preview, endDay ? { companyId, terms } : "skip");
  return (
    <Modal open onClose={onClose} title="Authorize ad spending" description="Spending happens only inside these limits and dates. Anything outside them needs a new authorization from you.">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!preview?.summary) return;
          void run(async () => {
            await authorize({ companyId, campaignId, terms, summary: preview.summary! });
            onClose();
          });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Daily budget, up to ($)">
            <TextInput inputMode="decimal" value={daily} onChange={(event) => setDaily(event.target.value)} />
          </Field>
          <Field label="Daily budget, at least ($)">
            <TextInput inputMode="decimal" value={minDaily} onChange={(event) => setMinDaily(event.target.value)} />
          </Field>
          <Field label="Most in a calendar month ($)">
            <TextInput inputMode="decimal" value={monthly} onChange={(event) => setMonthly(event.target.value)} />
          </Field>
          <Field label="Most in total ($)">
            <TextInput inputMode="decimal" value={total} onChange={(event) => setTotal(event.target.value)} />
          </Field>
          <Field label="From" hint="Leave blank for now.">
            <TextInput type="date" value={startDay} onChange={(event) => setStartDay(event.target.value)} />
          </Field>
          <Field label="Until" required hint="At most 92 days.">
            <TextInput type="date" value={endDay} onChange={(event) => setEndDay(event.target.value)} />
          </Field>
        </div>
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 text-sm font-medium text-strong">What this allows</legend>
          {(Object.keys(OPERATION_WORDS) as Operation[]).map((op) => (
            <label key={op} className="flex items-center gap-2 text-sm">
              <Checkbox checked={operations.includes(op)} onCheckedChange={(on) => setOperations((prev) => (on ? [...new Set([...prev, op])] : prev.filter((x) => x !== op)))} />
              {OPERATION_WORDS[op]}
            </label>
          ))}
        </fieldset>
        {preview?.problem ? <p className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-strong">{preview.problem}</p> : null}
        {preview?.summary ? (
          <div className="grid gap-2 rounded-xl border border-brand-500/40 bg-brand-500/[0.04] p-3">
            <p className="text-xs font-semibold text-muted-foreground">You are authorizing</p>
            <p className="text-sm whitespace-pre-wrap text-strong">{preview.summary}</p>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={read} onCheckedChange={setRead} />
              <span>I read these terms. Google Ads may spend up to these amounts on this campaign.</span>
            </label>
          </div>
        ) : null}
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!preview?.summary || !read} loading={busy}>
            Authorize
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Numbers({ data }: { data: Execution }) {
  const n = data.numbers;
  const rows: [string, string, string?][] = [
    ["Spend", money(n.spendCents), "From Google Ads"],
    ["Leads reported by Google", count(n.reportedLeads)],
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

function ChangeLog({ steps, timezone }: { steps: readonly StepRow[]; timezone: string }) {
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
  const manages = role === "owner" || role === "manager";
  return (
    <section aria-labelledby="stop-ads" className="grid gap-2 rounded-2xl border border-destructive/30 bg-destructive/[0.03] p-4">
      <h3 id="stop-ads" className="text-sm font-semibold text-strong">
        Ads Selestial runs
      </h3>
      <ul className="grid gap-0.5 text-sm">
        {overview.running.map((c) => (
          <li key={c._id} className="flex flex-wrap justify-between gap-2">
            <span className="text-strong">{c.name}</span>
            <span className="text-xs text-muted-foreground">
              {STATE_WORDS[c.state]} · {money(c.dailyCents)} a day{c.authorized ? "" : " · no authorization"}
            </span>
          </li>
        ))}
      </ul>
      {manages ? (
        confirming ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-strong">Pause every campaign and end every ad-spend authorization?</span>
            <Button
              size="sm"
              variant="destructive"
              loading={busy}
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
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              Keep running
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="outline" className="justify-self-start" onClick={() => setConfirming(true)}>
            <PauseCircleIcon className="size-4" aria-hidden /> Stop advertising
          </Button>
        )
      ) : null}
      {done ? (
        <p role="status" className="flex items-center gap-1 text-xs text-strong">
          <CheckCircle2 className="size-3.5 text-success-foreground" aria-hidden /> Pauses sent to Google Ads. Each shows as paused once Google confirms it. Turning anything back on needs a new authorization from the Owner.
        </p>
      ) : null}
      <FormError message={error} />
    </section>
  );
}
