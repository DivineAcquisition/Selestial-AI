"use client";

/**
 * Small pieces the objective screens share: health and lifecycle badges, the progress bar with its numbers, the
 * stage picture, and "updated" times. Every visual has its numbers in text beside it, for screen readers and for
 * anyone who'd rather read than look.
 */
import { cn } from "@/lib/utils";

import type { Doc } from "../../../../convex/_generated/dataModel";

type Health = Doc<"objectives">["health"];
type Lifecycle = Doc<"objectives">["lifecycle"];

const HEALTH_TONE: Record<Health, string> = {
  not_started: "border-[#e7e3f5] bg-[#f8f9fc] text-muted-foreground",
  on_track: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200",
  at_risk: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
  behind: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200",
  blocked: "border-[#6838ef]/30 bg-[#eee8ff] text-[#5126c7] dark:bg-[#5126c7]/20 dark:text-[#cbbcff]",
  insufficient_data: "border-[#e7e3f5] bg-[#f8f9fc] text-muted-foreground",
  met: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200",
};

export function HealthBadge({ health, words, lifecycle }: { health: Health; words: string; lifecycle: Lifecycle }) {
  if (lifecycle !== "active") return <LifecycleBadge lifecycle={lifecycle} />;
  return <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap", HEALTH_TONE[health])}>{words}</span>;
}

const LIFECYCLE_WORDS: Record<Lifecycle, string> = { draft: "Draft", active: "Active", paused: "Paused", completed: "Completed", cancelled: "Cancelled", archived: "Archived" };

export function LifecycleBadge({ lifecycle }: { lifecycle: Lifecycle }) {
  return <span className="inline-flex items-center rounded-full border border-[#e7e3f5] bg-white px-2 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground dark:bg-transparent">{LIFECYCLE_WORDS[lifecycle]}</span>;
}

export function ResultWords({ result }: { result: Doc<"objectives">["result"] | null }) {
  if (!result) return null;
  const words = { achieved: "Reached", partially_met: "Partly reached", missed: "Not reached", unverified: "Couldn't be verified" }[result];
  return <span className="text-xs font-medium text-strong">{words}</span>;
}

/** Progress toward the target: a bar, with the same numbers in words. */
export function ProgressBar({ gained, needed, label, compact = false }: { gained: number; needed: number; label: string; compact?: boolean }) {
  const share = needed > 0 ? Math.min(1, gained / needed) : 0;
  return (
    <div className="grid gap-1">
      <div
        className={cn("overflow-hidden rounded-full bg-[#eee8ff] dark:bg-[#5126c7]/25", compact ? "h-1.5" : "h-2.5")}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={needed}
        aria-valuenow={Math.min(gained, needed)}
        aria-label={`${gained} of ${needed} ${label}`}
      >
        <div className="h-full rounded-full bg-[#6838ef] transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${Math.round(share * 100)}%` }} />
      </div>
      {compact ? null : (
        <p className="text-xs text-muted-foreground tabular-nums">
          {gained} of {needed} {label}
        </p>
      )}
    </div>
  );
}

/** Where people are in the process: bars by stage, with a table of the same numbers for screen readers. */
export function StagePicture({ stages, title }: { stages: { label: string; value: number }[]; title: string }) {
  const max = Math.max(1, ...stages.map((s) => s.value));
  return (
    <figure className="grid gap-2">
      <figcaption className="text-xs font-medium text-muted-foreground">{title}</figcaption>
      <ol className="grid gap-1.5" aria-hidden>
        {stages.map((stage, index) => (
          <li key={stage.label} className="grid grid-cols-[9rem_1fr_2.5rem] items-center gap-2 text-xs">
            <span className="truncate text-strong">{stage.label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-[#f1eefb] dark:bg-white/5">
              <span className={cn("block h-full rounded-full", index === stages.length - 1 ? "bg-[#6838ef]" : "bg-[#b9a7f5]")} style={{ width: `${Math.round((stage.value / max) * 100)}%` }} />
            </span>
            <span className="text-right text-strong tabular-nums">{stage.value}</span>
          </li>
        ))}
      </ol>
      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>
          {stages.map((stage) => (
            <tr key={stage.label}>
              <th scope="row">{stage.label}</th>
              <td>{stage.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** "5 minutes ago", "yesterday", or a date. */
export function ago(at: number | null, now: number): string {
  if (!at) return "not yet";
  const minutes = Math.round((now - at) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "Mar 22" from "2027-03-22", with the year only when it isn't this year. */
export function dayLabel(day: string | null, now: number): string | null {
  if (!day) return null;
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const thisYear = new Date(now).getUTCFullYear() === y;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(thisYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}

/** Whole days left until a deadline, never negative. */
export function daysLeft(deadline: number | null, now: number): number | null {
  if (deadline === null) return null;
  return Math.max(0, Math.ceil((deadline - now) / (24 * 60 * 60 * 1000)));
}
