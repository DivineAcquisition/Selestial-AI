"use client";

/**
 * Results by revision (docs/workflows/14-results-and-rollout.md), the same on every workflow screen: what happened to
 * the work each published revision started in the last 90 days, counted from the agent's own records. A rate is shown
 * only once a revision has enough finished starts, and a comparison between two revisions says what happened while
 * each ran, never that the change caused it. Owners and Managers see it; it reads and changes nothing else.
 */
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { useCompany } from "@/components/app/company";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { money } from "@/lib/app/format";

import { api } from "../../../../convex/_generated/api";
import { MIN_SAMPLE, type Rate, type RevisionResult } from "../../../../convex/lib/workflows/measure";

type Data = NonNullable<FunctionReturnType<typeof api.workflowsResults.results>>;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const percent = (rate: number) => `${Math.round(rate * 100)}%`;

function rateWords(value: Rate): string {
  if (value.of === 0) return "None finished yet";
  return value.rate === null ? `${value.count} of ${value.of} (a rate after ${MIN_SAMPLE})` : `${percent(value.rate)} (${value.count} of ${value.of})`;
}

function hours(value: number): string {
  if (value < 1) return "under an hour";
  if (value < 48) return plural(Math.round(value), "hour", "hours");
  return plural(Math.round(value / 24), "day", "days");
}

/** `show`: false for people who only view the workflow; the panel then isn't drawn and nothing is read. */
export function WorkflowResults({ workflow, liveRevision, show }: { workflow: string; liveRevision: number; show: boolean }) {
  const { companyId } = useCompany();
  const data = useQuery(api.workflowsResults.results, show ? { companyId, workflow } : "skip");
  if (!show || data === null) return null;
  return (
    <Panel title="Results">
      {data === undefined ? <Skeleton className="h-24 w-full" /> : <ResultsBody data={data} liveRevision={liveRevision} />}
    </Panel>
  );
}

function ResultsBody({ data, liveRevision }: { data: Data; liveRevision: number }) {
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">What happened to the work each published revision started in the last {data.windowDays} days, counted from the agent’s own records. Work stays with the revision it started under.</p>
      {data.partial ? <p className="rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-xs text-strong">There were more records than one look reads, so these counts are the earliest 500 of a kind and the real numbers are higher.</p> : null}
      {data.comparison ? (
        <div className="rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-sm" role="status">
          <p className="flex flex-wrap items-center gap-2 font-medium text-strong">
            Revision {data.comparison.newer} against {data.comparison.older}
            <Badge variant={data.comparison.clear ? "success" : "outline"} size="sm">
              {data.comparison.clear ? "Clear difference" : "No clear difference"}
            </Badge>
          </p>
          <p className="mt-1 text-muted-foreground">{data.comparison.words}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            The difference could be anywhere from {data.comparison.low} to {data.comparison.high} points (95% interval).
          </p>
        </div>
      ) : null}
      {data.thin ? <p className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{data.thin}</p> : null}
      {data.revisions.length ? (
        <ul className="grid gap-2" aria-label="Results by revision">
          {data.revisions.map((row) => (
            <RevisionCard key={row.revision} row={row} outcomeWords={data.outcomeWords} live={row.revision === liveRevision} />
          ))}
        </ul>
      ) : null}
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer text-sm text-strong">How these are counted</summary>
        <dl className="mt-2 grid gap-1.5">
          {(
            [
              ["Started", data.definitions.starts],
              [data.outcomeWords, data.definitions.outcome],
              ["Window", data.definitions.window],
              ["Counted once", data.definitions.dedupe],
              ["Cost", data.definitions.cost],
            ] as const
          ).map(([term, words]) => (
            <div key={term}>
              <dt className="inline font-medium text-strong">{term}: </dt>
              <dd className="inline">{words}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

function RevisionCard({ row, outcomeWords, live }: { row: RevisionResult; outcomeWords: string; live: boolean }) {
  const facts: [string, string][] = [
    ["Started", String(row.starts)],
    ["Still running", String(row.open)],
    ["Finished", String(row.finished)],
    ["Came to a person", String(row.unresolved)],
    ["Stopped early", String(row.stopped)],
    [outcomeWords, rateWords(row.outcome)],
  ];
  if (row.replies) facts.push(["Answered", rateWords(row.replies)]);
  facts.push(["Messages sent", String(row.messages)]);
  if (row.costCents !== null) facts.push(["Cost, estimated", money(row.costCents)]);
  if (row.approval) facts.push(["Time to approve", row.approval.medianHours === null ? "No decisions yet" : `${hours(row.approval.medianHours)}, the middle of ${plural(row.approval.decisions, "decision", "decisions")}`]);
  return (
    <li className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm">
      <p className="flex flex-wrap items-center gap-2 font-medium text-strong">
        Revision {row.revision}
        {live ? (
          <Badge variant="outline" size="sm">
            Live
          </Badge>
        ) : null}
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
        {facts.map(([term, value]) => (
          <div key={term} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{term}</dt>
            <dd className="text-strong tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}
