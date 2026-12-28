"use client";

/**
 * Marketing's operations page (/app/agents/marketing?view=operations), on the shared layout
 * (components/app/agent-operations/layout.tsx): one header, Overview / Activity / Performance / Controls.
 *
 * The Overview is the same home its address opens on (./home.tsx): where the schedule has room, what waits on a person,
 * and what the launched ads led to. Every line rests on the company's own records. Run traces and their costs live in
 * Activity; results in Performance.
 * Stop Advertising (marketing/execution.tsx) pauses every campaign Selestial runs; pausing Marketing doesn't.
 */
import Link from "next/link";

import { AgentOperations, type OperationsStatus } from "@/components/app/agent-operations/layout";
import { AskList } from "@/components/app/agentic/overview-parts";
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, ArrowRight, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import { MarketingHome, runTitle, VERDICT_WORDS } from "./home";
import { campaignPath, CampaignStatePill, isPaused, MARKETING_PATH, OpenLink, PlatformPill, RunTrace, useStoredValue, type MarketingOverview, type RunStep } from "./shared";
import { chatLink } from "@/lib/app/chat/links";

export const MARKETING_OPERATIONS_LEAD = "Plan campaigns, create posts and track results.";

/** What is true of Marketing right now, from its records. */
export function marketingStatus(o: MarketingOverview): OperationsStatus {
  if (isPaused(o.access.agent)) return { label: "Paused", tone: "attention" };
  if (!o.access.workspace.ok) return { label: "Not on your plan", tone: "neutral" };
  if (o.runs.some((r) => r.state === "queued" || r.state === "running")) return { label: "Working", tone: "working" };
  if (o.counts.in_review > 0 || o.reviews.length > 0) return { label: "Waiting on you", tone: "attention" };
  if (!o.drafterReady) return { label: "Can't draft here", tone: "info", title: "Marketing's writer isn't connected on this deployment." };
  return { label: "Ready", tone: "done" };
}

export function MarketingOverviewScreen() {
  const { companyId } = useCompany();
  const overview = useStableQuery(api.marketing.overview, { companyId });
  // The conversation the old "Ask Marketing" panel kept for this page stays reachable from More (it is in Chat too).
  const [earlier] = useStoredValue(`selestial:marketing-chat:${companyId}:overview`);

  const canWork = Boolean(overview?.canEdit && overview.access.workspace.ok);

  return (
    <AgentOperations
      agent="marketing"
      name="Marketing"
      lead={MARKETING_OPERATIONS_LEAD}
      status={overview ? marketingStatus(overview) : null}
      paused={overview ? isPaused(overview.access.agent) : undefined}
      pauseHint="Starts no new drafts or posts. It doesn't stop ads already running: use Stop advertising for that."
      readiness={false}
      primary={
        canWork ? (
          <Button variant="primary" className="max-sm:h-11" render={<Link href={`${MARKETING_PATH}/campaigns?view=new`} />}>
            <Plus className="size-4" aria-hidden /> Build a campaign
          </Button>
        ) : null
      }
      more={earlier ? [{ label: "Earlier Ask Marketing chat", hint: "The conversation from the previous Ask Marketing panel.", href: chatLink({ kind: "general", id: earlier }) }] : []}
      tools={[
        { label: "Campaigns", href: `${MARKETING_PATH}/campaigns` },
        { label: "Offers", href: `${MARKETING_PATH}/campaigns?view=offers` },
        { label: "Creative Studio", href: `${MARKETING_PATH}/content-creative` },
        { label: "Content calendar", href: `${MARKETING_PATH}/content-creative?view=plan` },
        { label: "Results", href: `${MARKETING_PATH}/results` },
        { label: "Lead sources", href: `${MARKETING_PATH}/results?view=sources` },
        { label: "Ad accounts", href: `${MARKETING_PATH}/results?view=connections` },
        { label: "Playbook", href: `${MARKETING_PATH}/setup` },
      ]}
      notice={
        overview && !overview.access.workspace.ok ? (
          <p className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3 text-sm text-strong">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
            {overview.access.workspace.reason}
          </p>
        ) : null
      }
      overview={
        overview ? (
            <MarketingHome overview={overview} canWork={canWork} heading="h2">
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
            </MarketingHome>
        ) : (
          <div className="grid gap-4" aria-busy="true" aria-label="Loading Marketing">
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-20 rounded-2xl" />
            <Skeleton className="h-40 rounded-2xl" />
          </div>
        )
      }
      activity={overview ? <MarketingActivity overview={overview} /> : <Skeleton className="h-40 rounded-2xl" />}
      performance={overview ? <MarketingPerformance overview={overview} /> : <Skeleton className="h-40 rounded-2xl" />}
    />
  );
}

/** Activity: every step Marketing took in the last 7 days with what it cost; the full run log follows (layout). */
function MarketingActivity({ overview }: { overview: MarketingOverview }) {
  const { timezone } = useCompany();
  const now = useNow();
  return (
    <section aria-labelledby="marketing-steps" className="grid gap-2">
      <h2 id="marketing-steps" className="font-heading type-section text-strong">
        Marketing&apos;s work in the last 7 days
      </h2>
      <p className="text-sm text-muted-foreground">Drafts, plans, results reads and weekly reviews, step by step, with what each cost. Each opens its campaign.</p>
      {overview.runs.length ? (
        <div className="grid gap-3 lg:grid-cols-2">
          {overview.runs.map((r) => (
            <RunWithCampaign key={r.id} run={r} now={now} timezone={timezone} />
          ))}
        </div>
      ) : (
        <p className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">No Marketing work in the last 7 days.</p>
      )}
    </section>
  );
}

/** Performance: where the numbers are, and the weekly reviews. Nothing here is computed or attributed on this page. */
function MarketingPerformance({ overview }: { overview: MarketingOverview }) {
  return (
    <>
      <section aria-labelledby="marketing-results" className="grid gap-2">
        <h2 id="marketing-results" className="font-heading type-section text-strong">
          Results
        </h2>
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {[
            { href: `${MARKETING_PATH}/results`, title: "Campaign results", words: "From ad to booked job. What the ad platform reports and what your own records show are kept apart." },
            { href: `${MARKETING_PATH}/results?view=sources`, title: "Lead sources", words: "Where your customers come from, from your own records." },
            { href: `${MARKETING_PATH}/results?view=connections`, title: "Ad accounts", words: "The ad accounts results are read from, and launching by hand." },
          ].map((row) => (
            <li key={row.href}>
              <Link href={row.href} className="flex min-h-11 items-center gap-3 px-4 py-3 hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-strong">{row.title}</span>
                  <span className="block text-xs text-muted-foreground">{row.words}</span>
                </span>
                <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="marketing-reviews" className="grid gap-2">
        <h2 id="marketing-reviews" className="font-heading type-section text-strong">
          Weekly reviews waiting for you
        </h2>
        {overview.reviews.length ? (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {overview.reviews.map((r) => (
              <li key={r.id}>
                <Link href={campaignPath(r.campaignId)} className="grid gap-0.5 px-4 py-3 hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
                  <span className="text-sm font-semibold text-strong">
                    {r.campaign}: {VERDICT_WORDS[r.verdict] ?? r.verdict}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Week of {r.week}. {r.recommendation}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">No review is open. Each launched campaign gets one every Monday once it has a week of results.</p>
        )}
        {overview.campaigns.some((c) => c.state === "launched" || c.state === "ended") ? (
          <ul className="grid gap-1.5 text-sm">
            {overview.campaigns
              .filter((c) => c.state === "launched" || c.state === "ended")
              .map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={campaignPath(c.id)} className="font-medium text-strong hover:underline">
                    {c.name}
                  </Link>
                  <span className="flex flex-wrap gap-1.5">
                    <CampaignStatePill state={c.state} words={c.stateWords} />
                    <PlatformPill platform={c.platform} now={0} />
                  </span>
                </li>
              ))}
          </ul>
        ) : null}
      </section>
    </>
  );
}

type RunRow = MarketingOverview["runs"][number];

/** One piece of Marketing's work, with a way to the campaign it was for. */
function RunWithCampaign({ run: r, now, timezone }: { run: RunRow; now: number; timezone: string }) {
  return (
    <div className="grid content-start gap-2">
      <RunTrace title={`${runTitle(r.kind)}${now ? ` · ${whenLabel(r.queuedAt, now, timezone)}` : ""}`} state={r.state} steps={r.steps as RunStep[]} error={r.error} />
      {r.campaignId ? <OpenLink href={campaignPath(r.campaignId)}>Open the campaign</OpenLink> : null}
    </div>
  );
}
