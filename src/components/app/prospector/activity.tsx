"use client";

/**
 * What Prospector did, for the two views every agent's page already has (agent-operations/layout.tsx): Activity is
 * everything it and your team did, newest first; Performance is what came of it, week by week, and the accounts it
 * sourced for Sales. Every number is a count of what was recorded, and a rate is always shown with its counts. Revenue
 * is Sales' and is not here: "sourced by Prospector" is where an account came from, not why it was won.
 */
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Door, VioletPanel } from "@/components/app/one-answer";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, CalendarIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ago } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import { AccountDrawer } from "./account";
import { dateLabel, plural, useAccountParam } from "./shared";

const COLUMNS = [
  { key: "firstEmails", label: "First emails" },
  { key: "followUps", label: "Follow-ups" },
  { key: "replies", label: "Replies from people" },
  { key: "qualified", label: "Qualified positive replies" },
  { key: "handedOff", label: "Handed to Sales" },
  { key: "walkthroughs", label: "Walkthroughs booked" },
] as const;

function rate(value: { of: number; count: number } | null): string | undefined {
  if (!value) return undefined;
  return `${value.count.toLocaleString()} of ${value.of.toLocaleString()} first emails (${Math.round((value.count / value.of) * 100)}%)`;
}

export function ProspectorActivity() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const { openId, open, close } = useAccountParam();
  const activity = useStableQuery(api.prospectorActivity.activity, { companyId });
  return (
    <Panel title="Everything that happened">
      {activity === undefined ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : activity.started && activity.rows.length ? (
        <div className="grid gap-2">
          <ol className="grid divide-y divide-border">
            {activity.rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2.5 text-base">
                <span className="min-w-0">
                  {row.organizationId ? (
                    <button type="button" className="text-left text-strong hover:underline" onClick={() => open(row.organizationId!)}>
                      {row.words}
                    </button>
                  ) : (
                    <span className="text-strong">{row.words}</span>
                  )}
                </span>
                <span className="shrink-0 text-sm text-muted-foreground">
                  {row.who}, {ago(row.at, now, timezone)}
                </span>
              </li>
            ))}
          </ol>
          {activity.partial ? <p className="text-sm text-muted-foreground">The most recent activity is shown.</p> : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing yet.</p>
      )}
      <AccountDrawer organizationId={openId} onClose={close} />
    </Panel>
  );
}

export function ProspectorPerformance() {
  const { companyId, timezone } = useCompany();
  const { openId, open, close } = useAccountParam();
  const report = useStableQuery(api.prospectorActivity.report, { companyId });
  const [weeks, setWeeks] = useState(false);
  if (report === undefined) return <Skeleton className="h-64 rounded-[1.75rem]" />;
  if (!report.started) return <p className="text-sm text-muted-foreground">Results show here once Prospector has written to someone.</p>;
  const { total } = report;
  const tiles = [
    { label: "wrote back", value: total.replies, hint: rate(report.rates.reply) },
    { label: "qualified positive replies", value: total.qualified, hint: rate(report.rates.qualified) },
    { label: "went to Sales", value: total.handedOff, hint: undefined },
  ];
  return (
    <div className="grid min-w-0 gap-5">
      <VioletPanel label="The last eight weeks" className="p-5 sm:p-7 @3xl/main:p-9">
        <p className="text-sm font-medium text-white/85">The last {report.weeks.length} weeks</p>
        <h2 className="mt-1 font-heading text-[2rem] leading-[1.05] font-semibold tracking-[-0.045em] text-balance @3xl/main:text-[2.8rem]">{total.walkthroughs ? `${plural(total.walkthroughs, "walkthrough")} booked.` : total.replies ? `${plural(total.replies, "person", "people")} wrote back.` : "No replies yet."}</h2>
        <dl className="mt-6 grid gap-3 @2xl/main:grid-cols-3">
          {tiles.map((tile) => (
            <div key={tile.label} className="flex min-w-0 flex-col-reverse justify-end rounded-[1.35rem] bg-white/14 px-5 py-4 ring-1 ring-white/30 ring-inset">
              <dt className="text-base leading-snug font-medium">
                {tile.label}
                {tile.hint ? <span className="mt-0.5 block text-sm font-normal text-white/85">{tile.hint}</span> : null}
              </dt>
              <dd className="font-heading text-4xl leading-tight font-semibold tracking-[-0.05em] tabular-nums">{tile.value.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
      </VioletPanel>
      <Panel title="Sourced by Prospector">
        <div className="grid gap-3">
          {report.sourcedBy.length ? (
            <ul className="grid divide-y divide-border">
              {report.sourcedBy.map((row) => (
                <li key={row.organizationId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <button type="button" className="min-w-0 truncate text-left text-base font-semibold text-strong hover:underline" onClick={() => open(row.organizationId)}>
                    {row.name}
                  </button>
                  <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <span>{dateLabel(row.handedOffAt, timezone)}</span>
                    <Badge variant="outline" size="sm">
                      Sales: {row.stageWords}
                    </Badge>
                    <Link className="inline-flex items-center gap-1 font-medium text-brand-300 hover:underline" href={`/app/agents/sales/pipeline?open=${row.opportunityId}`}>
                      Open <ArrowRight className="size-3.5" aria-hidden />
                    </Link>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-base text-foreground">Nobody has gone to Sales yet.</p>
          )}
          <p className="text-sm text-muted-foreground">Accounts Prospector found and handed over, and where each stands in Sales now. Whether and why they become customers is Sales&apos; to report, and so is revenue.</p>
        </div>
      </Panel>
      <Door icon={CalendarIcon} title="Week by week" detail="Emails, replies and walkthroughs, each week from Monday" onPress={() => setWeeks(!weeks)} expanded={weeks} current={weeks} />
      {weeks ? (
        <Panel flush>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <caption className="sr-only">Prospector&apos;s outcomes by week, each week starting on Monday</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">
                    Week of
                  </th>
                  {COLUMNS.map((column) => (
                    <th key={column.key} scope="col" className="px-3 py-2.5 text-right font-medium">
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...report.weeks].reverse().map((week) => (
                  <tr key={week.weekOf} className="border-b border-border last:border-b-0">
                    <th scope="row" className="px-4 py-2 text-left font-normal text-foreground sm:px-5">
                      {dateLabel(week.weekOf, "UTC")}
                    </th>
                    {COLUMNS.map((column) => (
                      <td key={column.key} className={week[column.key] ? "px-3 py-2 text-right tabular-nums text-strong" : "px-3 py-2 text-right tabular-nums text-muted-foreground"}>
                        {week[column.key].toLocaleString()}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-border px-4 py-2.5 text-sm text-muted-foreground sm:px-5">Automatic replies and delivery notices aren&apos;t counted as replies.{report.capped ? " Counted from the most recent records only; older weeks may be undercounted." : ""}</p>
        </Panel>
      ) : null}
      <AccountDrawer organizationId={openId} onClose={close} />
    </div>
  );
}
