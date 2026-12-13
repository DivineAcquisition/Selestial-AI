"use client";

/**
 * Reliability (/staff/reliability): what the reliability work records that has no incident of its own yet.
 *  - File intake (convex/fileChecks.ts): whether a virus scanner is set up, how checks went this week, and every
 *    file held or not accepted, with why. No file contents and no address to open one.
 *  - Screen failures (convex/clientFailures.ts): failures screens reported in the last day, grouped by where.
 *    Only counts: the reports hold no text, no record ids and only one-way hashes of who and which workspace.
 * Incidents raised from both live on Operations; this page is the evidence behind them.
 */
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";

import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";

const STATUS: Record<string, { label: string; variant: "success" | "error" | "warning" | "outline" | "info" }> = {
  checking: { label: "Checking", variant: "info" },
  not_scanned: { label: "Ready, not scanned", variant: "outline" },
  clean: { label: "Ready", variant: "success" },
  scan_failed: { label: "Held", variant: "warning" },
  rejected: { label: "Not its type", variant: "error" },
  infected: { label: "Flagged by scanner", variant: "error" },
  missing: { label: "Didn't arrive", variant: "warning" },
};

const KIND: Record<string, string> = {
  network: "Connection",
  signed_out: "Signed out",
  not_allowed: "Not allowed",
  not_found: "Not found",
  invalid: "Refused input",
  limit: "Rate limited",
  plan: "Plan or billing",
  conflict: "Changed meanwhile",
  server: "Server error",
  unknown: "Unknown",
};

function ago(at: number): string {
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(at).toLocaleDateString();
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function FileIntake() {
  const data = useQuery(api.fileChecks.overview, {});
  const start = useMutation(api.fileChecks.startLegacyCheck);
  const { busy, error, run } = useRun();
  // For this page view only: the check was started, so the button isn't pressed twice.
  const [started, setStarted] = useState(false);

  if (data === undefined) return <Skeleton className="h-48" />;
  const counts = Object.entries(data.last7Days).filter(([, n]) => n > 0);
  return (
    <Panel
      title="File intake"
      action={
        <Button size="sm" variant="outline" loading={busy} disabled={started} onClick={() => void run(async () => (await start({}), setStarted(true)))} title="Type-checks files stored before intake existed. Admins only. Safe to start again.">
          {started ? "Legacy check started" : "Check older files"}
        </Button>
      }
    >
      <div className="grid gap-3 px-4 py-3 text-sm sm:px-5">
        <FormError message={error} />
        <p className="text-muted-foreground">
          Virus scanner: <span className="font-medium text-strong">{data.scanner === "none" ? "not set up" : data.scanner}</span>
          {data.scanner === "none" ? " · files pass the type check and are recorded “not scanned”, never described as safe." : null}
        </p>
        <p className="text-muted-foreground">
          Last 7 days:{" "}
          {counts.length
            ? counts.map(([status, n]) => `${n >= data.capped ? `${data.capped}+` : n} ${(STATUS[status]?.label ?? status).toLowerCase()}`).join(" · ")
            : "no uploads checked"}
        </p>
      </div>
      {data.flagged.length ? (
        <ul className="divide-y divide-border border-t border-border">
          {data.flagged.map((file) => (
            <li key={file.id} className="grid gap-1 px-4 py-2.5 text-sm sm:grid-cols-[10rem_1fr_7rem] sm:items-center sm:gap-3 sm:px-5">
              <div>
                <Badge variant={STATUS[file.status]?.variant ?? "outline"} size="sm">
                  {STATUS[file.status]?.label ?? file.status}
                </Badge>
              </div>
              <div className="min-w-0">
                <p className="truncate text-strong">
                  {file.source}
                  {file.fromLink ? " · from outside the workspace" : ""}
                  {file.legacy ? " · older file" : ""}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  Says {file.declaredType || "no type"}
                  {file.detected ? `, is ${file.detected}` : ""} · {size(file.size)}
                  {file.reason ? ` · ${file.reason}` : ""}
                  {file.deleted ? " · deleted after quarantine" : ""}
                </p>
              </div>
              <p className="text-xs text-muted-foreground sm:text-right">{ago(file.at)}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground sm:px-5">No file is held or refused.</p>
      )}
    </Panel>
  );
}

function ScreenFailures() {
  const data = useQuery(api.clientFailures.recent, {});
  if (data === undefined) return <Skeleton className="h-40" />;
  return (
    <Panel title="Screen failures, last 24 hours">
      <p className="px-4 pt-3 text-sm text-muted-foreground sm:px-5">
        Failures a screen could only report: a background save, a refresh or a read marker that didn&apos;t go through. Three or more people (or companies, for connection failures) in half an hour opens an incident on{" "}
        <Link href="/staff/operations" className="font-medium text-[#5126c7] hover:underline">
          Operations
        </Link>
        .{data.capped ? " Only the latest 2,000 reports are counted." : ""}
      </p>
      {data.failures.length ? (
        <ul className="mt-2 divide-y divide-border border-t border-border">
          {data.failures.map((row) => (
            <li key={row.fingerprint} className="grid gap-1 px-4 py-2.5 text-sm sm:grid-cols-[10rem_1fr_9rem] sm:items-center sm:gap-3 sm:px-5">
              <div>
                <Badge variant={row.kind === "server" || row.kind === "unknown" ? "warning" : "outline"} size="sm">
                  {KIND[row.kind] ?? row.kind}
                </Badge>
              </div>
              <div className="min-w-0">
                <p className="truncate font-medium text-strong">{row.area}</p>
                <p className="truncate font-mono text-xs text-muted-foreground">{row.route}</p>
              </div>
              <p className="text-xs text-muted-foreground sm:text-right">
                {row.reports} {row.reports === 1 ? "report" : "reports"} · {row.people} {row.people === 1 ? "person" : "people"} · {row.workspaces} {row.workspaces === 1 ? "company" : "companies"}
                <br />
                {ago(row.lastAt)}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 py-3 text-sm text-muted-foreground sm:px-5">No screen reported a failure in the last day.</p>
      )}
    </Panel>
  );
}

export function ReliabilityPage() {
  return (
    <>
      <PageHeader title="Reliability" lead="Held and refused files, and failures screens reported. Evidence only: incidents raised from these are on Operations, and nothing here shows a file, a message or who reported it." />
      <div className="grid gap-4">
        <FileIntake />
        <ScreenFailures />
      </div>
    </>
  );
}
