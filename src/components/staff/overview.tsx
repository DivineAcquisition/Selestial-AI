"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { PageHeader, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, ArrowRight, CheckCircle2 } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { STAFF_NAV, STAFF_NAV_ITEMS, type CountKey } from "@/components/staff/nav";
import { IncidentPanel, IncidentTable } from "@/components/staff/operations";
import { PlatformMetricsPanel } from "@/components/staff/platform-metrics";
import { useStaffCounts } from "@/components/staff/shell";
import { ago, Monogram, StatTile, type Tone } from "@/components/staff/ui";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

const OPEN_REQUEST = new Set(["received", "verifying", "in_progress", "waiting_on_requester", "routed_to_business"]);
const KIND_LABEL: Record<string, string> = { privacy: "Privacy", vulnerability: "Vulnerability", security_review: "Security review" };

/** The queues on the dashboard's first row, in the order a person should look at them. */
const QUEUE_TILES: { count: CountKey; label: string; hint: string; tone: Tone }[] = [
  { count: "incidents", label: "Incidents for staff", hint: "Open incidents only Selestial can move", tone: "warning" },
  { count: "requests", label: "Open requests", hint: "Privacy and security requests", tone: "brand" },
  { count: "texting", label: "Texting reviews", hint: "Registrations waiting for approval", tone: "warning" },
  { count: "messaging", label: "Messaging money", hint: "Balances at the floor, inbound bursts", tone: "danger" },
  { count: "unpaid", label: "Unpaid plans", hint: "Accounts locked for failed payments", tone: "danger" },
  { count: "agentRequests", label: "Agent requests", hint: "Early access asks to answer", tone: "brand" },
];

const SEVERITIES = [
  { key: "critical", label: "Critical", bar: "bg-destructive", icon: true },
  { key: "high", label: "High", bar: "bg-warning", icon: true },
  { key: "medium", label: "Medium", bar: "bg-info", icon: false },
  { key: "low", label: "Low", bar: "bg-muted-foreground/40", icon: false },
] as const;
const AREA_LABEL: Record<string, string> = { agents: "Agent work", communications: "Communications", connections: "Connections", billing: "Billing", platform: "Platform" };
const AREA_HREF: Record<string, string> = { agents: "/staff/operations/agents", communications: "/staff/operations/communications", connections: "/staff/operations/connections", billing: "/staff/operations/billing", platform: "/staff/operations/attention" };

function greeting(now: number) {
  if (!now) return "Welcome back";
  const hour = new Date(now).getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

/**
 * The staff console's home: what is waiting in every queue, what is broken, and the oldest work first.
 * Every number links to the page that handles it; nothing here changes anything.
 */
export function StaffDashboard() {
  const me = useQuery(api.staff.me, {});
  const overview = useQuery(api.operations.overview, {});
  const counts = useStaffCounts();
  const now = useNow();
  const [openId, setOpenId] = useState<Id<"incidents"> | null>(null);
  const first = me?.name?.split(" ")[0];
  const waiting = QUEUE_TILES.reduce((sum, tile) => sum + (counts[tile.count] ?? 0), 0);
  const loaded = QUEUE_TILES.every((tile) => counts[tile.count] !== undefined);
  const today = now ? new Date(now).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) : "";

  return (
    <div className="grid gap-6 [&>*]:min-w-0 [&>header]:mb-0">
      <PageHeader
        eyebrow={today || "Dashboard"}
        title={`${greeting(now)}${first ? `, ${first}` : ""}`}
        lead={!loaded ? "Reading every queue…" : waiting === 0 ? "Every queue is clear. Nothing is waiting on Selestial right now." : `${waiting} ${waiting === 1 ? "item is" : "items are"} waiting on Selestial across the queues below.`}
      />

      {overview && !overview.alerts.delivering ? (
        <Link href="/staff/operations" role="alert" className="flex items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm hover:bg-destructive/10 sm:px-5">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive-foreground" />
          <span className="grid gap-0.5">
            <span className="font-semibold text-strong">Staff alerts are not being delivered</span>
            <span className="text-muted-foreground">{overview.alerts.problem} Until a person is reached, Operations is the only place these incidents show.</span>
          </span>
        </Link>
      ) : null}

      <section aria-label="Queues" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {QUEUE_TILES.map((tile) => {
          const item = STAFF_NAV_ITEMS.find((entry) => entry.count === tile.count)!;
          const value = counts[tile.count];
          return <StatTile key={tile.count} label={tile.label} value={value} hint={tile.hint} href={item.href} icon={item.icon} tone={value ? tile.tone : "neutral"} />;
        })}
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] [&>*]:min-w-0">
        <Panel
          title="Needs Selestial staff"
          flush
          action={
            <Link href="/staff/operations/attention" className="inline-flex items-center gap-1 text-sm font-medium text-brand-300 hover:underline">
              All incidents
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          }
        >
          {overview === undefined ? (
            <div className="p-4">
              <Skeleton className="h-40" />
            </div>
          ) : overview.needsStaff.length ? (
            <IncidentTable rows={overview.needsStaff.slice(0, 8)} now={overview.now} onOpen={setOpenId} />
          ) : (
            <Calm words="No incident needs a person from Selestial." />
          )}
        </Panel>
        <SystemHealth />
      </div>

      <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
        <OldestRequests now={now} />
        <AffectedCompanies />
      </div>

      <PlatformMetricsPanel />

      <section aria-labelledby="tools-heading" className="grid gap-3">
        <h2 id="tools-heading" className="font-heading text-base tracking-tight text-strong">
          Everything in the console
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {STAFF_NAV.filter((group) => group.id !== "home").map((group) => (
            <div key={group.id} className="rounded-2xl border border-border bg-card p-2">
              <p className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">{group.label}</p>
              <ul className="grid">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const value = item.count ? counts[item.count] : undefined;
                  return (
                    <li key={item.href}>
                      <Link href={item.href} className="group flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-950 text-brand-300">
                          <Icon className="size-4" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-strong">{item.label}</span>
                          <span className="block truncate text-xs text-muted-foreground">{item.hint}</span>
                        </span>
                        {value ? <span className="rounded-md bg-warning/15 px-1.5 text-[11px] font-semibold text-warning-foreground tabular-nums">{value}</span> : null}
                        <ArrowRight className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <IncidentPanel id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function Calm({ words }: { words: string }) {
  return (
    <p className="flex items-center gap-2 px-4 py-8 text-sm text-muted-foreground sm:px-5">
      <CheckCircle2 aria-hidden className="size-4 text-success-foreground" />
      {words}
    </p>
  );
}

/** Monitoring, then open incidents by severity and by area. Severity always carries its name, never colour alone. */
function SystemHealth() {
  const overview = useQuery(api.operations.overview, {});
  if (overview === undefined) return <Skeleton className="h-80 rounded-2xl" />;
  const stale = overview.checks.filter((check) => check.freshness !== "ok");
  const total = overview.openCount;
  const areas = Object.entries(overview.byArea).filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]);
  return (
    <Panel title="System health">
      <div className="grid gap-5 text-sm">
        <Link href="/staff/operations" className={cn("flex items-center gap-2.5 rounded-xl border px-3 py-2.5 hover:bg-muted/40", stale.length ? "border-warning/45" : "border-border")}>
          {stale.length ? <AlertTriangle className="size-4 shrink-0 text-warning-foreground" aria-hidden /> : <CheckCircle2 className="size-4 shrink-0 text-success-foreground" aria-hidden />}
          <span className="min-w-0 flex-1">
            <span className="block font-medium text-strong">{stale.length ? `${stale.length} of ${overview.checks.length} checks not running normally` : `All ${overview.checks.length} checks running`}</span>
            <span className="block text-xs text-muted-foreground">Monitoring that finds incidents</span>
          </span>
        </Link>

        <div className="grid gap-2">
          <p className="flex items-baseline justify-between text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Open by severity
            <span className="font-heading text-sm tracking-normal text-strong normal-case tabular-nums">{total} open</span>
          </p>
          <ul className="grid gap-2">
            {SEVERITIES.map((severity) => {
              const value = overview.bySeverity[severity.key] ?? 0;
              return (
                <li key={severity.key} className="grid grid-cols-[5.5rem_minmax(0,1fr)_2rem] items-center gap-3">
                  <span className="flex items-center gap-1.5 text-strong">
                    {severity.icon && value ? <AlertTriangle className={cn("size-3.5", severity.key === "critical" ? "text-destructive-foreground" : "text-warning-foreground")} aria-hidden /> : null}
                    {severity.label}
                  </span>
                  <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <span className={cn("block h-full rounded-full", severity.bar)} style={{ width: total ? `${Math.max(value ? 4 : 0, (value / total) * 100)}%` : 0 }} />
                  </span>
                  <span className="text-right text-strong tabular-nums">{value}</span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="grid gap-2">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Open by area</p>
          {areas.length ? (
            <ul className="grid gap-0.5">
              {areas.map(([area, value]) => (
                <li key={area}>
                  <Link href={AREA_HREF[area] ?? "/staff/operations/attention"} className="flex items-center justify-between rounded-lg px-2 py-1.5 hover:bg-muted/50">
                    <span className="text-strong">{AREA_LABEL[area] ?? area}</span>
                    <span className="text-muted-foreground tabular-nums">{value}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">No open incident in any area.</p>
          )}
        </div>
      </div>
    </Panel>
  );
}

/** Open requests, oldest first: the ones most at risk of a missed deadline. */
function OldestRequests({ now }: { now: number }) {
  const rows = useQuery(api.requests.queue, {});
  const open = (rows ?? []).filter((row) => OPEN_REQUEST.has(row.status)).sort((a, b) => a.receivedAt - b.receivedAt);
  return (
    <Panel
      title="Oldest open requests"
      flush
      action={
        <Link href="/staff/requests" className="inline-flex items-center gap-1 text-sm font-medium text-brand-300 hover:underline">
          All requests
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      }
    >
      {rows === undefined ? (
        <div className="p-4">
          <Skeleton className="h-32" />
        </div>
      ) : open.length === 0 ? (
        <Calm words="No request from the public site is open." />
      ) : (
        <ul className="divide-y divide-border">
          {open.slice(0, 6).map((row) => (
            <li key={row.id}>
              <Link href={`/staff/requests/${row.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/40 sm:px-5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-strong">
                    {KIND_LABEL[row.kind] ?? row.kind} · <span className="font-mono text-xs font-normal text-muted-foreground">{row.reference}</span>
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {row.requester.email} · {row.assignedName ?? "unassigned"}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{ago(row.receivedAt, now)}</span>
                {row.status === "received" ? <Badge variant="warning" size="sm">New</Badge> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function AffectedCompanies() {
  const overview = useQuery(api.operations.overview, {});
  const SEVERITY_BADGE = { critical: "error", high: "warning", medium: "info", low: "outline" } as const;
  return (
    <Panel
      title="Companies with open incidents"
      flush
      action={
        <Link href="/staff/companies" className="inline-flex items-center gap-1 text-sm font-medium text-brand-300 hover:underline">
          Companies
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      }
    >
      {overview === undefined ? (
        <div className="p-4">
          <Skeleton className="h-32" />
        </div>
      ) : overview.affectedCompanies.length === 0 ? (
        <Calm words="No company has an open incident." />
      ) : (
        <ul className="divide-y divide-border">
          {overview.affectedCompanies.slice(0, 6).map((company) => (
            <li key={company.id}>
              <Link href={`/staff/companies?company=${company.id}&q=${encodeURIComponent(company.name)}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/40 sm:px-5">
                <Monogram name={company.name} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-strong">{company.name}</span>
                <Badge variant={SEVERITY_BADGE[company.worst]} size="sm" className="capitalize">
                  {company.worst}
                </Badge>
                <span className="w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{company.open} open</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
