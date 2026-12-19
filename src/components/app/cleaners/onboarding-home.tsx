"use client";

/**
 * Cleaners › Onboarding. One place for both halves: Progress (who is onboarding, who acts next, and whether it
 * holds up all work, one kind of job or only pay) and Setup (what future hires see, edited as one draft with a
 * preview and published once). It opens on Progress while anyone is onboarding, otherwise on Setup. The view, the
 * group filter and the step being edited are in the address, so back, reload and shared links keep them.
 * Old links still land: /cleaners/onboarding/setup opens Setup, and ?step= opens that step.
 */
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback } from "react";

import { EmptyState } from "@/components/app/agentic";
import { ViewTabs } from "@/components/app/agentic/list-toolbar";
import { useCompany } from "@/components/app/company";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Check, ChevronRight, Users } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { ago } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { CleanersNav } from "./local-nav";
import { OnboardingEditor } from "./onboarding-setup";
import { profilePath } from "./state";

type Queue = FunctionReturnType<typeof api.onboardingQueue.queue>;
type QueueRow = Queue["rows"][number];
type View = "progress" | "setup";

export function OnboardingHome({ initial }: { initial?: View }) {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem] rounded-2xl" />}>
      <Home initial={initial} />
    </Suspense>
  );
}

function useParams() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const set = useCallback(
    (changes: Record<string, string | null>, push = false) => {
      const next = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      const url = `${pathname}${next.size ? `?${next}` : ""}`;
      if (push) router.push(url, { scroll: false });
      else router.replace(url, { scroll: false });
    },
    [params, pathname, router],
  );
  return { params, set };
}

function Home({ initial }: { initial?: View }) {
  const { companyId } = useCompany();
  const now = useNow();
  const { params, set } = useParams();
  const queue = useQuery(api.onboardingQueue.queue, now ? { companyId, asOf: now } : "skip");
  const asked = params.get("view");
  // An old link to a step (?step=agreement) means Setup.
  const view: View | null = asked === "progress" || asked === "setup" ? asked : params.get("step") || initial === "setup" ? "setup" : queue ? (queue.active > 0 ? "progress" : "setup") : null;
  return (
    <>
      <PageHeader title="Cleaners" lead="Who is onboarding and who acts next, and what future hires are asked to do." />
      <CleanersNav />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <ViewTabs<View>
          label="Onboarding"
          value={view ?? "progress"}
          onChange={(next) => set({ view: next, group: null }, true)}
          views={[
            { id: "progress", label: "Progress", count: queue ? queue.active : undefined, hint: "People onboarding now, grouped by who acts next" },
            { id: "setup", label: "Setup", hint: "What future hires see and what each step holds up" },
          ]}
        />
      </div>
      {view === null ? <Skeleton className="h-96 rounded-2xl" /> : view === "progress" ? <Progress queue={queue} group={params.get("group")} onGroup={(group) => set({ group })} /> : <OnboardingEditor step={params.get("step")} onStep={(step) => set({ step })} />}
    </>
  );
}

const GROUP_TONE: Record<string, string> = {
  office_review: "text-warning-foreground bg-warning/12",
  changes_requested: "text-destructive-foreground bg-destructive/10",
  cleaner_action: "text-info-foreground bg-info/10",
  complete: "text-success-foreground bg-success/10",
};

function Progress({ queue, group, onGroup }: { queue: Queue | undefined; group: string | null; onGroup: (group: string | null) => void }) {
  if (!queue) return <Skeleton className="h-96 rounded-2xl" />;
  if (queue.rows.length === 0)
    return (
      <EmptyState
        icon={Users}
        className="py-14"
        title="Nobody is onboarding"
        detail="People you invite appear here until every step is done, grouped by who acts next."
        action={
          <Link href="?view=setup" className="text-sm font-medium text-brand-300 underline-offset-4 hover:underline">
            Review what new hires are asked to do
          </Link>
        }
      />
    );
  const rows = group ? queue.rows.filter((row) => row.group === group) : queue.rows;
  return (
    <div className="grid gap-4">
      <section aria-label="Onboarding by who acts next" className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line-subtle bg-line-subtle @3xl/main:grid-cols-4">
        {queue.groups.map((entry) => {
          const on = group === entry.group;
          return (
            <button
              key={entry.group}
              type="button"
              aria-pressed={on}
              title={entry.body}
              onClick={() => onGroup(on ? null : entry.group)}
              className={cn(
                "grid min-h-16 content-start gap-1.5 bg-card px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none",
                on ? "bg-brand-soft shadow-[inset_0_-2px_0_var(--color-brand-500)]" : "hover:bg-state-hover",
              )}
            >
              <span className="flex items-center gap-2 text-xs font-medium text-fg-secondary">
                <span className={cn("size-2 rounded-full", GROUP_TONE[entry.group])} aria-hidden />
                {entry.title}
              </span>
              <span className="text-2xl leading-none font-semibold tabular-nums text-strong">{entry.count}</span>
              <span className="sr-only">{entry.body}</span>
            </button>
          );
        })}
      </section>
      {queue.capped ? <p className="text-xs text-muted-foreground">Showing the first 300 people onboarding.</p> : null}
      <ul className="grid gap-2" aria-label={group ? `${queue.groups.find((g) => g.group === group)?.title ?? ""}` : "Everyone onboarding"}>
        {rows.map((row) => (
          <QueueItem key={row.cleanerId} row={row} words={queue.groups.find((g) => g.group === row.group)!} />
        ))}
      </ul>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">Nobody in this group.</p> : null}
    </div>
  );
}

function QueueItem({ row, words }: { row: QueueRow; words: Queue["groups"][number] }) {
  const { timezone } = useCompany();
  const now = useNow();
  const pct = row.progress.total ? Math.round((row.progress.done / row.progress.total) * 100) : 100;
  return (
    <li>
      <Link href={profilePath(row.cleanerId, "onboarding")} className="group grid gap-3 rounded-2xl border border-border bg-card px-4 py-3 transition-colors hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] sm:items-center">
        <span className="min-w-0">
          <span className="block truncate font-medium text-strong">{row.name}</span>
          <span className="text-xs text-muted-foreground">
            {row.engagement} · {row.lastActivity ? `active ${ago(row.lastActivity, now || row.lastActivity, timezone)}` : "no activity yet"}
          </span>
          <span className="mt-2 flex items-center gap-2" aria-label={`${row.progress.done} of ${row.progress.total} steps done`}>
            <span className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full bg-brand-500" style={{ width: `${pct}%` }} />
            </span>
            <span className="text-xs tabular-nums text-muted-foreground">
              {row.progress.done}/{row.progress.total}
            </span>
          </span>
        </span>
        <span className="min-w-0 text-sm">
          <span className="flex flex-wrap items-center gap-x-2">
            <span className={cn("rounded-full px-2 py-0.5 text-2xs font-semibold", GROUP_TONE[row.group])}>{words.title}</span>
            {row.nextStep ? <span className="font-medium text-strong">{row.nextStep}</span> : null}
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{row.reason}</span>
          {row.officeTasks.length && row.group !== "office_review" ? <span className="mt-0.5 block text-xs text-strong">Yours too: {row.officeTasks.join(", ")}</span> : null}
          <Holds row={row} />
        </span>
        <ChevronRight className="hidden size-4 text-muted-foreground group-hover:text-strong sm:block" aria-hidden />
      </Link>
    </li>
  );
}

/** What the open items hold up, kept apart: all work, a kind of job, or pay only. */
function Holds({ row }: { row: QueueRow }) {
  const { issues } = row;
  if (row.eligibleForWork && !issues.service.length && !issues.payOnly.length)
    return (
      <span className="mt-1 flex items-center gap-1 text-xs text-success-foreground">
        <Check className="size-3.5" aria-hidden /> Nothing open holds up work
      </span>
    );
  return (
    <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
      {issues.allWork.length ? <span className="text-destructive-foreground">Holds up all work: {issues.allWork.join(", ")}</span> : null}
      {issues.service.map((item) => (
        <span key={item.label} className="text-warning-foreground">
          Holds up {item.services.join(", ")} jobs: {item.label}
        </span>
      ))}
      {issues.payOnly.length ? <span className="text-muted-foreground">Pay only: {issues.payOnly.join(", ")}</span> : null}
    </span>
  );
}
