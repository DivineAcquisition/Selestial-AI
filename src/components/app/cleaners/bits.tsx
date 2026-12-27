"use client";

/**
 * The Cleaners workspace's visual vocabulary: a person's avatar, their engagement and readiness badges, and
 * the small chips for areas, skills and crews. Every state has words; color only reinforces them.
 */
import { StatusPill, type StatusTone } from "@/components/app/agentic/status";
import { Check, CircleDashed, CircleSlash, Clock, Hand, PauseCircleIcon, TriangleAlert, UserX } from "@/components/icons";
import { cn } from "@/lib/utils";

export type ReadinessState = "ready" | "blocked" | "onboarding" | "not_active";
export type EngagementStatus = "onboarding" | "ready" | "paused" | "suspended" | "ended";
export type Engagement = "employee" | "contractor" | "subcontractor";

/** Soft, readable tones for initials. Chosen from the name so a person keeps their color. */
const TONES = [
  "bg-[linear-gradient(145deg,#d8d0ff,#a694fb)] text-[#3a2391]",
  "bg-[linear-gradient(145deg,#c9e6ff,#8cc2f7)] text-[#144d86]",
  "bg-[linear-gradient(145deg,#bff0dc,#79d3b4)] text-[#0d5b45]",
  "bg-[linear-gradient(145deg,#ffefc0,#fbcf6b)] text-[#6b4700]",
  "bg-[linear-gradient(145deg,#ffd0dd,#f69bb6)] text-[#8a2046]",
  "bg-[linear-gradient(145deg,#ffe1c8,#f9b27c)] text-[#7a3f10]",
];

/** The same number for the same name every time, spread evenly: a plain sum gives a whole list one colour. */
export function steadyIndex(name: string, count: number): number {
  let hash = 0x811c9dc5;
  for (const char of name) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return (((hash >>> 16) ^ hash) >>> 0) % count;
}

function toneOf(name: string): string {
  return TONES[steadyIndex(name, TONES.length)];
}

const SIZES = { xs: "size-7 text-2xs", sm: "size-9 text-xs", md: "size-11 text-sm", lg: "size-14 text-base", xl: "size-20 text-xl" } as const;

export function Avatar({ name, initials, photoUrl, size = "md", className }: { name: string; initials: string; photoUrl?: string | null; size?: keyof typeof SIZES; className?: string }) {
  if (photoUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- a private storage address, not a static asset
    return <img src={photoUrl} alt="" className={cn("shrink-0 rounded-full object-cover ring-1 ring-border", SIZES[size], className)} />;
  }
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full font-semibold tracking-wide ring-1 ring-black/5", SIZES[size], toneOf(name), className)}>
      {initials}
    </span>
  );
}

export const ENGAGEMENT_WORDS: Record<Engagement, string> = { employee: "Employee", contractor: "Independent contractor", subcontractor: "Subcontractor worker" };
export const ENGAGEMENT_SHORT: Record<Engagement, string> = { employee: "Employee", contractor: "Contractor", subcontractor: "Subcontractor" };
export const STATUS_WORDS: Record<EngagementStatus, string> = { onboarding: "Onboarding", ready: "Active", paused: "Paused", suspended: "Suspended", ended: "Ended" };

const STATUS_TONE: Record<EngagementStatus, StatusTone> = { onboarding: "info", ready: "done", paused: "attention", suspended: "failed", ended: "neutral" };

/** Engagement status: whether a person made the relationship active. It says nothing about readiness. */
export function StatusBadge({ status, size = "sm" }: { status: EngagementStatus; size?: "sm" | "default" }) {
  const Icon = status === "ready" ? Check : status === "paused" ? PauseCircleIcon : status === "suspended" ? Hand : status === "ended" ? UserX : CircleDashed;
  return <StatusPill tone={STATUS_TONE[status]} icon={Icon} size={size} label={STATUS_WORDS[status]} />;
}

export const READINESS_WORDS: Record<ReadinessState, string> = { ready: "Ready for assignments", blocked: "Not ready for assignments", onboarding: "Onboarding", not_active: "Not taking work" };

/** Job eligibility in words, with a dot that agrees with them. */
export function ReadinessLine({ state, detail, className }: { state: ReadinessState; detail?: string | null; className?: string }) {
  const dot = state === "ready" ? "bg-success" : state === "blocked" ? "bg-destructive" : state === "onboarding" ? "bg-info" : "bg-muted-foreground/50";
  return (
    <p className={cn("flex min-w-0 items-start gap-2 text-sm", className)}>
      <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", dot)} />
      <span className="min-w-0">
        <span className="font-medium text-strong">{READINESS_WORDS[state]}</span>
        {detail ? <span className="block text-xs leading-relaxed text-muted-foreground">{detail}</span> : null}
      </span>
    </p>
  );
}

export function ReadinessBadge({ state }: { state: ReadinessState }) {
  const tone = state === "ready" ? "done" : state === "blocked" ? "failed" : state === "onboarding" ? "info" : "neutral";
  const icon = state === "ready" ? Check : state === "blocked" ? TriangleAlert : state === "onboarding" ? Clock : PauseCircleIcon;
  return <StatusPill tone={tone} icon={icon} label={state === "ready" ? "Ready" : state === "blocked" ? "Not ready" : state === "onboarding" ? "Onboarding" : "Not taking work"} />;
}

/** A thin bar for onboarding progress. The words are always beside it. */
export function Progress({ met, total, className }: { met: number; total: number; className?: string }) {
  const share = total > 0 ? Math.round((met / total) * 100) : 0;
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <span className="h-1.5 w-full min-w-12 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={met} aria-label={`${met} of ${total} requirements met`}>
        <span className="block h-full rounded-full bg-brand-500 transition-[width] duration-500" style={{ width: `${share}%` }} />
      </span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {met}/{total}
      </span>
    </span>
  );
}

/** A few chips and a "+N" for the rest, so a card never grows a wall of tags. */
export function Chips({ items, max = 3, tone = "muted", label }: { items: string[]; max?: number; tone?: "muted" | "brand"; label: string }) {
  if (items.length === 0) return null;
  const shown = items.slice(0, max);
  return (
    <ul className="flex flex-wrap gap-1" aria-label={label}>
      {shown.map((item) => (
        <li key={item} className={cn("rounded-md px-1.5 py-0.5 text-2xs font-medium leading-4", tone === "brand" ? "bg-brand-950 text-brand-300" : "bg-muted text-muted-foreground")}>
          {item}
        </li>
      ))}
      {items.length > max ? <li className="rounded-md px-1.5 py-0.5 text-2xs font-medium leading-4 text-muted-foreground">+{items.length - max}</li> : null}
    </ul>
  );
}

export const REQUIREMENT_STATE_WORDS = {
  not_started: "Not started",
  submitted: "Submitted",
  awaiting_review: "Awaiting review",
  accepted: "Accepted",
  needs_changes: "Needs changes",
  expired: "Expired",
  waived: "Waived",
} as const;
export type RequirementState = keyof typeof REQUIREMENT_STATE_WORDS;

export function RequirementBadge({ state }: { state: RequirementState }) {
  const tone = state === "accepted" ? "done" : state === "awaiting_review" || state === "submitted" ? "info" : state === "needs_changes" || state === "expired" ? "attention" : "neutral";
  const icon = state === "accepted" ? Check : state === "waived" ? CircleSlash : state === "awaiting_review" || state === "submitted" ? Clock : state === "needs_changes" || state === "expired" ? TriangleAlert : CircleDashed;
  return <StatusPill tone={tone} icon={icon} label={REQUIREMENT_STATE_WORDS[state]} />;
}

export const EFFECT_WORDS = { blocks_assignments: "Needed before work", blocks_payment: "Needed before payment", informational: "For information" } as const;
