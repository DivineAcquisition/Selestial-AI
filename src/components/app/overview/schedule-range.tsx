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
  const day = useQuery(api.overview.schedule, view === "week" ? "skip" : { companyId, asOf, view });
  const week = usePaginatedQuery(api.overview.schedulePage, view === "week" ? { companyId, asOf, view } : "skip", { initialNumItems: 100 });
  if (view !== "week") {
    if (!day) return <Skeleton className="h-10" />;
    return (
      <>
        <ScheduleTable visits={day.visits} dayStarts={day.dayStarts} now={asOf} timezone={timezone} onOpen={onOpen} emptyHint={emptyHint} />
        {day.truncated ? <p className="px-5 py-3 text-xs text-muted-foreground">Showing the first {day.visits.length} visits. Open Schedule to see the rest.</p> : null}
      </>
    );
  }
  if (week.status === "LoadingFirstPage") return <Skeleton className="h-10" />;
  const weekStart = localDayStart(asOf, timezone);
  const dayStarts = Array.from({ length: 7 }, (_, index) => addLocalDays(weekStart, index, timezone));
  return (
    <>
      <ScheduleTable visits={week.results} dayStarts={dayStarts} now={asOf} timezone={timezone} onOpen={onOpen} emptyHint={emptyHint} />
      {week.status === "CanLoadMore" || week.status === "LoadingMore" ? (
        <div className="px-5 py-3">
          <Button variant="outline" size="sm" disabled={week.status === "LoadingMore"} onClick={() => week.loadMore(100)}>
            {week.status === "LoadingMore" ? "Loading more visits…" : "Load more visits"}
          </Button>
        </div>
      ) : null}
    </>
  );
}
