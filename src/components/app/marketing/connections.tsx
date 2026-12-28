"use client";

/**
 * Results › Ad accounts: where reported results come from, and the one place Meta is set up (marketing/meta-card.tsx). Reading is
 * read only: Selestial reads spend, clicks, the platform's lead count and each campaign's status. Changes to campaigns
 * Selestial created go through marketing/execution.tsx and the server's checks, never through this view. When a
 * platform isn't connected (or Meta hasn't approved Selestial yet), results are entered by hand or imported from a
 * file, and they are labelled that way.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { CheckCircle2, RotateCcw, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ImportLeads } from "./leads";
import { MetaAds } from "./meta-card";
import { MetaDemo } from "./meta-demo";

type Connections = FunctionReturnType<typeof api.marketingResults.connections>;

export function ConnectionsView() {
  const { companyId } = useCompany();
  const params = useSearchParams();
  const data = useStableQuery(api.marketingResults.connections, { companyId });
  const outcome = params.get("meta");
  const pending = outcome === "confirm" ? params.get("pending") : null;
  const capability = params.get("capability");
  if (!data)
    return (
      <div className="grid gap-3" aria-busy="true" aria-label="Loading connections">
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </div>
    );
  return (
    <div className="grid gap-4">
      <MetaAds connections={data} outcome={outcome} pending={pending} capability={capability} />
      <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-strong" aria-hidden />
        <span>Read only. Selestial reads spend, clicks, the platform&apos;s own lead count and each campaign&apos;s status for the campaigns in the account you connect. Reading never changes anything in your ad accounts. Campaigns Selestial created are run from each campaign&apos;s own page, under Agent Controls and the Owner&apos;s ad-spend authorization.</span>
      </p>
      <GoogleCard data={data} />
      <section id="import" aria-labelledby="by-hand" className="scroll-mt-20 rounded-2xl border border-border bg-card p-4">
        <h3 id="by-hand" className="text-sm font-semibold text-strong">
          Google Local Services Ads, organic posts, and anything not connected
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">Enter a day&apos;s spend, clicks and leads by hand, or import the results file you download from Ads Manager or Google Ads, on the campaign&apos;s Results tab. Those rows are labelled as entered by hand or imported, and a platform&apos;s own read replaces neither.</p>
        {data.canImport ? (
          <div className="mt-3 max-w-xl">
            <ImportLeads />
          </div>
        ) : null}
      </section>
      <ReadNow canRead={data.canRead} />
      <MetaDemo />
    </div>
  );
}

function GoogleCard({ data }: { data: Connections }) {
  const g = data.google;
  return (
    <section aria-labelledby="google-ads" className="grid content-start gap-2 rounded-2xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id="google-ads" className="flex items-center gap-2 text-sm font-semibold text-strong">
          <IntegrationMark id="google-ads" size="sm" /> Google Ads
        </h3>
        <span className="text-xs font-medium text-muted-foreground">{!g.available ? "Not available on this deployment" : g.connected ? (g.accounts.some((a) => a.verified) ? "Connected, read only" : "Connected, no ad account confirmed") : "Not connected"}</span>
      </div>
      {g.connected && g.accounts.length ? (
        <ul className="grid gap-1 text-sm">
          {g.accounts.map((a) => (
            <li key={a.id} className="flex items-center gap-1.5">
              {a.verified ? <CheckCircle2 className="size-3.5 text-success-foreground" aria-hidden /> : null}
              <span className="text-strong">{a.label || a.id}</span> <span className="text-xs text-muted-foreground">{a.id}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground">Google&apos;s permission can&apos;t be limited to reading. Selestial&apos;s code reads here, and changes only campaigns Selestial created, from each campaign&apos;s own page. If you never want that, give the Google user you connect Read only access to the ad account in Google Ads.</p>
      {data.canConnect && g.available ? (
        <Button size="sm" variant="outline" className="justify-self-start" render={<a href="/app/settings/integrations?tool=ads" />}>
          {g.connected ? "Manage in Connected apps" : "Connect in Connected apps"}
        </Button>
      ) : null}
    </section>
  );
}

/** Reads every launched campaign's results now instead of waiting for the next read. Read-only calls only. */
export function ReadNow({ canRead, campaignId }: { canRead: boolean; campaignId?: Id<"marketingCampaigns"> }) {
  const { companyId } = useCompany();
  const read = useMutation(api.marketingResults.readNow);
  const { busy, error, run } = useRun();
  const [outcome, setOutcome] = useState<{ google: number; meta: number; skipped: string[] } | null>(null);
  if (!canRead) return null;
  return (
    <div className="grid gap-2">
      <Button size="sm" variant="outline" className="justify-self-start" loading={busy} onClick={() => void run(async () => setOutcome(await read({ companyId, ...(campaignId ? { campaignId } : {}) })))}>
        <RotateCcw className="size-4" aria-hidden /> Read results now
      </Button>
      {outcome ? (
        <div role="status" className="grid gap-1 text-xs text-muted-foreground">
          {outcome.google || outcome.meta ? <p>Reading {outcome.google + outcome.meta} campaign{outcome.google + outcome.meta === 1 ? "" : "s"}. Results appear here in a minute.</p> : null}
          {outcome.skipped.map((line) => (
            <p key={line}>{line}</p>
          ))}
          {!outcome.google && !outcome.meta && !outcome.skipped.length ? <p>No launched campaign has an ad platform campaign id to read. Add it to the launch record.</p> : null}
        </div>
      ) : null}
      <FormError message={error} />
    </div>
  );
}
