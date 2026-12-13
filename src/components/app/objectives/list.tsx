"use client";

import { useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { ObjectiveListRow, type ObjectiveRow } from "./parts";

const TABS = [
  { key: "open", label: "Active and paused" },
  { key: "draft", label: "Drafts" },
  { key: "closed", label: "Completed and stopped" },
] as const;

/** Every objective: active and paused first (exceptions on top), then drafts, then finished ones. */
export function ObjectivesList() {
  const { companyId } = useCompany();
  const now = useNow();
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("open");
  const status = useQuery(api.objectives.status, { companyId });
  const rows = useQuery(api.objectives.list, { companyId, ...(tab === "open" ? {} : { state: tab }), limit: 100 });
  return (
    <div className="mx-auto w-full min-w-0 max-w-(--app-width-detail)">
      <PageHeader title="Objectives" lead="What your team is working toward, how close it is, and where you're needed." />
      {status?.off ? <p className="mb-4 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">{status.off}</p> : null}
      <div role="tablist" aria-label="Objectives" className="mb-3 flex flex-wrap gap-1">
        {TABS.map((row) => (
          <button
            key={row.key}
            role="tab"
            type="button"
            aria-selected={tab === row.key}
            onClick={() => setTab(row.key)}
            className={cn("rounded-full px-3 py-1.5 text-sm", tab === row.key ? "bg-brand-500/12 font-medium text-brand-700 dark:text-brand-300" : "text-muted-foreground hover:bg-muted")}
          >
            {row.label}
          </button>
        ))}
      </div>
      {rows === undefined ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">
          {tab === "open" ? "No objectives under way. Tell your team what to accomplish from Today." : "Nothing here yet."}
        </p>
      ) : (
        <ul className="grid rounded-2xl border border-border bg-card p-1 sm:p-2">
          {(rows as ObjectiveRow[]).map((row) => (
            <ObjectiveListRow key={row.id} row={row} now={now} />
          ))}
        </ul>
      )}
    </div>
  );
}
