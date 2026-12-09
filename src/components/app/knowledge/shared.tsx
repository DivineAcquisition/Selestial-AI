"use client";

import Link from "next/link";

import { ToneBadge } from "@/components/app/agreements/shared";
import { Lock } from "@/components/icons";
import { entryPath, type Tone } from "@/lib/app/knowledge";

export { Notice, ToneBadge } from "@/components/app/agreements/shared";

/** An entry's state as Convex worded it. A screen never makes up a state of its own. */
export function StateBadge({ state }: { state: { label: string; tone: Tone | "neutral" } }) {
  return <ToneBadge tone={state.tone}>{state.label}</ToneBadge>;
}

export function AccessBadge({ access, label }: { access: string; label: string }) {
  if (access === "everyone") return null;
  return (
    <ToneBadge tone="neutral" icon={Lock} title={label}>
      {access === "owner" ? "Owner only" : "Owners & Managers"}
    </ToneBadge>
  );
}

export type EntryRow = {
  id: string;
  title: string;
  summary: string;
  collection: string;
  kindLabel: string;
  state: { key: string; label: string; tone: Tone };
  access: string;
  accessLabel: string;
  agents: string[];
  external: boolean;
  scope: string[];
  template: string | null;
  updatedAt: number;
};

/** One entry in a list. The whole row opens the entry. */
export function EntryListRow({ row, showCollection = true }: { row: EntryRow; showCollection?: boolean }) {
  return (
    <li>
      <Link href={entryPath(row.id)} className="group flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none sm:px-5">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-strong group-hover:text-brand-600">{row.title}</span>
          {row.summary ? <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{row.summary}</span> : null}
          <span className="mt-1 block truncate text-xs text-muted-foreground">
            {[showCollection ? row.collection : null, row.kindLabel, row.scope.length ? `Applies to ${row.scope.slice(0, 3).join(", ")}${row.scope.length > 3 ? ` and ${row.scope.length - 3} more` : ""}` : "Whole company"].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5">
          <AccessBadge access={row.access} label={row.accessLabel} />
          {row.external ? null : <ToneBadge tone="neutral" title="Agents use it for their own work but never say it to clients or applicants.">Internal only</ToneBadge>}
          <StateBadge state={row.state} />
        </span>
      </Link>
    </li>
  );
}

/** A labelled block in a side panel. */
export function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="font-heading text-sm tracking-tight text-strong">{title}</h2>
        {aside}
      </header>
      <div className="grid gap-3 px-4 py-3.5 text-sm">{children}</div>
    </section>
  );
}
