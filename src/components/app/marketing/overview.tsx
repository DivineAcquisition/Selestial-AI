"use client";

/**
 * Marketing's Overview: what is open, what the records say is worth marketing now, and what Marketing has been
 * doing. Every card rests on the company's own records and says so; a card with too little evidence is not shown,
 * and an empty company sees what to do first instead of invented opportunities. Stop Advertising (marketing/execution.tsx)
 * pauses every campaign Selestial runs.
 */
import { AskList, OverviewPart, WEEK_MS } from "@/components/app/agentic/overview-parts";
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { AgentAvatar, eyebrow } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { ViewWorkflows } from "@/components/app/workflows/view-workflows";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, ArrowRight, ChatIcon, Lightbulb, PauseCircleIcon, Play, Plus, Settings2, Users } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { EmptyState } from "@/components/app/agentic";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Goal, ServiceKind } from "../../../../convex/lib/marketing/spec";
import { MarketingChat } from "./chat";
import { StopAdvertising } from "./execution";
import { BasisTag, CampaignStatePill, campaignPath, Figure, MARKETING_LEAD, MARKETING_PATH, ManualLaunchNote, OpenLink, PlatformPill, plural, reasonOf, isPaused, RunTrace, type MarketingOverview, type RunStep } from "./shared";

const VERDICT_WORDS: Record<string, string> = { too_early: "Too early to judge", no_data: "No results yet", keep: "Keep it running", improve: "Improve it", stop: "Consider stopping it" };
const RUN_TITLES: Record<string, string> = { campaign_draft: "Drafting a campaign", content_plan: "Planning a month of posts", results_read: "Reading results", weekly_review: "Weekly review", research: "Gathering research" };

function header(o: MarketingOverview): { state: string; tone: "warning" | "success" | "outline"; lines: string[] } {
  const working = o.runs.some((r) => r.state === "queued" || r.state === "running");
  const state = isPaused(o.access.agent) ? "Paused" : !o.access.workspace.ok ? "Not on your plan" : o.counts.in_review > 0 ? "Waiting on you" : working ? "Working" : o.counts.draft + o.counts.approved + o.counts.launched > 0 ? "Ready" : "Nothing open";
  const c = o.counts;
  const lines = [
    c.draft + c.in_review + c.approved + c.launched + c.ended
      ? `${plural(c.launched, "campaign")} launched by you, ${plural(c.approved, "approved campaign")} ready for you to launch, ${c.in_review} waiting for approval and ${plural(c.draft, "draft")}.`
      : "No campaigns yet. Build the first one from what your records show below.",
    o.content.planned + o.content.approved + o.content.posted ? `This month's posts: ${o.content.planned} planned, ${o.content.approved} approved, ${o.content.posted} posted by you.` : "No posts planned for this month.",
  ];
  return { state, tone: state === "Waiting on you" || state === "Paused" || state === "Not on your plan" ? "warning" : state === "Nothing open" ? "outline" : "success", lines };
}

export function MarketingOverviewScreen() {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const router = useRouter();
  const overview = useStableQuery(api.marketing.overview, { companyId });
  const create = useMutation(api.marketing.createCampaign);
  const handOff = useMutation(api.marketing.handOff);
  const pause = useMutation(api.companies.pauseAgent);
  const resume = useMutation(api.companies.resumeAgent);
  const { busy, error, run } = useRun();
  const [chat, setChat] = useState(false);
  const [handed, setHanded] = useState<Set<string>>(new Set());

  if (!overview) {
    return (
      <>
        <PageHeader title="Marketing" lead={MARKETING_LEAD} />
        <div className="grid gap-5" aria-busy="true" aria-label="Loading Marketing">
          <Skeleton className="h-40 rounded-2xl" />
          <Skeleton className="h-56 rounded-2xl" />
          <Skeleton className="h-48 rounded-2xl" />
        </div>
      </>
    );
  }
  const h = header(overview);
  const canWork = overview.canEdit && overview.access.workspace.ok;
  const start = (input: { goal?: Goal; serviceKind?: ServiceKind; postalCodes?: string[] } = {}) =>
    run(async () => {
      const id = await create({ companyId, ...(input.goal ? { goal: input.goal } : {}), ...(input.serviceKind ? { serviceKind: input.serviceKind } : {}), ...(input.postalCodes?.length ? { postalCodes: input.postalCodes } : {}) });
      router.push(campaignPath(id));
    });
  const waitingCampaigns = overview.campaigns.filter((c) => c.state === "in_review");
  const otherCampaigns = overview.campaigns.filter((c) => c.state !== "in_review");
  const activeRuns = overview.runs.filter((r) => r.state === "queued" || r.state === "running");
  const doneRuns = overview.runs.filter((r) => !activeRuns.includes(r) && now > 0 && now - (r.finishedAt ?? r.queuedAt) <= WEEK_MS);
  const anyCampaign = overview.counts.draft + overview.counts.in_review + overview.counts.approved + overview.counts.launched + overview.counts.ended + overview.counts.archived > 0;

  return (
    <>
      <PageHeader
        title="Marketing"
        lead={MARKETING_LEAD}
        actions={
          <>
            <ViewWorkflows agent="marketing" />
            <Button variant="outline" size="sm" onClick={() => setChat(true)} disabled={!overview.access.workspace.ok}>
              <ChatIcon className="size-4" aria-hidden /> Ask Marketing
            </Button>
            {canWork ? (
              <Button size="sm" loading={busy} onClick={() => void start()}>
                <Plus className="size-4" aria-hidden /> Build a campaign
              </Button>
            ) : null}
            {role === "owner" ? (
              <Button variant="ghost" size="sm" onClick={() => run(() => (isPaused(overview.access.agent) ? resume({ companyId, agent: "marketing" }) : pause({ companyId, agent: "marketing" })))}>
                {isPaused(overview.access.agent) ? <Play className="size-4" aria-hidden /> : <PauseCircleIcon className="size-4" aria-hidden />}
                {isPaused(overview.access.agent) ? "Resume Marketing" : "Pause Marketing"}
              </Button>
            ) : null}
          </>
        }
      />
      <FormError message={error} />
      <div className="grid gap-5">
        {!overview.access.workspace.ok ? (
          <p className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3 text-sm text-strong">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
            {overview.access.workspace.reason}
          </p>
        ) : null}

        <section className="relative overflow-hidden rounded-2xl border border-border bg-card">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_oklab,var(--color-brand-500)_12%,transparent),transparent_70%)]" />
          <div className="relative flex items-start gap-3 p-4 sm:gap-4 sm:p-5">
            <AgentAvatar agent="marketing" size="md" />
            <div className="min-w-0 flex-1">
              <Badge variant={h.tone} size="sm">
                {h.state}
              </Badge>
              <p className={cn(eyebrow, "mt-3")}>Demand you can profitably serve</p>
              <div className="mt-1.5 grid gap-1">
                {h.lines.map((line) => (
                  <p key={line} className="text-sm leading-relaxed text-foreground">
                    {line}
                  </p>
                ))}
                {reasonOf(overview.access.agent) && overview.access.workspace.ok ? <p className="text-sm text-muted-foreground">{reasonOf(overview.access.agent)}</p> : null}
              </div>
            </div>
          </div>
          <div className="relative border-t border-border bg-background/60 px-4 py-3 sm:px-5">
            <ManualLaunchNote className="border-0 bg-transparent p-0" />
          </div>
        </section>

        <StopAdvertising />

        {!overview.setup.done ? (
          <a href={`${MARKETING_PATH}/setup`} className="group flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-500/40 bg-brand-500/[0.06] px-4 py-3.5 hover:border-brand-500/70 focus-visible:outline-2 focus-visible:outline-brand-500">
            <span className="flex items-start gap-3">
              <Settings2 className="mt-0.5 size-5 shrink-0 text-brand-300" aria-hidden />
              <span>
                <span className="block text-sm font-semibold text-strong">Confirm Marketing&apos;s Playbook</span>
                <span className="block text-sm text-muted-foreground">Your services, areas and offer limits are already filled in from your records. Check them, and confirm the claims ads may make.</span>
              </span>
            </span>
            <ArrowRight className="size-4 text-brand-300 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
          </a>
        ) : null}

        {!overview.drafterReady ? (
          <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-3 text-sm text-strong">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
            Marketing&apos;s writer isn&apos;t connected on this deployment, so it can&apos;t draft. You can still build every campaign stage yourself, and launch packages still work.
          </p>
        ) : null}

        <OverviewPart id="marketing-needs" title="Needs you" lead="Campaigns waiting for your approval, weekly reviews to read, and what your records say is worth marketing. Nothing goes out unless you approve it or Agent Controls allow it.">
          <div className="grid items-start gap-5 lg:grid-cols-2">
          <Panel flush title={`Campaigns waiting for approval · ${waitingCampaigns.length}`} action={<OpenLink href={`${MARKETING_PATH}/campaigns`}>All campaigns</OpenLink>}>
            {waitingCampaigns.length ? (
              <ul className="divide-y divide-border">
                {waitingCampaigns.map((c) => (
                  <li key={c.id}>
                    <a href={campaignPath(c.id)} className="grid gap-1.5 px-4 py-3 hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-5">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-strong">{c.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {c.channelWords}
                          {c.version ? ` · version ${c.version.number}` : ""}
                          {now ? ` · updated ${whenLabel(c.updatedAt, now, timezone)}` : ""}
                        </span>
                      </span>
                      <span className="flex flex-wrap gap-1.5">
                        <CampaignStatePill state={c.state} words={c.stateWords} />
                        {c.state === "launched" || c.state === "ended" ? <PlatformPill platform={c.platform} now={now} /> : null}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">No campaign is waiting for approval.</p>
            )}
          </Panel>

          <Panel flush title="Weekly reviews waiting for you">
            {overview.reviews.length ? (
              <ul className="divide-y divide-border">
                {overview.reviews.map((r) => (
                  <li key={r.id}>
                    <a href={campaignPath(r.campaignId)} className="grid gap-0.5 px-4 py-3 hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:px-5">
                      <span className="text-sm font-semibold text-strong">
                        {r.campaign}: {VERDICT_WORDS[r.verdict] ?? r.verdict}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Week of {r.week}. {r.recommendation}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">No review is open. Each launched campaign gets one every Monday once it has a week of results.</p>
            )}
          </Panel>
          </div>
        <Panel flush title="What your records say is worth marketing now">
          <div className="grid gap-3 p-4 sm:p-5">
            {overview.opportunities.length ? (
              <ul className="grid gap-3 lg:grid-cols-2">
                {overview.opportunities.map((card) => (
                  <li key={card.id} className={cn("grid content-start gap-3 rounded-2xl border bg-background p-4", card.tone === "caution" ? "border-warning/40" : "border-border")}>
                    <div className="flex items-start gap-2">
                      {card.tone === "caution" ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden /> : <Lightbulb className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden />}
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-strong">{card.title}</h3>
                        <p className="mt-0.5 text-sm text-foreground">{card.why}</p>
                      </div>
                    </div>
                    <ul className="grid gap-1.5" aria-label="Evidence">
                      {card.evidence.map((finding) => (
                        <li key={finding.statement} className="flex items-start gap-2 text-xs text-muted-foreground">
                          <BasisTag basis={finding.basis} />
                          <span className="min-w-0 [overflow-wrap:anywhere]">{finding.statement}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap gap-2">
                      {card.start && canWork ? (
                        <Button size="xs" loading={busy} onClick={() => void start({ goal: card.start!.goal, serviceKind: card.start!.serviceKind, postalCodes: card.start!.postalCodes })}>
                          Build this campaign
                        </Button>
                      ) : null}
                      {card.handOff && canWork ? (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={handed.has(card.id)}
                          onClick={() =>
                            run(async () => {
                              await handOff({ companyId, to: card.handOff!.to, request: card.handOff!.request, evidence: card.evidence.map((e) => e.statement) });
                              setHanded((prev) => new Set(prev).add(card.id));
                            })
                          }
                        >
                          <Users className="size-3.5" aria-hidden />
                          {handed.has(card.id) ? "Asked" : `Ask ${card.handOff.to === "recruiter" ? "Recruiter" : card.handOff.to === "retention" ? "Retention" : "Dispatch"}`}
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState art="megaphone" title={anyCampaign ? "Nothing new stands out" : "Build your first campaign"} detail={anyCampaign ? "No card has enough evidence in your records right now. Cards appear when your schedule, services, areas or reviews show something worth acting on." : "Your records don't show enough yet for Marketing to point at one opportunity. Start with the goal you have in mind; every stage is filled in from your services and areas where it can be, and stays yours to edit."} action={
                                                    canWork ? (
                                                      <Button size="sm" loading={busy} onClick={() => void start()}>
                                                        <Plus className="size-4" aria-hidden /> Build my first campaign
                                                      </Button>
                                                    ) : undefined
                                                  } />
            )}
            {overview.missing.length ? (
              <details className="rounded-xl border border-dashed border-border px-3.5 py-2.5 text-sm">
                <summary className="cursor-pointer font-medium text-strong">What would make these sharper ({overview.missing.length})</summary>
                <ul className="mt-2 grid list-disc gap-1 pl-5 text-muted-foreground">
                  {overview.missing.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        </Panel>

        </OverviewPart>

        <OverviewPart id="marketing-working" title="Working on" lead="Drafts, campaigns ready for you to launch or already running, this month's posts, and what Marketing is drafting now.">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Figure label="Drafts" value={String(overview.counts.draft)} />
          <Figure label="Waiting for approval" value={String(overview.counts.in_review)} tone={overview.counts.in_review ? "warn" : undefined} />
          <Figure label="Ready to launch" value={String(overview.counts.approved)} hint="Approved; you launch them" />
          <Figure label="Launched by you" value={String(overview.counts.launched)} />
        </div>

          <div className="grid items-start gap-5 lg:grid-cols-2">
          <Panel flush title={`Campaigns · ${otherCampaigns.length}`} action={<OpenLink href={`${MARKETING_PATH}/campaigns`}>All campaigns</OpenLink>}>
            {otherCampaigns.length ? (
              <ul className="divide-y divide-border">
                {otherCampaigns.map((c) => (
                  <li key={c.id}>
                    <a href={campaignPath(c.id)} className="grid gap-1.5 px-4 py-3 hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-5">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-strong">{c.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {c.channelWords}
                          {c.version ? ` · version ${c.version.number}` : ""}
                          {now ? ` · updated ${whenLabel(c.updatedAt, now, timezone)}` : ""}
                        </span>
                      </span>
                      <span className="flex flex-wrap gap-1.5">
                        <CampaignStatePill state={c.state} words={c.stateWords} />
                        {c.state === "launched" || c.state === "ended" ? <PlatformPill platform={c.platform} now={now} /> : null}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-6 text-sm text-muted-foreground">No other campaign is in progress.</p>
            )}
          </Panel>

          <Panel flush title="Posts this month" action={<OpenLink href={`${MARKETING_PATH}/content-creative?view=plan&month=${overview.content.month}`}>Content plan</OpenLink>}>
            <div className="grid grid-cols-3 gap-3 p-4 sm:p-5">
              <Figure label="Planned" value={String(overview.content.planned)} />
              <Figure label="Approved" value={String(overview.content.approved)} />
              <Figure label="Posted by you" value={String(overview.content.posted)} />
            </div>
          </Panel>
          </div>
          {activeRuns.length ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {activeRuns.map((r) => (
                <RunWithCampaign key={r.id} run={r} now={now} timezone={timezone} />
              ))}
            </div>
          ) : null}
        </OverviewPart>

        <OverviewPart id="marketing-done" title="Completed" lead="What Marketing drafted or planned in the last 7 days, step by step, with what it cost. Each opens its campaign.">
          {doneRuns.length ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {doneRuns.slice(0, 6).map((r) => (
                <RunWithCampaign key={r.id} run={r} now={now} timezone={timezone} />
              ))}
            </div>
          ) : (
            <EmptyState art="chart" title="No work in the last 7 days" detail="When Marketing drafts a campaign or plans a month of posts, every step shows here as it happens, with what it cost." />
          )}
        </OverviewPart>

        <AskList
          id="marketing-ask"
          agent="Marketing"
          items={[
            { label: "Show every campaign", href: `${MARKETING_PATH}/campaigns` },
            { label: "Show this month's content plan", href: `${MARKETING_PATH}/content-creative?view=plan&month=${overview.content.month}` },
            overview.access.workspace.ok && { label: "Ask which campaigns are waiting on me", prompt: "Which Marketing campaigns are waiting for my approval or my launch, and what does each still need?" },
            overview.access.workspace.ok && { label: "Ask what my records say is worth marketing", prompt: "What do my records say is worth marketing right now, and what is the evidence for each?" },
            canWork && { label: "Ask Marketing to plan next month's posts", prompt: "Plan next month's organic posts as drafts I can edit. Don't post anything." },
          ]}
        />

        <details className="rounded-2xl border border-border bg-card px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium text-strong">What has worked for cleaning companies like yours</summary>
          <p className="mt-2 text-xs text-muted-foreground">From your answers when Marketing was set up. It guides drafts; it is not evidence from your own records.</p>
          <ul className="mt-2 grid list-disc gap-1 pl-5 text-muted-foreground">
            {overview.playbook.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      </div>
      <MarketingChat open={chat} onClose={() => setChat(false)} />
    </>
  );
}

type Run = MarketingOverview["runs"][number];

/** One piece of Marketing's work, with a way to the campaign it was for. */
function RunWithCampaign({ run: r, now, timezone }: { run: Run; now: number; timezone: string }) {
  return (
    <div className="grid content-start gap-2">
      <RunTrace title={`${RUN_TITLES[r.kind] ?? "Working"}${now ? ` · ${whenLabel(r.queuedAt, now, timezone)}` : ""}`} state={r.state} steps={r.steps as RunStep[]} error={r.error} />
      {r.campaignId ? <OpenLink href={campaignPath(r.campaignId)}>Open the campaign</OpenLink> : null}
    </div>
  );
}
