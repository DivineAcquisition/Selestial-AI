"use client";

import { useQuery } from "convex/react";
import Link from "next/link";

import { AgentAvatar, AGENT_NAME, type AgentId } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

/**
 * "Right now" on Home: at most three items from the shared activity view (convex/activity.ts), decisions first, then
 * stalled or failed work, then what is running. Every label is a state read from a record; nothing animates, and a
 * quiet day shows nothing at all.
 */
const STATE_WORDS: Record<string, string> = {
  running: "Working now",
  queued: "Queued",
  awaiting_approval: "Needs your decision",
  stale: "No update lately",
  failed: "Stopped with a problem",
  waiting: "Waiting",
};

export function RightNow() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const feed = useQuery(api.activity.feed, { companyId, limit: 30 });
  if (!feed) return null;
  const rank = (state: string, review: boolean) => (review ? 0 : state === "failed" || state === "stale" ? 1 : state === "running" ? 2 : state === "waiting" ? 3 : 4);
  const top = feed.items
    .map((item) => ({ item, r: rank(item.state, item.controls.includes("review")) }))
    .filter(({ r }) => r < 4)
    .sort((a, b) => a.r - b.r || b.item.at - a.item.at)
    .slice(0, 3)
    .map(({ item }) => item);
  if (!top.length) return null;
  return (
    <section aria-labelledby="right-now-title" className="rounded-2xl border border-border bg-card p-4">
      <h2 id="right-now-title" className="text-sm font-semibold text-strong">
        Right now
      </h2>
      <ul className="mt-3 grid gap-3">
        {top.map((item) => (
          <li key={item.id} className="flex gap-3">
            {item.agent ? <AgentAvatar agent={item.agent as AgentId} size="sm" /> : null}
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium text-strong">{item.agent ? AGENT_NAME[item.agent as AgentId] : "Objective"}</span>
                <span className={cn("rounded-full px-2 py-0.5 text-xs", item.controls.includes("review") ? "bg-brand-100 text-brand-800 dark:bg-brand-900/40 dark:text-brand-200" : "bg-muted text-foreground")}>{STATE_WORDS[item.state] ?? item.state}</span>
              </p>
              <p className="text-sm">{item.title}</p>
              {item.summary ? <p className="text-xs text-muted-foreground">{item.summary}</p> : null}
              {item.lastUpdatedAt && now ? <p className="text-xs text-muted-foreground">Last updated {whenLabel(item.lastUpdatedAt, now, timezone)}</p> : null}
              {item.next ? <p className="text-xs text-muted-foreground">{item.next}</p> : null}
            </div>
            {item.evidence ? (
              <Link href={item.evidence.href} className="self-start text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">
                {item.controls.includes("review") ? "Review" : "Open"}
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
