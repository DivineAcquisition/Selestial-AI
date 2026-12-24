"use client";

/**
 * One campaign: its setup screens while it is a draft (or while it is being changed), and its daily view once it
 * runs (docs/prospector/05-campaigns.md §7). The first screen holds the name, status, sender, daily allowance, the
 * next action and Pause; settings are in a drawer; each result opens the records behind it. Everything shown is
 * read live from records: there are no simulated counts and no open rates.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { AgentAvatar, eyebrow } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, Mail, PauseCircleIcon, Play, Settings2, X } from "@/components/icons";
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
import { CAMPAIGN_STATUS } from "./home";
import { ReadinessList } from "./readiness";
import { plural, PROSPECTOR_LEAD, PROSPECTOR_PATH } from "./shared";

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
  const status = CAMPAIGN_STATUS[campaign.status]!;
  if (campaign.status === "draft" || (step && campaign.status !== "archived")) {
    return (
      <>
        <PageHeader
          title={campaign.name}
          lead={campaign.status === "draft" ? "Set up the campaign. Nothing is sent until you approve it." : "Changing a running campaign. A wider change pauses it until you approve again."}
          crumbs={crumbs}
          eyebrow={
            <Badge variant={status.tone} size="sm">
              {status.label}
            </Badge>
          }
          actions={
            campaign.status !== "draft" ? (
              <Button size="sm" variant="outline" render={<Link href={`${PROSPECTOR_PATH}/campaigns/${campaign.id}`} />}>
                Back to the campaign
              </Button>
            ) : undefined
          }
        />
        <CampaignSetup campaign={campaign} step={step ?? campaign.step} />
      </>
    );
  }
  return <Running campaign={campaign} crumbs={crumbs} />;
}

function Running({ campaign: c, crumbs }: { campaign: CampaignView; crumbs: { label: string; href?: string }[] }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const pause = useMutation(api.prospectorCampaigns.pause);
  const resume = useMutation(api.prospectorCampaigns.resume);
  const archive = useMutation(api.prospectorCampaigns.archive);
  const { busy, error, run } = useRun();
  const [settings, setSettings] = useState(false);
  const [metric, setMetric] = useState<string | null>(null);
  const status = CAMPAIGN_STATUS[c.status]!;
  const path = `${PROSPECTOR_PATH}/campaigns/${c.id}`;
  const changed = c.approval !== null && !c.approval.current;
  // The one dominant action, from the campaign's real state.
  const primary =
    c.status === "paused"
      ? changed
        ? { label: "Review first email", href: `${path}?step=ask` }
        : null
      : c.status === "active"
        ? { label: "Add businesses", href: `${path}?step=which` }
        : null;
  const nextSend = c.nextSendAt !== null ? new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(c.nextSendAt)) : null;
  const open = c.results.find((m) => m.key === metric) ?? null;
  const maxCount = Math.max(1, ...c.results.map((m) => m.count));

  return (
    <>
      <PageHeader title={c.name} lead={PROSPECTOR_LEAD} crumbs={crumbs} />
      <FormError message={error} />
      <div className="grid gap-5">
        <section className="relative overflow-hidden rounded-2xl border border-border bg-card" aria-label="Campaign status">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_oklab,var(--color-brand-500)_12%,transparent),transparent_70%)]" />
          <div className="relative grid gap-4 p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <AgentAvatar agent="prospector" size="md" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={status.tone} size="sm">
                      {status.label}
                    </Badge>
                    <span className="text-xs text-muted-foreground">{c.askWords}</span>
                  </div>
                  <p className="mt-2 flex items-center gap-1.5 text-sm text-foreground">
                    <Mail className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{c.review.sender ?? "No sending inbox connected"}</span>
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Up to {plural(c.schedule.dailyNew, "new business", "new businesses")} a day · {plural(c.approval?.recipients ?? c.review.recipients, "business", "businesses")} approved
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {primary ? (
                  <Button render={<Link href={primary.href} />}>
                    {primary.label} <ArrowRight className="size-4" aria-hidden />
                  </Button>
                ) : null}
                {c.status === "paused" && !changed && c.canManage ? (
                  <Button loading={busy} onClick={() => void run(() => resume({ companyId, id: c.id }))}>
                    <Play className="size-4" aria-hidden /> Resume outreach
                  </Button>
                ) : null}
                {c.status === "active" && c.canManage ? (
                  <Button variant="outline" loading={busy} onClick={() => void run(() => pause({ companyId, id: c.id }))}>
                    <PauseCircleIcon className="size-4" aria-hidden /> Pause
                  </Button>
                ) : null}
                <Button variant="ghost" onClick={() => setSettings(true)}>
                  <Settings2 className="size-4" aria-hidden /> Settings
                </Button>
              </div>
            </div>
            <p className="rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-sm text-foreground">
              {c.status === "archived"
                ? `Archived ${c.archivedAt ? whenLabel(c.archivedAt, now, timezone) : ""}. Its links stay open for people already emailed.`
                : c.status === "paused"
                  ? (c.pausedReason ?? "Paused. Emails wait until it resumes.")
                  : nextSend
                    ? `Next email scheduled for ${nextSend}.`
                    : c.results.find((m) => m.key === "enrolled")?.count
                      ? "Nothing scheduled right now. Follow-ups and new first emails are scheduled as they come due."
                      : "Preparing the first emails."}
            </p>
          </div>
        </section>

        {!c.readiness.can.send && c.status !== "archived" ? (
          <Panel title="What's in the way">
            <div className="grid gap-3">
              <p className="text-sm text-foreground">{c.readiness.works}</p>
              <ReadinessList readiness={c.readiness} back={path} compact />
            </div>
          </Panel>
        ) : null}

        <Panel title="Results">
          <div className="grid gap-4">
            <ul className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5" aria-label="Campaign results">
              {c.results.map((m) => (
                <li key={m.key}>
                  <button type="button" onClick={() => setMetric(m.key)} className="grid h-full w-full gap-1 rounded-xl border border-border bg-background/60 px-3.5 py-3 text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-brand-500" aria-label={`${m.label}: ${m.count}. Open the records.`}>
                    <span className="text-xs text-muted-foreground">{m.label}</span>
                    <span className="font-heading text-2xl tabular-nums text-strong">{m.count.toLocaleString()}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="grid gap-1.5" aria-label="Funnel">
              <p className={eyebrow}>From enrolled to Sales</p>
              {c.results.map((m) => (
                <div key={m.key} className="grid grid-cols-[10rem_1fr_3rem] items-center gap-2 text-xs sm:grid-cols-[12rem_1fr_3rem]">
                  <span className="truncate text-muted-foreground">{m.label}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <span className="block h-full rounded-full bg-brand-500/70" style={{ width: `${(m.count / maxCount) * 100}%` }} />
                  </span>
                  <span className="text-right tabular-nums text-strong">{m.count}</span>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Sent means Gmail accepted the email; it doesn&apos;t prove it was delivered or read. Opens aren&apos;t counted. A walkthrough counts once it is saved on your calendar with a time; quote requests are not quotes.</p>
          </div>
        </Panel>
      </div>

      <Sheet open={open !== null} onOpenChange={(o) => (!o ? setMetric(null) : undefined)}>
        <SheetPopup side="right" className="max-w-[28rem] bg-card p-0">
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
        <SheetPopup side="right" className="max-w-[28rem] bg-card p-0">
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
