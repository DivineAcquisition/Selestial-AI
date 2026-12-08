"use client";

/**
 * Prospector's Activity: the weekly report of the outcomes it is measured on, the accounts it sourced for Sales,
 * and everything it and your team did, newest first. Every number is a count of what was recorded. A rate is
 * always shown with its counts. Revenue is Sales' and is not here, and "sourced by Prospector" is where an
 * account came from, not a claim about why it was won.
 */
import Link from "next/link";

import { useCompany } from "@/components/app/company";
import { PageHeader, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { ArrowRight } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ago } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import { AccountDrawer } from "./account";
import { dateLabel, Figure, PROSPECTOR_PATH, useAccountParam } from "./shared";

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

export function ProspectorActivityScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const { openId, open, close } = useAccountParam();
  const report = useStableQuery(api.prospectorActivity.report, { companyId });
  const activity = useStableQuery(api.prospectorActivity.activity, { companyId });
  const crumbs = [{ label: "Prospector", href: PROSPECTOR_PATH }, { label: "Activity" }];

  if (activity && !activity.started) {
    return (
      <>
        <PageHeader title="Activity" crumbs={crumbs} />
        <p className="rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">
          Prospector isn&apos;t set up yet.{" "}
          <Link className="font-medium text-brand-300 hover:underline" href={PROSPECTOR_PATH}>
            Set it up
          </Link>
        </p>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Activity" lead="What Prospector did each week, the accounts it handed to Sales, and everything it and your team did." crumbs={crumbs} />
      <div className="grid gap-5">
        {report === undefined ? (
          <Skeleton className="h-64 rounded-2xl" />
        ) : report.started ? (
          <>
            <section aria-label="The last eight weeks" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Figure label="Qualified positive replies" value={report.total.qualified} hint={rate(report.rates.qualified)} />
              <Figure label="Walkthroughs booked" value={report.total.walkthroughs} hint="Booked by Sales, with a time." />
              <Figure label="Handed to Sales" value={report.total.handedOff} />
              <Figure label="Replies from people" value={report.total.replies} hint={rate(report.rates.reply)} />
            </section>
            <p className="-mt-2 text-xs text-muted-foreground">The last {report.weeks.length} weeks. Automatic replies and delivery notices aren&apos;t counted as replies. Revenue is tracked by Sales and isn&apos;t counted as Prospector&apos;s.</p>

            <Panel title="Week by week" flush>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] text-sm">
                  <caption className="sr-only">Prospector&apos;s outcomes by week, each week starting on Monday</caption>
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground">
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
              {report.capped ? <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground sm:px-5">Counted from the most recent records only; older weeks may be undercounted.</p> : null}
            </Panel>

            <Panel title="Sourced by Prospector">
              <div className="grid gap-3">
                <p className="text-xs text-muted-foreground">Accounts Prospector found and handed to Sales, and where each stands in Sales now. This is where they came from. Whether and why they become customers is Sales&apos; to report.</p>
                {report.sourcedBy.length ? (
                  <ul className="grid gap-1.5 text-sm">
                    {report.sourcedBy.map((row) => (
                      <li key={row.organizationId} className="flex flex-wrap items-center justify-between gap-2">
                        <button type="button" className="min-w-0 truncate text-left font-medium text-strong hover:underline" onClick={() => open(row.organizationId)}>
                          {row.name}
                        </button>
                        <span className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span>Handed over {dateLabel(row.handedOffAt, timezone)}</span>
                          <Badge variant="outline" size="sm">
                            Sales: {row.stageWords}
                          </Badge>
                          <Link className="inline-flex items-center gap-1 font-medium text-brand-300 hover:underline" href={`/app/agents/sales/pipeline?open=${row.opportunityId}`}>
                            Open <ArrowRight className="size-3" aria-hidden />
                          </Link>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">None yet.</p>
                )}
              </div>
            </Panel>
          </>
        ) : null}

        <Panel title="Everything that happened">
          {activity === undefined ? (
            <Skeleton className="h-48 rounded-xl" />
          ) : activity.started && activity.rows.length ? (
            <div className="grid gap-2">
              <ol className="grid gap-1.5 text-sm">
                {activity.rows.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <span className="min-w-0">
                      <span className="text-muted-foreground">{row.who}: </span>
                      {row.organizationId ? (
                        <button type="button" className="text-left text-foreground hover:underline" onClick={() => open(row.organizationId!)}>
                          {row.words}
                        </button>
                      ) : (
                        <span className="text-foreground">{row.words}</span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{ago(row.at, now, timezone)}</span>
                  </li>
                ))}
              </ol>
              {activity.partial ? <p className="text-xs text-muted-foreground">The most recent activity is shown.</p> : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing yet.</p>
          )}
        </Panel>
      </div>
      <AccountDrawer organizationId={openId} onClose={close} />
    </>
  );
}
