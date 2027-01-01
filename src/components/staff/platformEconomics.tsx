"use client";

/**
 * Staff › Platform Economics (convex/platformEconomics.ts). Admins only; the server refuses everyone else. Three views:
 * companies against the monthly AI limit, customers over time, and plans and work. In the last, plans are at their
 * SIMULATED margins, the cost record's MEASURED and ESTIMATED costs by agent, model and task, the cost governor and what
 * the record is missing. A simulated margin is labelled as one and is never shown as a result.
 */
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { PageHeader, Panel } from "@/components/app/shell";
import { CompanyEconomics } from "@/components/staff/company-economics";
import { CustomerEconomics } from "@/components/staff/customer-economics";
import { FilterTabs } from "@/components/staff/ui";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";

type Data = FunctionReturnType<typeof api.platformEconomics.overview>;
type Bucket = Data["measured"]["agents"][number];

const usd = (cents: number | null) => (cents === null ? "Unknown" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100));
const pct = (bps: number | null) => (bps === null ? "n/a" : `${(bps / 100).toFixed(1)}%`);
const when = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const STATUS_TONE: Record<string, "success" | "warning" | "error" | "secondary"> = {
  Exceptional: "success",
  Excellent: "success",
  Target: "success",
  Acceptable: "warning",
  "Optimization required": "warning",
  "High risk": "error",
  Critical: "error",
  "Loss-making": "error",
};

function Status({ label }: { label: string }) {
  return <Badge variant={STATUS_TONE[label] ?? "secondary"}>{label}</Badge>;
}

function Label({ children }: { children: string }) {
  return <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{children}</span>;
}

type View = "companies" | "customers" | "plans";
const VIEWS = [
  { value: "companies", label: "Companies" },
  { value: "customers", label: "Customers" },
  { value: "plans", label: "Plans and work" },
] as const;

function monthChoices(): { value: string; label: string }[] {
  const now = new Date();
  return Array.from({ length: 12 }, (_, back) => {
    const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    return { value: at.toISOString().slice(0, 7), label: at.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) };
  });
}

export function PlatformEconomics() {
  const [view, setView] = useState<View>("companies");
  const [days, setDays] = useState(30);
  const [choices] = useState(monthChoices);
  const [month, setMonth] = useState(choices[0]!.value);
  const field = "h-8 rounded-lg border border-border bg-background px-2 text-sm max-sm:h-11 max-sm:text-base";
  return (
    <>
      <PageHeader
        title="Platform economics"
        lead="What each company pays, what it costs to serve, and what is left. Admins only."
        actions={
          <div className="flex flex-wrap items-center gap-3">
            {view === "companies" ? (
              <select className={field} value={month} onChange={(event) => setMonth(event.target.value)} aria-label="Month">
                {choices.map((row) => (
                  <option key={row.value} value={row.value}>
                    {row.label}
                  </option>
                ))}
              </select>
            ) : view === "plans" ? (
              <select className={field} value={days} onChange={(event) => setDays(Number(event.target.value))} aria-label="Window">
                {[7, 30, 90].map((value) => (
                  <option key={value} value={value}>
                    Last {value} days
                  </option>
                ))}
              </select>
            ) : null}
            <Link href="/staff/economics" className="text-sm font-medium text-brand-600 hover:underline">
              Account economics
            </Link>
          </div>
        }
      />
      <FilterTabs className="mb-4 w-fit" label="View" value={view} onChange={setView} options={VIEWS} />
      {view === "companies" ? <CompanyEconomics month={month} /> : view === "customers" ? <CustomerEconomics /> : <Plans days={days} />}
    </>
  );
}

function Plans({ days }: { days: number }) {
  const data = useQuery(api.platformEconomics.overview, { days });
  return data === undefined ? <Skeleton className="h-96 rounded-2xl" /> : <Body data={data} />;
}

function Body({ data }: { data: Data }) {
  const paid = data.offers.filter((offer) => offer.revenueCents > 0);
  const acquisition = data.offers.filter((offer) => offer.revenueCents === 0);
  const below = paid.filter((offer) => offer.today.marginBps !== null && offer.today.marginBps < data.targets.floorBps);
  return (
    <div className="grid gap-5">
      <Panel title="Summary">
        <ul className="grid gap-1 text-sm">
          <li>
            Target gross margin {pct(data.targets.targetLowBps)}–{pct(data.targets.targetHighBps)}, floor {pct(data.targets.floorBps)}, stretch {pct(data.targets.stretchBps)}. Gross margin excludes support.
          </li>
          <li>
            <Label>Simulated</Label> {below.length} of {paid.length} paid offers are below the floor at today&apos;s routing: {below.map((offer) => offer.name).join(", ") || "none"}.
          </li>
          <li>
            <Label>Measured</Label> {data.measured.total.calls.toLocaleString()} model calls in the last {data.days} days, {usd(data.measured.total.knownCents)} of known cost, {data.measured.total.unknownCalls.toLocaleString()} with an unknown cost.
            {data.measured.truncated ? " More rows than one read holds: incomplete." : ""}
          </li>
          <li>
            Cost governor: <strong>{data.governor.mode}</strong>
            {data.governor.mode === "off" ? " (nothing is recorded: COST_GOVERNOR=off. Remove it, or set observe, to start watching)." : "."}
          </li>
        </ul>
      </Panel>

      <Panel title="Plans and offers" flush>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th className="px-4 py-2 font-medium">Offer</th>
                <th className="px-2 py-2 text-right font-medium">Price</th>
                <th className="px-2 py-2 text-right font-medium">AI cost today</th>
                <th className="px-2 py-2 text-right font-medium">Margin today</th>
                <th className="px-2 py-2 font-medium">Status today</th>
                <th className="px-2 py-2 text-right font-medium">Incl. support</th>
                <th className="px-2 py-2 text-right font-medium">Every lever on</th>
                <th className="px-4 py-2 font-medium">Status, levers on</th>
              </tr>
            </thead>
            <tbody>
              {paid.map((offer) => (
                <tr key={offer.id} className="border-b border-border/60 last:border-b-0">
                  <td className="px-4 py-2">
                    <span className="font-medium text-strong">{offer.name}</span>
                    <span className="block text-xs text-muted-foreground">{offer.onSale ? "On sale" : "Not on sale"}</span>
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{usd(offer.revenueCents)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{usd(offer.today.aiCents)}</td>
                  <td className="px-2 py-2 text-right font-medium tabular-nums">{pct(offer.today.marginBps)}</td>
                  <td className="px-2 py-2">
                    <Status label={offer.today.status} />
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{pct(offer.today.inclSupportBps)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{pct(offer.optimized.marginBps)}</td>
                  <td className="px-4 py-2">
                    <Status label={offer.optimized.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
          <Label>Simulated</Label> A month with agent runtime runs, from assumed task shapes and volumes at verified model rates ({data.versions.simulator}, {data.versions.prices}). The full simulation is in docs/economics/06-plan-margin-simulation.md.
        </p>
      </Panel>

      <Panel title="Acquisition offers (no revenue: cost only)" flush>
        <table className="w-full text-sm">
          <tbody>
            {acquisition.map((offer) => (
              <tr key={offer.id} className="border-b border-border/60 last:border-b-0">
                <td className="px-4 py-2 font-medium text-strong">{offer.name}</td>
                <td className="px-2 py-2 text-right tabular-nums">{usd(offer.today.aiCents)} AI cost today</td>
                <td className="px-4 py-2 text-right tabular-nums">{usd(offer.optimized.aiCents)} with every lever on</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Panel title={`Plans now: list revenue against measured AI cost, last ${data.days} days`} flush>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-4 py-2 font-medium">Plan</th>
              <th className="px-2 py-2 text-right font-medium">Companies</th>
              <th className="px-2 py-2 text-right font-medium">List revenue</th>
              <th className="px-2 py-2 text-right font-medium">Known AI cost</th>
              <th className="px-2 py-2 text-right font-medium">Unknown-cost calls</th>
              <th className="px-2 py-2 text-right font-medium">AI margin</th>
              <th className="px-4 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {data.plans.map((plan) => (
              <tr key={plan.plan} className="border-b border-border/60 last:border-b-0">
                <td className="px-4 py-2 font-medium text-strong">{plan.plan === "none" ? "No plan" : plan.plan}</td>
                <td className="px-2 py-2 text-right tabular-nums">{plan.companies}</td>
                <td className="px-2 py-2 text-right tabular-nums">{usd(plan.windowRevenueCents)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{usd(plan.aiKnownCents)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{plan.aiUnknownCalls}</td>
                <td className="px-2 py-2 text-right tabular-nums">{pct(plan.aiMarginBps)}</td>
                <td className="px-4 py-2">
                  <Status label={plan.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
          <Label>Estimated</Label> List price for the window, not money collected, and AI cost only (no fees or infrastructure). Collected revenue and full margins per company are in Account economics.
        </p>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Buckets title="AI cost by agent" rows={data.measured.agents} />
        <Buckets title="AI cost by model" rows={data.measured.models} />
        <Buckets title="AI cost by task" rows={data.measured.tasks} />
        <Buckets title="AI cost by feature" rows={data.measured.features} />
      </div>

      <Panel title={`Cost governor · ${data.governor.month} · ${data.governor.mode}`}>
        <div className="grid gap-3 text-sm">
          <div className="flex flex-wrap gap-2">
            {data.governor.thresholds.map((row) => (
              <span key={String(row.thresholdBps)} className="rounded-lg border border-border px-2 py-1 tabular-nums">
                {row.thresholdBps === null ? "Under 50%" : `≥ ${row.thresholdBps / 100}%`}: {row.companies}
              </span>
            ))}
          </div>
          {data.governor.events.length ? (
            <ul className="grid gap-1 text-xs text-muted-foreground">
              {data.governor.events.map((event, index) => (
                <li key={index}>
                  {when(event.at)} · {event.kind === "deferred" ? `deferred ${event.work}` : `crossed ${pct(event.thresholdBps)}`} · {event.mode} · {event.reason}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">No governor events yet.</p>
          )}
          <p className="text-xs text-muted-foreground">The governor never refuses or degrades work a person asked for or paid for. In enforce mode it only lets Selestial&apos;s own daily sweeps wait for the next day.</p>
        </div>
      </Panel>

      <Panel title="Data quality">
        <ul className="grid gap-1 text-sm">
          <li>{data.quality.unknownCostCalls.toLocaleString()} calls with an unknown cost (never counted as zero)</li>
          <li>{data.quality.untaggedCalls.toLocaleString()} agent calls without an agent tag</li>
          <li>{data.quality.noRateVersionCalls.toLocaleString()} estimates without a rate version</li>
        </ul>
        <p className="mt-3 text-xs font-medium text-strong">Not measured yet</p>
        <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
          {data.quality.notMeasured.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">{data.quality.note}</p>
      </Panel>
    </div>
  );
}

function Buckets({ title, rows }: { title: string; rows: Bucket[] }) {
  return (
    <Panel title={title} flush>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-muted-foreground">No model calls in this window.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-2 py-2 text-right font-medium">Calls</th>
              <th className="px-2 py-2 text-right font-medium">Known cost</th>
              <th className="px-4 py-2 text-right font-medium">Unknown</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 15).map((row) => (
              <tr key={row.key} className="border-b border-border/60 last:border-b-0">
                <td className="max-w-[14rem] truncate px-4 py-1.5" title={row.key}>
                  {row.key}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{row.calls.toLocaleString()}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{usd(row.knownCents)}</td>
                <td className={cn("px-4 py-1.5 text-right tabular-nums", row.unknownCalls ? "text-warning-foreground" : "")}>{row.unknownCalls}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}
