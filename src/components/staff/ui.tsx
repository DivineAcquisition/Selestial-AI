"use client";

import Link from "next/link";

import { ArrowUpRight, CheckCircle2 } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import type { StaffIcon } from "@/components/staff/nav";
import { cn } from "@/lib/utils";

/**
 * The staff console's own building blocks. Pages still use Panel and PageHeader from the workspace shell for
 * their sections; these add what a queue console needs on top: tiles that lead somewhere, filter tabs that
 * carry counts, queue cards with a tone, and one empty state.
 */

export type Tone = "neutral" | "brand" | "warning" | "danger" | "success" | "info";

const TONE_RING: Record<Tone, string> = {
  neutral: "border-border",
  brand: "border-brand-500/30",
  warning: "border-warning/45",
  danger: "border-destructive/45",
  success: "border-success/35",
  info: "border-info/35",
};
const TONE_ICON: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  brand: "bg-brand-950 text-brand-300",
  warning: "bg-warning/12 text-warning-foreground",
  danger: "bg-destructive/12 text-destructive-foreground",
  success: "bg-success/12 text-success-foreground",
  info: "bg-info/12 text-info-foreground",
};
const TONE_BAR: Record<Tone, string> = {
  neutral: "bg-border",
  brand: "bg-brand-500",
  warning: "bg-warning",
  danger: "bg-destructive",
  success: "bg-success",
  info: "bg-info",
};

/** A number that matters, with where to go about it. Undefined value means still loading. */
export function StatTile({ label, value, hint, href, icon: Icon, tone = "neutral" }: { label: string; value: number | string | undefined; hint?: React.ReactNode; href?: string; icon?: StaffIcon; tone?: Tone }) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {Icon ? (
          <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", TONE_ICON[tone])}>
            <Icon className="size-4" aria-hidden />
          </span>
        ) : null}
      </div>
      <div className="mt-1 flex items-end justify-between gap-2">
        {value === undefined ? <Skeleton className="h-8 w-14" /> : <span className="font-heading text-[1.75rem] leading-none tracking-tight text-strong tabular-nums">{value}</span>}
        {href ? <ArrowUpRight className="size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden /> : null}
      </div>
      {hint ? <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{hint}</p> : null}
    </>
  );
  const classes = cn("group relative flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-card p-4 transition-[border-color,box-shadow]", TONE_RING[tone]);
  if (!href) return <div className={classes}>{body}</div>;
  return (
    <Link href={href} className={cn(classes, "hover:border-brand-500/45 hover:shadow-[0_12px_32px_-20px_rgba(var(--brand-rgb),0.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500")}>
      {body}
    </Link>
  );
}

/** Segmented filter tabs. Each option may carry a count; the selected one is announced as pressed. */
export function FilterTabs<T extends string>({ label, value, onChange, options, className }: { label: string; value: T; onChange: (value: T) => void; options: readonly { value: T; label: string; count?: number }[]; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("flex max-w-full gap-0.5 overflow-x-auto rounded-xl border border-border bg-muted/70 p-0.5 [scrollbar-width:none]", className)}>
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex min-h-8 shrink-0 items-center gap-1.5 rounded-[10px] px-3 text-sm whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500",
              on ? "bg-card font-semibold text-strong shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-strong",
            )}
          >
            {option.label}
            {option.count !== undefined ? <span className={cn("rounded-md px-1.5 text-[11px] tabular-nums", on ? "bg-brand-950 text-brand-300" : "bg-overlay/[0.06]")}>{option.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** One item in a work queue: a tone bar down its left edge, a heading row, then whatever the item needs. */
export function QueueCard({ tone = "neutral", title, meta, status, children, className }: { tone?: Tone; title: React.ReactNode; meta?: React.ReactNode; status?: React.ReactNode; children?: React.ReactNode; className?: string }) {
  return (
    <article className={cn("relative min-w-0 overflow-hidden rounded-2xl border border-border bg-card", className)}>
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", TONE_BAR[tone])} />
      <div className="grid gap-3 py-4 pr-4 pl-5 sm:pr-5 sm:pl-6">
        <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
          <div className="min-w-0">
            <h2 className="text-[0.9375rem] font-semibold break-words text-strong">{title}</h2>
            {meta ? <p className="mt-0.5 text-xs text-muted-foreground">{meta}</p> : null}
          </div>
          {status ? <div className="flex shrink-0 flex-wrap items-center gap-1.5">{status}</div> : null}
        </header>
        {children ? <div className="grid min-w-0 gap-3 text-sm [overflow-wrap:anywhere]">{children}</div> : null}
      </div>
    </article>
  );
}

/** Nothing to do. Said plainly, with a calm mark so an empty queue reads as good news. */
export function EmptyState({ title, body, className }: { title: string; body?: string; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center", className)}>
      <span className="flex size-10 items-center justify-center rounded-full bg-success/12 text-success-foreground">
        <CheckCircle2 className="size-5" aria-hidden />
      </span>
      <p className="text-sm font-semibold text-strong">{title}</p>
      {body ? <p className="max-w-md text-sm text-muted-foreground">{body}</p> : null}
    </div>
  );
}

export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="grid gap-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-28 rounded-2xl" />
      ))}
    </div>
  );
}

/** A label and its value, stacked. Renders nothing for an empty value. */
export function Detail({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className="mt-0.5 break-words text-strong">{children}</dd>
    </div>
  );
}

/** Two letters for a person or company, on a tinted disc. */
export function Monogram({ name, className }: { name: string; className?: string }) {
  const letters =
    name
      .split(/[\s@._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join("") || "?";
  return (
    <span aria-hidden className={cn("flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-500/10 text-[11px] font-semibold text-brand-300", className)}>
      {letters}
    </span>
  );
}

export const formatWhen = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

export function ago(at: number, now: number) {
  if (!now) return formatWhen(at);
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}
