"use client";

/**
 * Cleaners › Onboarding (docs/cleaners/03-pages.md). One place for both halves: Progress (who is onboarding, who acts next, and whether it
 * holds up all work, one kind of job or only pay) and Setup (what future hires see, edited as one draft with a
 * preview and published once). It opens on Progress while anyone is onboarding, otherwise on Setup. The view, the
 * group filter and the step being edited are in the address, so back, reload and shared links keep them.
 * Old links still land: /cleaners/onboarding/setup opens Setup, and ?step= opens that step.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback } from "react";

import { EmptyState } from "@/components/app/agentic";
import { ViewTabs } from "@/components/app/agentic/list-toolbar";
import { useCompany } from "@/components/app/company";
import { Headline } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { Users } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { CleanersNav } from "./local-nav";
import { OnboardingEditor } from "./onboarding-setup";
import { TrackRow, trackTitle, waitsOnYou, type Queue } from "./track";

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
  const view: View | null = asked === "progress" || asked === "setup" ? asked : params.get("step") || initial === "setup" ? "setup" : queue ? (queue.active > 0 || queue.rows.some(waitsOnYou) ? "progress" : "setup") : null;
  return (
    <>
      <Headline page="/app/cleaners" name="Onboarding" title={view === "setup" ? "What new hires are asked." : trackTitle(queue)} />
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

/** The groups in the words of the person reading them. */
const GROUP_TITLES: Record<string, string> = { office_review: "Waiting on you", changes_requested: "Sent back", cleaner_action: "Waiting on them", complete: "All done" };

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
      <div role="group" aria-label="Show only" className="flex flex-wrap gap-2">
        {queue.groups
          .filter((entry) => entry.count > 0 || group === entry.group)
          .map((entry) => {
            const on = group === entry.group;
            return (
              <button
                key={entry.group}
                type="button"
                aria-pressed={on}
                title={entry.body}
                onClick={() => onGroup(on ? null : entry.group)}
                className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 max-sm:min-h-11", on ? "border-brand-500 bg-brand-soft text-brand-300" : "border-border bg-card text-strong hover:bg-state-hover")}
              >
                {GROUP_TITLES[entry.group] ?? entry.title}
                <span className="tabular-nums text-muted-foreground">{entry.count}</span>
                <span className="sr-only">{entry.body}</span>
              </button>
            );
          })}
      </div>
      {queue.capped ? <p className="text-xs text-muted-foreground">Showing the first 300 people onboarding.</p> : null}
      <ul className="grid gap-3" aria-label={group ? `${queue.groups.find((g) => g.group === group)?.title ?? ""}` : "Everyone onboarding"}>
        {rows.map((row) => (
          <TrackRow key={row.cleanerId} row={row} />
        ))}
      </ul>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">Nobody in this group.</p> : null}
    </div>
  );
}
