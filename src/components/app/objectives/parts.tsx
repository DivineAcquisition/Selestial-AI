"use client";

import Link from "next/link";

import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { cn } from "@/lib/utils";

export type Health = "insufficient_data" | "on_track" | "at_risk" | "behind" | "blocked" | "achieved";

export type ObjectiveRow = {
  id: string;
  href: string;
  title: string;
  state: "draft" | "active" | "paused" | "closed";
  stateWords: string;
  health: Health;
  healthWords: string;
  result: string | null;
  actual: number;
  target: number;
  unit: string;
  /** True when the amounts are the Owner's and this person sees progress as a share of the target. */
  amountsHidden?: boolean;
  deadlineWords: string | null;
  measuredAt: number | null;
  standing?: { counted: number; eligible: number; excluded: number; exceptions: number } | null;
  agents: string[];
  blocker: { words: string; href?: string } | null;
};

const TONE: Record<Health, string> = {
  insufficient_data: "bg-muted text-muted-foreground",
  on_track: "bg-success/10 text-success-foreground",
  at_risk: "bg-warning/12 text-warning-foreground",
  behind: "bg-warning/18 text-warning-foreground",
  blocked: "bg-brand-500/12 text-brand-700 dark:text-brand-300",
  achieved: "bg-success/12 text-success-foreground",
};

export function HealthBadge({ row }: { row: Pick<ObjectiveRow, "state" | "health" | "healthWords" | "stateWords"> }) {
  const words = row.state === "paused" || row.state === "draft" ? row.stateWords : row.healthWords;
  const tone = row.state === "paused" || row.state === "draft" ? "bg-muted text-muted-foreground" : TONE[row.health];
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", tone)}>{words}</span>;
}

/** An amount in the objective's own unit: dollars for money (whole cents on the record), plain counts otherwise. */
export function amountWords(value: number, unit: string): string {
  if (unit === "cents") {
    const sign = value < 0 ? "\u2212" : "";
    const abs = Math.abs(Math.round(value));
    return `${sign}$${(abs / 100).toLocaleString("en-US", { minimumFractionDigits: abs % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
  }
  if (unit === "%" || unit === "share") return `${value}%`;
  return String(value);
}

/** Actual against target as a bar, with the numbers written out for screen readers and everyone else. */
export function Progress({ actual, target, unit, className }: { actual: number; target: number; unit: string; className?: string }) {
  if (unit === "%") {
    // A standard: the level against the line it must stay above.
    const level = Math.max(0, Math.min(100, actual));
    return (
      <div className={cn("grid gap-1", className)}>
        <div className="flex items-baseline justify-between gap-2 text-sm">
          <span className="font-semibold tabular-nums text-strong">
            {actual}% <span className="font-normal text-muted-foreground">standard {target}%</span>
          </span>
        </div>
        <div role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={level} aria-label={`${actual}% against a ${target}% standard`} className="relative h-2 overflow-hidden rounded-full bg-brand-500/10">
          <div className={cn("h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none", actual >= target ? "bg-brand-500" : "bg-warning")} style={{ width: `${level}%` }} />
          <span aria-hidden className="absolute inset-y-0 w-0.5 bg-strong/70" style={{ left: `${Math.min(100, target)}%` }} />
        </div>
      </div>
    );
  }
  if (unit === "share") {
    // A revenue objective seen by someone other than the Owner: how far along, never the amounts.
    const share = Math.max(0, Math.min(100, actual));
    return (
      <div className={cn("grid gap-1", className)}>
        <div className="flex items-baseline justify-between gap-2 text-sm">
          <span className="font-semibold tabular-nums text-strong">
            {share}% <span className="font-normal text-muted-foreground">of the way</span>
          </span>
          <span className="text-xs text-muted-foreground">Amounts: Owner only</span>
        </div>
        <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} aria-label={`${share}% of the way to the target. Amounts are shown to the Owner only.`} className="h-2 overflow-hidden rounded-full bg-brand-500/10">
          <div className="h-full rounded-full bg-brand-500 transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${share}%` }} />
        </div>
      </div>
    );
  }
  const pct = target > 0 ? Math.max(0, Math.min(100, Math.round((actual / target) * 100))) : 0;
  const money = unit === "cents";
  const shown = money ? `${amountWords(actual, unit)} of ${amountWords(target, unit)}` : `${actual} of ${target} ${unit}`;
  return (
    <div className={cn("grid gap-1", className)}>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold tabular-nums text-strong">
          {money ? amountWords(actual, unit) : actual} <span className="font-normal text-muted-foreground">of {money ? amountWords(target, unit) : `${target} ${unit}`}</span>
        </span>
        <span className="text-xs tabular-nums text-muted-foreground">{pct}%</span>
      </div>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${shown} verified`} className="h-2 overflow-hidden rounded-full bg-brand-500/10">
        <div className="h-full rounded-full bg-brand-500 transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function freshness(at: number | null, now: number): string {
  if (!at) return "Not checked yet";
  if (!now) return "";
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return "Checked just now";
  if (minutes < 60) return `Checked ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Checked ${hours} h ago`;
  return `Checked ${Math.round(hours / 24)} d ago`;
}

export function ObjectiveListRow({ row, now }: { row: ObjectiveRow; now: number }) {
  return (
    <li>
      <Link href={row.href} className="grid gap-2 rounded-xl px-3 py-3 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-brand-500 sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-center sm:gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex -space-x-1.5">
              {row.agents.map((agent) => (
                <AgentAvatar key={agent} agent={agent as AgentId} size="xs" />
              ))}
            </span>
            <span className="truncate font-medium text-strong">{row.title}</span>
            <HealthBadge row={row} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {row.deadlineWords ? `By ${row.deadlineWords}` : "No deadline"} · {freshness(row.measuredAt, now)}
          </p>
          {row.blocker ? <p className="mt-1 text-xs font-medium text-brand-700 dark:text-brand-300">{row.blocker.words}</p> : null}
        </div>
        <Progress actual={row.actual} target={row.target} unit={row.unit} />
      </Link>
    </li>
  );
}
