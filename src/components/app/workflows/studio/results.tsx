"use client";

/** What a workflow did, in the owner's words. convex/lib/workflows/custom/results.ts says exactly what each number counts. */
import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../../../convex/_generated/api";

type Answer = FunctionReturnType<typeof api.workflowStudio.results>;
export type Results = Answer["all"];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One line for a version: what went in, how it left, and what was sent. */
export function resultLine(results: Results): string {
  const parts = [`${plural(results.entered, "record")} went in`];
  if (results.inside) parts.push(`${results.inside} inside now`);
  if (results.completed) parts.push(`${results.completed} finished`);
  if (results.stopped) parts.push(`${results.stopped} stopped early`);
  if (results.skipped) parts.push(`${results.skipped} skipped`);
  parts.push(results.sent ? `${plural(results.sent, "message")} sent, ${results.delivered} confirmed delivered` : "no messages sent");
  return parts.join(" · ");
}

function took(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.round(minutes / 60);
  return hours < 48 ? plural(hours, "hour") : plural(Math.round(hours / 24), "day");
}

function Whys({ title, rows }: { title: string; rows: Results["stoppedWhy"] }) {
  if (!rows.length) return null;
  return (
    <div>
      <h4 className="text-xs font-medium text-muted-foreground">{title}</h4>
      <ul className="mt-1 grid gap-1 text-sm">
        {rows.map((row) => (
          <li key={row.words} className="flex justify-between gap-3">
            <span className="min-w-0 break-words text-strong">{row.words}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{row.records}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ResultsPanel({ answer }: { answer: Answer }) {
  const { all, drafting, more } = answer;
  const stats: { label: string; value: string; more?: string }[] = [
    { label: "Records went in", value: `${all.entered}${more ? "+" : ""}`, more: all.starts > all.entered ? `${all.starts} times` : undefined },
    ...(all.worked ? [{ label: all.worked.label, value: all.worked.of ? `${all.worked.reached} of ${all.worked.of}` : "–", more: all.worked.of ? "that have left it" : "None has left it yet" }] : []),
    { label: "Messages sent", value: `${all.sent}`, more: all.sent ? `${all.delivered} confirmed delivered` : undefined },
    { label: "Asked a person", value: `${all.asked}`, more: all.asked ? `${all.approved} yes, ${all.declined} no` : undefined },
    { label: "Steps that failed", value: `${all.failed}`, more: all.needsPerson ? `${all.needsPerson} with you now` : undefined },
    { label: "Credits for AI words", value: `${all.credits}` },
  ];
  return (
    <div className="grid gap-4 rounded-xl border border-border bg-card p-4">
      {all.starts || all.skipped ? (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {stats.map((stat) => (
              <div key={stat.label} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{stat.label}</dt>
                <dd className="text-lg font-semibold text-strong tabular-nums">{stat.value}</dd>
                {stat.more ? <dd className="text-xs text-muted-foreground">{stat.more}</dd> : null}
              </div>
            ))}
          </dl>
          <Whys title="Why records stopped early" rows={all.stoppedWhy} />
          <Whys title="Why records were skipped" rows={all.skippedWhy} />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No records went through it in this time.</p>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {more ? "This counts the newest 1,000 runs. " : ""}
        Only real records are counted, never tests. {all.worked ? `“${all.worked.label}” leaves out records that already had when they went in. It shows what happened, not that the workflow caused it. ` : ""}
        {drafting.tests ? `Tested ${plural(drafting.tests, "time")}, ${drafting.failed} failed${drafting.firstPassMs === null ? "" : `; first passed ${took(drafting.firstPassMs)} after it was made`}.` : "Not tested yet."}
      </p>
    </div>
  );
}
