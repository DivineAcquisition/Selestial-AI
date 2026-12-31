"use client";

/**
 * Staff › Platform Economics › Customers (convex/platformEconomics.ts customers): trials, first results, who stayed, and what
 * winning a customer cost. Recorded figures only. A goal is printed beside its figure and never stands in for one.
 */
import { useQuery } from "convex/react";

import { Panel } from "@/components/app/shell";
import { EmptyState } from "@/components/staff/ui";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";
import { money, share } from "./company-economics";

const months = (value: number | null) => (value === null ? "Not known" : `${value.toFixed(1)} months`);

export function CustomerEconomics() {
  const data = useQuery(api.platformEconomics.customers, {});
  if (data === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  if (!data.connected) return <EmptyState title="Billing isn't connected here" body="There are no payments to read on this deployment." />;
  const { goals, last30, trials, firstOutcome, acquisition } = data;
  const rows: [string, string, string, string][] = [
    ["Trials that became customers", share(trials.conversion), `${goals.trialConversion * 100}% or more`, `${trials.paid} of ${trials.decided} trials old enough to tell`],
    ["Customers who left, last 30 days", share(last30.churn), `Under ${goals.monthlyChurn * 100}%`, `${last30.left} of ${last30.payingAtStart}`],
    ["Growth in what they pay", share(last30.expansion), "", "From customers who were already paying"],
    ["Revenue kept, with growth", share(last30.netRevenueRetention), `${goals.netRevenueRetention * 100}%`, "Same customers, 30 days apart"],
    ["Days to a first result", firstOutcome.medianDays === null ? "Not known" : firstOutcome.medianDays.toFixed(1), "", `Middle of ${firstOutcome.companies} of ${firstOutcome.of} companies`],
    ["Cost of winning a customer", money(acquisition.cacUsd), "", acquisition.why ?? `${acquisition.won} won in 90 days, ad spend only`],
    ["Contribution a customer a month", money(acquisition.contributionEachMonth), "", "After AI, messages and estimated fees"],
    ["Months to pay that back", months(acquisition.paybackMonths), `Under ${goals.paybackMonths} months`, ""],
    ["Contribution over a customer's life", money(acquisition.lifetimeUsd), "", last30.churn === 0 ? "Not known until someone has left" : "At the last 30 days' rate of leaving"],
    ["That, for each dollar spent winning them", acquisition.ltvToCac === null ? "Not known" : `${acquisition.ltvToCac.toFixed(1)} times`, `Over ${goals.ltvToCac} times`, ""],
  ];
  return (
    <div className="grid gap-4">
      <Panel title="How customers do" flush>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-4 py-2 font-medium">Measure</th>
              <th className="px-2 py-2 text-right font-medium">Recorded</th>
              <th className="px-4 py-2 text-right font-medium">Goal</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, value, goal, note]) => (
              <tr key={label} className="border-b border-border/60 last:border-b-0">
                <td className="px-4 py-2">
                  <span className="text-strong">{label}</span>
                  {note ? <span className="block text-xs text-muted-foreground">{note}</span> : null}
                </td>
                <td className="px-2 py-2 text-right font-medium tabular-nums">{value}</td>
                <td className="px-4 py-2 text-right text-muted-foreground tabular-nums">{goal}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel title="By the month they first paid" flush>
        {data.cohorts.length ? (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Customers by the month they first paid">
            <table className="w-full min-w-[34rem] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-4 py-2 font-medium">Month</th>
                  <th className="px-2 py-2 text-right font-medium">Customers</th>
                  <th className="px-2 py-2 text-right font-medium">Still paying, day 30</th>
                  <th className="px-2 py-2 text-right font-medium">Day 60</th>
                  <th className="px-2 py-2 text-right font-medium">Day 90</th>
                  <th className="px-2 py-2 text-right font-medium">Paying now</th>
                  <th className="px-4 py-2 text-right font-medium">Contribution each, so far</th>
                </tr>
              </thead>
              <tbody>
                {data.cohorts.map((row) => (
                  <tr key={row.month} className="border-b border-border/60 last:border-b-0">
                    <td className="px-4 py-2 text-strong">{row.month}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{row.customers}</td>
                    {[row.day30, row.day60, row.day90].map((value, index) => (
                      <td key={index} className="px-2 py-2 text-right tabular-nums">{value === null ? "Too soon" : share(value)}</td>
                    ))}
                    <td className="px-2 py-2 text-right tabular-nums">{row.payingNow}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(row.contributionEach)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">No customer has paid yet.</p>
        )}
        <div className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
          <p>
            {data.recordedSince ? `Payments have been recorded since ${new Date(data.recordedSince).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" })}.` : "No change in what companies pay has been recorded yet."}
            {data.complete ? "" : " There is more than one read holds, so these are short."} The 36-month forecast is a plan, not a result: it is in docs/economics/13-proposed-offers.md.
          </p>
          {acquisition.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      </Panel>
    </div>
  );
}
