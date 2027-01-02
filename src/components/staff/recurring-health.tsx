"use client";

/** Recurring health (/staff/recurring): what has fallen behind or can't be explained, across companies, and what to do. */
import { useMutation, useQuery } from "convex/react";

import { StatusPill } from "@/components/app/agentic/status";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";

const AGAIN = new Set(["list", "stuck", "booking", "uncovered", "members"]);
const since = (at: number) => {
  const hours = Math.round((Date.now() - at) / 3_600_000);
  return hours < 1 ? "under an hour" : hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
};

export function RecurringHealthPage() {
  const data = useQuery(api.recurringHealth.overview, {});
  const again = useMutation(api.recurringHealth.tryAgain);
  const { busy, error, run } = useRun({ repeatable: true });
  return (
    <>
      <PageHeader title="Recurring health" lead="What has fallen behind or can't be explained for companies' repeating clients. Counts only: no client, address or amount is shown here." />
      <FormError message={error} />
      {data === undefined ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : !data.on ? (
        <Panel title="Recurring is off on this backend">
          <p className="text-sm text-muted-foreground">RECURRING_WORKSPACE isn&rsquo;t on, so nothing is kept or checked for it.</p>
        </Panel>
      ) : (
        <div className="grid gap-3">
          {data.signals.map((signal) => (
            <Panel
              key={signal.id}
              title={signal.name}
              action={
                <span className="flex items-center gap-2">
                  <StatusPill tone={signal.state === "ok" ? "done" : signal.state === "act" ? "failed" : "attention"} label={signal.count ? `${signal.count}${signal.more ? "+" : ""}` : "None"} />
                  {signal.count && AGAIN.has(signal.id) ? (
                    <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => again({ signal: signal.id as "list" }))}>
                      Try again
                    </Button>
                  ) : null}
                </span>
              }
            >
              <p className="text-sm text-muted-foreground">
                {signal.limit}
                {signal.oldestAt ? `. The oldest is ${since(signal.oldestAt)} old` : ""}. {signal.who}.
              </p>
              {signal.count ? (
                <>
                  <p className="mt-1 text-sm text-strong">{signal.act}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{signal.companies.map((company) => `${company.name} (${company.count})`).join(", ")}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{signal.runbook}</p>
                </>
              ) : null}
            </Panel>
          ))}
        </div>
      )}
    </>
  );
}
