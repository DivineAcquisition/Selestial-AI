"use client";

/** Repeating clients' visits by day: the same visits as Calendar and Dispatch, opened in the same place. */
import { useQuery, usePaginatedQuery } from "convex/react";
import Link from "next/link";

import { EmptyState } from "@/components/app/agentic/empty";
import { StatusPill, type StatusTone } from "@/components/app/agentic/status";
import { CrewFaces, listBox, listRow, Pills, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FOCUS } from "@/components/app/glass";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TextInput } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { todayKey } from "@/lib/app/finance";
import { dayWords, planHref, VISIT_RANGES, type VisitRange } from "@/lib/app/recurring";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { addDays } from "../../../../convex/lib/sales/cadence";
import { instant } from "./change";
import { RecurringPage, textLink } from "./frame";
import { useAddress } from "./plans";

const LOOK: Record<string, { label: string; tone: StatusTone }> = {
  completed: { label: "Done", tone: "done" },
  in_progress: { label: "Under way", tone: "working" },
  accepted: { label: "Crew said yes", tone: "done" },
  partly_staffed: { label: "Needs one more", tone: "attention" },
  awaiting_acceptance: { label: "Asked, no answer yet", tone: "info" },
  needs_coverage: { label: "Needs a cleaner", tone: "attention" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

export function RecurringVisits() {
  return (
    <RecurringPage tab="visits" title="Visits to your repeating clients" wait>
      {() => <Body />}
    </RecurringPage>
  );
}

function Body() {
  const { timezone } = useCompany();
  const now = useNow();
  const { params, set } = useAddress();
  const wanted = params.get("when");
  const day = /^\d{4}-\d{2}-\d{2}$/.test(params.get("day") ?? "") ? params.get("day")! : null;
  const range = VISIT_RANGES.find((one) => one.id === wanted) ?? VISIT_RANGES[2];
  const today = now ? todayKey(timezone, now) : null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Pills<VisitRange> label="When" at={day ? null : range.id} onPick={(next) => set({ when: next === "week" ? null : next, day: null })} items={VISIT_RANGES.map((one) => ({ id: one.id, label: one.label }))} />
        <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
          Go to
          <TextInput type="date" aria-label="Go to a day" value={day ?? ""} onChange={(event) => set({ day: event.target.value || null })} className="w-40" />
        </label>
      </div>
      {!today ? <Skeleton className="h-96 rounded-3xl" /> : range.id === "undecided" && !day ? <Undecided /> : <Days key={`${range.id}-${day}-${today}`} from={day ?? addDays(today, range.from)} days={day ? 1 : range.days} open={!day && range.id === "open"} />}
    </div>
  );
}

function Days({ from, days, open }: { from: string; days: number; open: boolean }) {
  const { companyId, timezone } = useCompany();
  const detail = useDetail();
  const start = instant(from, "00:00", timezone);
  const end = instant(addDays(from, days), "00:00", timezone);
  const { results, status, loadMore } = usePaginatedQuery(api.recurring.visits, { companyId, from: start, to: end, only: open ? "open" : "all" }, { initialNumItems: 40 });
  if (status === "LoadingFirstPage") return <Skeleton className="h-96 rounded-3xl" aria-label="Loading visits" />;
  const byDay = new Map<string, typeof results>();
  for (const visit of results) {
    const day = todayKey(timezone, visit.startsAt);
    byDay.set(day, [...(byDay.get(day) ?? []), visit]);
  }
  if (!results.length && status === "Exhausted") return <EmptyState caughtUp={open} title={open ? "Every visit has its crew" : days === 1 ? `No visits ${dayWords(from)}` : "No visits then"} detail={open ? "Nothing in the next two weeks needs anyone." : "Choose other days, or open a plan to see what is expected."} />;
  return (
    <div className="grid gap-5">
      {[...byDay].map(([day, visits]) => (
        <section key={day} aria-labelledby={`day-${day}`}>
          <h2 id={`day-${day}`} className="sticky top-0 z-[1] mb-2 flex items-baseline gap-2 bg-background/90 py-1 text-base font-semibold tracking-[-0.02em] text-strong backdrop-blur">
            {dayWords(day)} <span className="text-sm font-normal text-muted-foreground">{visits.length}</span>
          </h2>
          <ul className={listBox}>
            {visits.map((visit) => {
              const look = LOOK[visit.state]!;
              return (
                <li key={visit.jobId} className={cn(listRow, "flex items-center")}>
                  <button type="button" onClick={() => detail({ kind: "job", id: visit.jobId })} className={cn("grid min-w-0 flex-1 grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-3 px-4 py-3 text-left hover:bg-brand-500/[.045] @2xl/main:grid-cols-[5.5rem_minmax(0,1fr)_auto_auto]", FOCUS, "focus-visible:-outline-offset-2")}>
                    <span className="text-sm font-semibold text-strong tabular-nums">{new Date(visit.startsAt).toLocaleTimeString("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" })}</span>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold tracking-[-0.02em] text-strong">{visit.customer}</span>
                      <span className="block truncate text-sm text-muted-foreground">
                        {visit.serviceType} · {visit.place}
                        {visit.kind === "correction" ? " · Putting right, free" : ""}
                      </span>
                    </span>
                    <CrewFaces names={visit.crew} open={Math.max(0, visit.requiredCrew - visit.acceptedCrew)} className="hidden @2xl/main:flex" />
                    <span className="col-start-2 @2xl/main:col-start-auto">
                      <StatusPill tone={look.tone} label={look.label} />
                    </span>
                  </button>
                  <Link href={planHref(visit.ref, "visits")} className={cn("mr-4 hidden shrink-0 text-sm @2xl/main:block", textLink)}>
                    Plan<span className="sr-only"> of {visit.customer}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {status === "Exhausted" ? null : (
        <Button variant="outline" className="justify-self-start" loading={status === "LoadingMore"} onClick={() => loadMore(40)}>
          Show more
        </Button>
      )}
    </div>
  );
}

function Undecided() {
  const { companyId } = useCompany();
  const rows = useQuery(api.recurring.undecidedDays, { companyId });
  if (!rows) return <Skeleton className="h-64 rounded-3xl" />;
  if (!rows.length) return <EmptyState caughtUp title="No days to agree" detail="A visit that falls on a day you're closed waits here for another day." />;
  return (
    <ul className={listBox}>
      {rows.map((row) => (
        <li key={row.visitId} className={listRow}>
          <Link href={planHref(row.ref, "visits")} className={cn("grid gap-0.5 px-4 py-3 hover:bg-brand-500/[.045]", FOCUS, "focus-visible:-outline-offset-2")}>
            <span className="font-semibold tracking-[-0.02em] text-strong">
              {row.client}, {dayWords(row.day)}
            </span>
            <Small>{row.words}</Small>
          </Link>
        </li>
      ))}
    </ul>
  );
}
