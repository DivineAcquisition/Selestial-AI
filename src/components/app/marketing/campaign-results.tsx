"use client";

/**
 * How one launched ad is doing (docs/marketing/03-pages.md): what Marketing's last weekly review recommends, the way from seeing
 * the ad to a booked job, and what it has spent. What a platform reported and what the company's records matched are
 * different things: each bar says which it is, and the full figures stay in two columns below, never added together.
 */
import { useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Door, Doors, VioletPanel } from "@/components/app/one-answer";
import { BarChart3, CalendarCheckIcon, MessagesSquare, ListChecks, Wallet } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";
import { calendarDate } from "@/lib/app/finance";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ChangeLog, PauseAd } from "./execution";
import { AdPreview, AdStage, type Room } from "./look";
import { costToPaidHref } from "./meta-campaigns";
import { ReportedResults } from "./reported";
import { CampaignReviews } from "./reviews";
import { dollars, Figure, ManualLaunchNote, plural, type CampaignDetail } from "./shared";

const HANDOFF_STATUS: Record<string, string> = { open: "Open", acknowledged: "Being worked", done: "Done", declined: "Declined" };
const REPORTED_FROM: Record<string, string> = { google: "Google Ads", meta: "Meta", import: "an imported file", manual: "hand entries" };
const SAYS: Record<string, string> = { keep: "Keep it running.", improve: "Improve it.", stop: "Consider stopping it.", too_early: "Too early to judge.", no_data: "No results yet." };

/** "December 7" from a stored day. */
const dayOf = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric" });

type Funnel = NonNullable<CampaignDetail["funnel"]>;

/** Seen, clicked, asked, booked. Widths are a picture of the order, not a scale: the numbers are on the bars. */
function Path({ funnel: f }: { funnel: Funnel }) {
  const reported = f.reported.days > 0;
  const bars = [
    { label: "Saw it", value: reported ? f.reported.impressions : null, from: "Reported", width: "w-full", tone: "bg-[#8a66f7]" },
    { label: "Clicked", value: reported ? f.reported.clicks : null, from: "Reported", width: "w-[84%]", tone: "bg-[#3d74d8]" },
    { label: "Asked", value: f.matched.inquiries, from: "Your records", width: "w-[70%]", tone: "bg-[#0d7490]" },
    { label: "Booked", value: f.matched.booked, from: "Your records", width: "w-[58%]", tone: "bg-[#0f7a5a]" },
  ];
  return (
    <ol aria-label="From seeing the ad to a booked job" className="mt-7 grid gap-2.5">
      {bars.map((bar) => (
        <li key={bar.label} className={cn("flex min-h-13 items-center gap-3 rounded-2xl px-4 ring-1 ring-white/20 ring-inset", bar.width, bar.tone)}>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block text-base font-semibold">{bar.label}</span>
            <span className="block text-xs text-white/90">{bar.from}</span>
          </span>
          <span className="font-heading text-xl font-semibold tracking-[-0.035em] tabular-nums @2xl/main:text-2xl">{bar.value === null ? "Not known" : bar.value.toLocaleString("en-US")}</span>
        </li>
      ))}
    </ol>
  );
}

function Spent({ detail, campaignId, onLimit }: { detail: CampaignDetail; campaignId: Id<"marketingCampaigns">; onLimit: () => void }) {
  const { companyId, role } = useCompany();
  const search = detail.campaign.channel === "google_search";
  const execution = useQuery(api.marketingExecution.campaign, search ? { companyId, campaignId } : "skip");
  const f = detail.funnel;
  const terms = execution?.authorization?.terms ?? null;
  const spent = f?.reported.days ? f.reported.spendCents : null;
  const share = terms && spent !== null && terms.totalCents > 0 ? Math.min(100, Math.round((spent / terms.totalCents) * 100)) : null;
  return (
    <section aria-label="Spent so far" className="rounded-[1.75rem] border border-border bg-card p-5 shadow-(--elevation-xs)">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-base font-semibold text-strong">Spent so far</h3>
        {search && execution ? (
          <Button size="sm" variant="outline" className="max-sm:h-11" onClick={onLimit}>
            {terms ? (role === "owner" ? "Change the limit" : "See the limit") : "Set a limit"}
          </Button>
        ) : null}
      </div>
      <p className="mt-1 font-heading text-[2.6rem] leading-none font-semibold tracking-[-0.055em] text-strong tabular-nums">{spent === null ? "Not known" : dollars(spent)}</p>
      {share !== null ? (
        <span aria-hidden className="mt-4 block h-3 overflow-hidden rounded-full bg-brand-500/14">
          <span className="block h-full rounded-full bg-brand-500" style={{ width: `${Math.max(2, share)}%` }} />
        </span>
      ) : null}
      <p className="mt-2.5 text-sm text-muted-foreground">
        {terms ? `You allowed ${dollars(terms.totalCents)} in all, at most ${dollars(terms.dailyCents)} a day.` : f?.reported.days ? `From ${f.reported.sources.map((source) => REPORTED_FROM[source] ?? source).join(" and ")}.` : "Connect the ad account for reading, or enter spend under The numbers."}
      </p>
    </section>
  );
}

type Part = "numbers" | "reviews" | "asked" | "changes";

export function CampaignResults({ detail, campaignId, room, timezone, now, onLimit }: { detail: CampaignDetail; campaignId: Id<"marketingCampaigns">; room: Room; timezone: string; now: number | null; onLimit: () => void }) {
  const [part, setPart] = useState<Part>("numbers");
  const f = detail.funnel;
  const review = detail.reviews[0] ?? null;
  const ad = detail.approvedAd ?? detail.ad;
  const preview = ad ? (
    <AdStage>
      <AdPreview channel={detail.campaign.channel} ad={ad} room={room} />
    </AdStage>
  ) : null;
  if (!f)
    return (
      <div className="grid gap-5 @4xl/main:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <VioletPanel label="Results" className="grid content-center p-6 @3xl/main:p-10">
          <h2 className="font-heading text-[2.2rem] leading-[1.05] font-semibold tracking-[-0.05em] text-balance @3xl/main:text-[3.2rem]">Nothing to count yet.</h2>
          <p className="mt-3 max-w-lg text-base leading-relaxed text-white/88">Results start once you record the launch. Bookings and inquiries are matched by the tracking code; spend and clicks come from the ad platform, a file or what you enter in Results.</p>
        </VioletPanel>
        {preview}
      </div>
    );
  const says = review ? (SAYS[review.verdict] ?? "Read the review.") : f.readiness.judged ? `${plural(f.matched.booked, "job")} booked.` : "Too early to judge.";
  const why = review ? review.recommendation : (f.readiness.why ?? (f.costPerBookedCents !== null ? `${dollars(f.costPerBookedCents)} for each booked job.` : null));
  const paid = costToPaidHref(campaignId, detail.campaign.channel, detail.campaign.state);
  const door = (id: Part) => ({ onPress: () => setPart(id), expanded: part === id, current: part === id });
  const canReview = detail.canEdit && detail.access.agent.ok && detail.campaign.state === "launched";
  return (
    <div className="grid min-w-0 gap-5">
      <div className="grid items-stretch gap-5 @4xl/main:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <VioletPanel label="How it is doing" className="p-5 @md/main:p-7 @3xl/main:p-9">
          <p className="text-base font-medium text-white/88">{review ? `Marketing says, week of ${dayOf(review.week)}` : "So far"}</p>
          <h2 className="mt-1 font-heading text-[2.4rem] leading-[1.03] font-semibold tracking-[-0.05em] text-balance @3xl/main:text-[3.5rem]">{says}</h2>
          {why ? <p className="mt-3 max-w-xl text-base leading-relaxed text-white/90">{why}</p> : null}
          <Path funnel={f} />
          {f.costPerBookedCents !== null ? <p className="mt-4 text-sm text-white/88">{dollars(f.costPerBookedCents)} of reported spend for each booked job.</p> : null}
          <PauseAd campaignId={campaignId} channel={detail.campaign.channel} />
        </VioletPanel>
        <div className="grid content-start gap-5">
          {preview}
          <Spent detail={detail} campaignId={campaignId} onLimit={onLimit} />
        </div>
      </div>
      <Doors label="Results in detail" className="@2xl/main:grid-cols-2 @5xl/main:grid-cols-4">
        {paid ? <Door icon={Wallet} title="From cost to paid work" detail="Cost for each booking and customer, and who they are" href={paid} /> : null}
        <Door icon={BarChart3} title="The numbers" detail={`${dollars(f.matched.revenueCents)} from ${plural(f.matched.completed, "finished job")}`} {...door("numbers")} />
        <Door icon={CalendarCheckIcon} title="Weekly reviews" detail={detail.reviews.length ? plural(detail.reviews.length, "review") : "The first comes after a week"} flag={review?.state === "open" ? "New" : null} {...door("reviews")} />
        <Door icon={MessagesSquare} title="Asked of other agents" detail={detail.handoffs.length ? plural(detail.handoffs.length, "question") : "Nothing asked"} {...door("asked")} />
        <Door icon={ListChecks} title="What changed" detail="Turned on, paused, budget" {...door("changes")} />
      </Doors>

      {part === "numbers" ? (
        <section aria-label="The numbers" className="grid gap-5 rounded-[1.75rem] border border-border bg-card p-4 sm:p-6">
          {f.readiness.why ? <p className="rounded-2xl bg-muted/60 px-3.5 py-2.5 text-sm text-strong">{f.readiness.why}</p> : null}
          <div className="grid gap-5 @3xl/main:grid-cols-2">
            <section aria-labelledby="reported" className="grid content-start gap-2">
              <h3 id="reported" className="text-base font-semibold text-strong">
                What the platform reported
              </h3>
              <p className="text-sm text-muted-foreground">{f.reported.days ? `${plural(f.reported.days, "day")} from ${f.reported.sources.map((source) => REPORTED_FROM[source] ?? source).join(" and ")}, ${calendarDate(f.reported.firstDay)} to ${calendarDate(f.reported.lastDay)}.` : "Nothing reported yet."}</p>
              <div className="grid grid-cols-2 gap-2">
                <Figure label="Spend" value={f.reported.days ? dollars(f.reported.spendCents) : "—"} />
                <Figure label="Clicks" value={f.reported.days ? f.reported.clicks.toLocaleString() : "—"} />
                <Figure label="Impressions" value={f.reported.days ? f.reported.impressions.toLocaleString() : "—"} />
                <Figure label="Leads the platform counted" value={f.reported.days ? String(f.reported.platformLeads) : "—"} hint="Never added to what Selestial matched" />
              </div>
            </section>
            <section aria-labelledby="matched" className="grid content-start gap-2">
              <h3 id="matched" className="text-base font-semibold text-strong">
                What your records show
              </h3>
              <p className="text-sm text-muted-foreground">Matched by the tracking code. Each booking counts once.</p>
              <div className="grid grid-cols-2 gap-2">
                <Figure label="Booking pages opened" value={String(f.matched.visits)} />
                <Figure label="Inquiries" value={String(f.matched.inquiries)} />
                <Figure label="Qualified" value={String(f.matched.qualified)} hint="Reached a quote" />
                <Figure label="Booked" value={String(f.matched.booked)} />
                <Figure label="Completed" value={String(f.matched.completed)} />
                <Figure label="Revenue from completed jobs" value={dollars(f.matched.revenueCents)} />
              </div>
            </section>
          </div>
          <div className="grid gap-2 @md/main:grid-cols-2">
            <Figure label="Cost per qualified lead" value={f.costPerQualifiedCents !== null ? dollars(f.costPerQualifiedCents) : "—"} tone={f.costPerQualifiedCents === null ? "muted" : undefined} />
            <Figure label="Cost per booked job" value={f.costPerBookedCents !== null ? dollars(f.costPerBookedCents) : "—"} tone={f.costPerBookedCents === null ? "muted" : undefined} />
          </div>
          {f.notes.length ? (
            <ul className="grid list-disc gap-1 pl-5 text-sm text-muted-foreground">
              {f.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : null}
          <ReportedResults campaignId={campaignId} canRead={detail.canEdit && detail.access.agent.ok} />
        </section>
      ) : null}
      {part === "reviews" ? (
        <div className="rounded-[1.75rem] border border-border bg-card p-4 sm:p-6">
          <CampaignReviews reviews={detail.reviews} campaignId={campaignId} canEdit={detail.canEdit} canReview={canReview} />
        </div>
      ) : null}
      {part === "asked" ? (
        <section aria-labelledby="handoffs" className="grid gap-3 rounded-[1.75rem] border border-border bg-card p-4 sm:p-6">
          <h3 id="handoffs" className="text-base font-semibold text-strong">
            Asked of other agents
          </h3>
          {detail.handoffs.length ? (
            <ul className="grid gap-2">
              {detail.handoffs.map((h) => (
                <li key={h.id} className="rounded-2xl bg-muted/50 px-4 py-3 text-sm">
                  <span className="font-semibold text-strong">{h.toName}: </span>
                  {h.request}{" "}
                  <span className="text-muted-foreground">
                    ({HANDOFF_STATUS[h.status] ?? h.status}
                    {now ? `, ${whenLabel(h.createdAt, now, timezone)}` : ""})
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing yet. A weekly review can suggest a question for Sales or Dispatch, and you decide whether to send it.</p>
          )}
        </section>
      ) : null}
      {part === "changes" ? <ChangeLog campaignId={campaignId} channel={detail.campaign.channel} timezone={timezone} /> : null}
      <ManualLaunchNote />
    </div>
  );
}
