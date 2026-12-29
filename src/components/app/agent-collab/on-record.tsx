"use client";

/**
 * The agents' shared work about one record, where people already look: a client, a cleaner, a visit, an objective. The same
 * conversations the page shows, and nothing at all when there are none this person may see.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { useCompany } from "@/components/app/company";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { ConversationLink } from "./parts";
import { recordConversationsHref } from "./words";

export function ConversationsOnRecord({ table, id, className }: { table: "customers" | "cleaners" | "jobs" | "objectives"; id: string; className?: string }) {
  const { companyId } = useCompany();
  const rows = useQuery(api.agentCollab.forRecord, { companyId, table, id });
  if (!rows?.length) return null;
  return (
    <section aria-label="Agent conversations" className={cn("grid content-start gap-2.5 rounded-2xl border border-border bg-card p-4", className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-strong">Agent conversations</h3>
        <Link href={recordConversationsHref(table, id)} className="text-xs font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
          See all
        </Link>
      </div>
      <ul className="grid gap-2">
        {rows.slice(0, 3).map((row) => (
          <li key={row.id}>
            <ConversationLink row={row} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A line under Activity: how many conversations wait on this person, and the way in. Hidden while the company doesn't have it. */
export function ConversationsLine({ className }: { className?: string }) {
  const { companyId } = useCompany();
  const status = useQuery(api.agentCollab.status, { companyId });
  const counts = useQuery(api.agentCollab.counts, status?.show ? { companyId } : "skip");
  if (!status?.show) return null;
  const needs = counts?.needs_you ?? 0;
  const going = (counts?.waiting ?? 0) + (counts?.active ?? 0);
  return (
    <p className={cn("text-sm text-muted-foreground", className)}>
      <Link href={needs ? "/app/agents/conversations?view=needs_you" : "/app/agents/conversations"} className="font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
        Agent conversations
      </Link>
      {counts ? (needs ? <span className="font-medium text-warning-foreground"> · {needs} {needs === 1 ? "needs" : "need"} you</span> : going ? ` · ${going} going on` : " · nothing open") : null}
    </p>
  );
}
