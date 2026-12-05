"use client";

/**
 * A Playbook's change history: the latest saves, who made each, and each setting before and after it.
 * Saves from before versions were kept show only what their events recorded. Nothing here changes a
 * setting: to go back, the owner sets the earlier value and saves, through the usual review.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { ArrowUpRight } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";

import { api } from "../../../../convex/_generated/api";
import type { PlaybookAgent } from "../../../../convex/lib/playbookHistory";

export function PlaybookHistory({ agent }: { agent: PlaybookAgent }) {
  const { companyId, role, timezone } = useCompany();
  const owner = role === "owner";
  const rows = useQuery(api.settings.playbookHistory, owner ? { companyId, agent } : "skip");
  const now = useNow();
  return (
    <div className="grid gap-3">
      <p className="max-w-2xl text-sm text-muted-foreground">
        The latest saves of this Playbook, newest first, with each setting before and after. To go back, set the earlier value and save: nothing
        changes from here.
      </p>
      {!owner ? (
        <p className="text-sm text-muted-foreground">Only the Owner sees who changed the Playbook.</p>
      ) : rows === undefined ? (
        <div className="grid gap-2">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No saved changes yet. The first save will appear here.</p>
      ) : (
        <ol className="grid divide-y divide-border rounded-xl border border-border bg-card" aria-label="Saved changes, newest first">
          {rows.map((row) => (
            <li key={row.id} className="grid gap-0.5 px-4 py-3 text-sm">
              <p>
                <span className="font-medium text-strong">{row.who}</span>{" "}
                {row.proposal === "approve" ? "approved a proposed change" : row.proposal === "discard" ? "discarded a proposed change" : "saved the Playbook"}
                <span className="text-muted-foreground"> · {whenLabel(row.at, now, timezone)}</span>
              </p>
              {row.changes ? (
                <dl className="mt-1 grid gap-1">
                  {row.changes.map((change) => (
                    <div key={change.key} className="grid gap-x-2 sm:grid-cols-[minmax(10rem,14rem)_1fr]">
                      <dt className="text-muted-foreground">{change.label}</dt>
                      <dd className="text-strong">
                        <span className="sr-only">from </span>
                        <span className="text-muted-foreground line-through decoration-1">{change.before}</span>
                        <span aria-hidden> → </span>
                        <span className="sr-only"> to </span>
                        {change.after}
                      </dd>
                    </div>
                  ))}
                  {row.more ? <p className="text-xs text-muted-foreground">and {row.more} more</p> : null}
                </dl>
              ) : row.changed.length ? (
                <p className="text-muted-foreground">Settings in this save: {row.changed.join(", ")}</p>
              ) : (
                <p className="text-xs text-muted-foreground">Saved before changes were kept in detail.</p>
              )}
              {row.revision !== null ? <p className="text-xs text-muted-foreground">Revision {row.revision}</p> : null}
            </li>
          ))}
        </ol>
      )}
      {owner ? (
        <Link href="/app/settings/activity" className="inline-flex w-fit items-center gap-1 text-sm font-medium text-brand-300 hover:underline">
          All activity <ArrowUpRight aria-hidden className="size-3.5" />
        </Link>
      ) : null}
    </div>
  );
}
