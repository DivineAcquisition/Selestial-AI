"use client";

/** Every version that was published, what each changed and how its records came out. Going back makes a draft first. */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { WORKFLOWS_PATH } from "@/lib/app/workflows";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { ChangeList } from "./changes";

export function RevisionsSheet({ workflowId, open, onOpenChange, canEdit, timezone, settle, onRestored }: { workflowId: Id<"customWorkflows">; open: boolean; onOpenChange: (open: boolean) => void; canEdit: boolean; timezone: string; settle: () => Promise<number | null>; onRestored: (revision: number) => void }) {
  const { companyId } = useCompany();
  const rows = useQuery(api.workflowStudio.revisions, open ? { companyId, workflowId } : "skip");
  const restore = useMutation(api.workflowStudio.restore);
  const { busy, error, run, setError } = useRun();
  const [shown, setShown] = useState<number | null>(null);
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
          <SheetTitle>Version history</SheetTitle>
          <p className="text-sm text-muted-foreground">A published version never changes. Records finish on the one they started.</p>
        </SheetHeader>
        <SheetPanel className="grid content-start gap-3">
          <FormError message={error} />
          {rows === undefined ? (
            <Skeleton className="h-32 rounded-xl" />
          ) : rows.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">Nothing has been published yet.</p>
          ) : (
            <ol className="grid gap-3">
              {rows.map((row) => (
                <li key={row.revision} className="grid gap-2 rounded-xl border border-border bg-card p-4 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-strong">Version {row.revision}</h3>
                    {row.live ? <Badge variant="success">Live</Badge> : null}
                    {row.restoredFrom ? <span className="text-xs text-muted-foreground">Same as version {row.restoredFrom}</span> : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Published {new Date(row.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: timezone })} by {row.by}
                    {row.via === "ai" ? ", by asking Selestial" : ""}
                  </p>
                  {row.note ? <p className="break-words text-strong">{row.note}</p> : null}
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {row.counts.started}
                    {row.counts.more ? "+" : ""} started · {row.counts.inside} inside · {row.counts.completed} finished · {row.counts.stopped} stopped · {row.counts.messages} {row.counts.messages === 1 ? "message" : "messages"}
                  </p>
                  {shown === row.revision ? <ChangeList changes={row.changes} /> : null}
                  <div className="flex flex-wrap gap-2">
                    {row.changes.length ? (
                      <Button size="xs" variant="ghost" aria-expanded={shown === row.revision} onClick={() => setShown(shown === row.revision ? null : row.revision)}>
                        {shown === row.revision ? "Hide what changed" : `What changed (${row.changes.length})`}
                      </Button>
                    ) : null}
                    {row.counts.started ? (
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
          )}
        </SheetPanel>
      </SheetPopup>
    </Sheet>
  );
}
