"use client";

/**
 * One campaign: one page while it is a draft (compose.tsx), a screen for each setting behind it, and its daily view once
 * it runs (docs/prospector/05-campaigns.md §7). The daily view says who wrote back first, then the replies; pace, email,
 * every number and settings are one press away, and each count opens the records behind it. Everything shown is
 * read live from records: there are no simulated counts and no open rates.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Door, Doors, VioletPanel } from "@/components/app/one-answer";
import { PageHeader, Panel, ReturnBanner } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, CalendarIcon, Clock, FileText, ListChecks, Mail, MessagesSquare, PauseCircleIcon, Phone, Play, Settings2, X, type LucideIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CampaignSetup, type CampaignView, type Step } from "./campaign-setup";
import { ComposeCampaign } from "./compose";
import { CAMPAIGN_STATUS } from "./home";
import { BuildingThumb } from "./look";
import { ReadinessList } from "./readiness";
import { plural, PROSPECTOR_PATH } from "./shared";

const STEPS = ["who", "which", "ask", "when"] as const;

export function CampaignScreen({ id }: { id: string }) {
  const { companyId } = useCompany();
  const params = useSearchParams();
  const campaign = useStableQuery(api.prospectorCampaigns.campaign, { companyId, id: id as Id<"prospectorCampaigns"> });
  const crumbs = [{ label: "Prospector", href: PROSPECTOR_PATH }, { label: campaign?.name ?? "Campaign" }];
  if (!campaign) {
    return (
      <>
        <PageHeader title="Campaign" lead={PROSPECTOR_LEAD} crumbs={crumbs} />
        <div className="grid gap-5" aria-busy="true" aria-label="Loading the campaign">
          <Skeleton className="h-24 rounded-2xl" />
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </>
    );
  }
  const asked = params.get("step");
  const step = (STEPS as readonly string[]).includes(asked ?? "") ? (asked as Step) : null;
  if (campaign.status === "draft" && !step)
    return (
      <>
        <ReturnBanner />
        <ComposeCampaign campaign={campaign} />
      </>
    );
  if (step && campaign.status !== "archived") {
    const status = CAMPAIGN_STATUS[campaign.status]!;
    return (
      <>
        <PageHeader
          title={campaign.name}
          lead={campaign.status === "draft" ? undefined : "A wider change pauses this campaign until you approve it again."}
          crumbs={crumbs}
          eyebrow={
            <Badge variant={status.tone} size="sm">
              {status.label}
            </Badge>
          }
          actions={
            <Button size="sm" variant="outline" render={<Link href={`${PROSPECTOR_PATH}/campaigns/${campaign.id}`} />}>
              {campaign.status === "draft" ? "See it on one page" : "Back to the campaign"}
            </Button>
          }
        />
        <CampaignSetup campaign={campaign} step={step} />
      </>
    );
  }
  return <Running campaign={campaign} crumbs={crumbs} />;
}

/** The three numbers the page is about. Each opens the records behind it, like every other count here. */
function Tile({ icon: Icon, count, words, lit, onPress }: { icon: LucideIcon; count: number; words: string; lit?: boolean; onPress: () => void }) {
  return (
    <button
      type="button"
      onClick={onPress}
      className={cn("flex min-w-0 items-center gap-3 rounded-[1.35rem] px-4 py-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none @3xl/main:gap-4 @3xl/main:px-6 @3xl/main:py-6", lit ? "bg-white text-[#4a22be] hover:bg-[#f3eeff]" : "bg-white/14 text-white ring-1 ring-white/30 ring-inset hover:bg-white/22")}
    >
      <Icon className="size-6 shrink-0" aria-hidden />
      <span className="font-heading text-4xl leading-none font-semibold tracking-[-0.05em] tabular-nums @3xl/main:text-5xl">{count.toLocaleString()}</span>
      <span className="min-w-0 text-base leading-tight font-medium">{words}</span>
    </button>
  );
}

function Running({ campaign: c, crumbs }: { campaign: CampaignView; crumbs: { label: string; href?: string }[] }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const pause = useMutation(api.prospectorCampaigns.pause);
  const resume = useMutation(api.prospectorCampaigns.resume);
  const archive = useMutation(api.prospectorCampaigns.archive);
  const conversations = useStableQuery(api.prospectorAccounts.conversations, { companyId });
  const calls = useStableQuery(api.prospectorTouches.calls, { companyId });
  const { busy, error, run } = useRun();
  const [settings, setSettings] = useState(false);
  const [numbers, setNumbers] = useState(false);
  const [metric, setMetric] = useState<string | null>(null);
  const status = CAMPAIGN_STATUS[c.status]!;
  const path = `${PROSPECTOR_PATH}/campaigns/${c.id}`;
  const changed = c.approval !== null && !c.approval.current;
  const nextSend = c.nextSendAt !== null ? new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(c.nextSendAt)) : null;
  const of = (key: string) => c.results.find((m) => m.key === key) ?? { key, label: "", count: 0, records: [] };
  const open = c.results.find((m) => m.key === metric) ?? null;
  const maxCount = Math.max(1, ...c.results.map((m) => m.count));
  const sent = of("first_sent").count;
  const replied = of("replies");
  const walks = of("walkthrough_requests");
  const wrote = new Set(replied.records.map((r) => r.organizationId as string));
  const replies = conversations?.started ? conversations.rows.filter((row) => wrote.has(row.organizationId)) : [];
  const quiet = Math.max(0, sent - replied.count);
  const title = replied.count ? `${plural(replied.count, "person", "people")} wrote back.` : walks.count ? `${walks.count === 1 ? "One business wants" : `${walks.count} businesses want`} a walkthrough.` : sent ? "Emails are out. No replies yet." : c.status === "active" ? "Getting ready to send." : c.status === "paused" ? "Paused before the first email." : "Nothing was sent.";
  const standing =
    c.status === "archived"
      ? `Archived ${c.archivedAt ? whenLabel(c.archivedAt, now, timezone) : ""}. Its links stay open for people already emailed.`
      : c.status === "paused"
        ? (c.pausedReason ?? "Paused. Emails wait until it resumes.")
        : nextSend
          ? `Sending. Next email ${nextSend}.`
          : of("enrolled").count
            ? "Nothing scheduled right now. Follow-ups and new first emails are scheduled as they come due."
            : "Preparing the first emails.";
  const show = (key: string) => () => setMetric(key);

  return (
    <>
      <PageHeader title={c.name} crumbs={crumbs} />
      <FormError message={error} />
      <div className="grid min-w-0 gap-5">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-4">
            <BuildingThumb target={c.targets[0]} size="lg" />
            <div className="min-w-0">
              <Badge variant={status.tone} size="sm">
                {status.label}
              </Badge>
              <p className="mt-1 text-base text-foreground">{standing}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {c.status === "paused" && changed ? (
              <Button size="lg" variant="primary" render={<Link href={`${path}?step=ask`} />}>
                Review first email <ArrowRight className="size-4" aria-hidden />
              </Button>
            ) : null}
            {c.status === "paused" && !changed && c.canManage ? (
              <Button size="lg" variant="primary" loading={busy} onClick={() => void run(() => resume({ companyId, id: c.id }))}>
                <Play className="size-4" aria-hidden /> Resume outreach
              </Button>
            ) : null}
            {c.status === "active" && c.canManage ? (
              <Button size="lg" variant="outline" loading={busy} onClick={() => void run(() => pause({ companyId, id: c.id }))}>
                <PauseCircleIcon className="size-4" aria-hidden /> Pause
              </Button>
            ) : null}
            {c.status === "active" ? (
              <Button size="lg" variant="secondary" render={<Link href={`${path}?step=which`} />}>
                Add businesses
              </Button>
            ) : null}
          </div>
        </div>

        <VioletPanel label="How it is going" className="p-5 sm:p-7 @3xl/main:p-10">
          <h2 className="font-heading text-[2rem] leading-[1.05] font-semibold tracking-[-0.045em] text-balance @3xl/main:text-[3rem]">{title}</h2>
          <div className="mt-6 grid gap-3 @3xl/main:mt-8 @3xl/main:grid-cols-3">
            <Tile icon={Mail} count={sent} words="emailed" onPress={show("first_sent")} />
            <Tile icon={MessagesSquare} count={replied.count} words="replied" onPress={show("replies")} />
            <Tile icon={CalendarIcon} count={walks.count} words={walks.count === 1 ? "wants a walkthrough" : "want a walkthrough"} lit onPress={show("walkthrough_requests")} />
          </div>
        </VioletPanel>

        {!c.readiness.can.send && c.status !== "archived" ? (
          <Panel title="What's in the way">
            <div className="grid gap-3">
              <p className="text-sm text-foreground">{c.readiness.works}</p>
              <ReadinessList readiness={c.readiness} back={path} compact />
            </div>
          </Panel>
        ) : null}

        {replies.length ? (
          <section aria-labelledby="campaign-replies" className="min-w-0 rounded-[1.5rem] border border-border bg-card px-4 py-2 shadow-(--elevation-xs) sm:px-5">
            <h2 id="campaign-replies" className="sr-only">
              Replies
            </h2>
            <ul className="divide-y divide-border">
              {replies.slice(0, 6).map((row) => {
                const yours = row.waitingForYou || (row.owner === "prospector" && row.stage === "replied");
                return (
                  <li key={row.id} className="flex min-w-0 items-center gap-3 py-4 sm:gap-4">
                    <BuildingThumb target={row.target} />
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-base leading-snug font-semibold tracking-[-0.015em] text-strong [overflow-wrap:anywhere]">“{row.excerpt}”</p>
                      <p className="mt-0.5 truncate text-sm text-muted-foreground">{[row.contact, row.organization].filter(Boolean).join(", ")}</p>
                    </div>
                    {yours ? (
                      <Button size="lg" variant="primary" render={<Link href={`${PROSPECTOR_PATH}/conversations?account=${row.organizationId}`} />}>
                        {row.waitingForYou ? "Read the answer" : "Open it"}
                      </Button>
                    ) : (
                      <Link href={`${PROSPECTOR_PATH}/conversations?account=${row.organizationId}`} className={cn("shrink-0 rounded-full px-3 py-1.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-brand-500", row.owner === "sales" ? "bg-[#d3f3e6] text-[#0a4c39] dark:bg-[#12392f] dark:text-[#a5ecd3]" : "bg-muted text-muted-foreground")}>
                        {row.stageWords}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
            {replies.length > 6 ? (
              <Link href={`${PROSPECTOR_PATH}/conversations`} className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-300 hover:underline">
                See every reply
              </Link>
            ) : null}
          </section>
        ) : null}

        <Doors label="More about this campaign" className="@2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
          <Door icon={Phone} title="Call the quiet ones" href={`${PROSPECTOR_PATH}/calls`} detail={calls?.started && calls.today.length ? `${plural(calls.today.length, "person", "people")} worth a call today` : quiet ? `${quiet} haven't answered` : "Anyone who doesn't answer goes there"} />
          <Door icon={FileText} title="The email" href={c.canManage && c.status !== "archived" ? `${path}?step=ask` : undefined} onPress={() => setSettings(true)} detail={c.askWords} />
          <Door icon={Clock} title="Pace" href={c.canManage && c.status !== "archived" ? `${path}?step=when` : undefined} onPress={() => setSettings(true)} detail={`${c.schedule.dailyNew} a day, ${plural(c.schedule.followUps, "follow-up")}`} />
          <Door icon={ListChecks} title="Every number" detail="From chosen to with Sales" onPress={() => setNumbers(!numbers)} expanded={numbers} current={numbers} />
          <Door icon={Settings2} title="Settings" detail={c.review.sender ? `Sent from ${c.mailbox?.address ?? c.review.sender}` : "No sending inbox connected"} onPress={() => setSettings(true)} />
        </Doors>

        {numbers ? (
          <Panel title="Every number">
            <div className="grid gap-4">
              <ul className="grid gap-1.5" aria-label="Campaign results">
                {c.results.map((m) => (
                  <li key={m.key}>
                    <button type="button" onClick={show(m.key)} className="grid min-h-11 w-full grid-cols-[9.5rem_1fr_2.5rem] items-center gap-3 rounded-xl px-2 text-left text-sm hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-brand-500 sm:grid-cols-[13rem_1fr_3rem]">
                      <span className="text-foreground">{m.label}</span>
                      <span className="h-3 overflow-hidden rounded-full bg-muted" aria-hidden>
                        <span className="block h-full rounded-full bg-[linear-gradient(90deg,#6838ef,#a688ff)]" style={{ width: `${(m.count / maxCount) * 100}%` }} />
                      </span>
                      <span className="text-right font-heading text-lg font-semibold tabular-nums text-strong">{m.count.toLocaleString()}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-muted-foreground">Sent means Gmail accepted the email; it doesn&apos;t prove it was delivered or read. Opens aren&apos;t counted. A walkthrough counts once it is saved on your calendar with a time.</p>
            </div>
          </Panel>
        ) : null}
      </div>

      <Sheet open={open !== null} onOpenChange={(o) => (!o ? setMetric(null) : undefined)}>
        <SheetPopup side="right" showCloseButton={false} className="max-w-[28rem] bg-card p-0">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <SheetTitle className="text-sm font-semibold text-strong">{open?.label}</SheetTitle>
            <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => setMetric(null)}>
              <X className="size-4" aria-hidden />
            </Button>
          </div>
          <ul className="grid gap-1 overflow-y-auto px-3 py-3">
            {open?.records.length ? (
              open.records.map((r, i) => (
                <li key={`${r.organizationId}-${i}`}>
                  <Link className="grid gap-0.5 rounded-lg px-2.5 py-2 hover:bg-muted/50" href={`${PROSPECTOR_PATH}/accounts?account=${r.organizationId}`}>
                    <span className="text-sm font-medium text-strong">{r.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {r.detail}
                      {r.at ? ` · ${whenLabel(r.at, now, timezone)}` : ""}
                    </span>
                  </Link>
                </li>
              ))
            ) : (
              <li className="px-2.5 py-6 text-center text-sm text-muted-foreground">None yet.</li>
            )}
          </ul>
        </SheetPopup>
      </Sheet>

      <Sheet open={settings} onOpenChange={setSettings}>
        <SheetPopup side="right" showCloseButton={false} className="max-w-[28rem] bg-card p-0">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <SheetTitle className="text-sm font-semibold text-strong">Campaign settings</SheetTitle>
            <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => setSettings(false)}>
              <X className="size-4" aria-hidden />
            </Button>
          </div>
          <div className="grid gap-4 overflow-y-auto px-5 py-4 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
              <dt className="text-muted-foreground">Asks for</dt>
              <dd className="text-foreground">{c.askWords}</dd>
              <dt className="text-muted-foreground">Places</dt>
              <dd className="text-foreground">{c.places.join(", ") || "Your whole service area"}</dd>
              <dt className="text-muted-foreground">Daily limit</dt>
              <dd className="text-foreground">{plural(c.schedule.dailyNew, "new business", "new businesses")}</dd>
              <dt className="text-muted-foreground">Total</dt>
              <dd className="text-foreground">{plural(c.schedule.total, "business", "businesses")}</dd>
              <dt className="text-muted-foreground">Follow-ups</dt>
              <dd className="text-foreground">{c.schedule.followUps ? c.schedule.followUpDays.map((d) => `${d} business days`).join(", then ") : "None"}</dd>
              <dt className="text-muted-foreground">Hours</dt>
              <dd className="text-foreground">
                Weekdays {c.schedule.sendStartHour}:00 to {c.schedule.sendEndHour}:00, recipient&apos;s time
              </dd>
              <dt className="text-muted-foreground">Reviews</dt>
              <dd className="text-foreground">{c.reviewMode === "every_email" ? "Every email" : "First email, then within limits"}</dd>
              <dt className="text-muted-foreground">Keep finding</dt>
              <dd className="text-foreground">{c.keepFinding.on ? `Up to ${c.keepFinding.weeklyTarget} a week` : "Off"}</dd>
              {c.approval ? (
                <>
                  <dt className="text-muted-foreground">Approved</dt>
                  <dd className="text-foreground">
                    {whenLabel(c.approval.at, now, timezone)}
                    {c.approval.current ? "" : " (an older version)"}
                  </dd>
                </>
              ) : null}
            </dl>
            {c.canManage && c.status !== "archived" ? (
              <div className="grid gap-2">
                {(["who", "which", "ask", "when"] as const).map((step) => (
                  <Button key={step} size="sm" variant="outline" className="justify-between" render={<Link href={`${path}?step=${step}`} />}>
                    {step === "who" ? "Who to contact" : step === "which" ? "Businesses" : step === "ask" ? "The email" : "Timing and limits"} <ArrowRight className="size-4" aria-hidden />
                  </Button>
                ))}
                <Button size="sm" variant="ghost" className={cn("justify-start text-destructive-foreground")} loading={busy} onClick={() => void run(async () => {
                  await archive({ companyId, id: c.id });
                  setSettings(false);
                })}>
                  Archive campaign
                </Button>
                <p className="text-xs text-muted-foreground">Archiving stops every email of this campaign not yet sent. Conversations already going on continue with Sales or Prospector.</p>
              </div>
            ) : null}
          </div>
        </SheetPopup>
      </Sheet>
    </>
  );
}
