"use client";

import { usePaginatedQuery, useQuery } from "convex/react";

import { ScheduleTable, type ScheduleView } from "@/components/app/overview/schedule-table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { addLocalDays, localDayStart } from "@/lib/app/format";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { RecordRef } from "../../../../convex/overview";

/** One day is one read. A week is paged, so a busy company still sees every visit. */
export function ScheduleRange({
  companyId,
  asOf,
  view,
  timezone,
  onOpen,
  emptyHint,
}: {
  companyId: Id<"companies">;
  asOf: number;
  view: ScheduleView;
  timezone: string;
  onOpen: (ref: RecordRef) => void;
  emptyHint?: React.ReactNode;
}) {
  // The reads take the day, not the minute: a new argument every minute would put a paged week back to its first page.
  const today = localDayStart(asOf, timezone);
  const day = useQuery(api.overview.schedule, view === "week" ? "skip" : { companyId, asOf: today, view });
  const week = usePaginatedQuery(api.overview.schedulePage, view === "week" ? { companyId, asOf: today, view } : "skip", { initialNumItems: 100 });
  if (view !== "week") {
    if (!day) return <Skeleton className="h-10" />;
    return (
      <>
        <ScheduleTable visits={day.visits} dayStarts={day.dayStarts} now={asOf} timezone={timezone} onOpen={onOpen} emptyHint={emptyHint} />
        {day.truncated ? <p className="px-5 py-3 text-xs text-muted-foreground">Showing the first {day.visits.length} visits of the day. Choose Week to load every visit.</p> : null}
      </>
    );
  }
  if (week.status === "LoadingFirstPage") return <Skeleton className="h-10" />;
  const dayStarts = Array.from({ length: 7 }, (_, index) => addLocalDays(today, index, timezone));
  const more = week.status !== "Exhausted";
  return (
    <>
      <ScheduleTable visits={week.results} dayStarts={dayStarts} now={asOf} timezone={timezone} onOpen={onOpen} emptyHint={emptyHint} more={more} />
      {more ? (
        <div className="flex flex-wrap items-center gap-3 px-5 py-3">
          <Button variant="outline" size="sm" disabled={week.status === "LoadingMore"} onClick={() => week.loadMore(100)}>
            {week.status === "LoadingMore" ? "Loading more visits…" : "Load more visits"}
          </Button>
          <p className="text-xs text-muted-foreground">Showing the first {week.results.length} visits of the week.</p>
        </div>
      ) : null}
    </>
  );
}
