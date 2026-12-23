"use client";

/**
 * Prospector's opening screen (docs/prospector/05-campaigns.md §3). One dominant action, chosen from the company's
 * real next step:
 *
 *  - nothing yet: "Start outreach", with "Import my list" and "See an example" (an example costs nothing);
 *  - a campaign in progress: "Continue setup", "Review first email", "Fix sending", "Resume outreach" or "View
 *    campaign", as the server says;
 *  - set up before campaigns: the Overview it always had, with its campaigns above it.
 *
 * When something is blocked, the screen says what still works, who resolves the rest and what to do next.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { AgentAvatar, eyebrow } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { ViewWorkflows } from "@/components/app/workflows/view-workflows";
import { ArrowRight, Eye, FileText, Plus, Upload } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { ProspectorOverviewScreen } from "./overview";
import { ReadinessList } from "./readiness";
import { plural, PROSPECTOR_LEAD, PROSPECTOR_PATH } from "./shared";

export type Home = FunctionReturnType<typeof api.prospectorCampaigns.home>;

export const CAMPAIGN_STATUS: Record<string, { label: string; tone: "success" | "warning" | "info" | "outline" }> = {
  draft: { label: "Draft", tone: "outline" },
  active: { label: "Sending", tone: "success" },
  paused: { label: "Paused", tone: "warning" },
  archived: { label: "Archived", tone: "outline" },
};

export function ProspectorHome() {
  const { companyId } = useCompany();
  const home = useStableQuery(api.prospectorCampaigns.home, { companyId });
  if (!home) {
    return (
      <>
        <PageHeader title="Prospector" lead={PROSPECTOR_LEAD} />
        <div className="grid gap-5" aria-busy="true" aria-label="Loading Prospector">
          <Skeleton className="h-56 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      </>
    );
  }
  // Set up before campaigns: everything it had stays as it was, with its campaigns (if any) above.
  if (home.legacy) return <ProspectorOverviewScreen before={<CampaignList home={home} legacy />} />;
  if (!home.campaigns.length) return <FirstUse home={home} />;
  return <WithCampaigns home={home} />;
}

function useStart() {
  const { companyId } = useCompany();
  const router = useRouter();
  const create = useMutation(api.prospectorCampaigns.create);
  const { busy, error, run } = useRun();
  const start = (source: "find" | "upload") =>
    run(async () => {
      const id = await create({ companyId, source });
      router.push(`${PROSPECTOR_PATH}/campaigns/${id}?step=who${source === "upload" ? "&source=upload" : ""}`);
    });
  return { busy, error, start };
}

function FirstUse({ home }: { home: Home }) {
  const { busy, error, start } = useStart();
  const blocked = !home.readiness.can.send || !home.readiness.can.find;
  return (
    <>
      <PageHeader title="Prospector" lead={PROSPECTOR_LEAD} actions={<ViewWorkflows agent="prospector" />} />
      <FormError message={error} />
      <div className="grid gap-5">
        <section className="relative overflow-hidden rounded-2xl border border-border bg-card" aria-labelledby="prospector-start">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_oklab,var(--color-brand-500)_16%,transparent),transparent_70%)]" />
          <div className="relative grid gap-5 p-5 sm:p-7">
            <div className="flex items-start gap-4">
              <AgentAvatar agent="prospector" size="lg" />
              <div className="min-w-0">
                <h2 id="prospector-start" className="font-heading text-2xl text-strong">
                  Prospector
                </h2>
                <p className="mt-1.5 max-w-xl text-base text-foreground">Find local businesses and email them about your cleaning services.</p>
              </div>
            </div>
            {home.canManage ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="lg" loading={busy} onClick={() => void start("find")}>
                  Start outreach <ArrowRight className="size-4" aria-hidden />
                </Button>
                <Button size="lg" variant="outline" disabled={busy} onClick={() => void start("upload")}>
                  <Upload className="size-4" aria-hidden /> Import my list
                </Button>
                <Button size="lg" variant="ghost" render={<Link href={`${PROSPECTOR_PATH}/example`} />}>
                  <Eye className="size-4" aria-hidden /> See an example
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">An Owner or manager can start outreach. You can look at an example meanwhile.</p>
            )}
            <p className="text-sm text-muted-foreground">
              Nothing is sent while you set up. You choose who is emailed, read the first email, and approve it before anything goes. An example costs no credits.{" "}
              <Link className="font-medium text-brand-300 hover:underline" href={`${PROSPECTOR_PATH}/guide`}>
                Send your first campaign: the guide
              </Link>
            </p>
          </div>
        </section>
        {blocked ? (
          <Panel title="What works right now">
            <div className="grid gap-3">
              <p className="text-sm text-foreground">{home.readiness.works}</p>
              <ReadinessList readiness={home.readiness} back={PROSPECTOR_PATH} compact />
            </div>
          </Panel>
        ) : null}
      </div>
    </>
  );
}

function WithCampaigns({ home }: { home: Home }) {
  const live = home.campaigns.find((c) => c.status === "active" || c.status === "paused") ?? null;
  const lead = live ?? home.campaigns.find((c) => c.status === "draft") ?? home.campaigns[0]!;
  const status = CAMPAIGN_STATUS[lead.status]!;
  return (
    <>
      <PageHeader title="Prospector" lead={PROSPECTOR_LEAD} actions={<ViewWorkflows agent="prospector" />} />
      <div className="grid gap-5">
        <section className="relative overflow-hidden rounded-2xl border border-border bg-card" aria-labelledby="prospector-lead">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_oklab,var(--color-brand-500)_12%,transparent),transparent_70%)]" />
          <div className="relative flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <AgentAvatar agent="prospector" size="md" />
              <div className="min-w-0">
                <p className={eyebrow}>{live ? "Your campaign" : "Campaign in progress"}</p>
                <h2 id="prospector-lead" className="mt-1 truncate font-heading text-xl text-strong">
                  {lead.name}
                </h2>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  <Badge variant={status.tone} size="sm">
                    {status.label}
                  </Badge>
                  {plural(lead.chosen, "business", "businesses")} chosen
                  {lead.pausedReason ? <span>· {lead.pausedReason}</span> : null}
                </p>
              </div>
            </div>
            <Button size="lg" render={<Link href={lead.next.href} />}>
              {lead.next.label} <ArrowRight className="size-4" aria-hidden />
            </Button>
          </div>
        </section>
        <CampaignList home={home} />
        {!home.readiness.can.send || !home.readiness.can.find ? (
          <Panel title="What works right now">
            <div className="grid gap-3">
              <p className="text-sm text-foreground">{home.readiness.works}</p>
              <ReadinessList readiness={home.readiness} back={PROSPECTOR_PATH} compact />
            </div>
          </Panel>
        ) : null}
      </div>
    </>
  );
}

function CampaignList({ home, legacy = false }: { home: Home; legacy?: boolean }) {
  const { busy, error, start } = useStart();
  return (
    <Panel
      title="Campaigns"
      action={
        home.canManage ? (
          <Button size="sm" variant="outline" loading={busy} onClick={() => void start("find")}>
            <Plus className="size-4" aria-hidden /> New campaign
          </Button>
        ) : undefined
      }
    >
      <div className="grid gap-2">
        <FormError message={error} />
        {legacy && !home.campaigns.length ? (
          <p className="text-sm text-muted-foreground">
            Prospector keeps working as you confirmed it. A campaign lets you choose exactly which businesses are emailed, read the email first and approve it with a daily limit. Starting one changes nothing until you approve it.
          </p>
        ) : null}
        <ul className="grid gap-2">
          {home.campaigns.map((c) => {
            const status = CAMPAIGN_STATUS[c.status]!;
            return (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background/60 px-3.5 py-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-medium text-strong">
                    <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{c.name}</span>
                    <Badge variant={status.tone} size="sm">
                      {status.label}
                    </Badge>
                  </p>
                  <p className={cn("mt-0.5 text-xs text-muted-foreground")}>{plural(c.chosen, "business", "businesses")} chosen{c.pausedReason ? ` · ${c.pausedReason}` : ""}</p>
                </div>
                <Button size="sm" variant={c.status === "archived" ? "ghost" : "outline"} render={<Link href={c.next.href} />}>
                  {c.next.label}
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    </Panel>
  );
}
