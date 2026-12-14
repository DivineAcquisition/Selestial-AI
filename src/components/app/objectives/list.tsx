"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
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
      {status?.canStop ? <OwnerStop stopped={status.stopped} /> : null}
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

/**
 * The Owner's stop for all objective work in the company: objective-owned agent work stops at its next step and
 * nothing new starts; the agents' other work carries on. Asked once before it takes effect.
 */
function OwnerStop({ stopped }: { stopped: boolean }) {
  const { companyId } = useCompany();
  const setStopped = useMutation(api.objectives.setStopped);
  const { busy, error, run } = useRun();
  const [asking, setAsking] = useState(false);
  if (stopped) {
    return (
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => setStopped({ companyId, stopped: false }))}>
          Let objective work run again
        </Button>
        <FormError message={error} />
      </div>
    );
  }
  return (
    <div className="mb-4 grid gap-2">
      {asking ? (
        <div role="group" aria-label="Confirm: stop all objective work" className="grid gap-2 rounded-xl border border-border bg-card p-3">
          <p className="text-sm text-strong">Stop all objective work?</p>
          <ul className="list-disc pl-5 text-sm text-foreground">
            <li>Agent work for any objective stops at its next step, and no objective can start.</li>
            <li>Your agents&apos; other work carries on as usual.</li>
            <li>Objectives and their progress are kept. You can let them run again here.</li>
            <li>A message the provider already accepted can&apos;t be recalled.</li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="destructive" loading={busy} onClick={() => void run(async () => (await setStopped({ companyId, stopped: true }), setAsking(false)))}>
              Stop objective work
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
              Keep it running
            </Button>
          </div>
          <FormError message={error} />
        </div>
      ) : (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>
            Stop all objective work
          </Button>
        </div>
      )}
    </div>
  );
}
