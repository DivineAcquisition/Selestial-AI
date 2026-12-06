"use client";

import { useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field } from "@/components/app/form";
import { OwnerOnly } from "@/components/app/settings/billing";
import { Guard } from "@/components/app/settings/guard";
import { Panel } from "@/components/app/shell";
import { CopyButton } from "@/components/app/marketing/shared";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { DeveloperTabs, DocsLink, Figure, formatWhen, ModeBadge, NotYetGranted, StatusDot } from "./shared";

const STATUS_WORDS: Record<string, string> = {
  received: "Received",
  in_progress: "In progress",
  booked: "Booked",
  in_review: "In review",
  closed: "Closed",
};

/**
 * Settings › Developer access › Usage & logs: the last seven days of requests, what each one did and why a
 * refused one was refused, and the records the API created. Request ids match what a developer saw, so the
 * Owner and their developer can talk about the same request. API usage is counted on its own, apart from AI,
 * email and texting usage.
 */
function UsageInner() {
  const { companyId, role, timezone } = useCompany();
  const overview = useQuery(api.developer.overview, role === "owner" ? { companyId } : "skip");
  const [connectionId, setConnectionId] = useState<string>("all");
  const usage = useQuery(api.developer.usage, role === "owner" ? { companyId, ...(connectionId !== "all" ? { connectionId: connectionId as Id<"integrationConnections"> } : {}) } : "skip");
  if (role !== "owner") return <OwnerOnly what="Developer access" />;
  if (overview === undefined) return <Skeleton className="h-72 rounded-2xl" />;
  if (overview.access?.status !== "granted" && overview.connections.length === 0) return <NotYetGranted />;
  const week = usage?.days.reduce((sum, day) => ({ requests: sum.requests + day.requests, accepted: sum.accepted + day.accepted, refused: sum.refused + day.refused }), { requests: 0, accepted: 0, refused: 0 });
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Connection" className="w-64">
          <Select value={connectionId} onValueChange={(next) => setConnectionId(next ?? "all")} options={[{ value: "all", label: "All connections" }, ...overview.connections.map((row) => ({ value: row.id as string, label: row.name }))]} />
        </Field>
      </div>
      <Panel title="The last 7 days">
        {usage === undefined || week === undefined ? (
          <Skeleton className="h-40 rounded-xl" />
        ) : (
          <div className="grid gap-4">
            <dl className="grid grid-cols-3 gap-3">
              <Figure label="Requests" value={week.requests} />
              <Figure label="Successful" value={week.accepted} />
              <Figure label="Refused" value={week.refused} tone={week.refused ? "attention" : undefined} />
            </dl>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[28rem] text-sm">
                <caption className="sr-only">Requests per day, the last 7 days (UTC days)</caption>
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th scope="col" className="py-1.5 pr-3 font-medium">Day (UTC)</th>
                    <th scope="col" className="py-1.5 pr-3 text-right font-medium">Requests</th>
                    <th scope="col" className="py-1.5 pr-3 text-right font-medium">Successful</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Refused</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {usage.days.map((day) => (
                    <tr key={day.day}>
                      <th scope="row" className="py-1.5 pr-3 text-left font-normal text-strong">
                        {new Date(`${day.day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })}
                      </th>
                      <td className="py-1.5 pr-3 text-right text-strong tabular-nums">{day.requests}</td>
                      <td className="py-1.5 pr-3 text-right text-strong tabular-nums">{day.accepted}</td>
                      <td className={day.refused ? "py-1.5 text-right font-medium text-warning-foreground tabular-nums" : "py-1.5 text-right text-strong tabular-nums"}>{day.refused}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              Limits that apply now (proposed starting values, which Selestial may adjust during the pilot): {usage.limits.requestsPerMinute} requests a minute per key, {usage.limits.writesPerMinute} submissions a minute per connection, {usage.limits.liveWritesPerDay} live and {usage.limits.testWritesPerDay} test submissions a day. API use is counted apart from AI, email and texting, and costs nothing extra. <DocsLink anchor="rate-limits">Rate limits</DocsLink>
            </p>
          </div>
        )}
      </Panel>

      <Panel title="Requests" flush>
        {usage === undefined ? (
          <Skeleton className="m-5 h-24 rounded-xl" />
        ) : usage.requests.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground">No requests in the last 7 days.</p>
        ) : (
          <ul className="divide-y divide-border">
            {usage.requests.map((row) => {
              const ok = row.status < 400;
              return (
                <li key={row.id} className="grid gap-1 px-4 py-3 text-sm sm:px-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-strong">{row.what}</span>
                    <StatusDot tone={ok ? "good" : "attention"}>{row.outcome}</StatusDot>
                  </div>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span>{formatWhen(row.at, timezone)}</span>
                    <span>· {row.connection}</span>
                    <ModeBadge mode={row.mode} />
                    <code className="font-mono">{row.key}</code>
                    <span>· {row.route}</span>
                    <span>· HTTP {row.status}</span>
                    {row.code ? <code className="font-mono">{row.code}</code> : null}
                  </p>
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    Request id <code className="font-mono text-strong">{row.requestId}</code>
                    <CopyButton value={row.requestId} label="Copy id" />
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <Panel title="Records the API created" flush>
        {usage === undefined ? (
          <Skeleton className="m-5 h-24 rounded-xl" />
        ) : usage.records.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground">No records yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {usage.records.map((record) => (
              <li key={record.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm sm:px-5">
                <div className="grid gap-0.5">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-strong">{record.type === "inquiry" ? "Inquiry" : "Application"}</span>
                    <code className="font-mono text-xs text-muted-foreground">{record.id}</code>
                    <ModeBadge mode={record.mode} />
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {record.connection} · {formatWhen(record.createdAt, timezone)}
                    {record.externalId ? ` · their reference ${record.externalId}` : ""}
                  </p>
                </div>
                <Badge variant="outline" size="sm">
                  {STATUS_WORDS[record.status] ?? record.status}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

export function DeveloperUsage() {
  return (
    <>
      <DeveloperTabs active="usage" />
      <Guard>
        <UsageInner />
      </Guard>
    </>
  );
}
