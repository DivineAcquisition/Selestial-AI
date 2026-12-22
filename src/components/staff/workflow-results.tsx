"use client";

/**
 * What a company's own workflows did, with what AI's words cost Selestial. Admins only, and read only when asked for.
 * convex/lib/workflows/custom/results.ts says what each number means; no company screen shows the cost.
 */
import { useQuery } from "convex/react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

const COLUMNS = ["Workflow", "Tests (failed)", "Records", "It worked", "Sent (delivered)", "Failed steps", "Credits", "AI cost to us"];

const costWords = (cost: { micros: number; unpriced: number } | null) => (cost ? `$${(cost.micros / 1_000_000).toFixed(4)}${cost.unpriced ? `, ${cost.unpriced} not priced` : ""}` : "None");

export function WorkflowResults({ companyId }: { companyId: Id<"companies"> }) {
  const me = useQuery(api.staff.me, {});
  const admin = me?.role === "admin";
  const [open, setOpen] = useState(false);
  const data = useQuery(api.workflows.staffResults, open && admin ? { companyId } : "skip");
  if (!admin) return null;
  if (!open) {
    return (
      <Button size="sm" variant="outline" className="justify-self-start" onClick={() => setOpen(true)}>
        Show what its own workflows did
      </Button>
    );
  }
  if (!data) return <Skeleton className="h-24" />;
  return (
    <div className="grid gap-2">
      <h4 className="text-sm font-semibold text-strong">Its own workflows, last {data.days} days</h4>
      {data.test ? <p className="text-xs text-warning-foreground">This is a test, demo or internal company. Leave these numbers out of customer totals.</p> : null}
      {data.workflows.length === 0 ? (
        <p className="text-sm text-muted-foreground">It has made none.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[40rem] text-left text-xs">
            <thead className="bg-muted/60 text-muted-foreground">
              <tr>
                {COLUMNS.map((label) => (
                  <th key={label} scope="col" className="px-2 py-1.5 font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {data.workflows.flatMap((workflow) =>
                (workflow.versions.length ? workflow.versions : [null]).map((row, index) => (
                  <tr key={`${workflow.id}-${row?.revision ?? 0}`}>
                    <th scope="row" className="px-2 py-1.5 font-medium text-strong">
                      {workflow.name}
                      {row ? ` v${row.revision}` : ""}
                      <span className="block font-normal text-muted-foreground">{workflow.state}</span>
                    </th>
                    <td className="px-2 py-1.5">{index === 0 ? `${workflow.drafting.tests} (${workflow.drafting.failed})` : ""}</td>
                    <td className="px-2 py-1.5">{row?.results.entered ?? 0}</td>
                    <td className="px-2 py-1.5">{row?.results.worked?.of ? `${row.results.worked.reached} of ${row.results.worked.of}` : "–"}</td>
                    <td className="px-2 py-1.5">{row ? `${row.results.sent} (${row.results.delivered})` : "–"}</td>
                    <td className="px-2 py-1.5">{row?.results.failed ?? "–"}</td>
                    <td className="px-2 py-1.5">{row?.results.credits ?? "–"}</td>
                    <td className="px-2 py-1.5">{row ? costWords(row.cost) : "–"}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      )}
      {data.more ? <p className="text-xs text-muted-foreground">There is more than this list counts.</p> : null}
    </div>
  );
}
