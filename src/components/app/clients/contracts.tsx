"use client";

/** Commercial contracts, the ones ending soonest first. Each opens on its own page, with its scope, money and renewal. */
import { useQuery } from "convex/react";
import Link from "next/link";

import { EmptyState } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { leftWords } from "@/components/app/sales/contract-renewal";
import { PageHeader } from "@/components/app/shell";
import { ArrowLeft } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { CLIENTS_PATH } from "@/lib/app/clients";
import { money } from "@/lib/app/format";

import { api } from "../../../../convex/_generated/api";

const dateWords = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function ContractsScreen() {
  const { companyId } = useCompany();
  const data = useQuery(api.commercialBilling.contracts, { companyId });
  return (
    <>
      <Link href={CLIENTS_PATH} className="mb-3 inline-flex w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-strong">
        <ArrowLeft aria-hidden className="size-4" /> Clients
      </Link>
      <PageHeader title="Contracts" lead="Commercial contracts, the ones ending soonest first. Selestial reminds you before each ends and renews nothing." />
      {data === undefined ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : !data.allowed ? (
        <EmptyState art="home" title="Contracts and renewals" detail={`${data.why} Contracts you already have keep running.`} />
      ) : data.rows.length === 0 ? (
        <EmptyState art="home" title="No contracts yet" detail="A contract appears here when a client accepts a commercial proposal with dated tasks or a fixed monthly fee, and its service starts." />
      ) : (
        <>
          <ul className="grid gap-3" aria-label="Contracts">
            {data.rows.map((row) => {
              const renewal = row.renewal;
              const soon = renewal && !renewal.decision && renewal.daysLeft <= Math.max(0, ...renewal.reminderDays);
              return (
                <li key={row.id} className="relative grid gap-3 rounded-2xl border border-border bg-card p-4 transition-colors hover:border-brand-500/40 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
                  <div className="min-w-0">
                    <Link href={`/app/agents/sales/setups/${row.setupId}`} className="font-medium text-strong after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-brand-500">
                      {row.client}
                    </Link>
                    <p className="truncate text-sm text-muted-foreground">{row.sites.join(", ") || "No site started yet"}</p>
                  </div>
                  <p className="text-sm text-muted-foreground">{row.state === "ended" ? "Service ended" : row.state === "pending" ? "Not started yet" : row.fee ? `${money(row.fee.cents)} a month` : data.role === "owner" ? "Billed by the visit" : "In service"}</p>
                  <div className="grid min-w-0 gap-1 text-sm">
                    {renewal ? (
                      <>
                        <p className="text-strong">
                          {renewal.renewsItself ? "Renews" : renewal.daysLeft < 0 ? "Ended" : "Ends"} {dateWords(renewal.endsOn)}
                        </p>
                        <span>
                          {renewal.decision ? (
                            <Badge variant="success" size="sm">
                              {renewal.decision.words}
                            </Badge>
                          ) : soon ? (
                            <Badge variant="warning" size="sm">
                              Decide, {leftWords(renewal.daysLeft)}
                            </Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">{leftWords(renewal.daysLeft)}</span>
                          )}
                        </span>
                      </>
                    ) : row.state === "ended" ? null : (
                      <p className="text-muted-foreground">No end date</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {data.more ? <p className="mt-3 text-sm text-muted-foreground">Only the first 200 are shown.</p> : null}
        </>
      )}
    </>
  );
}
