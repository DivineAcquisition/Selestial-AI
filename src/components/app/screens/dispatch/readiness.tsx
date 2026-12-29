"use client";

/**
 * Whether the next two weeks are ready to run, and what stands in the way of each visit that isn't: imported visits
 * nobody released, open places, a cleaner who can't be texted, a decision that is waiting. It only reads
 * (api.dispatchReadiness.upcoming). Releasing an imported schedule stays in Migration, and is the Owner's.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useRecordLink } from "@/components/app/agentic/record-split";
import { useCompany } from "@/components/app/company";
import { Panel } from "@/components/app/shell";
import { Skeleton } from "@/components/ui/skeleton";
import { clock, dayName } from "@/lib/app/format";

import { api } from "../../../../../convex/_generated/api";

export function ReadinessPanel({ from }: { from: number }) {
  const { companyId, timezone } = useCompany();
  const data = useQuery(api.dispatchReadiness.upcoming, { companyId, asOf: from });
  const openVisit = useRecordLink("job");
  const [shown, setShown] = useState<string | null>(null);
  if (data === undefined) return <Skeleton className="h-28 rounded-2xl" />;
  if (data.total === 0) return null;
  return (
    <Panel title="Ready for the next two weeks">
      <div className="grid gap-3">
        <p className="text-sm text-muted-foreground">
          <span className="font-heading text-2xl text-strong tabular-nums">{data.ready}</span> of {data.total} {data.total === 1 ? "visit has" : "visits have"} everything Dispatch needs.
          {data.held > 0 ? ` ${data.held} imported ${data.held === 1 ? "visit is" : "visits are"} held until you release ${data.held === 1 ? "it" : "them"}, so nobody is texted about ${data.held === 1 ? "it" : "them"}.` : ""}
        </p>
        {data.texting ? <p className="text-sm font-medium text-warning-foreground">{data.texting}</p> : null}
        {data.groups.length ? (
          <ul className="grid gap-2">
            {data.groups.map((group) => {
              const on = shown === group.code;
              return (
                <li key={group.code} className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                    <button type="button" aria-expanded={on} onClick={() => setShown(on ? null : group.code)} className="min-h-8 rounded text-left font-medium text-strong underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                      {group.label} · {group.visits}
                    </button>
                    <Link href={group.href} className="text-xs font-medium text-brand-300 underline-offset-4 hover:underline">
                      Open
                    </Link>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">{group.fix}</p>
                  {on ? (
                    <ul className="mt-2 grid gap-1">
                      {group.items.map((visit, index) => (
                        <li key={`${visit.jobId}-${index}`}>
                          <button type="button" onClick={() => openVisit(visit.jobId)} className="w-full rounded-lg px-2 py-1.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500">
                            <span className="text-strong">{visit.customer ?? "Unknown customer"}</span>{" "}
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {dayName(visit.startsAt, timezone)}, {clock(visit.startsAt, timezone)}
                              {visit.detail ? ` · ${visit.detail}` : ""}
                            </span>
                          </button>
                        </li>
                      ))}
                      {group.more ? <li className="px-2 text-xs text-muted-foreground">And {group.more} more.</li> : null}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {data.truncated ? <p className="text-xs text-muted-foreground">More than 200 visits fall in these two weeks, so this count is not complete.</p> : null}
      </div>
    </Panel>
  );
}
