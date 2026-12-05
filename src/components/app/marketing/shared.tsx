"use client";

/**
 * The pieces every Marketing screen is built from. Selestial's own status for a campaign and what an ad platform
 * reports are always shown apart, each with its own label. What a finding rests on is always shown, and an
 * estimate or Selestial's experience is drawn dashed so it is never read as the company's own evidence. Work
 * shows its real steps as they happen; nothing animates unless a run is really under way.
 */
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useCallback, useState, useSyncExternalStore } from "react";

import { ArrowUpRight, Check, CheckCircle2, CircleDashed, Copy, Hand, Hourglass, Loader2, Rocket, XCircle } from "@/components/icons";
import { RunBadge } from "@/components/app/agentic/status";
import type { RunState as SharedRunState } from "@/lib/app/agentic";
import { cn } from "@/lib/utils";

import type { api } from "../../../../convex/_generated/api";

export type MarketingOverview = FunctionReturnType<typeof api.marketing.overview>;
export type CampaignRow = MarketingOverview["campaigns"][number];
export type CampaignDetail = FunctionReturnType<typeof api.marketing.campaign>;
export type CampaignList = FunctionReturnType<typeof api.marketing.campaigns>;
export type SetupView = FunctionReturnType<typeof api.marketing.setup>;
export type ResultsView = FunctionReturnType<typeof api.marketingResults.results>;
export type ContentPlan = FunctionReturnType<typeof api.marketingContent.plan>;
export type Opportunity = MarketingOverview["opportunities"][number];
export type RunStep = { label: string; state: "waiting" | "running" | "done" | "failed" | "skipped"; detail?: string; at: number };

export type AccessState = { ok: true } | { ok: false; code: string; reason: string };
/** Why Marketing's own work can't run, or null. People can still edit, approve and record launches by hand. */
export const reasonOf = (state: AccessState): string | null => (state.ok ? null : state.reason);
export const isPaused = (state: AccessState) => !state.ok && state.code === "paused";

export const MARKETING_PATH = "/app/agents/marketing";
export const campaignPath = (id: string) => `${MARKETING_PATH}/campaigns/${id}`;
export const MARKETING_LEAD = "Prepares campaigns, launch packages and content from your own records. You approve the work and launch it yourself: Selestial never publishes, turns on or spends on ads.";
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const dollars = (cents: number | null | undefined) => (cents === null || cents === undefined ? "—" : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`);

type CampaignState = CampaignRow["state"];
const STATE_LOOK: Record<CampaignState, { icon: typeof Hand; tone: string }> = {
  draft: { icon: CircleDashed, tone: "border-border bg-muted text-strong" },
  in_review: { icon: Hand, tone: "border-warning/40 bg-warning/10 text-warning-foreground" },
  approved: { icon: CheckCircle2, tone: "border-success/30 bg-success/10 text-success-foreground" },
  launched: { icon: Rocket, tone: "border-brand-500/30 bg-brand-500/10 text-brand-300" },
  ended: { icon: CheckCircle2, tone: "border-border bg-background text-muted-foreground" },
  archived: { icon: CircleDashed, tone: "border-border bg-background text-muted-foreground" },
};

/** Selestial's own status: what people did here. "Launched by you" is a person's record, not a platform's. */
export function CampaignStatePill({ state, words, className }: { state: CampaignState; words: string; className?: string }) {
  const look = STATE_LOOK[state];
  const Icon = look.icon;
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap", look.tone, className)}>
      <Icon className="size-3.5" aria-hidden />
      {words}
    </span>
  );
}

/** What the ad platform last reported, labelled as the platform's, with when. Never Selestial's claim. */
export function PlatformPill({ platform, now }: { platform: CampaignRow["platform"]; now?: number | null }) {
  const at = platform.checkedAt ?? null;
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-dashed border-border bg-background px-2.5 text-xs text-muted-foreground whitespace-nowrap" title="What the ad platform reports, read only. Selestial never changes it.">
      <span className="font-medium text-strong">Platform:</span> {platform.words}
      {at && now ? <span className="text-muted-foreground">· {ageWords(now - at)}</span> : null}
    </span>
  );
}

function ageWords(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

const BASIS: Record<string, { label: string; tone: string }> = {
  record: { label: "Your records", tone: "border-success/30 bg-success/10 text-success-foreground" },
  reported: { label: "Platform reported", tone: "border-info/30 bg-info/10 text-info-foreground" },
  observed: { label: "Observed", tone: "border-dashed border-border bg-background text-muted-foreground" },
  estimate: { label: "Estimate", tone: "border-dashed border-border bg-background text-muted-foreground" },
  customer_words: { label: "Customers said", tone: "border-brand-500/30 bg-brand-500/10 text-brand-300" },
  owner: { label: "You told us", tone: "border-brand-500/30 bg-brand-500/10 text-brand-300" },
  web: { label: "Web", tone: "border-dashed border-border bg-background text-muted-foreground" },
  selestial: { label: "Selestial's experience", tone: "border-dashed border-warning/40 bg-background text-warning-foreground" },
};

/** What a finding rests on. Anything that is not the company's own evidence is drawn dashed. */
export function BasisTag({ basis }: { basis: string }) {
  const look = BASIS[basis] ?? BASIS.record;
  return <span className={cn("inline-flex h-5 shrink-0 items-center rounded-md border px-1.5 text-[11px] font-medium whitespace-nowrap", look.tone)}>{look.label}</span>;
}

/** A field the Owner copies into Meta or Google, with a button that says what happened. */
export function CopyButton({ value, label = "Copy", className }: { value: string; label?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setState("copied");
        } catch {
          setState("failed");
        }
        window.setTimeout(() => setState("idle"), 1800);
      }}
      className={cn("inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500 sm:h-6", className)}
      aria-label={state === "copied" ? "Copied" : `${label}: ${value.slice(0, 60)}`}
    >
      {state === "copied" ? <Check className="size-3.5 text-success-foreground" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Select and copy" : label}</span>
    </button>
  );
}

/** Saves a text file from the browser. Nothing is uploaded anywhere. */
export function downloadText(name: string, type: string, content: string) {
  const blob = new Blob([content], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const STEP_LOOK: Record<RunStep["state"], { icon: typeof Hand; tone: string; spin?: boolean }> = {
  waiting: { icon: CircleDashed, tone: "text-muted-foreground" },
  running: { icon: Loader2, tone: "text-brand-300", spin: true },
  done: { icon: CheckCircle2, tone: "text-success-foreground" },
  failed: { icon: XCircle, tone: "text-destructive-foreground" },
  skipped: { icon: CircleDashed, tone: "text-muted-foreground" },
};

/** Marketing's stored run states, in the shared run vocabulary (icon and words, never colour alone). */
const RUN_STATE: Record<string, { state: SharedRunState; label: string }> = {
  queued: { state: "queued", label: "Queued" },
  running: { state: "running", label: "Working" },
  complete: { state: "completed", label: "Done" },
  failed: { state: "failed", label: "Didn't finish" },
  canceled: { state: "cancelled", label: "Stopped" },
  blocked: { state: "waiting", label: "Blocked" },
};

/**
 * Marketing's work, step by step, as the record says it happened. A step spins only while it is really running.
 * A failed or blocked run says why, and that nothing was charged when that is so.
 */
export function RunTrace({ title, state, steps, error, result, onCancel, cancelling }: { title: string; state: string; steps: readonly RunStep[]; error: string | null; result?: string | null; onCancel?: () => void; cancelling?: boolean }) {
  const live = state === "queued" || state === "running";
  return (
    <section aria-label={title} aria-busy={live} className={cn("rounded-2xl border bg-card", state === "failed" || state === "blocked" ? "border-warning/40" : live ? "border-brand-500/40" : "border-border")}>
      <header className="flex flex-wrap items-center gap-2 px-4 pt-3.5 pb-2">
        <h3 className="min-w-0 flex-1 text-sm font-semibold text-strong">{title}</h3>
        <span aria-live="polite">
          <RunBadge state={RUN_STATE[state]?.state ?? "queued"} label={RUN_STATE[state]?.label ?? state} />
        </span>
        {onCancel && state === "queued" ? (
          <button type="button" onClick={onCancel} disabled={cancelling} className="text-xs font-medium text-brand-300 underline-offset-2 hover:underline disabled:opacity-60">
            Stop before it starts
          </button>
        ) : null}
      </header>
      <ol className="grid gap-1.5 px-4 pb-3.5">
        {steps.map((step, index) => {
          const look = STEP_LOOK[step.state];
          const Icon = look.icon;
          return (
            <li key={`${index}:${step.label}`} className="flex items-start gap-2 text-sm">
              <Icon className={cn("mt-0.5 size-4 shrink-0", look.tone, look.spin && "animate-spin motion-reduce:animate-none")} aria-hidden />
              <span className="min-w-0">
                <span className={cn(step.state === "waiting" || step.state === "skipped" ? "text-muted-foreground" : "text-strong")}>{step.label}</span>
                {step.detail ? <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{step.detail}</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
      {error ? <p className="border-t border-border px-4 py-2.5 text-sm text-strong [overflow-wrap:anywhere]">{error}</p> : result && !live ? <p className="border-t border-border px-4 py-2.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">{result}</p> : null}
    </section>
  );
}

/** The line every launch-related screen repeats: Selestial prepares, a person launches. */
export function ManualLaunchNote({ className }: { className?: string }) {
  return (
    <p className={cn("flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground", className)}>
      <Hand className="mt-0.5 size-3.5 shrink-0 text-strong" aria-hidden />
      <span>Marketing prepares the work; you launch it. Selestial never creates, turns on, pauses or pays for anything in your ad accounts, and never posts for you.</span>
    </p>
  );
}

export function Empty({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="grid justify-items-start gap-2 rounded-2xl border border-dashed border-border bg-card px-5 py-8">
      <p className="text-sm font-semibold text-strong">{title}</p>
      <p className="max-w-prose text-sm text-muted-foreground">{body}</p>
      {action}
    </div>
  );
}

export function OpenLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-xs font-medium text-brand-300 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
      {children}
      <ArrowUpRight className="size-3.5" aria-hidden />
    </Link>
  );
}

/** A small number with what it counts. A dash means there is nothing to count yet, never zero by default. */
export function Figure({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "warn" | "muted" }) {
  return (
    <div className={cn("grid gap-0.5 rounded-xl border bg-card px-3.5 py-3", tone === "warn" ? "border-warning/40" : "border-border")}>
      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{label}</span>
      <span className={cn("text-xl font-semibold tabular-nums", tone === "muted" ? "text-muted-foreground" : "text-strong")}>{value}</span>
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

/** A waiting state for the whole page, while the record loads. */
export function Waiting({ label }: { label: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Hourglass className="size-4" aria-hidden /> {label}
    </p>
  );
}

const storeListeners = new Set<() => void>();
/**
 * A value kept on this device (localStorage), read without an effect so the first render already has it. It is a
 * convenience only: the record of anything that matters is on the server.
 */
export function useStoredValue(key: string): [string | null, (value: string | null) => void] {
  const value = useSyncExternalStore(
    (notify) => {
      storeListeners.add(notify);
      window.addEventListener("storage", notify);
      return () => {
        storeListeners.delete(notify);
        window.removeEventListener("storage", notify);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    () => null,
  );
  const save = useCallback(
    (next: string | null) => {
      try {
        if (next === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, next);
      } catch {
        // Private browsing or blocked storage: kept for this visit only through the server's records.
      }
      storeListeners.forEach((notify) => notify());
    },
    [key],
  );
  return [value, save];
}
