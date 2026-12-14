"use client";

/**
 * Staff › Finance › a company › Effective access (convex/staffAccess.ts): what the company can use and why, from the same
 * answers its own screens and the server read. Read only: nothing here grants, overrides or changes access.
 */
import { useQuery } from "convex/react";

import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

const words = (value: string) => value.replace(/_/g, " ");
const day = (at: number | null) => (at ? new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0 }).format(cents / 100);

const STATE_TONE: Record<string, "success" | "outline" | "warning"> = { included: "success", awaiting_setup: "warning", open: "warning", needs_plan: "warning" };

export function EffectiveAccess({ companyId }: { companyId: Id<"companies"> }) {
  const data = useQuery(api.staffAccess.effectiveAccess, { companyId });
  if (data === undefined) return <Skeleton className="h-48 rounded-2xl" />;
  if (data === null) return null;
  return (
    <Panel title="Effective access">
      <div className="grid gap-4 text-sm">
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Verified plan</dt>
            <dd className="text-strong">{data.plan ? `${data.plan.name} · ${usd(data.plan.monthlyCents)} list` : "None"}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Billing variant</dt>
            <dd className="text-strong">{data.autumnPlanId ?? "—"}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Lifecycle</dt>
            <dd className="text-strong">{words(data.lifecycle)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Last billing sync</dt>
            <dd className={data.sync?.stale ? "text-warning-foreground" : "text-strong"}>{data.sync ? `${day(data.sync.at)}${data.sync.stale ? " (stale)" : ""}` : "Never"}</dd>
          </div>
          {data.sync?.problem ? <p className="text-warning-foreground sm:col-span-2">Sync problem: {data.sync.problem}</p> : null}
          {!data.plan ? <p className="text-muted-foreground sm:col-span-2">No verified plan: {data.noPlanRule === "needs_plan" ? "nothing is open until a plan is confirmed." : "open as before (no live billing rule here)."}</p> : null}
        </dl>

        <div>
          <p className="mb-1.5 text-xs font-semibold text-muted-foreground">Agents</p>
          <ul className="grid gap-1">
            {data.agents.map((row) => (
              <li key={row.agent} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border py-1 last:border-0">
                <span className="min-w-0">
                  <span className="font-medium text-strong">{row.name}</span> <span className="text-muted-foreground">· {row.reason}</span>
                </span>
                <Badge variant={STATE_TONE[row.state] ?? "outline"}>{words(row.state)}{row.target ? ` · ${row.target}` : ""}</Badge>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <p className="mb-1.5 text-xs font-semibold text-muted-foreground">Plan features</p>
          <ul className="grid gap-1">
            {data.features.map((row) => (
              <li key={row.feature} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border py-1 last:border-0">
                <span className="text-strong">{row.name}</span>
                <span className={row.ok ? "text-success-foreground" : "text-muted-foreground"}>{row.reason}</span>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <p className="mb-1.5 text-xs font-semibold text-muted-foreground">Grants</p>
          {data.bonuses.length === 0 ? (
            <p className="text-muted-foreground">None.</p>
          ) : (
            <ul className="grid gap-1">
              {data.bonuses.map((bonus) => (
                <li key={`${bonus.agent}:${bonus.reason}`} className="text-strong">
                  {bonus.agent} · {words(bonus.reason)}
                  {bonus.version ? ` (${bonus.version})` : ""} · since {day(bonus.since)}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <p className="mb-1.5 text-xs font-semibold text-muted-foreground">Limits {data.limits.exemption ? `· exempt since ${day(data.limits.exemption.since)} (${data.limits.exemption.source})` : data.limits.inForceSince ? `· in force since ${day(data.limits.inForceSince)}` : "· not in force yet"}</p>
          <ul className="grid gap-1">
            {data.limits.rows.map((row) => (
              <li key={row.resource} className="flex justify-between gap-2">
                <span className="text-strong">{words(row.resource)}</span>
                <span className={row.limit !== null && row.used > row.limit ? "text-warning-foreground tabular-nums" : "tabular-nums text-muted-foreground"}>
                  {row.used} used{row.limit !== null ? ` of ${row.limit}` : row.planLimit !== null ? ` (plan allows ${row.planLimit}, not applied)` : ""}
                </span>
              </li>
            ))}
            <li className="flex justify-between gap-2">
              <span className="text-strong">running objectives</span>
              <span className="tabular-nums text-muted-foreground">{data.limits.objectives.limit !== null ? `limit ${data.limits.objectives.limit}${data.limits.objectives.over ? " · over" : ""}` : "not limited"}</span>
            </li>
          </ul>
        </div>
      </div>
    </Panel>
  );
}
