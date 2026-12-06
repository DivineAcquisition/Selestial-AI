"use client";

/**
 * Staff › dashboard › Business at a glance (convex/platformMetrics.ts). Counts only: no provider cost, margin or
 * customer content, which stay in Account Economics for staff admins. Every number says what it counts, and a
 * number read up to a bound says so instead of passing a partial count off as the whole.
 */
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { Panel } from "@/components/app/shell";
import { Skeleton } from "@/components/ui/skeleton";
import { StatTile } from "@/components/staff/ui";

import { api } from "../../../convex/_generated/api";

export type PlatformMetrics = FunctionReturnType<typeof api.platformMetrics.overview>;

const PLAN_LABEL: Record<string, string> = { operate: "Operate", expand: "Expand", recruiter: "Recruiter", none: "No verified plan" };
const OUTCOME_LABEL: Record<string, string> = { approved: "approved", changed: "changed", skipped: "skipped", expired: "left to expire" };

function atLeast(value: number, capped: boolean) {
  return capped ? `${value}+` : value;
}

export function PlatformMetricsView({ data }: { data: PlatformMetrics }) {
  const { companies, activation, agentProposals } = data;
  const agents = Object.entries(agentProposals.last30Days).filter(([, counts]) => Object.keys(counts).length > 0);
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Live companies" value={atLeast(companies.live, companies.capped)} hint={`${companies.newLast30Days} new in the last 30 days`} />
        <StatTile label="Activation" value={activation.cohort ? `${activation.scheduledAVisit} of ${activation.cohort}` : "—"} hint={activation.definition} />
        <StatTile label="Proposals waiting" value={atLeast(agentProposals.pendingNow, agentProposals.capped)} hint="Agent proposals waiting on a person now" />
        <StatTile label="By plan" value={Object.entries(companies.byPlan).filter(([, count]) => count > 0).map(([plan, count]) => `${PLAN_LABEL[plan] ?? plan} ${count}`).join(" · ") || "—"} />
      </div>
      <div className="grid gap-1.5 text-sm">
        <p className="font-medium text-strong">What people did with agent proposals, last 30 days</p>
        {agents.length ? (
          <ul className="grid gap-1 text-muted-foreground">
            {agents.map(([agent, counts]) => (
              <li key={agent}>
                <span className="font-medium text-strong capitalize">{agent.replace("-", " ")}</span>:{" "}
                {Object.entries(counts).map(([outcome, count]) => `${count} ${OUTCOME_LABEL[outcome] ?? outcome}`).join(", ")}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">No proposals were decided in the last 30 days.</p>
        )}
        <p className="text-xs text-muted-foreground">{agentProposals.definition}{agentProposals.capped ? " Read up to a limit, so these are at least the numbers shown." : ""}</p>
      </div>
    </div>
  );
}

export function PlatformMetricsPanel() {
  const data = useQuery(api.platformMetrics.overview, {});
  return (
    <Panel title="Business at a glance">
      {data === undefined ? <Skeleton className="h-32" /> : <PlatformMetricsView data={data} />}
    </Panel>
  );
}
