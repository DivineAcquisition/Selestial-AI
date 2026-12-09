"use client";

/**
 * Staff › Intelligence (convex/intelligence/api.ts `staffOverview`). How the intelligence layer is doing across
 * companies: the situations it found, the work agents handed each other, the decisions it recorded and the runtime
 * runs still working. Counts only: no company's name, titles or evidence. A count read up to a limit says so.
 */
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { PageHeader, Panel } from "@/components/app/shell";
import { Skeleton } from "@/components/ui/skeleton";
import { ImprovementPanels } from "@/components/staff/improvement";
import { StatTile } from "@/components/staff/ui";

import { api } from "../../../convex/_generated/api";

export type IntelligenceOverview = FunctionReturnType<typeof api.intelligence.api.staffOverview>;

const STATE_LABEL: Record<string, string> = { acted: "handed off", awaiting_owner: "waiting on the Owner", observed: "watched or told", held: "held for a full read", declined: "declined" };
const CHECK_LABEL: Record<string, string> = {
  passed: "every step passed",
  requires_approval: "waiting on approval",
  missing_information: "missing information",
  needs_correction: "needs correction",
  blocked: "blocked",
  execution_failed: "a step failed",
};
const RUN_LABEL: Record<string, string> = { queued: "queued", running: "running", waiting_approval: "waiting on approval" };
const AGENT_LABEL = (agent: string) => agent.charAt(0).toUpperCase() + agent.slice(1);

function line(counts: Record<string, number>, labels: Record<string, string> = {}) {
  const parts = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([key, n]) => `${n} ${labels[key] ?? key}`);
  return parts.length ? parts.join(" · ") : "none";
}

const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(micros > 0 && micros < 10_000 ? 4 : 2)}`;

export function IntelligenceView({ data }: { data: IntelligenceOverview }) {
  const { situations, handoffs, decisions, runs } = data;
  const atLeast = (value: number, capped: boolean) => (capped ? `${value}+` : value);
  const liveHandoffs = handoffs.live.reduce((sum, lane) => sum + lane.count, 0);
  const activeRuns = Object.values(runs.active).reduce((sum, n) => sum + n, 0);
  const waitedDays = handoffs.oldestLiveAt === null ? null : Math.floor((data.asOf - handoffs.oldestLiveAt) / 86_400_000);
  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Open situations" value={atLeast(situations.open, data.capped)} hint={`At ${situations.companies} ${situations.companies === 1 ? "company" : "companies"}`} tone={situations.bySeverity.critical ? "warning" : "neutral"} />
        <StatTile label="Waiting on an Owner" value={situations.needsOwner} hint="At Ask me first, decided on Home" />
        <StatTile label="Live handoffs" value={liveHandoffs} hint={waitedDays === null ? "None open" : `Oldest open ${waitedDays === 0 ? "today" : `${waitedDays} ${waitedDays === 1 ? "day" : "days"}`}`} />
        <StatTile label="Runtime runs working" value={activeRuns} hint={runs.stale ? `${runs.stale} running without a heartbeat for 10 minutes` : "None stalled"} tone={runs.stale ? "danger" : "neutral"} />
      </div>

      <Panel title="Situations">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <Row label="By severity" value={line(situations.bySeverity)} />
          <Row label="What Selestial did" value={line(situations.byState, STATE_LABEL)} />
          <Row label="Reliability of the evidence" value={line(situations.byReliability)} />
          <Row label="Short in one area only" value={`${situations.areaOnly}, where the team's total fits`} />
          <Row label="Short for one skill only" value={`${situations.skillOnly}, where the team's total fits`} />
          <Row label="Closed in the last 7 days" value={`${situations.closedThisWeek.resolved} resolved · ${situations.closedThisWeek.dismissed} dismissed by the Owner`} />
        </dl>
      </Panel>

      <Panel title="Handoffs between agents">
        {handoffs.live.length ? (
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1 font-normal">From</th>
                <th scope="col" className="py-1 font-normal">To</th>
                <th scope="col" className="py-1 font-normal">Contract</th>
                <th scope="col" className="py-1 font-normal">Open</th>
              </tr>
            </thead>
            <tbody>
              {handoffs.live.map((lane) => (
                <tr key={`${lane.from}:${lane.to}:${lane.kind}`} className="border-t border-border/60">
                  <td className="py-1 text-strong">{AGENT_LABEL(lane.from)}</td>
                  <td className="py-1 text-strong">{AGENT_LABEL(lane.to)}</td>
                  <td className="py-1">{lane.kind.replace(/_/g, " ")}</td>
                  <td className="py-1 font-medium text-strong">{lane.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-muted-foreground">No handoff is open.</p>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          {handoffs.withRun} of the open handoffs started a runtime run; the rest wait in the receiving agent&apos;s queue. Closed in the last 7 days: {line(handoffs.closedThisWeek)}.
        </p>
      </Panel>

      <Panel title="Decision records, last 7 days">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <Row label="Recorded" value={`${atLeast(decisions.thisWeek, decisions.capped)}`} />
          <Row label="By agent" value={line(Object.fromEntries(Object.entries(decisions.byAgent).map(([k, n]) => [AGENT_LABEL(k), n])))} />
          <Row label="Worst step in each" value={line(decisions.byCheck, CHECK_LABEL)} />
          <Row label="Reasoning level" value={line(Object.fromEntries(Object.entries(decisions.byLevel).map(([k, n]) => [`at level ${k}`, n])))} />
          <Row label="Compute" value={decisions.costMicros === null ? line(decisions.byTier) : `${line(decisions.byTier)} · ${dollars(decisions.costMicros)} of model cost`} />
          <Row label="Resting on an assumption" value={`${decisions.withAssumptions}`} />
        </dl>
      </Panel>

      <Panel title="Runtime runs still working">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <Row label="By state" value={line(runs.active, RUN_LABEL)} />
          <Row label="By agent" value={line(Object.fromEntries(Object.entries(runs.byAgent).map(([k, n]) => [AGENT_LABEL(k), n])))} />
          <Row label="Reasoning level" value={line(Object.fromEntries(Object.entries(runs.byLevel).map(([k, n]) => [k === "not recorded" ? "not recorded (older runs)" : `at level ${k}`, n])))} />
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">Finished runs, their steps and cost are in each company&apos;s agent pages. Each run records the reasoning level the router gave it.</p>
      </Panel>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-strong">{value}</dd>
    </div>
  );
}

export function IntelligencePanel() {
  const data = useQuery(api.intelligence.api.staffOverview, {});
  return (
    <>
      <PageHeader title="Intelligence" lead="What the intelligence layer found and did across companies. Counts only: no company's details." />
      <div className="grid gap-5">
        {data === undefined ? <Skeleton className="h-64 rounded-2xl" /> : <IntelligenceView data={data} />}
        <ImprovementPanels />
      </div>
    </>
  );
}
