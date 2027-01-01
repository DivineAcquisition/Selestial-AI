"use client";

/**
 * Pieces Prospector's screens share: its path and lead, the batch's progress steps and small figures. Progress is
 * only ever what the work recorded: a step is running, done with what it did, blocked with why, or skipped. There
 * is no percentage, and nothing is shown ahead of the work.
 */
import { PageHeader } from "@/components/app/shell";
import { StatusPill, VARIANT_TONE } from "@/components/app/agentic/status";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

import { Check, CircleDashed, Loader2, TriangleAlert, Minus } from "@/components/icons";
import { cn } from "@/lib/utils";

import type { api } from "../../../../convex/_generated/api";

export const PROSPECTOR_PATH = "/app/agents/prospector";
/** The one list of businesses. Calls and visits are views of it (accounts.tsx). */
export const ACCOUNTS_PATH = `${PROSPECTOR_PATH}/accounts`;
export const CALLS_PATH = `${ACCOUNTS_PATH}?view=call`;
export const VISITS_PATH = `${ACCOUNTS_PATH}?view=visit`;
export const callHref = (id: string) => `${CALLS_PATH}&account=${id}`;
export const doorHref = (id: string) => `${VISITS_PATH}&account=${id}`;
export const PROSPECTOR_LEAD = "Your AI commercial acquisition agent";

export type Onboarding = FunctionReturnType<typeof api.prospector.onboarding>;
export type Overview = FunctionReturnType<typeof api.prospector.overview>;
export type StartedOverview = Extract<Overview, { started: true }>;
export type RunView = NonNullable<StartedOverview["run"]>;
export type Account = NonNullable<FunctionReturnType<typeof api.prospectorAccounts.account>>;
export type StartedCalls = Extract<FunctionReturnType<typeof api.prospectorTouches.calls>, { started: true }>;
export type StartedVisits = Extract<FunctionReturnType<typeof api.prospectorTouches.visits>, { started: true }>;
export type Brief = NonNullable<FunctionReturnType<typeof api.prospectorTouches.prepare>>;

/** A link from a source or a business's website, only when it is plain http(s). Anything else isn't a link. */
export function safeLink(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

const STAGE_TONE: Record<string, "outline" | "info" | "success" | "warning" | "error" | "secondary"> = {
  new: "outline",
  suitable: "outline",
  researched: "outline",
  ready: "secondary",
  contacted: "info",
  replied: "warning",
  handed_off: "success",
  finished: "outline",
  set_aside: "outline",
  do_not_contact: "error",
};

export function StageBadge({ stage, words }: { stage: string; words: string }) {
  return <StatusPill tone={VARIANT_TONE[STAGE_TONE[stage] ?? "outline"]} label={words} />;
}

/** The account open over a page, kept in the address (`?account=`) so it can be linked to and survives a reload. */
export function useAccountParam() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get("account");
  const set = useCallback(
    (id: string | null) => {
      const next = new URLSearchParams(params.toString());
      if (id) next.set("account", id);
      else next.delete("account");
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );
  return { openId, open: (id: string) => set(id), close: () => set(null) };
}

export const plural = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString()} ${n === 1 ? word : many}`;
/** A date as a person reads it, on the given clock: "Mar 1, 2027". */
export const dateLabel = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" }).format(new Date(at));

const STEP_TONE: Record<string, { icon: React.ReactNode; text: string; words: string }> = {
  waiting: { icon: <CircleDashed className="size-4 text-muted-foreground/70" aria-hidden />, text: "text-muted-foreground", words: "Not started" },
  running: { icon: <Loader2 className="size-4 animate-spin text-brand-400 motion-reduce:animate-none" aria-hidden />, text: "text-strong", words: "In progress" },
  done: { icon: <Check className="size-4 text-success-foreground" aria-hidden />, text: "text-strong", words: "Done" },
  blocked: { icon: <TriangleAlert className="size-4 text-warning-foreground" aria-hidden />, text: "text-strong", words: "Waiting" },
  skipped: { icon: <Minus className="size-4 text-muted-foreground/70" aria-hidden />, text: "text-muted-foreground", words: "Skipped" },
  failed: { icon: <TriangleAlert className="size-4 text-destructive-foreground" aria-hidden />, text: "text-strong", words: "Couldn't finish" },
};

/** The batch's seven steps, each as the work left it. */
export function StepList({ steps }: { steps: RunView["steps"] }) {
  return (
    <ol className="grid gap-1.5" aria-label="Research progress">
      {steps.map((step) => {
        const tone = STEP_TONE[step.state] ?? STEP_TONE.waiting!;
        return (
          <li key={step.key} className="flex items-start gap-3 rounded-lg px-2 py-1.5">
            <span className="mt-0.5 shrink-0">{tone.icon}</span>
            <span className="min-w-0 flex-1">
              <span className={cn("block text-sm", tone.text)}>
                {step.label}
                <span className="sr-only">: {tone.words}</span>
              </span>
              {step.detail ? <span className="block text-xs text-muted-foreground">{step.detail}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function Figure({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-background/60 px-3.5 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-heading text-2xl tracking-tight text-strong tabular-nums">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** A plain note with an icon, for blockers and honest states. */
export function Note({ tone = "info", children, action }: { tone?: "info" | "warning"; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-3 rounded-xl border px-3.5 py-3 text-sm", tone === "warning" ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 text-strong" : "border-border bg-background/60 text-foreground")}>
      <p className="flex min-w-0 flex-1 items-start gap-2">
        <TriangleAlert className={cn("mt-0.5 size-4 shrink-0", tone === "warning" ? "text-brand-300" : "text-muted-foreground")} aria-hidden />
        <span className="min-w-0">{children}</span>
      </p>
      {action}
    </div>
  );
}

export function NotSetUp({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} crumbs={[{ label: "Prospector", href: PROSPECTOR_PATH }, { label: title }]} />
      <p className="rounded-2xl white-box px-5 py-8 text-center text-sm text-muted-foreground">
        Prospector isn&apos;t set up yet.{" "}
        <Link className="font-medium text-brand-300 hover:underline" href={PROSPECTOR_PATH}>
          Set it up
        </Link>
      </p>
    </>
  );
}
