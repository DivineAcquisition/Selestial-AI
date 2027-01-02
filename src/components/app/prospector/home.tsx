"use client";

/**
 * Prospector's opening screen (docs/prospector/05-campaigns.md §3). One dominant action, chosen from the company's
 * real next step:
 *
 *  - nothing yet: "Start outreach", with "Import my list" and "See an example" (an example costs nothing);
 *  - after that: "Who should we win today?" (ways.tsx), with how many are ready to email, call and visit. The Email press is
 *    the campaign's own next step, as the server says; the campaigns are listed under it;
 *  - set up before campaigns: the Overview it always had, with its campaigns above it.
 *
 * When something is blocked, the screen says what still works, who resolves the rest and what to do next.
 */
import { toneOfBadge } from "@/components/app/agent-operations/briefing";
import { AgentOperations } from "@/components/app/agent-operations/layout";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { ArrowRight, Eye, FileText, Plus, Upload } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { ProspectorActivity as Feed, ProspectorPerformance } from "./activity";
import { ProspectorOverviewScreen } from "./overview";
import { ReadinessList } from "./readiness";
import { plural, PROSPECTOR_LEAD, PROSPECTOR_PATH } from "./shared";
import { Receipts } from "./views/credits";
import { WaysToday, type EmailWay } from "./ways";

/** What Prospector did, and, with the five views, what each step cost (docs/prospector/08-five-views.md). */
function ProspectorActivity() {
  const { prospectorViews } = useCompany();
  return (
    <>
      <Feed />
      {prospectorViews ? (
        <Panel title="Receipts">
          <Receipts />
        </Panel>
      ) : null}
    </>
  );
}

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
      <AgentOperations
        agent="prospector"
        name="Prospector"
        lead={PROSPECTOR_LEAD}
        activity={<ProspectorActivity />}
        performance={<ProspectorPerformance />}
        overview={
          <div className="grid gap-5" aria-busy="true" aria-label="Loading Prospector">
            <Skeleton className="h-56 rounded-2xl" />
            <Skeleton className="h-40 rounded-2xl" />
          </div>
        }
      />
    );
  }
  // Set up before campaigns: everything it had stays as it was, with its campaigns (if any) above.
  if (home.legacy)
    return (
      <ProspectorOverviewScreen
        before={
          <div className="grid min-w-0 gap-6">
            <Ways home={home} />
            <CampaignList home={home} legacy />
          </div>
        }
      />
    );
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
      // The draft opens on its one page (compose.tsx); a list is uploaded on the first setting.
      router.push(`${PROSPECTOR_PATH}/campaigns/${id}${source === "upload" ? "?step=who&source=upload" : ""}`);
    });
  return { busy, error, start };
}

function FirstUse({ home }: { home: Home }) {
  const { busy, error, start } = useStart();
  const blocked = !home.readiness.can.send || !home.readiness.can.find;
  // A list was uploaded before any campaign: those businesses can be called and visited already.
  const { companyId } = useCompany();
  const today = useStableQuery(api.prospectorTouches.today, { companyId });
  const brought = today?.started === true && today.accounts > 0;
  return (
    <AgentOperations
      agent="prospector"
      name="Prospector"
      lead={PROSPECTOR_LEAD}
      activity={<ProspectorActivity />}
      performance={<ProspectorPerformance />}
      primary={
        home.canManage ? (
          <Button variant="primary" loading={busy} onClick={() => void start("find")} className="max-sm:h-11">
            Start outreach <ArrowRight className="size-4" aria-hidden />
          </Button>
        ) : null
      }
      overview={
      <>
      <FormError message={error} />
      <div className="grid gap-5">
        <section className="relative overflow-hidden rounded-2xl white-box" aria-labelledby="prospector-start">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_oklab,var(--color-brand-500)_16%,transparent),transparent_70%)]" />
          <div className="relative grid gap-5 p-5 sm:p-7">
            <h2 id="prospector-start" className="max-w-xl font-heading text-lg text-strong">
              Find local businesses and email them about your cleaning services.
            </h2>
            {home.canManage ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" disabled={busy} onClick={() => void start("upload")} className="max-sm:h-11">
                  <Upload className="size-4" aria-hidden /> Import my list
                </Button>
                <Button variant="ghost" render={<Link href={`${PROSPECTOR_PATH}/guide`} />} className="max-sm:h-11">
                  <Eye className="size-4" aria-hidden /> See an example
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">An Owner or manager can start outreach. You can look at an example meanwhile.</p>
            )}
            <p className="text-sm text-muted-foreground">
              Nothing is sent while you set up. You choose who is emailed, read the first email, and approve it before anything goes. The example costs no credits.
            </p>
          </div>
        </section>
        {brought ? <Ways home={home} /> : null}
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
      }
    />
  );
}

/** What the Email card says, from the campaign that matters now: the one sending, then the one being written, then a new one. */
function useEmailWay(home: Home): { way: EmailWay; error: string | null } {
  const { companyId } = useCompany();
  const { busy, error, start } = useStart();
  const today = useStableQuery(api.prospectorTouches.today, { companyId });
  const live = home.campaigns.find((c) => c.status === "active") ?? home.campaigns.find((c) => c.status === "paused");
  const draft = home.campaigns.find((c) => c.status === "draft");
  if (live) return { error, way: { count: live.chosen, words: live.status === "active" ? `in ${live.name}` : `waiting in ${live.name}`, press: { label: live.status === "active" ? "See who wrote back" : live.next.label, href: live.next.href } } };
  if (draft) return { error, way: { count: draft.chosen || (today?.started ? today.email.ready : 0), words: draft.chosen ? "chosen to email" : "ready to email", press: { label: draft.next.label === "Continue setup" ? "Finish the email" : draft.next.label, href: draft.next.href } } };
  return { error, way: { count: today?.started ? today.email.ready : 0, words: "ready to email", press: home.canManage ? { label: "Write to them", onPress: () => void start("find"), busy } : null } };
}

function Ways({ home }: { home: Home }) {
  const { way, error } = useEmailWay(home);
  return (
    <>
      <FormError message={error} />
      <WaysToday email={way} />
    </>
  );
}

function WithCampaigns({ home }: { home: Home }) {
  const live = home.campaigns.find((c) => c.status === "active" || c.status === "paused") ?? null;
  const lead = live ?? home.campaigns.find((c) => c.status === "draft") ?? home.campaigns[0]!;
  const status = CAMPAIGN_STATUS[lead.status]!;
  return (
    <AgentOperations
      agent="prospector"
      name="Prospector"
      lead={PROSPECTOR_LEAD}
      activity={<ProspectorActivity />}
      performance={<ProspectorPerformance />}
      status={lead.status === "archived" ? undefined : { label: `${status.label}: ${lead.name}`, tone: toneOfBadge(status.tone) }}
      overview={
        <div className="grid min-w-0 gap-6">
          <Ways home={home} />
          {lead.pausedReason ? <p className="rounded-[1.35rem] border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-3 text-sm text-strong">{lead.name} is paused. {lead.pausedReason}</p> : null}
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
      }
    />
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
