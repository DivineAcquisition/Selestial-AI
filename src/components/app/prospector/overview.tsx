"use client";

/**
 * Prospector's Overview: the objective, what Prospector is doing now, the outcomes it is measured on, what is
 * blocking it and what it has spent. Qualified positive replies, walkthroughs booked through Sales and handoffs are
 * its outcomes; revenue is Sales' and is never shown here as Prospector's. Before the Owner confirms, the page is
 * Prospector's onboarding.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { AgentAvatar, eyebrow } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Mail, PauseCircleIcon, Play, Search, Settings2, TriangleAlert } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { ProspectorOnboarding } from "./onboarding";
import { Figure, Note, plural, PROSPECTOR_LEAD, PROSPECTOR_PATH, StepList, type StartedOverview } from "./shared";
import { UploadList } from "./upload";

/**
 * The first-email review (decision 7): nothing is sent until the Owner approves one of Prospector's first emails;
 * after it, the rest go within the limits. Once done, nothing more is said here.
 */
function FirstReview({ review, owner }: { review: StartedOverview["sending"]["firstReview"] | undefined; owner: boolean }) {
  if (!review || review.state === "approved") return null;
  return (
    <p className="rounded-lg border border-brand-500/30 bg-brand-500/10 px-3 py-2 text-sm text-foreground">
      {review.state === "open" ? (
        <>
          {owner ? "Prospector's first email is waiting for your review. Nothing is sent until you approve it." : "Prospector's first email is waiting for the Owner's review. Nothing is sent until they approve it."}{" "}
          <Link className="font-medium text-brand-300 hover:underline" href={`/app/approvals?open=approval:${review.approvalId}`}>
            {owner ? "Review it" : "See it"}
          </Link>
        </>
      ) : (
        "Nothing is sent until the Owner reviews Prospector's first email. It is offered for review as soon as one is ready."
      )}
    </p>
  );
}

function header(o: StartedOverview): { state: string; tone: "warning" | "success" | "outline" | "info" } {
  if (!o.agent.ok) return { state: o.agent.code === "paused" ? "Paused" : "Stopped", tone: "warning" };
  if (o.run && (o.run.status === "queued" || o.run.status === "running")) return { state: "Working", tone: "success" };
  if (o.run?.status === "blocked") return { state: "Waiting", tone: "warning" };
  if (!o.outreach.ok) return { state: "Outreach paused", tone: "warning" };
  return { state: "Watching for replies", tone: "info" };
}

const STAGE_ORDER = ["new", "suitable", "researched", "ready", "contacted", "replied", "handed_off", "finished", "set_aside", "do_not_contact"] as const;

/** `before`: what goes above the Overview (the company's campaigns, for one set up before campaigns). */
export function ProspectorOverviewScreen({ before }: { before?: React.ReactNode } = {}) {
  const { companyId } = useCompany();
  const overview = useStableQuery(api.prospector.overview, { companyId });
  if (!overview) {
    return (
      <>
        <PageHeader title="Prospector" lead={PROSPECTOR_LEAD} />
        <div className="grid gap-5" aria-busy="true" aria-label="Loading Prospector">
          <Skeleton className="h-40 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </>
    );
  }
  if (!overview.started) return <ProspectorOnboarding />;
  return <Started overview={overview} before={before} />;
}

function Started({ overview: o, before }: { overview: StartedOverview; before?: React.ReactNode }) {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const findMore = useMutation(api.prospector.findMore);
  const pause = useMutation(api.companies.pauseAgent);
  const resume = useMutation(api.companies.resumeAgent);
  const pauseOutreach = useMutation(api.prospector.pauseOutreach);
  const resumeOutreach = useMutation(api.prospector.resumeOutreach);
  const { busy, error, run } = useRun();
  const [asked, setAsked] = useState(false);
  const canManage = role === "owner" || role === "manager";
  const paused = !o.agent.ok && o.agent.code === "paused";
  const h = header(o);
  const working = o.run && (o.run.status === "queued" || o.run.status === "running");
  const outreachPaused = o.outreachPausedUntil !== null && o.outreachPausedUntil > now;

  return (
    <>
      <PageHeader
        title="Prospector"
        lead={PROSPECTOR_LEAD}
        actions={
          <>
            {canManage && o.agent.ok ? (
              <Button
                size="sm"
                loading={busy}
                disabled={Boolean(working) || asked}
                onClick={() =>
                  void run(async () => {
                    await findMore({ companyId });
                    setAsked(true);
                  })
                }
              >
                <Search className="size-4" aria-hidden /> Find more
              </Button>
            ) : null}
            <Button variant="outline" size="sm" render={<Link href={`${PROSPECTOR_PATH}/strategy`} />}>
              <Settings2 className="size-4" aria-hidden /> Adjust strategy
            </Button>
            {role === "owner" ? (
              <Button variant="ghost" size="sm" onClick={() => void run(() => (paused ? resume({ companyId, agent: "prospector" }) : pause({ companyId, agent: "prospector" })))}>
                {paused ? <Play className="size-4" aria-hidden /> : <PauseCircleIcon className="size-4" aria-hidden />}
                {paused ? "Resume Prospector" : "Pause Prospector"}
              </Button>
            ) : null}
          </>
        }
      />
      <FormError message={error} />
      <div className="grid gap-5">
        {before}
        <section className="relative overflow-hidden rounded-2xl border border-border bg-card">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_oklab,var(--color-brand-500)_12%,transparent),transparent_70%)]" />
          <div className="relative flex items-start gap-3 p-4 sm:gap-4 sm:p-5">
            <AgentAvatar agent="prospector" size="md" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={h.tone} size="sm">
                  {h.state}
                </Badge>
                <Badge variant="outline" size="sm">
                  {o.mode.label}
                </Badge>
              </div>
              <p className={cn(eyebrow, "mt-3")}>Qualified commercial conversations</p>
              <p className="mt-1.5 text-sm leading-relaxed text-foreground">{o.objective}</p>
              {!o.agent.ok ? <p className="mt-1.5 text-sm text-muted-foreground">{o.agent.reason}</p> : null}
            </div>
          </div>
        </section>

        <section aria-label="Outcomes" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Figure label="Qualified positive replies" value={o.outcomes.qualifiedReplies} />
          <Figure label="Walkthroughs booked" value={o.outcomes.walkthroughs} hint="Booked by Sales, with a time." />
          <Figure label="Handed to Sales" value={o.outcomes.handedOff} />
          <Figure label="Suitable accounts" value={o.outcomes.suitable} hint={`Of ${plural(o.outcomes.discovered, "business", "businesses")} found${o.outcomes.capped ? " (latest 1,000)" : ""}.`} />
        </section>
        <p className="-mt-2 text-xs text-muted-foreground">Revenue from these accounts is tracked by Sales once they become customers. It isn&apos;t counted as Prospector&apos;s.</p>

        {o.blockers.length ? (
          <div className="grid gap-2" aria-label="What is in the way">
            {o.blockers.map((b) => (
              <Note key={b.key} tone="warning" action={b.href ? <Link className="text-sm font-medium text-brand-300 hover:underline" href={b.href}>Fix this</Link> : undefined}>
                {b.words}
              </Note>
            ))}
          </div>
        ) : null}

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <Panel title={o.run ? (o.run.kind === "first_batch" ? "First research batch" : "Latest research batch") : "Research"}>
            <div className="grid gap-3">
              {o.run ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    Started {whenLabel(o.run.queuedAt, now, timezone)}
                    {o.run.finishedAt ? `, finished ${whenLabel(o.run.finishedAt, now, timezone)}` : ""}.
                  </p>
                  <StepList steps={o.run.steps} />
                  {o.run.result ? <p className="rounded-xl border border-border bg-background/60 px-3.5 py-3 text-sm text-foreground">{o.run.result}</p> : null}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">No batch yet.</p>
              )}
              {asked ? <p className="text-sm text-muted-foreground">Another batch is queued. Its steps appear here as they happen.</p> : null}
            </div>
          </Panel>

          <div className="grid content-start gap-5">
            <Panel title="Budget this month">
              <div className="grid gap-3">
                <dl className="grid grid-cols-3 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">Used</dt>
                    <dd className="font-heading text-xl tabular-nums text-strong">{o.budget.used.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Held</dt>
                    <dd className="font-heading text-xl tabular-nums text-strong">{o.budget.reserved.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Left</dt>
                    <dd className="font-heading text-xl tabular-nums text-strong">{o.budget.remaining.toLocaleString()}</dd>
                  </div>
                </dl>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                  <div className="h-full rounded-full bg-brand-500/70" style={{ width: `${o.budget.cap ? Math.min(100, ((o.budget.used + o.budget.reserved) / o.budget.cap) * 100) : 0}%` }} />
                </div>
                <p className="text-xs text-muted-foreground">
                  Of a {plural(o.budget.cap, "credit")} monthly limit. Held credits are set aside for work in progress and released if it isn&apos;t used. Your own connected accounts and uploaded lists cost none.
                </p>
              </div>
            </Panel>

            <Panel title="Outreach">
              <div className="grid gap-3">
                <p className="flex items-start gap-2 text-sm">
                  {o.sending.mailbox.ok ? <Mail className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />}
                  <span className={cn("min-w-0", o.sending.mailbox.ok ? "text-foreground" : "text-strong")}>
                    {o.sending.mailbox.words}
                    {!o.sending.mailbox.ok && canManage ? (
                      <>
                        {" "}
                        <Link className="font-medium text-brand-300 hover:underline" href="/app/settings/integrations">
                          {o.sending.mailbox.state === "none" ? "Connect a mailbox" : "Reconnect it"}
                        </Link>
                      </>
                    ) : null}
                  </span>
                </p>
                <FirstReview review={o.sending.firstReview} owner={role === "owner"} />
                {o.sending.today ? (
                  <div className="grid gap-1.5">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="text-muted-foreground">Today&apos;s limit</span>
                      <span className="tabular-nums text-strong">
                        {o.sending.today.sent} of {o.sending.today.limit} new businesses
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                      <div className="h-full rounded-full bg-brand-400" style={{ width: `${Math.min(100, (o.sending.today.sent / Math.max(1, o.sending.today.limit)) * 100)}%` }} />
                    </div>
                    {!o.sending.today.ramped ? <p className="text-xs text-muted-foreground">Rises to {o.limits.dailyNewAfterRamp} a day after two weeks with few bounces.</p> : null}
                  </div>
                ) : null}
                {o.sending.scheduled + o.sending.awaitingApproval + o.sending.following > 0 ? (
                  <ul className="grid gap-1 text-sm">
                    {o.sending.awaitingApproval ? (
                      <li className="flex items-baseline justify-between gap-3">
                        <Link className="font-medium text-brand-300 hover:underline" href="/app/approvals">
                          Waiting for your approval
                        </Link>
                        <span className="tabular-nums text-strong">{o.sending.awaitingApproval}</span>
                      </li>
                    ) : null}
                    {o.sending.scheduled ? (
                      <li className="flex items-baseline justify-between gap-3">
                        <span className="text-muted-foreground">First emails scheduled</span>
                        <span className="tabular-nums text-strong">{o.sending.scheduled}</span>
                      </li>
                    ) : null}
                    {o.sending.following ? (
                      <li className="flex items-baseline justify-between gap-3">
                        <span className="text-muted-foreground">Waiting for a reply, follow-up due</span>
                        <span className="tabular-nums text-strong">{o.sending.following}</span>
                      </li>
                    ) : null}
                  </ul>
                ) : null}
                <p className="text-sm text-muted-foreground">
                  {outreachPaused
                    ? `New first emails are paused until ${whenLabel(o.outreachPausedUntil!, now, timezone)}. Research, replies and handoffs continue.`
                    : `Weekdays, ${o.limits.sendStartHour}:00 to ${o.limits.sendEndHour}:00 in each recipient's time zone, with ${plural(o.limits.followUps, "follow-up")} if nobody replies. Every email is checked again just before it goes.`}
                </p>
                {canManage ? (
                  <div className="flex flex-wrap gap-2">
                    {outreachPaused ? (
                      <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => resumeOutreach({ companyId }))}>
                        <Play className="size-4" aria-hidden /> Resume outreach
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => pauseOutreach({ companyId, days: 7 }))}>
                        <PauseCircleIcon className="size-4" aria-hidden /> Pause outreach for a week
                      </Button>
                    )}
                  </div>
                ) : null}
              </div>
            </Panel>
          </div>
        </div>

        <Panel title="Accounts by stage">
          <ul className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2 lg:grid-cols-5">
            {STAGE_ORDER.map((stage) => {
              const row = o.stages[stage];
              if (!row) return null;
              return (
                <li key={stage} className={cn("flex items-baseline justify-between gap-3", row.count === 0 && "text-muted-foreground")}>
                  <span>{row.label}</span>
                  <span className="tabular-nums text-strong">{row.count.toLocaleString()}</span>
                </li>
              );
            })}
          </ul>
        </Panel>

        <Panel title="Add businesses from a list">
          <UploadList canManage={canManage} />
        </Panel>
      </div>
    </>
  );
}
