"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { money } from "@/lib/app/format";

import { api } from "../../../../convex/_generated/api";
import { SummaryRow } from "./kit";

const QUOTES = "/app/agents/sales/quotes-proposals";

/** A bid worked out on the public calculator, shown before it is added to this company. */
export function ContinueBid({ handoff }: { handoff: string }) {
  const { companyId } = useCompany();
  const waiting = useQuery(api.commercialHandoff.waiting, { companyId, key: handoff });
  const claim = useMutation(api.commercialHandoff.claim);
  const router = useRouter();
  const { busy, error, run } = useRun();
  if (waiting === undefined) return <Skeleton className="h-72 max-w-xl rounded-2xl" />;
  return (
    <div className="grid max-w-xl gap-4">
      <PageHeader title="Continue your bid" />
      {waiting === null ? (
        <Panel>
          <p className="text-sm">This bid was already added, or its day is up. You can enter the numbers again on a proposal.</p>
          <Button size="sm" className="mt-3" render={<Link href={QUOTES} />}>
            Open Quotes & Proposals
          </Button>
        </Panel>
      ) : (
        <Panel title="From the bid calculator">
          <dl className="grid gap-1.5">
            <SummaryRow label="Crew" value={`${waiting.people} for ${waiting.hours} hours`} />
            <SummaryRow label="Visits a week" value={waiting.visitsPerWeek} />
            {waiting.covering ? <SummaryRow label="Price covering overhead" value={`${money(waiting.covering.priceCents)} a month`} strong /> : null}
            {waiting.direct ? <SummaryRow label="Price on direct costs" value={`${money(waiting.direct.priceCents)} a month`} /> : null}
          </dl>
          {waiting.allowed ? (
            <div className="mt-4 grid gap-2">
              <p className="text-xs text-muted-foreground">This starts a proposal draft in {waiting.company}. Nothing is sent to anyone, and you choose the price on the draft.</p>
              <div>
                <Button size="sm" disabled={busy} onClick={() => void run(async () => router.push(`/app/agents/sales/book/${await claim({ companyId, key: handoff })}`))}>
                  Add to {waiting.company}
                </Button>
              </div>
              <FormError message={error} />
            </div>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">{waiting.why} Your numbers are kept for a day, so you can come back to this page.</p>
          )}
        </Panel>
      )}
    </div>
  );
}
