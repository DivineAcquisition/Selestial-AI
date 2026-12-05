"use client";

/**
 * Settings › Plan & usage › Impact: the work the company's AI team completed in a period, the estimated effort
 * it would take a person to do by hand, and what the company paid Selestial. Every figure comes from
 * convex/impact.ts; nothing here invents, fills in or rounds up a number. Estimates are labelled as estimates.
 */
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { HeroCard, HeroStat } from "@/components/app/billing/visuals";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ArrowRight, BarChart3, ChevronDown, ExternalLink, Info, RefreshCw, Settings2, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { money } from "@/lib/app/format";
import type { AgentId } from "@/lib/app/navigation";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

type View = NonNullable<ReturnType<typeof useQuery<typeof api.impact.view>>>;
type PeriodKind = View["period"]["kind"];
type Overrides = { minutes?: Record<string, number>; rates?: Record<string, number> };

const PERIODS: { id: PeriodKind; label: string }[] = [
  { id: "current_cycle", label: "Current cycle" },
  { id: "previous_cycle", label: "Previous cycle" },
  { id: "last_30", label: "Last 30 days" },
  { id: "custom", label: "Custom" },
];
const DAY = 86_400_000;
const isKind = (value: string | null): value is PeriodKind => PERIODS.some((row) => row.id === value);
const isDate = (value: string | null): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);

const hours = (value: number | null) => (value === null ? "Unavailable" : `${value.toLocaleString("en-US", { maximumFractionDigits: 1 })} h`);
const cents = (value: number | null) => (value === null ? "Unavailable" : money(Math.round(value)));
const count = (value: number) => value.toLocaleString("en-US");

function dateIn(at: number, timezone: string, withYear = true) {
  return new Date(at).toLocaleDateString("en-US", { timeZone: timezone, month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) });
}
function dateTimeIn(at: number, timezone: string) {
  return new Date(at).toLocaleString("en-US", { timeZone: timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** The period lives in the URL, so a link, a reload and the back button all show the same report. */
function usePeriod() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params.get("period");
  const kind: PeriodKind = isKind(raw) ? raw : "current_cycle";
  const from = params.get("from");
  const to = params.get("to");
  const custom = kind === "custom" && isDate(from) && isDate(to) ? { from, to } : null;
  const go = (next: { period: PeriodKind; from?: string; to?: string }) => {
    const query = new URLSearchParams({ tab: "impact", period: next.period });
    if (next.period === "custom" && next.from && next.to) {
      query.set("from", next.from);
      query.set("to", next.to);
    }
    router.push(`${pathname}?${query.toString()}`, { scroll: false });
  };
  return { kind, custom, go };
}

export function ImpactTab() {
  const { companyId } = useCompany();
  const { kind, custom, go } = usePeriod();
  const [recalculate, setRecalculate] = useState(false);
  const [whatIf, setWhatIf] = useState<Overrides | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [agentFilter, setAgentFilter] = useState<string | null>(null);
  // A custom period is asked for only once both dates are chosen and valid; until then the last report stays.
  const args = kind === "custom" ? (custom ? { companyId, period: kind, from: custom.from, to: custom.to } : null) : { companyId, period: kind };
  const data = useQuery(api.impact.view, args ? { ...args, ...(recalculate ? { recalculate: true } : {}), ...(whatIf ? { whatIf } : {}) } : "skip");

  return (
    <div className="grid min-w-0 gap-5 [&>*]:min-w-0">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight text-strong">Your AI team&apos;s impact</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">See the work your agents completed and the estimated effort it would take to handle it manually.</p>
        </div>
        <RefreshButton />
      </header>

      <PeriodPicker kind={kind} custom={custom} onChange={go} view={data ?? null} />

      {kind === "custom" && !custom ? (
        <p className="rounded-2xl border border-dashed border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">Choose a start and end date to see this period.</p>
      ) : !data ? (
        <div className="grid gap-4">
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      ) : (
        <>
          <Status view={data} recalculate={recalculate} whatIf={whatIf !== null} onRecalculate={setRecalculate} onClearWhatIf={() => setWhatIf(null)} />
          <Metrics view={data} />
          <StaffPay view={data} />
          {data.overview.quantity === 0 ? <Empty view={data} /> : null}
          {data.agents.length ? <Agents view={data} onActivity={(agent) => setAgentFilter(agent)} /> : null}
          <Comparison view={data} onAssumptions={() => setDrawer(true)} />
          <Spending view={data} />
          {data.overview.quantity > 0 ? <Activity view={data} agent={agentFilter} onAgent={setAgentFilter} /> : null}
          {data.nextSteps.length ? <NextSteps steps={data.nextSteps} /> : null}
          <AssumptionsDrawer open={drawer} onOpenChange={setDrawer} view={data} whatIf={whatIf} onWhatIf={setWhatIf} />
        </>
      )}
    </div>
  );
}

function RefreshButton() {
  const { companyId } = useCompany();
  const refresh = useMutation(api.impact.refresh);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        size="sm"
        variant="outline"
        loading={busy}
        onClick={() =>
          void run(async () => {
            const result = await refresh({ companyId });
            setNote(result.started ? "Counting the latest work. Figures update on their own." : "Counted a moment ago. Try again in a couple of minutes.");
          })
        }
      >
        <RefreshCw aria-hidden className="size-4" />
        Count latest work
      </Button>
      {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      <FormError message={error} />
    </div>
  );
}

// ── A. Period ─────────────────────────────────────────────────────────────────────────────────────────

function todayIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function PeriodPicker({ kind, custom, onChange, view }: { kind: PeriodKind; custom: { from: string; to: string } | null; onChange: (next: { period: PeriodKind; from?: string; to?: string }) => void; view: View | null }) {
  const [from, setFrom] = useState(custom?.from ?? "");
  const [to, setTo] = useState(custom?.to ?? "");
  const problem = !from || !to ? null : to < from ? "The end date is before the start date." : Date.parse(to) - Date.parse(from) > 366 * DAY ? "Choose a period of a year or less." : from > todayIso() ? "The start date is in the future." : null;
  const period = view?.period;
  return (
    <section aria-label="Period" className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div role="radiogroup" aria-label="Period" className="flex flex-wrap gap-1.5">
        {PERIODS.map((row) => (
          <button
            key={row.id}
            type="button"
            role="radio"
            aria-checked={kind === row.id}
            onClick={() => (row.id === "custom" ? onChange({ period: "custom", ...(custom ?? {}) }) : onChange({ period: row.id }))}
            className={cn("min-h-9 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-500", kind === row.id ? "border-brand-500/50 bg-brand-500/10 text-strong" : "border-border text-muted-foreground hover:text-strong")}
          >
            {row.label}
          </button>
        ))}
      </div>
      {kind === "custom" ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (from && to && !problem) onChange({ period: "custom", from, to });
          }}
        >
          <label className="grid gap-1 text-xs text-muted-foreground">
            From
            <input type="date" value={from} max={todayIso()} onChange={(event) => setFrom(event.target.value)} className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-strong" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            To
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-strong" />
          </label>
          <Button type="submit" size="sm" disabled={!from || !to || problem !== null}>
            Show period
          </Button>
          {problem ? <p className="w-full text-xs text-destructive-foreground">{problem}</p> : null}
        </form>
      ) : null}
      {period ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <span className="font-medium text-strong">
            {dateIn(period.from, period.timezone)} – {dateIn(Math.max(period.from, period.to - 1), period.timezone)}
          </span>
          <span aria-hidden>·</span>
          <span>{period.timezone.replace(/_/g, " ")}</span>
          <span aria-hidden>·</span>
          <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", period.partial ? "bg-warning/15 text-warning-foreground" : "bg-muted text-strong")}>{period.partial ? "In progress: figures so far" : "Completed period"}</span>
          {period.basis === "billing_cycle" ? <span className="text-xs">Matches your billing cycle.</span> : null}
        </p>
      ) : null}
      {period?.notice ? <p className="text-xs text-muted-foreground">{period.notice}</p> : null}
    </section>
  );
}

function Status({ view, recalculate, whatIf, onRecalculate, onClearWhatIf }: { view: View; recalculate: boolean; whatIf: boolean; onRecalculate: (next: boolean) => void; onClearWhatIf: () => void }) {
  const lines: React.ReactNode[] = [];
  if (view.coverage.backfilling) lines.push(<span key="b">Selestial is still counting earlier work, so these figures may rise as it finishes.</span>);
  if (view.coverage.truncated) lines.push(<span key="t">This period holds more work on its first or last day than one report reads, so the totals are incomplete. Choose a shorter period.</span>);
  if (whatIf)
    lines.push(
      <span key="w">
        Showing a what-if with your test numbers. Nothing is saved.{" "}
        <button type="button" onClick={onClearWhatIf} className="font-medium text-brand-600 underline-offset-4 hover:underline">
          Back to saved assumptions
        </button>
      </span>,
    );
  else if (recalculate)
    lines.push(
      <span key="r">
        Recalculated with your current assumptions (version {view.assumptions.version}), not the ones in force for this period.{" "}
        <button type="button" onClick={() => onRecalculate(false)} className="font-medium text-brand-600 underline-offset-4 hover:underline">
          Use the period&apos;s own
        </button>
      </span>,
    );
  else if (view.assumptions.newerExists)
    lines.push(
      <span key="n">
        This period uses the assumptions in force when it ended.{" "}
        <button type="button" onClick={() => onRecalculate(true)} className="font-medium text-brand-600 underline-offset-4 hover:underline">
          Recalculate with current assumptions
        </button>
      </span>,
    );
  if (!lines.length) return null;
  return (
    <div role="status" className="grid gap-1 rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm text-strong">
      {lines}
    </div>
  );
}

// ── B. Overview ───────────────────────────────────────────────────────────────────────────────────────

function spendingFigure(view: View): { value: string; hint: string } {
  const spending = view.spending;
  if (!spending.available) return { value: "Unavailable", hint: "Billing records can't be read right now." };
  if (spending.comparisonBasis === "attributed" && spending.attributed.totalCents !== null) return { value: money(spending.attributed.totalCents), hint: "Cost attributed to this period" };
  return { value: money(spending.payments.totalCents), hint: "Payments made in this period" };
}

function Metrics({ view }: { view: View }) {
  const spend = spendingFigure(view);
  const { overview } = view;
  return (
    <HeroCard>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-5 lg:grid-cols-4">
        <HeroStat label="Completed work" value={count(overview.quantity)} hint={overview.outcomes ? `${count(overview.outcomes)} verified ${overview.outcomes === 1 ? "outcome" : "outcomes"}` : "Tasks counted once each"} />
        <HeroStat label="Estimated human hours" value={hours(overview.hours)} hint="Estimate, from your assumptions" />
        <HeroStat label="Estimated equivalent labor cost" value={cents(overview.laborCents)} hint="Estimate, at your hourly rates" />
        <HeroStat label="Selestial spending" value={spend.value} hint={spend.hint} />
      </dl>
    </HeroCard>
  );
}

/**
 * What the Owner pays their staff, front and centre: the estimate starts at a cited US median wage and uses the
 * Owner's own figure once entered. Saving adds an assumptions version, so earlier periods keep theirs.
 */
function StaffPay({ view }: { view: View }) {
  const { companyId } = useCompany();
  const save = useMutation(api.impact.savePay);
  const { busy, error, run } = useRun();
  const pay = view.assumptions.pay.filter((row) => row.role === "office" || row.used || row.entered);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const max = view.assumptions.limits.maxRateCents / 100;
  const parsed = Object.fromEntries(Object.entries(draft).map(([role, value]) => [role, value.trim() === "" ? NaN : Math.round(Number(value) * 100)]));
  const problem = Object.values(parsed).some((cents) => !Number.isFinite(cents) || cents < 0 || cents > view.assumptions.limits.maxRateCents) ? `Enter an hourly amount from $0 to $${max}.` : null;
  const changed = Object.entries(parsed).some(([role, cents]) => cents !== pay.find((row) => row.role === role)?.cents);
  const anyEntered = pay.some((row) => row.entered);
  return (
    <section aria-labelledby="impact-pay" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h3 id="impact-pay" className="text-base font-semibold text-strong">
        What you pay your staff
      </h3>
      <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">
        {anyEntered ? "The labor estimate uses what you entered. Change it any time." : "Until you enter your own, the labor estimate uses the US median hourly wage for each kind of work. Enter what you actually pay, including payroll taxes and benefits if you want the full cost of an hour."}
      </p>
      <form
        className="mt-3 grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (problem || !changed) return;
          void run(async () => {
            await save({ companyId, rates: parsed });
            setDraft({});
            setSaved(true);
          });
        }}
      >
        <ul className="grid gap-3 sm:grid-cols-2">
          {pay.map((row) => (
            <li key={row.role} className="grid gap-1">
              <label className="grid gap-1 text-sm text-strong">
                {row.label}
                <span className="flex items-center gap-1 text-muted-foreground">
                  $
                  <input
                    inputMode="decimal"
                    aria-label={`${row.label}, dollars per hour`}
                    value={draft[row.role] ?? (row.cents / 100).toFixed(2)}
                    onChange={(event) => {
                      setSaved(false);
                      setDraft((prev) => ({ ...prev, [row.role]: event.target.value }));
                    }}
                    className="h-9 w-28 rounded-lg border border-border bg-background px-2 text-right text-sm text-strong tabular-nums"
                  />
                  per hour
                </span>
              </label>
              <p className="text-xs text-muted-foreground">
                {row.entered ? (
                  <>Your figure. US median: {money(row.defaultCents)}/h.</>
                ) : (
                  <>
                    US median wage, May 2025, from the{" "}
                    <a href={row.source.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-strong">
                      Bureau of Labor Statistics
                    </a>
                    .
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" loading={busy} disabled={!changed || problem !== null}>
            Save what I pay
          </Button>
          {problem ? <span className="text-xs text-destructive-foreground">{problem}</span> : null}
          {saved ? <span className="text-xs text-strong">Saved. This period and later ones use it; earlier periods offer to recalculate.</span> : null}
        </div>
        <FormError message={error} />
      </form>
    </section>
  );
}

function Empty({ view }: { view: View }) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-card px-5 py-10 text-center">
      <Sparkles aria-hidden className="mx-auto size-6 text-brand-600" />
      <p className="mt-2 text-base font-semibold text-strong">{view.coverage.backfilling ? "Counting your agents' work" : "No completed agent work in this period"}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
        {view.coverage.backfilling ? "Selestial is reading your records for the first time. Completed work appears here as it's counted." : "Work appears here once an agent finishes it: a delivered message, a staffed visit, a confirmed booking. Drafts and failed attempts aren't counted."}
      </p>
    </div>
  );
}

// ── C. Agents ─────────────────────────────────────────────────────────────────────────────────────────

const PORTRAITS = new Set<string>(["recruiter", "dispatch", "sales", "customer-care", "retention", "quality", "marketing"]);

function AgentMark({ avatar, name }: { avatar: string | null; name: string }) {
  if (avatar && PORTRAITS.has(avatar)) return <AgentAvatar agent={avatar as AgentId} size="md" />;
  return (
    <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-500/10 text-sm font-semibold text-brand-700">
      {name.slice(0, 1)}
    </span>
  );
}

function TaskRows({ tasks }: { tasks: View["agents"][number]["tasks"] }) {
  return (
    <ul className="divide-y divide-border/70">
      {tasks.map((task) => (
        <li key={task.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm">
          <span className="min-w-0">
            <span className="text-strong">{task.label}</span>
            <span className="ml-2 tabular-nums text-muted-foreground">× {count(task.quantity)}</span>
            {task.includedIn ? <span className="block text-xs text-muted-foreground">Part of {task.includedIn.toLowerCase()}, so it has no minutes of its own.</span> : <span className="block text-xs text-muted-foreground">{task.minutes} min each (estimate)</span>}
          </span>
          {task.includedIn ? null : (
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {hours(task.hours)} · <span className="text-strong">{money(task.laborCents)}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function Agents({ view, onActivity }: { view: View; onActivity: (agent: string) => void }) {
  return (
    <section aria-labelledby="impact-agents" className="grid gap-3">
      <h3 id="impact-agents" className="text-base font-semibold text-strong">
        By agent
      </h3>
      <ul className="grid gap-2">
        {view.agents.map((agent) => {
          const outcomes = agent.tasks.filter((task) => task.kind === "outcome");
          const activity = agent.tasks.filter((task) => task.kind === "activity");
          const total = agent.tasks.reduce((sum, task) => sum + task.quantity, 0);
          return (
            <li key={agent.agent}>
              <details className="group rounded-2xl border border-border bg-card">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden">
                  <AgentMark avatar={agent.avatar} name={agent.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-strong">{agent.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {count(total)} {total === 1 ? "task" : "tasks"} · {hours(agent.hours)} estimated
                      {agent.hasAgentNow ? "" : " · no longer on your plan"}
                    </span>
                  </span>
                  <span className="text-sm font-semibold tabular-nums text-strong">{money(agent.laborCents)}</span>
                  <ChevronDown aria-hidden className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
                </summary>
                <div className="grid gap-4 border-t border-border px-4 py-4 sm:px-5">
                  {outcomes.length ? (
                    <div>
                      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Verified outcomes</p>
                      <TaskRows tasks={outcomes} />
                    </div>
                  ) : null}
                  {activity.length ? (
                    <div>
                      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Activity</p>
                      <TaskRows tasks={activity} />
                    </div>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        onActivity(agent.agent);
                        document.getElementById("impact-activity")?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}
                    >
                      See supporting activity
                    </Button>
                    <Link href={agent.page} className="inline-flex h-8 items-center gap-1 px-2 text-sm font-medium text-brand-600 underline-offset-4 hover:underline">
                      Open {agent.name}
                      <ArrowRight aria-hidden className="size-3.5" />
                    </Link>
                  </div>
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ── D. Comparison ─────────────────────────────────────────────────────────────────────────────────────

function Comparison({ view, onAssumptions }: { view: View; onAssumptions: () => void }) {
  const comparison = view.comparison;
  if (!comparison) return null;
  const assumptionsLink = (
    <button type="button" onClick={onAssumptions} className="inline-flex items-center gap-1 font-medium text-brand-600 underline-offset-4 hover:underline">
      <Settings2 aria-hidden className="size-3.5" />
      See and adjust the assumptions
    </button>
  );
  if ("suppressed" in comparison) {
    return (
      <section aria-labelledby="impact-compare" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <h3 id="impact-compare" className="flex items-center gap-2 text-base font-semibold text-strong">
          <BarChart3 aria-hidden className="size-4 text-brand-600" />
          Estimated labor and what you paid
        </h3>
        <p className="mt-2 text-sm text-muted-foreground">{comparison.suppressed} The comparison is left out rather than shown incomplete.</p>
        <p className="mt-2 text-sm">{assumptionsLink}</p>
      </section>
    );
  }
  const max = Math.max(comparison.laborCents, comparison.costCents, 1);
  const basis = comparison.basis === "attributed" ? "Cost attributed to this period" : "Payments made in this period";
  const more = comparison.differenceCents >= 0;
  return (
    <section aria-labelledby="impact-compare" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h3 id="impact-compare" className="flex items-center gap-2 text-base font-semibold text-strong">
        <BarChart3 aria-hidden className="size-4 text-brand-600" />
        Estimated labor and what you paid
      </h3>
      <dl className="mt-4 grid gap-3">
        {[
          { label: "Estimated equivalent labor cost", value: comparison.laborCents, tone: "bg-brand-500" },
          { label: basis, value: comparison.costCents, tone: "bg-foreground/35" },
        ].map((row) => (
          <div key={row.label} className="grid gap-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="font-semibold tabular-nums text-strong">{money(row.value)}</dd>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className={cn("h-full rounded-full", row.tone)} style={{ width: `${Math.max(1, (row.value / max) * 100)}%` }} />
            </div>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-sm text-strong">
        {comparison.differenceCents === 0 ? "The estimated labor cost and what you paid are the same." : `The estimated labor cost is ${money(Math.abs(comparison.differenceCents))} ${more ? "more" : "less"} than ${comparison.basis === "attributed" ? "the cost attributed to this period" : "what you paid in this period"}.`}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        A comparison of an estimate with {comparison.basis === "attributed" ? "your billing records" : "the payments in your billing records"}, not guaranteed savings or a return on investment. It counts only work Selestial can show, at the minutes and hourly rates in your assumptions
        {comparison.basis === "cash" ? ". Payments can include balances bought for later use, so the two may not line up within one period" : ""}.
      </p>
      <p className="mt-2 text-sm">{assumptionsLink}</p>
    </section>
  );
}

// ── Spending detail ───────────────────────────────────────────────────────────────────────────────────

function Spending({ view }: { view: View }) {
  const spending = view.spending;
  if (!spending.available) {
    return (
      <section aria-labelledby="impact-spend" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <h3 id="impact-spend" className="text-base font-semibold text-strong">
          What you paid Selestial
        </h3>
        <p className="mt-2 text-sm text-muted-foreground">{spending.why}</p>
      </section>
    );
  }
  const p = spending.payments;
  const a = spending.attributed;
  return (
    <section aria-labelledby="impact-spend" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h3 id="impact-spend" className="text-base font-semibold text-strong">
        What you paid Selestial
      </h3>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <div>
          <p className="text-sm font-semibold text-strong">Payments made</p>
          <p className="text-xs text-muted-foreground">Paid invoices dated in this period, less known refunds.</p>
          <dl className="mt-2 grid gap-1 text-sm">
            <Line label="Plan" value={p.planCents} />
            <Line label="AI credit top-ups" value={p.creditTopUpCents} />
            <Line label="Messaging top-ups" value={p.messagingTopUpCents} />
            {p.otherCents ? <Line label="Other" value={p.otherCents} /> : null}
            {p.refundsCents ? <Line label="Refunds" value={-p.refundsCents} /> : null}
            <Line label={`Total (${p.invoiceCount} ${p.invoiceCount === 1 ? "invoice" : "invoices"})`} value={p.totalCents} strong />
          </dl>
        </div>
        <div>
          <p className="text-sm font-semibold text-strong">Cost attributed to this period</p>
          <p className="text-xs text-muted-foreground">{a.method}</p>
          <dl className="mt-2 grid gap-1 text-sm">
            <Line label="Plan, this period's share" value={a.planCents} />
            <Line label="Messaging used" value={a.messagingUsedCents} />
            {a.totalCents === null ? (
              <div className="flex justify-between gap-3 border-t border-border pt-1">
                <dt className="font-medium text-strong">Total</dt>
                <dd className="text-muted-foreground">Unavailable</dd>
              </div>
            ) : (
              <Line label="Total" value={a.totalCents} strong />
            )}
          </dl>
          {a.missing.length ? <p className="mt-2 text-xs text-muted-foreground">Not known: {a.missing.join("; ")}.</p> : null}
        </div>
      </div>
      {spending.discountsCents ? <p className="mt-3 text-xs text-muted-foreground">Discounts applied in this period: {money(spending.discountsCents)}.</p> : null}
      <ul className="mt-3 grid gap-1 text-xs text-muted-foreground">
        {spending.notes.map((note) => (
          <li key={note} className="flex gap-1.5">
            <Info aria-hidden className="mt-0.5 size-3 shrink-0" />
            {note}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Line({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3", strong ? "border-t border-border pt-1" : "")}>
      <dt className={strong ? "font-medium text-strong" : "text-muted-foreground"}>{label}</dt>
      <dd className={cn("tabular-nums", strong ? "font-semibold text-strong" : "text-strong")}>{value < 0 ? `−${money(-value)}` : money(value)}</dd>
    </div>
  );
}

// ── E. Supporting activity ────────────────────────────────────────────────────────────────────────────

const PAGE = 25;

function Activity({ view, agent, onAgent }: { view: View; agent: string | null; onAgent: (agent: string | null) => void }) {
  const { companyId } = useCompany();
  const tz = view.period.timezone;
  const listed = usePaginatedQuery(api.impact.activity, { companyId, from: view.period.from, to: view.period.to, ...(agent ? { agent } : {}) }, { initialNumItems: PAGE });
  const agents = view.agents;
  return (
    <section id="impact-activity" aria-labelledby="impact-activity-title" className="scroll-mt-24 rounded-2xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <h3 id="impact-activity-title" className="text-base font-semibold text-strong">
          Supporting activity
        </h3>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Agent
          <select value={agent ?? ""} onChange={(event) => onAgent(event.target.value || null)} className="h-8 rounded-lg border border-border bg-background px-2 text-sm text-strong">
            <option value="">All agents</option>
            {agents.map((row) => (
              <option key={row.agent} value={row.agent}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {listed.status === "LoadingFirstPage" ? (
        <div className="p-4">
          <Skeleton className="h-40 rounded-xl" />
        </div>
      ) : listed.results.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-muted-foreground">No counted work for this agent in this period.</p>
      ) : (
        <>
          <div className="hidden md:block">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-5 py-2 font-medium">Completed</th>
                  <th className="px-2 py-2 font-medium">Agent</th>
                  <th className="px-2 py-2 font-medium">What was completed</th>
                  <th className="px-2 py-2 font-medium">About</th>
                  <th className="px-2 py-2 text-right font-medium">Est. effort</th>
                  <th className="px-5 py-2 font-medium">
                    <span className="sr-only">Source</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {listed.results.map((row) => (
                  <tr key={row.id} className="border-b border-border/60 last:border-b-0">
                    <td className="px-5 py-2 whitespace-nowrap text-muted-foreground tabular-nums">{dateTimeIn(row.completedAt, tz)}</td>
                    <td className="px-2 py-2 whitespace-nowrap text-strong">{row.agentName}</td>
                    <td className="px-2 py-2 text-strong">
                      {row.what}
                      {row.kind === "outcome" ? <span className="ml-2 rounded-full bg-brand-500/10 px-1.5 py-0.5 text-[11px] font-medium text-brand-700">Outcome</span> : null}
                    </td>
                    <td className="max-w-48 truncate px-2 py-2 text-muted-foreground">{row.subject ?? "—"}</td>
                    <td className="px-2 py-2 text-right whitespace-nowrap text-muted-foreground tabular-nums">{row.minutes === null ? <span title={row.includedIn ? `Part of ${row.includedIn}` : undefined}>Included</span> : `${row.minutes} min`}</td>
                    <td className="px-5 py-2 text-right">{row.path ? <SourceLink path={row.path} /> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-border/60 md:hidden">
            {listed.results.map((row) => (
              <li key={row.id} className="grid gap-0.5 px-4 py-3 text-sm">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-medium text-strong">{row.what}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{row.minutes === null ? "Included" : `${row.minutes} min`}</span>
                </span>
                <span className="text-xs text-muted-foreground">
                  {row.agentName} · {dateTimeIn(row.completedAt, tz)}
                  {row.subject ? ` · ${row.subject}` : ""}
                </span>
                {row.path ? <SourceLink path={row.path} /> : null}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-5">
        <span>
          Showing {count(listed.results.length)}
          {listed.status === "Exhausted" ? " (all of it)" : " so far"}. Effort uses your current assumptions.
        </span>
        {listed.status === "CanLoadMore" || listed.status === "LoadingMore" ? (
          <Button size="sm" variant="outline" loading={listed.status === "LoadingMore"} onClick={() => listed.loadMore(PAGE)}>
            Show more
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function SourceLink({ path }: { path: string }) {
  return (
    <Link href={path} className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 underline-offset-4 hover:underline">
      Open
      <ExternalLink aria-hidden className="size-3" />
    </Link>
  );
}

// ── F. Next steps ─────────────────────────────────────────────────────────────────────────────────────

function NextSteps({ steps }: { steps: View["nextSteps"] }) {
  return (
    <section aria-labelledby="impact-next" className="grid gap-3">
      <h3 id="impact-next" className="text-base font-semibold text-strong">
        Help your agents do more
      </h3>
      <ul className="grid gap-2 sm:grid-cols-3">
        {steps.map((step) => (
          <li key={step.id}>
            <Link href={step.href} className="flex h-full flex-col gap-1 rounded-2xl border border-border bg-card p-4 transition-colors hover:border-brand-500/40">
              <span className="text-sm font-semibold text-strong">{step.title}</span>
              <span className="text-xs text-muted-foreground">{step.detail}</span>
              <span className="mt-auto inline-flex items-center gap-1 pt-2 text-xs font-medium text-brand-600">
                Go there <ArrowRight aria-hidden className="size-3" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ── Assumptions ───────────────────────────────────────────────────────────────────────────────────────

function AssumptionsDrawer({ open, onOpenChange, view, whatIf, onWhatIf }: { open: boolean; onOpenChange: (open: boolean) => void; view: View; whatIf: Overrides | null; onWhatIf: (next: Overrides | null) => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.impact.saveAssumptions);
  const { busy, error, run } = useRun();
  const a = view.assumptions;
  const base = useMemo(() => ({ minutes: Object.fromEntries(a.tasks.map((task) => [task.id, task.minutes])), rates: Object.fromEntries(a.rates.map((rate) => [rate.role, rate.cents])) }), [a]);
  const [minutes, setMinutes] = useState<Record<string, string>>({});
  const [rates, setRates] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState<number | null>(null);

  const draftMinutes = { ...base.minutes, ...Object.fromEntries(Object.entries(minutes).map(([id, value]) => [id, Number(value)])) };
  const draftRates = { ...base.rates, ...Object.fromEntries(Object.entries(rates).map(([role, value]) => [role, Math.round(Number(value) * 100)])) };
  const problem =
    Object.entries(minutes).some(([, value]) => !/^\d+$/.test(value) || Number(value) > a.limits.maxMinutes) ? `Minutes must be whole numbers from 0 to ${a.limits.maxMinutes}.` : Object.entries(rates).some(([, value]) => !/^\d+(\.\d{1,2})?$/.test(value) || Number(value) * 100 > a.limits.maxRateCents) ? `Hourly rates must be from $0 to $${a.limits.maxRateCents / 100}.` : null;
  const changed = Object.keys(minutes).length > 0 || Object.keys(rates).length > 0;
  const editable = a.tasks.filter((task) => task.editable);
  const byAgent = [...new Set(a.tasks.map((task) => task.agentName))];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetPopup side="right" className="max-w-[32rem] bg-card p-0">
        <div className="border-b border-border py-3 pr-12 pl-4">
          <SheetTitle className="text-sm font-semibold text-strong">Assumptions behind the estimates</SheetTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {a.mode === "what_if" ? "Showing a what-if; nothing is saved." : a.version ? `Version ${a.version}, in force from ${new Date(a.effectiveAt!).toLocaleDateString()}.` : "Selestial's starting values. Change them to match your company."}
          </p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          <p className="text-sm text-muted-foreground">Estimated hours are the number of tasks times the minutes each would take a person, divided by 60. Labor cost is those hours times the hourly rate. These are modeling assumptions, not measured time and not market benchmarks.</p>

          <h4 className="mt-5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Hourly rates</h4>
          <ul className="mt-2 grid gap-3">
            {a.rates.map((rate) => (
              <li key={rate.role} className="grid gap-1">
                <label className="flex items-center justify-between gap-3 text-sm text-strong">
                  {rate.label}
                  <span className="flex items-center gap-1 text-muted-foreground">
                    $
                    <input inputMode="decimal" aria-label={`${rate.label}, dollars per hour`} value={rates[rate.role] ?? String(rate.cents / 100)} onChange={(event) => setRates((prev) => ({ ...prev, [rate.role]: event.target.value }))} className="h-8 w-20 rounded-lg border border-border bg-background px-2 text-right text-sm text-strong tabular-nums" />
                    /h
                  </span>
                </label>
                <p className="text-xs text-muted-foreground">
                  {rate.rationale}{" "}
                  <a href={rate.source.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-strong">
                    Source
                  </a>
                </p>
              </li>
            ))}
          </ul>

          <h4 className="mt-6 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Minutes per task</h4>
          {byAgent.map((name) => (
            <div key={name} className="mt-3">
              <p className="text-sm font-semibold text-strong">{name}</p>
              <ul className="mt-1 grid gap-2">
                {a.tasks
                  .filter((task) => task.agentName === name)
                  .map((task) => (
                    <li key={task.id} className="grid gap-0.5">
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="min-w-0 text-strong">
                          {task.label}
                          {task.kind === "outcome" ? <span className="ml-1.5 text-[11px] text-brand-700">Outcome</span> : null}
                        </span>
                        {task.editable ? (
                          <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
                            <input inputMode="numeric" aria-label={`${task.label}, minutes`} value={minutes[task.id] ?? String(task.minutes)} onChange={(event) => setMinutes((prev) => ({ ...prev, [task.id]: event.target.value }))} className="h-8 w-16 rounded-lg border border-border bg-background px-2 text-right text-sm text-strong tabular-nums" />
                            min
                          </span>
                        ) : (
                          <span className="shrink-0 text-xs text-muted-foreground">Included in {task.includedIn?.toLowerCase()}</span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {task.rationale}
                        {task.editable && task.minutes !== task.defaultMinutes ? ` Selestial's starting value: ${task.defaultMinutes} min.` : ""}
                      </p>
                    </li>
                  ))}
              </ul>
            </div>
          ))}

          <h4 className="mt-6 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Never counted</h4>
          <ul className="mt-2 grid list-disc gap-1 pl-5 text-xs text-muted-foreground">
            {a.excluded.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>

          {a.history.length ? (
            <>
              <h4 className="mt-6 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Saved versions</h4>
              <ul className="mt-2 grid gap-1 text-xs text-muted-foreground">
                {a.history.map((row) => (
                  <li key={row.version}>
                    Version {row.version} · {new Date(row.effectiveAt).toLocaleDateString()}
                    {row.note ? ` · ${row.note}` : ""}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-muted-foreground">Saving adds a version. Earlier versions are kept, so a past period can be shown as it was.</p>
            </>
          ) : null}
          <p className="mt-6 text-[11px] text-muted-foreground">Task definitions: {a.registryVersion}. {editable.length} of {a.tasks.length} tasks have their own minutes.</p>
        </div>
        <div className="grid gap-2 border-t border-border px-4 py-3">
          {problem ? <p className="text-xs text-destructive-foreground">{problem}</p> : null}
          {saved ? <p className="text-xs text-strong">Saved as version {saved}.</p> : null}
          <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} placeholder="Note for this version (optional)" aria-label="Note for this version" className="h-8 rounded-lg border border-border bg-background px-2 text-sm" />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!changed || problem !== null}
              onClick={() => {
                const diff: Overrides = {
                  minutes: Object.fromEntries(Object.entries(draftMinutes).filter(([id, value]) => value !== base.minutes[id])),
                  rates: Object.fromEntries(Object.entries(draftRates).filter(([role, value]) => value !== base.rates[role])),
                };
                onWhatIf({ minutes: { ...whatIf?.minutes, ...diff.minutes }, rates: { ...whatIf?.rates, ...diff.rates } });
                setMinutes({});
                setRates({});
              }}
            >
              Try without saving
            </Button>
            <Button
              size="sm"
              loading={busy}
              disabled={(!changed && !whatIf) || problem !== null}
              onClick={() =>
                void run(async () => {
                  const editableIds = new Set(editable.map((task) => task.id));
                  const result = await save({ companyId, minutes: Object.fromEntries(Object.entries(draftMinutes).filter(([id]) => editableIds.has(id))), rates: draftRates, ...(note.trim() ? { note: note.trim() } : {}) });
                  setSaved(result.version);
                  setMinutes({});
                  setRates({});
                  setNote("");
                  onWhatIf(null);
                })
              }
            >
              Save as new version
            </Button>
            {changed || whatIf ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setMinutes({});
                  setRates({});
                  onWhatIf(null);
                }}
              >
                Reset
              </Button>
            ) : null}
          </div>
          <FormError message={error} />
        </div>
      </SheetPopup>
    </Sheet>
  );
}
