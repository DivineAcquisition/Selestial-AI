"use client";

/**
 * Security (/staff/security): security events across every company (convex/securityEvents.ts,
 * docs/operations/10-security-events.md). It covers:
 *  - sign-in confirmations refused;
 *  - webhooks and API keys refused;
 *  - permission and credential changes;
 *  - staff and support-session actions;
 *  - exports and deletion;
 *  - files a check refused;
 *  - abuse incidents;
 *  - money that moved without Selestial asking.
 *
 * Staff admins only; anyone else is told so. Rows hold ids, kinds and a few allowed facts: never a message, a
 * token, an address or a reason someone typed.
 */
import { useQuery } from "convex/react";
import { useState } from "react";

import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { SecurityCategory } from "../../../convex/lib/security/catalog";

type Severity = "info" | "notice" | "warning";

const SEVERITY: Record<Severity, { label: string; variant: "outline" | "info" | "warning" }> = {
  info: { label: "Info", variant: "outline" },
  notice: { label: "Notice", variant: "info" },
  warning: { label: "Warning", variant: "warning" },
};

const FILTERS: { value: "notice" | "warning" | undefined; label: string }[] = [
  { value: undefined, label: "Everything" },
  { value: "notice", label: "Notices and warnings" },
  { value: "warning", label: "Warnings only" },
];

function ago(at: number): string {
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(at).toLocaleDateString();
}

/** "member.role_changed" → "Member role changed". */
function words(type: string): string {
  const text = type.replace(/[._]/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const short = (id: string | undefined) => (id ? `…${id.slice(-6)}` : "");

export function SecurityPage() {
  const [category, setCategory] = useState<SecurityCategory | undefined>(undefined);
  const [severity, setSeverity] = useState<"notice" | "warning" | undefined>(undefined);
  const data = useQuery(api.securityEvents.overview, { ...(category ? { category } : {}), ...(severity ? { severity } : {}) });

  return (
    <>
      <PageHeader
        title="Security"
        lead="Security events across every company. It covers sign-in, refused access, changes to permissions and credentials, staff and support actions, exports, deletion, refused files, abuse, and money that moved without Selestial asking. Ids and kinds only."
      />
      {data === undefined ? (
        <Skeleton className="h-64" />
      ) : data === null ? (
        <Panel flush>
          <p className="px-4 py-4 text-sm text-muted-foreground sm:px-5">Only staff admins can see security events, because they span every company. Ask an admin if you need one looked at.</p>
        </Panel>
      ) : (
        <div className="grid gap-4">
          <Panel flush title="Last 7 days">
            <div className="grid gap-2 p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-4">
              {data.counts.map((row) => {
                const active = category === row.category;
                return (
                  <button
                    key={row.category}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategory(active ? undefined : row.category)}
                    className={cn(
                      "grid gap-0.5 rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[#6838ef]/40",
                      active ? "border-[#6838ef] bg-[#eee8ff]" : "border-border bg-card hover:bg-[#f8f9fc]",
                    )}
                  >
                    <span className="text-xs font-medium text-muted-foreground">{row.label}</span>
                    <span className="font-heading text-xl tabular-nums text-strong">{row.week}</span>
                    <span className="text-xs text-muted-foreground">
                      {row.day} today
                      {row.warnings ? <span className="text-warning-foreground"> · {row.warnings} warnings</span> : null}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
              {data.countsComplete ? "Counted from every event this week." : "There were more events this week than the page counts: these are at least the numbers shown."} Kept {data.retentionDays} days. Counted signals,
              like a refused webhook, show as one row an hour with how many times.
            </p>
          </Panel>

          <Panel
            title={category ? (data.counts.find((row) => row.category === category)?.label ?? "Events") : "Latest events"}
            action={
              <div className="flex flex-wrap gap-1" role="group" aria-label="Severity">
                {FILTERS.map((filter) => (
                  <button
                    key={filter.label}
                    type="button"
                    aria-pressed={severity === filter.value}
                    onClick={() => setSeverity(filter.value)}
                    className={cn("rounded-lg px-2.5 py-1 text-xs font-medium", severity === filter.value ? "bg-[#6838ef] text-white" : "text-muted-foreground hover:bg-[#f8f9fc]")}
                  >
                    {filter.label}
                  </button>
                ))}
              </div>
            }
          >
            {data.rows.length ? (
              <ul className="divide-y divide-border">
                {data.rows.map((row) => (
                  <li key={row.id} className="grid gap-1 px-4 py-2.5 text-sm sm:grid-cols-[6rem_1fr_9rem] sm:items-center sm:gap-3 sm:px-5">
                    <div>
                      <Badge variant={SEVERITY[row.severity].variant} size="sm">
                        {SEVERITY[row.severity].label}
                      </Badge>
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-strong">
                        {words(row.type)}
                        {row.count > 1 ? <span className="font-normal text-muted-foreground"> · {row.count} times</span> : null}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {row.categoryLabel}
                        {row.company ? ` · ${row.company.name}` : " · Selestial"}
                        {row.actor ? ` · by ${row.actor.kind}${row.actor.id ? ` ${short(row.actor.id)}` : ""}` : ""}
                        {row.account ? ` · account ${short(row.account)}` : ""}
                        {row.detail ? ` · ${row.detail}` : ""}
                      </p>
                    </div>
                    <p className="text-xs text-muted-foreground sm:text-right">
                      {ago(row.at)}
                      {row.count > 1 ? <span className="block">since {ago(row.firstAt)}</span> : null}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-3 text-sm text-muted-foreground sm:px-5">No security events{category || severity ? " match this filter" : " yet"}.</p>
            )}
          </Panel>
        </div>
      )}
    </>
  );
}
