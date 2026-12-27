"use client";

/** Every office and commercial site under recurring service, with the next 7 days' cover. The ones that need someone are first. */
import Link from "next/link";

import { EmptyState } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { ArrowLeft } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { CLIENTS_PATH, propertyPath } from "@/lib/app/clients";
import { shiftTime } from "@/lib/app/shifts";
import { useStableQuery } from "@/lib/app/stable-query";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";

type Row = Extract<FunctionReturnType<typeof api.commercialFacilities.board>, { allowed: true }>["rows"][number];

function Cover({ row }: { row: Row }) {
  if (row.shifts === 0) return <span className="text-sm text-muted-foreground">{row.planned ? "Not started yet" : "No shifts in the next 7 days"}</span>;
  if (row.covered === row.shifts)
    return (
      <span>
        <Badge variant="success" size="sm">
          {row.shifts === 1 ? "Covered" : `All ${row.shifts} covered`}
        </Badge>
      </span>
    );
  return (
    <span className="flex flex-wrap gap-1.5">
      {row.short ? (
        <Badge variant={row.alerted ? "error" : "warning"} size="sm">
          {row.short} {row.short === 1 ? "shift needs" : "shifts need"} someone
        </Badge>
      ) : null}
      {row.waiting ? (
        <Badge variant="info" size="sm">
          {row.waiting} waiting on an answer
        </Badge>
      ) : null}
      {row.covered ? (
        <Badge variant="outline" size="sm">
          {row.covered} covered
        </Badge>
      ) : null}
    </span>
  );
}

export function BuildingsScreen() {
  const { companyId } = useCompany();
  const now = useNow();
  const board = useStableQuery(api.commercialFacilities.board, now ? { companyId, asOf: now } : "skip");
  return (
    <>
      <Link href={CLIENTS_PATH} className="mb-3 inline-flex w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-strong">
        <ArrowLeft aria-hidden className="size-4" /> Clients
      </Link>
      <PageHeader title="Buildings" lead="Who covers each site over the next 7 days. An offer that is out isn't cover until it is accepted." />
      {board === undefined ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : !board.allowed ? (
        <EmptyState art="home" title="Building crews and shift coverage" detail={`${board.why} Your visits and their crews stay as they are.`} />
      ) : board.rows.length === 0 ? (
        <EmptyState art="home" title="No buildings yet" detail="An office or commercial site shows here once it has recurring service, or a crew of its own on its property page." />
      ) : (
        <>
          <ul className="grid gap-3" aria-label="Buildings">
            {board.rows.map((row) => (
              <li key={row.propertyId} className="relative grid gap-3 rounded-2xl border border-border bg-card p-4 transition-colors hover:border-brand-500/40 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
                <div className="min-w-0">
                  <Link href={propertyPath(row.customerId, row.propertyId)} className="font-medium text-strong after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-brand-500">
                    {row.name}
                  </Link>
                  <p className="text-sm text-muted-foreground">
                    {row.client} · {row.city}
                  </p>
                </div>
                <div className="min-w-0 text-sm">
                  <p className="text-xs text-muted-foreground">Next shift</p>
                  <p className="text-strong">{row.next ? shiftTime(row.next, row.timezone, board.companyTimezone) : "None booked"}</p>
                </div>
                <div className="grid min-w-0 gap-1">
                  <Cover row={row} />
                  <p className="text-xs text-muted-foreground">
                    {row.supervisor ? `${row.supervisor} answers for it` : "Nobody answers for it yet"} · {row.hasTeam ? `${row.regulars} regular${row.regulars === 1 ? "" : "s"}` : "no regular crew"}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          {board.more > 0 ? <p className="mt-3 text-sm text-muted-foreground">{board.more} more are not shown. Open them from Clients.</p> : null}
        </>
      )}
    </>
  );
}
