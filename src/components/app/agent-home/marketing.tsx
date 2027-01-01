"use client";

/** Marketing's Home: which days have room for work, every ad from being written to bringing jobs, and the one that waits on you. */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { TRACE, WHITE } from "@/components/app/glass";
import { StopAdvertising } from "@/components/app/marketing/execution";
import { runTitle, useTotals, VERDICT_WORDS } from "@/components/app/marketing/home";
import { campaignPath, dollars, isPaused, MARKETING_PATH, reasonOf, type CampaignRow, type MarketingOverview } from "@/components/app/marketing/shared";
import { CalendarIcon, Megaphone, Rocket, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { AgentHome, HomeNotice, HomeWaiting, waitingOnYou, type Need } from "./frame";

const CAMPAIGNS = `${MARKETING_PATH}/campaigns`;
export const CAMPAIGN_PROMPT = "Prepare a move-out cleaning campaign brief and copy variants for review. Flag unverified claims. Leave launch and spend to me.";

type Day = NonNullable<MarketingOverview["ahead"]>[number];
const ROOM = { fits: "Room", tight: "Tight", full: "Full" } as const;

/** The next 7 days and which have room, with the press that fills them. */
function Room({ days, timezone, trace, press }: { days: Day[]; timezone: string; trace: boolean; press: React.ReactNode }) {
  const part = (at: number, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleDateString("en-US", { timeZone: timezone, ...options });
  const open = days.filter((day) => day.room === "fits").length;
  return (
    <section aria-label="Room in the next 7 days" className={cn("grid items-center gap-4 rounded-3xl p-4 @4xl/main:grid-cols-[minmax(0,1fr)_auto] @4xl/main:gap-7 @4xl/main:p-5", WHITE, trace && TRACE)}>
      <ol aria-label="The next 7 days" className="grid grid-cols-7 gap-1 @md/main:gap-2">
        {days.map((day) => (
          <li key={day.at} className={cn("grid min-w-0 justify-items-center gap-0.5 rounded-2xl py-2.5", day.room === "fits" ? "bg-brand-500/10 text-figure dark:bg-brand-500/25 dark:text-brand-200" : "text-muted-foreground")}>
            <span className="text-xs font-medium">{part(day.at, { weekday: "short" })}</span>
            <span className="font-heading text-xl leading-tight font-semibold tracking-[-0.04em] tabular-nums">{part(day.at, { day: "numeric" })}</span>
            <span className="text-xs font-semibold">{ROOM[day.room]}</span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 @4xl/main:max-w-64 @4xl/main:flex-col @4xl/main:items-start">
        <p className="text-base leading-snug font-semibold tracking-[-0.015em] text-strong">{open ? `${open} ${open === 1 ? "day has" : "days have"} room. Want an ad that fills ${open === 1 ? "it" : "them"}?` : "The week is full."}</p>
        {press}
      </div>
    </section>
  );
}

export function MarketingAgentHome() {
  const { companyId, timezone } = useCompany();
  const router = useRouter();
  const data = useStableQuery(api.marketing.overview, { companyId });
  const launches = useStableQuery(api.marketingLaunches.home, { companyId });
  const totals = useTotals();
  const create = useMutation(api.marketing.createCampaign);
  const { busy, error, run } = useRun();
  if (!data) return <HomeWaiting name="Marketing" />;
  const c = data.counts;
  const canWork = data.canEdit && data.access.workspace.ok;
  const launching = launches?.open ?? false;
  // What the schedule or the prices say is worth advertising, or a plain new one.
  const idea = data.opportunities.find((row) => row.id === "open_capacity") ?? data.opportunities.find((row) => row.start) ?? null;
  const make = () =>
    void run(async () => {
      const { goal, serviceKind, postalCodes } = idea?.start ?? {};
      const id = await create({ companyId, ...(goal ? { goal } : {}), ...(serviceKind ? { serviceKind } : {}), ...(postalCodes?.length ? { postalCodes } : {}) });
      router.push(campaignPath(id));
    });

  const ads = (state: CampaignRow["state"], title: (row: CampaignRow) => string, press: string): Need[] =>
    data.campaigns.filter((row) => row.state === state).map((row) => ({ key: row.id, name: row.name, icon: Megaphone, title: title(row), detail: row.channelWords, press, href: campaignPath(row.id) }));
  const reason = reasonOf(data.access.agent);
  const needs: Need[] = [
    ...ads("in_review", (row) => `Happy with “${row.name}”?`, "Look"),
    ...data.reviews.map((row) => ({ key: row.id, name: row.campaign, icon: Megaphone, title: `${row.campaign}: ${VERDICT_WORDS[row.verdict] ?? row.verdict}`, detail: row.recommendation, press: "Read", href: `${campaignPath(row.campaignId)}?stage=results` })),
    ...ads("approved", (row) => `Launch “${row.name}”`, "Launch"),
    ...ads("draft", (row) => `Finish “${row.name}”`, "Finish"),
  ];
  const count = c.in_review + c.approved + c.draft + data.reviews.length;
  const all = count + c.launched + c.ended + c.archived;
  const days = data.ahead?.slice(0, 7) ?? [];
  const room = days.filter((day) => day.room === "fits").length;
  const working = data.runs.find((row) => row.state === "queued" || row.state === "running") ?? null;
  const on = launches?.launches.filter((row) => row.state === "on").length ?? 0;
  const posts = data.content;
  const primary = (variant: "primary" | "outline", size: "lg" | "default" = "lg") =>
    !canWork ? null : launching ? (
      <Button size={size} variant={variant} render={<Link href={`${MARKETING_PATH}/launch`} />}>
        <Rocket aria-hidden /> Launch ads
      </Button>
    ) : (
      <Button size={size} variant={variant} loading={busy} onClick={make}>
        <Megaphone aria-hidden /> Make the ad
      </Button>
    );
  return (
    <AgentHome
      title={count ? waitingOnYou(count, "ad", "ads") : room ? `Room on ${room} ${room === 1 ? "day" : "days"} this week.` : days.length ? "The week is full." : all ? "Nothing is waiting on you." : "No ads yet."}
      primary={days.length ? null : primary("outline")}
      items={canWork && launching ? [{ label: "Make one ad", hint: "Write one yourself, step by step.", onSelect: make }] : []}
      notice={
        !data.access.workspace.ok ? (
          <HomeNotice>{data.access.workspace.reason}</HomeNotice>
        ) : launches?.launches.some((row) => row.state === "attention") ? (
          <HomeNotice href={`${MARKETING_PATH}/launch`} press="Look">An ad you launched needs you.</HomeNotice>
        ) : !data.setup.done ? (
          <HomeNotice href={`${MARKETING_PATH}/playbook`} press="Check it">Marketing filled in its Playbook from your records.</HomeNotice>
        ) : !data.drafterReady && canWork ? (
          <HomeNotice>Marketing can’t write drafts right now. You can still write every part yourself.</HomeNotice>
        ) : reason && !isPaused(data.access.agent) ? (
          <HomeNotice>{reason}</HomeNotice>
        ) : null
      }
      lead={days.length ? <Room days={days} timezone={timezone} trace={!needs.length && room > 0} press={primary(needs.length || !room ? "outline" : "primary", "default")} /> : null}
      caption="Your ads"
      started={all > 0}
      start={canWork ? [{ icon: Megaphone, title: "Make your first ad", detail: "Say what you want more of. Marketing writes it, you decide.", onPress: make }, { icon: CalendarIcon, title: "Plan a month of posts", detail: "For your own pages", href: `${MARKETING_PATH}/content-creative?view=plan&month=${posts.month}` }] : []}
      stops={[
        { key: "draft", name: "Being written", count: c.draft, detail: c.draft ? "to finish" : "none now", yours: c.draft > 0, href: CAMPAIGNS },
        { key: "yes", name: "Your yes", count: c.in_review, detail: c.in_review ? "waiting on you" : "nothing waiting", yours: c.in_review > 0, href: CAMPAIGNS },
        { key: "ready", name: "Ready", count: c.approved, detail: c.approved ? "for you to launch" : "none now", yours: c.approved > 0, href: CAMPAIGNS },
        { key: "on", name: "Launched", count: c.launched, detail: on ? `${on} on now` : c.launched ? "by you" : "none yet", href: CAMPAIGNS },
        { key: "jobs", name: "Jobs booked", count: totals?.booked ?? null, detail: totals && data.canEdit ? `${totals.spendCents === null ? "spend not known" : `${dollars(totals.spendCents)} spent`}, ${dollars(totals.revenueCents)} earned` : "from your ads", href: `${MARKETING_PATH}/results` },
      ]}
      needs={needs}
      more={{ count: count - Math.min(2, needs.length), href: CAMPAIGNS }}
      suggestions={[
        { label: "Draft a campaign", prompt: CAMPAIGN_PROMPT },
        ...(data.opportunities.length ? [{ label: "What’s worth advertising", href: `${MARKETING_PATH}?view=operations` }] : []),
        { label: "Review campaigns", href: `${MARKETING_PATH}?work=records` },
      ]}
      ways={[
        { icon: CalendarIcon, title: "Posts this month", detail: posts.planned + posts.approved + posts.posted ? `${posts.planned} planned, ${posts.posted} posted` : "none planned", href: `${MARKETING_PATH}/content-creative?view=plan&month=${posts.month}` },
        { icon: Sparkles, title: "Creative Studio", detail: working ? `${runTitle(working.kind)}…` : undefined, href: `${MARKETING_PATH}/content-creative` },
      ]}
    >
      <FormError message={error} />
      <StopAdvertising />
    </AgentHome>
  );
}
