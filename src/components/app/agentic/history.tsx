"use client";

/**
 * A Playbook's change history: the latest saves, who made each and which settings it sent, read from the
 * events every save already records. It is a record, not a set of versions: earlier values are not stored,
 * so nothing here restores one, and the panel says so.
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

/** "cleanerAnswerHours" → "cleaner answer hours", for a setting the caller gave no words for. */
export function settingWords(key: string, labels?: Record<string, string>): string {
  return labels?.[key] ?? key.replace(/[_-]+/g, " ").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase();
}

export function PlaybookHistory({ agent, labels }: { agent: PlaybookAgent; labels?: Record<string, string> }) {
  const { companyId, role, timezone } = useCompany();
  const owner = role === "owner";
  const rows = useQuery(api.settings.playbookHistory, owner ? { companyId, agent } : "skip");
  const now = useNow();
  return (
    <div className="grid gap-3">
      <p className="max-w-2xl text-sm text-muted-foreground">
        The latest saves of this Playbook, newest first. Each save replaces the one before; earlier values are not kept, so a change is undone by
        saving the old value again.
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
              {row.changed.length ? (
                <p className="text-muted-foreground">Settings in this save: {row.changed.map((key) => settingWords(key, labels)).join(", ")}</p>
              ) : null}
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
