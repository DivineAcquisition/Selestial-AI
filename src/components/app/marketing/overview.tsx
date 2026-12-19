"use client";

/**
 * Marketing's operations page (/app/agents/marketing?view=operations), on the shared layout
 * (components/app/agent-operations/layout.tsx): one header, Overview / Activity / Performance / Controls.
 *
 * The Overview is ordered by what needs a person: ads Selestial is running (with Stop advertising), campaigns
 * waiting for approval, weekly reviews, campaigns ready for you to launch, then drafts to finish; then the campaign
 * summary, work in progress, this month's posts, what the records say is worth marketing, and recent work. Every
 * line rests on the company's own records. Run traces and their costs live in Activity; results in Performance.
 * Stop Advertising (marketing/execution.tsx) pauses every campaign Selestial runs; pausing Marketing doesn't.
 */
import { AskList, WEEK_MS } from "@/components/app/agentic/overview-parts";
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { AgentOperations, type OperationsStatus } from "@/components/app/agent-operations/layout";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, ArrowRight, CalendarCheckIcon, Hand, Lightbulb, Plus, Rocket, Users } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Goal, ServiceKind } from "../../../../convex/lib/marketing/spec";
import { StopAdvertising } from "./execution";
import { BasisTag, CampaignStatePill, campaignPath, MARKETING_PATH, OpenLink, PlatformPill, plural, isPaused, reasonOf, RunTrace, useStoredValue, type CampaignRow, type MarketingOverview, type RunStep } from "./shared";

export const MARKETING_OPERATIONS_LEAD = "Plan campaigns, create posts and track results.";
const VERDICT_WORDS: Record<string, string> = { too_early: "Too early to judge", no_data: "No results yet", keep: "Keep it running", improve: "Improve it", stop: "Consider stopping it" };
const RUN_TITLES: Record<string, string> = { campaign_draft: "Drafting a campaign", content_plan: "Planning a month of posts", results_read: "Reading results", weekly_review: "Weekly review", research: "Gathering research" };
/** Where approved work can go, said once beside the action it is about. */
const AD_CONTEXT = "You launch it. Ads run only from an ad account you connected, inside an ad-spend authorization from the Owner and its daily limit; posts go only to pages you connected. You can also launch from the package yourself.";
const link = "inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium text-brand-600 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-9 dark:text-brand-300";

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
  const { companyId, role } = useCompany();
  const router = useRouter();
  const overview = useStableQuery(api.marketing.overview, { companyId });
  const create = useMutation(api.marketing.createCampaign);
  const { busy, error, run } = useRun();
  // The conversation the old "Ask Marketing" panel kept for this page stays reachable from More (it is in Chat too).
  const [earlier] = useStoredValue(`selestial:marketing-chat:${companyId}:overview`);

  const canWork = Boolean(overview?.canEdit && overview.access.workspace.ok);
  const start = (input: { goal?: Goal; serviceKind?: ServiceKind; postalCodes?: string[] } = {}) =>
    run(async () => {
      const id = await create({ companyId, ...(input.goal ? { goal: input.goal } : {}), ...(input.serviceKind ? { serviceKind: input.serviceKind } : {}), ...(input.postalCodes?.length ? { postalCodes: input.postalCodes } : {}) });
      router.push(campaignPath(id));
    });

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
          <Button variant="primary" loading={busy} onClick={() => void start()} className="max-sm:h-11">
            <Plus className="size-4" aria-hidden /> Build a campaign
          </Button>
        ) : null
      }
      more={earlier ? [{ label: "Earlier Ask Marketing chat", hint: "The conversation from the previous Ask Marketing panel.", href: `/app/chat/${earlier}` }] : []}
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
          <>
            <FormError message={error} />
            <Overview overview={overview} canWork={canWork} busy={busy} start={start} run={run} role={role} />
          </>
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

type Start = (input?: { goal?: Goal; serviceKind?: ServiceKind; postalCodes?: string[] }) => Promise<unknown>;
type Run = (work: () => Promise<unknown>) => Promise<unknown>;

function Overview({ overview, canWork, busy, start, run }: { overview: MarketingOverview; canWork: boolean; busy: boolean; start: Start; run: Run; role: string }) {
  const { timezone } = useCompany();
  const now = useNow();
  const activeRuns = overview.runs.filter((r) => r.state === "queued" || r.state === "running");
  const doneRuns = overview.runs.filter((r) => !activeRuns.includes(r) && now > 0 && now - (r.finishedAt ?? r.queuedAt) <= WEEK_MS);
  const c = overview.counts;
  const anyCampaign = c.draft + c.in_review + c.approved + c.launched + c.ended + c.archived > 0;

  return (
    <>
      <StopAdvertising />
      <NeedsYou overview={overview} canWork={canWork} />

      <section aria-labelledby="marketing-summary" className="grid gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="marketing-summary" className="font-heading type-section text-strong">
            Campaigns
          </h2>
          <OpenLink href={`${MARKETING_PATH}/campaigns`}>All campaigns</OpenLink>
        </div>
        {anyCampaign ? (
          <dl className="grid grid-cols-2 divide-border overflow-hidden rounded-2xl border border-border bg-card max-sm:divide-y sm:grid-cols-4 sm:divide-x">
            <Count label="Drafts" value={c.draft} />
            <Count label="Awaiting approval" value={c.in_review} warn={c.in_review > 0} />
            <Count label="Ready to launch" value={c.approved} hint="Approved; you launch them" />
            <Count label="Launched" value={c.launched} hint="Launched by you. Not all may still be running." />
          </dl>
        ) : (
          <p className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">No campaigns yet. Build the first one from what your records show below.</p>
        )}
      </section>

      {activeRuns.length ? (
        <section aria-labelledby="marketing-working" className="grid gap-2">
          <h2 id="marketing-working" className="font-heading type-section text-strong">
            Working on now
          </h2>
          <div className="grid gap-3 lg:grid-cols-2">
            {activeRuns.map((r) => (
              <RunWithCampaign key={r.id} run={r} now={now} timezone={timezone} />
            ))}
          </div>
        </section>
      ) : null}

      <Posts overview={overview} canWork={canWork} />

      <Opportunities overview={overview} canWork={canWork} busy={busy} start={start} run={run} anyCampaign={anyCampaign} />

      {doneRuns.length ? (
        <section aria-labelledby="marketing-done" className="grid gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="marketing-done" className="font-heading type-section text-strong">
              Recently completed
            </h2>
            <OpenLink href={`${MARKETING_PATH}?view=activity`}>Every step and its cost</OpenLink>
          </div>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {doneRuns.slice(0, 4).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3 text-sm">
                <span className="min-w-0">
                  <span className="font-medium text-strong">{RUN_TITLES[r.kind] ?? "Work"}</span>
                  <span className="text-muted-foreground">
                    {" · "}
                    {r.state === "failed" ? "Didn't finish" : "Done"}
                    {now ? ` · ${whenLabel(r.finishedAt ?? r.queuedAt, now, timezone)}` : ""}
                  </span>
                </span>
                {r.campaignId ? <OpenLink href={campaignPath(r.campaignId)}>Open the campaign</OpenLink> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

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
        <summary className="flex min-h-9 cursor-pointer items-center font-medium text-strong">What has worked for cleaning companies like yours</summary>
        <p className="mt-2 text-xs text-muted-foreground">From your answers when Marketing was set up. It guides drafts; it is not evidence from your own records.</p>
        <ul className="mt-2 grid list-disc gap-1 pl-5 text-muted-foreground">
          {overview.playbook.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>
    </>
  );
}

function Count({ label, value, hint, warn }: { label: string; value: number; hint?: string; warn?: boolean }) {
  return (
    <div className="grid content-start gap-0.5 px-4 py-3">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className={cn("text-xl font-semibold tabular-nums text-strong", warn && "text-warning-foreground")}>{value}</dd>
      {hint ? <dd className="text-xs text-muted-foreground">{hint}</dd> : null}
    </div>
  );
}

type Attention = { id: string; icon: typeof Hand; tone?: "warn"; title: string; detail?: React.ReactNode; action?: { label: string; href: string }; rows?: CampaignRow[] };

/** What needs a person, most pressing first, each with its action and record. Nothing pressing: nothing shown. */
function NeedsYou({ overview, canWork }: { overview: MarketingOverview; canWork: boolean }) {
  const { timezone } = useCompany();
  const now = useNow();
  const c = overview.counts;
  const by = (state: CampaignRow["state"]) => overview.campaigns.filter((row) => row.state === state);
  const items: Attention[] = [];
  if (c.in_review)
    items.push({ id: "review", icon: Hand, tone: "warn", title: plural(c.in_review, "campaign") + " waiting for your approval", detail: "Nothing goes out until it's approved.", action: { label: c.in_review === 1 ? "Review it" : "Review them", href: `${MARKETING_PATH}/campaigns` }, rows: by("in_review") });
  for (const r of overview.reviews)
    items.push({ id: `week-${r.id}`, icon: CalendarCheckIcon, title: `${r.campaign}: ${VERDICT_WORDS[r.verdict] ?? r.verdict}`, detail: `Weekly review, week of ${r.week}. ${r.recommendation}`, action: { label: "Read the review", href: campaignPath(r.campaignId) } });
  if (c.approved) items.push({ id: "launch", icon: Rocket, title: plural(c.approved, "campaign") + " ready for you to launch", detail: AD_CONTEXT, action: { label: c.approved === 1 ? "Open it" : "Open them", href: `${MARKETING_PATH}/campaigns` }, rows: by("approved") });
  if (!overview.setup.done)
    items.push({ id: "setup", icon: AlertTriangle, title: "Confirm Marketing's Playbook", detail: "Your services, areas and offer limits are filled in from your records. Check them, and confirm the claims ads may make.", action: { label: "Review the Playbook", href: `${MARKETING_PATH}/setup` } });
  if (c.draft) items.push({ id: "drafts", icon: Lightbulb, title: plural(c.draft, "campaign draft"), detail: c.draft > by("draft").length ? `The ${by("draft").length} most recent are below.` : undefined, action: { label: c.draft === 1 ? "Resume the draft" : "View drafts", href: c.draft === 1 && by("draft")[0] ? campaignPath(by("draft")[0].id) : `${MARKETING_PATH}/campaigns` }, rows: c.draft > 1 ? by("draft") : undefined });
  if (!overview.drafterReady && canWork) items.push({ id: "writer", icon: AlertTriangle, title: "Marketing can't draft on this deployment", detail: "Its writer isn't connected. You can still build every stage yourself, and launch packages still work." });
  const reason = reasonOf(overview.access.agent);
  if (reason && overview.access.workspace.ok && !isPaused(overview.access.agent)) items.push({ id: "agent", icon: AlertTriangle, title: "Marketing can't start its own work", detail: reason });
  if (!items.length) return null;
  return (
    <section aria-labelledby="marketing-needs" className="grid gap-2">
      <h2 id="marketing-needs" className="font-heading type-section text-strong">
        Needs you
      </h2>
      <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
        {items.map((item) => (
          <li key={item.id} className="grid gap-2 px-4 py-3.5" data-attention={item.id}>
            <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
              <item.icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", item.tone === "warn" ? "text-warning-foreground" : "text-brand-600 dark:text-brand-300")} />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-strong">{item.title}</h3>
                {item.detail ? <p className="text-sm text-muted-foreground">{item.detail}</p> : null}
              </div>
              {item.action ? (
                <Link href={item.action.href} className={cn(link, "max-sm:w-full max-sm:pl-7")}>
                  {item.action.label} <ArrowRight aria-hidden className="size-3.5" />
                </Link>
              ) : null}
            </div>
            {item.rows?.length ? (
              <ul className="grid gap-1 pl-7" aria-label={item.title}>
                {item.rows.map((row) => (
                  <li key={row.id}>
                    <Link href={campaignPath(row.id)} className="group flex min-h-11 flex-wrap items-center justify-between gap-x-3 rounded-lg px-2 py-1.5 -mx-2 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-9">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-strong group-hover:underline">{row.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {row.channelWords}
                          {row.version ? ` · version ${row.version.number}` : ""}
                          {now ? ` · updated ${whenLabel(row.updatedAt, now, timezone)}` : ""}
                        </span>
                      </span>
                      <span className="text-xs font-medium text-brand-600 dark:text-brand-300">{row.state === "draft" ? "Resume" : "Open"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** This month's posts. Scheduling stays in the Content calendar; a publishing connection problem is said here, beside posting. */
function Posts({ overview, canWork }: { overview: MarketingOverview; canWork: boolean }) {
  const { companyId } = useCompany();
  const execution = useQuery(api.marketingExecution.overview, { companyId });
  const plan = `${MARKETING_PATH}/content-creative?view=plan&month=${overview.content.month}`;
  const { planned, approved, posted } = overview.content;
  const targets = execution ? Object.values(execution.targets) : [];
  const publishing = execution ? targets.some((t) => t.ok) : null;
  return (
    <section aria-labelledby="marketing-posts" className="grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="marketing-posts" className="font-heading type-section text-strong">
          Posts this month
        </h2>
        <OpenLink href={plan}>Content calendar</OpenLink>
      </div>
      <div className="grid gap-2 rounded-2xl border border-border bg-card px-4 py-3 text-sm">
        {planned + approved + posted ? (
          <p className="text-strong">
            {planned} planned · {approved} approved · {posted} posted by you
          </p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-strong">No posts planned this month</p>
            {canWork ? (
              <Link href={plan} className={link}>
                Plan this month&apos;s posts <ArrowRight aria-hidden className="size-3.5" />
              </Link>
            ) : null}
          </div>
        )}
        {publishing === false ? (
          <p className="flex flex-wrap items-start gap-x-2 gap-y-1 text-muted-foreground">
            <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
            <span className="min-w-0 flex-1">Publishing isn&apos;t connected, so approved posts can&apos;t be published from here yet. Planning and drafting still work.</span>
            <Link href={`${MARKETING_PATH}/content-creative?view=publishing`} className={link}>
              Connect a page <ArrowRight aria-hidden className="size-3.5" />
            </Link>
          </p>
        ) : null}
      </div>
    </section>
  );
}

function Opportunities({ overview, canWork, busy, start, run, anyCampaign }: { overview: MarketingOverview; canWork: boolean; busy: boolean; start: Start; run: Run; anyCampaign: boolean }) {
  const { companyId } = useCompany();
  const handOff = useMutation(api.marketing.handOff);
  const [handed, setHanded] = useState<Set<string>>(new Set());
  return (
    <section aria-labelledby="marketing-worth" className="grid gap-2">
      <h2 id="marketing-worth" className="font-heading type-section text-strong">
        Worth marketing now
      </h2>
      {overview.opportunities.length ? (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {overview.opportunities.map((card) => (
            <li key={card.id} className="grid gap-2 px-4 py-3.5">
              <div className="flex items-start gap-2">
                {card.tone === "caution" ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden /> : <Lightbulb className="mt-0.5 size-4 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden />}
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-strong">{card.title}</h3>
                  <p className="mt-0.5 text-sm text-foreground">{card.why}</p>
                </div>
              </div>
              <ul className="grid gap-1.5 pl-6" aria-label="Evidence">
                {card.evidence.map((finding) => (
                  <li key={finding.statement} className="flex items-start gap-2 text-xs text-muted-foreground">
                    <BasisTag basis={finding.basis} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{finding.statement}</span>
                  </li>
                ))}
              </ul>
              {(card.start || card.handOff) && canWork ? (
                <div className="flex flex-wrap gap-2 pl-6">
                  {card.start ? (
                    <Button size="sm" variant="outline" loading={busy} onClick={() => void start({ goal: card.start!.goal, serviceKind: card.start!.serviceKind, postalCodes: card.start!.postalCodes })} className="max-sm:h-11">
                      Build this campaign
                    </Button>
                  ) : null}
                  {card.handOff ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={handed.has(card.id)}
                      className="max-sm:h-11"
                      onClick={() =>
                        void run(async () => {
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
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          {anyCampaign ? "Nothing new stands out. Ideas appear when your schedule, services, areas or reviews show something worth acting on." : "Your records don't show enough yet to point at one opportunity. Build a campaign from the goal you have in mind; every stage is filled in from your services and areas where it can be."}
        </p>
      )}
      {overview.missing.length ? (
        <details className="rounded-xl border border-dashed border-border px-3.5 py-2.5 text-sm">
          <summary className="flex min-h-9 cursor-pointer items-center font-medium text-strong">What would make these sharper ({overview.missing.length})</summary>
          <ul className="mt-2 grid list-disc gap-1 pl-5 text-muted-foreground">
            {overview.missing.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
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
      <RunTrace title={`${RUN_TITLES[r.kind] ?? "Working"}${now ? ` · ${whenLabel(r.queuedAt, now, timezone)}` : ""}`} state={r.state} steps={r.steps as RunStep[]} error={r.error} />
      {r.campaignId ? <OpenLink href={campaignPath(r.campaignId)}>Open the campaign</OpenLink> : null}
    </div>
  );
}
