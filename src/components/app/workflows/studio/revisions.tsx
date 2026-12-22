"use client";

/** What the workflow did, and every version that was published with what each changed. Going back makes a draft first. */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Sheet, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { WORKFLOWS_PATH } from "@/lib/app/workflows";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { ChangeList } from "./changes";
import { resultLine, ResultsPanel } from "./results";

type Period = "30" | "90" | "365";
const PERIODS: { value: Period; label: string }[] = [
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 12 months" },
];

export function RevisionsSheet({
  workflowId,
  open,
  onOpenChange,
  canEdit,
  timezone,
  settle,
  onRestored,
}: {
  workflowId: Id<"customWorkflows">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canEdit: boolean;
  timezone: string;
  settle: () => Promise<number | null>;
  onRestored: (revision: number) => void;
}) {
  const { companyId } = useCompany();
  const rows = useQuery(api.workflowStudio.revisions, open ? { companyId, workflowId } : "skip");
  const [days, setDays] = useState<Period>("90");
  const results = useQuery(api.workflowStudio.results, open && rows?.length ? { companyId, workflowId, days } : "skip");
  const restore = useMutation(api.workflowStudio.restore);
  const { busy, error, run, setError } = useRun();
  const [shown, setShown] = useState<number | null>(null);
  const did = (revision: number) => results?.versions.find((one) => one.revision === revision)?.results;
  const bring = (revision: number) =>
    run(async () => {
      const version = await settle();
      if (version === null) return setError("Your latest changes aren’t saved yet. Save them first, then try again.");
      const answer = await restore({ companyId, workflowId, version, revision });
      if (!answer.ok) return setError(answer.words);
      onRestored(revision);
      onOpenChange(false);
    });
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetPopup side="right" className="max-w-xl">
        <SheetHeader>
          <SheetTitle>Results and versions</SheetTitle>
          <p className="text-sm text-muted-foreground">A published version never changes. Records finish on the one they started.</p>
        </SheetHeader>
        <SheetPanel className="grid content-start gap-3">
          <FormError message={error} />
          {rows === undefined ? (
            <Skeleton className="h-32 rounded-xl" />
          ) : rows.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">Nothing has been published yet.</p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <h3 className="shrink-0 text-sm font-semibold text-strong">What it did</h3>
                <div className="w-44">
                  <Select aria-label="Time" density="compact" value={days} options={PERIODS} onValueChange={(value) => setDays((value ?? "90") as Period)} />
                </div>
              </div>
              {results ? <ResultsPanel answer={results} /> : <Skeleton className="h-40 rounded-xl" />}
              <h3 className="mt-2 text-sm font-semibold text-strong">Versions</h3>
              <ol className="grid gap-3">
                {rows.map((row) => (
                  <li key={row.revision} className="grid gap-2 rounded-xl border border-border bg-card p-4 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-semibold text-strong">Version {row.revision}</h4>
                      {row.live ? <Badge variant="success">Live</Badge> : null}
                      {row.restoredFrom ? <span className="text-xs text-muted-foreground">Same as version {row.restoredFrom}</span> : null}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Published {new Date(row.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: timezone })} by {row.by}
                      {row.via === "ai" ? ", by asking Selestial" : ""}
                    </p>
                    {row.note ? <p className="break-words text-strong">{row.note}</p> : null}
                    <p className="text-xs text-muted-foreground tabular-nums">{!results ? "Counting…" : did(row.revision) ? resultLine(did(row.revision)!) : "No records went through it in this time."}</p>
                    {shown === row.revision ? <ChangeList changes={row.changes} /> : null}
                    <div className="flex flex-wrap gap-2">
                      {row.changes.length ? (
                        <Button size="xs" variant="ghost" aria-expanded={shown === row.revision} onClick={() => setShown(shown === row.revision ? null : row.revision)}>
                          {shown === row.revision ? "Hide what changed" : `What changed (${row.changes.length})`}
                        </Button>
                      ) : null}
                      {did(row.revision) ? (
                        <Button size="xs" variant="ghost" render={<Link href={`${WORKFLOWS_PATH}?view=runs&workflow=${workflowId}&revision=${row.revision}`} />}>
                          See its runs
                        </Button>
                      ) : null}
                      {canEdit ? (
                        <Button size="xs" variant="outline" disabled={busy} onClick={() => void bring(row.revision)}>
                          Put this back in the draft
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            </>
          )}
        </SheetPanel>
      </SheetPopup>
    </Sheet>
  );
}
