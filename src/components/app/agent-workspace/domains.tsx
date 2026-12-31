"use client";

import { lazy, Suspense, useState } from "react";
import { ChatBoundary } from "../chat/boundary";
import type { Subject } from "./details";
import Link from "next/link";
import { CalendarIcon, FileText, ListChecks, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { agentById, linkTo } from "@/lib/app/navigation-helpers";
import { recordHref } from "@/lib/app/record-link";
import { addLocalDays, localDayStart, whenLabel } from "@/lib/app/format";
import { api } from "../../../../convex/_generated/api";
import { useCompany } from "../company";
import { useNow } from "../use-now";
import { useRecordLink } from "../agentic/record-split";
import { MarketingHome } from "../marketing/home";
import { CaseDrawer } from "../screens/retention/drawer";
import { RetentionHome } from "../screens/retention/home";
import { SalesHome } from "../screens/sales-agent/home";
import { Briefing, type BriefProps, type Entry } from "./briefing";

const Details = lazy(() => import("./details"));
type Row = Entry & { subject?: Subject };
type Props = BriefProps & { preview: boolean; /** The agent's status and its buttons, for a home with its own headline. */ controls?: React.ReactNode };
type Work = {
  label: string;
  summary: string;
  prompt: string;
  next: string;
  handoff: string;
  address: string;
  decisions: Row[];
  records?: Row[];
  recent: Entry[];
  warning?: string;
};

function quantity(count: number, word: string, plural = word + "s") {
  return count + " " + (count === 1 ? word : plural);
}

function Records({ data, ...props }: Props & { data?: Work }) {
  const [selected, setSelected] = useState<string | null>(null);
  const { timezone } = useCompany();
  const now = useNow();
  // What the agent asked the Owner, the same list as Approvals. With no record of its own waiting, these are what does.
  const { companyId } = useCompany();
  const asked = useStableQuery(api.overview.decisions, !props.preview && data && !data.decisions.length && now ? { companyId, asOf: now } : "skip");
  if (!data) return props.preview ? <Skeleton className="h-48" /> : <Briefing {...props} />;
  const { label, summary, prompt, next, handoff, address, recent, warning } = data;
  const approvals: Row[] = (asked ?? []).filter((row) => row.agent === props.agent).map((row) => ({ title: row.title, at: row.deadline, href: linkTo("approvals")!, action: "Decide" }));
  const decisions = data.decisions.length ? data.decisions : approvals;
  const records = data.records ?? decisions;
  if (props.preview)
    return (
      <section className="grid gap-3">
        <h3 className="text-lg font-semibold text-strong">{label}</h3>
        <p className="text-sm text-muted-foreground">{summary}</p>
        {warning && <p className="text-sm text-warning-foreground">{warning}</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" render={<Link href={address} />}>
            {handoff}
          </Button>
          <Button size="sm" variant="outline" onClick={() => props.ask(prompt)}>
            <Sparkles aria-hidden />
            Ask {agentById(props.agent)?.label}
          </Button>
        </div>
        {!records.length && <p className="text-sm">No matching records to review.</p>}
        {records.map((record, index) => {
          const key = record.href + "-" + record.action + "-" + index;
          const expanded = selected === key;
          return (
            <article key={key} className="grid gap-2 rounded-xl border border-border bg-card p-4 text-sm">
              {record.urgent && <span className="font-medium text-warning-foreground">Urgent</span>}
              <strong className="font-semibold text-strong">{record.title}</strong>
              {record.detail && <span>{record.detail}</span>}
              {record.at && <span className="text-xs text-muted-foreground">{whenLabel(record.at, now, timezone)}</span>}
              <div className="flex flex-wrap items-center gap-3">
                {record.subject && (
                  <Button size="xs" variant="outline" aria-expanded={expanded} onClick={() => setSelected(expanded ? null : key)}>
                    {expanded ? "Hide details" : "View details"}
                  </Button>
                )}
                <Link href={record.href} className="text-xs font-medium text-brand-300 hover:underline">
                  {record.action ?? "Open record"} →
                </Link>
              </div>
              {expanded && record.subject && (
                <div className="grid gap-2 border-t border-border pt-3" aria-live="polite">
                  <ChatBoundary compact>
                    <Suspense fallback={<Skeleton className="h-20" />}>
                      <Details subject={record.subject} />
                    </Suspense>
                  </ChatBoundary>
                </div>
              )}
            </article>
          );
        })}
      </section>
    );
  const count = decisions.length;
  const noun = approvals.length ? "decision" : { sales: "opportunity", dispatch: "visit", retention: "case", "customer-care": "request", quality: "review", marketing: "campaign" }[props.agent] ?? "item";
  const title = count ? (count === 1 ? "One " + noun + " needs" : quantity(count, noun, noun === "opportunity" ? "opportunities" : undefined) + " need") + " your attention." : label;
  return (
    <Briefing
      {...props}
      data={{
        title,
        summary,
        decisions,
        recent,
        warning,
        shortcuts: [
          { label, icon: ListChecks, href: linkTo(props.agent) + "?work=records" },
          { label: next, icon: Sparkles, prompt },
          { label: handoff, icon: props.agent === "dispatch" ? CalendarIcon : FileText, href: address },
        ],
      }}
    />
  );
}

const FOLLOW_UP_PROMPT = "Review open estimates from last week. Show eligible recipients and exclusions, and draft a follow-up for my review without sending.";

function Sales(props: Props) {
  const { companyId } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.salesInquiries.overview, now ? { companyId, asOf: now } : "skip");
  const readiness = useStableQuery(api.salesInquiries.readiness, props.preview ? "skip" : { companyId });
  const open = useRecordLink("opportunity");
  if (!data) return <Records {...props} />;
  if (!props.preview)
    return (
      <SalesHome overview={data} readiness={readiness} now={now} onOpen={open} actions={props.controls}>
        <section aria-label="Ask Sales" className="grid gap-2.5">
          {props.composer}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => props.ask(FOLLOW_UP_PROMPT)}>
              <Sparkles aria-hidden />
              Draft follow-ups
            </Button>
            <Button size="sm" variant="outline" render={<Link href={linkTo("sales") + "?work=records"} />}>
              <ListChecks aria-hidden />
              Review opportunities
            </Button>
          </div>
        </section>
      </SalesHome>
    );
  const decisions = data.attention.map((row) => ({
    subject: { kind: "opportunity" as const, id: row.opportunityId },
    title: row.customer,
    detail: row.nextAction?.what ?? row.attentionWords,
    at: row.nextAction?.dueAt,
    href: recordHref("opportunity", row.opportunityId),
    action: "Open lead",
  }));
  return (
    <Records
      {...props}
      data={{
        label: "Review opportunities",
        summary: quantity(data.counts.followUpsDue, "follow-up") + " due in the next day · " + quantity(data.counts.quotesWithCustomer, "quote") + " with customers",
        prompt: FOLLOW_UP_PROMPT,
        next: "Draft follow-ups",
        handoff: "Open pipeline",
        address: linkTo("sales.pipeline")!,
        decisions,
        records: [
          ...decisions,
          ...(data.openQuotes ?? [])
            .filter((row) => !data.attention.some((lead) => lead.opportunityId === row.opportunityId))
            .map((row) => ({
              subject: { kind: "opportunity" as const, id: row.opportunityId },
              title: row.customer,
              detail: row.stageWords,
              at: row.followUpAt,
              href: recordHref("opportunity", row.opportunityId),
              action: "Open lead",
            })),
        ],
        recent: data.recentBookings.map((row) => ({
          title: row.customer,
          detail: row.recurring ? "Recurring service booked" : "One-time service booked",
          at: row.wonAt,
          href: recordHref("opportunity", row.opportunityId),
        })),
      }}
    />
  );
}

function Dispatch(props: Props) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const today = localDayStart(now, timezone);
  const tomorrow = addLocalDays(today, 1, timezone);
  const range = now ? { companyId, from: today, to: addLocalDays(today, 2, timezone) } : "skip";
  const data = useStableQuery(api.dispatchViews.board, range);
  if (!data) return <Records {...props} />;
  const missed = new Set(data.jobs.filter((job) => job.crew.some((member) => member.contactStage !== null)).map((job) => job.jobId));
  const late = new Set(data.jobs.filter((job) => job.crew.some((member) => member.late && !member.checkedInAt)).map((job) => job.jobId));
  const needs = data.jobs.filter(
    (job) =>
      job.status !== "cancelled" &&
      (late.has(job.jobId) || missed.has(job.jobId) || job.group === "awaiting_approval" || job.group === "awaiting_completion_review" || (job.status === "scheduled" && job.openPlaces > 0)),
  );
  const decisions = needs
    .map((job) => ({
      subject: { kind: "job" as const, id: job.jobId },
      title: job.customer ?? job.serviceType,
      href: recordHref("job", job.jobId),
      at: job.startsAt,
      urgent: late.has(job.jobId) || missed.has(job.jobId),
      detail: [
        job.serviceType,
        missed.has(job.jobId) ? "Check-in missing" : late.has(job.jobId) ? "Running late" : null,
        job.acceptedCrew + " of " + job.requiredCrew + " accepted",
        job.offersOut ? "Offer pending" : null,
        job.group === "awaiting_approval" ? "Approval needed" : job.group === "awaiting_completion_review" ? "Review completion" : null,
      ]
        .filter(Boolean)
        .join(" · "),
      action: "Open visit",
    }))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.at - b.at);
  const short = needs.filter((job) => job.startsAt >= tomorrow && job.status === "scheduled" && job.openPlaces > 0).length;
  return (
    <Records
      {...props}
      data={{
        label: "Review coverage",
        summary: short === 1 ? "One visit still needs coverage tomorrow." : short + " visits still need coverage tomorrow.",
        prompt: "Show tomorrow’s visits without coverage. Compare eligible cleaners, conflicts and outstanding offers. Do not send offers.",
        next: "Find coverage",
        handoff: "Dispatch Board",
        address: linkTo("dispatch.dispatch-board")!,
        decisions,
        warning: data.truncated ? "Showing the first 200 visits. Open Dispatch Board to check the rest." : undefined,
        recent: data.jobs
          .flatMap((job) =>
            job.crew.flatMap((member) =>
              member.checkedInAt ? [{ title: job.customer ?? job.serviceType, detail: member.name + " checked in", at: member.checkedInAt, href: recordHref("job", job.jobId) }] : [],
            ),
          )
          .sort((a, b) => b.at - a.at),
      }}
    />
  );
}

const QUIET_PROMPT = "Find regular customers who stopped booking. Show last visits, reasons and exclusions. Draft check-ins for review without sending or applying discounts.";

function Retention(props: Props) {
  const { companyId } = useCompany();
  const now = useNow();
  const former = useStableQuery(api.retentionAgent.reengagement, props.preview && now ? { companyId, asOf: now } : "skip");
  const data = useStableQuery(api.retentionAgent.overview, now ? { companyId, asOf: now } : "skip");
  const [opened, setOpened] = useState<string | null>(null);
  if (!data || (props.preview && !former)) return <Records {...props} />;
  const href = (id: string) => linkTo("retention.recovery") + "?case=" + id;
  if (!props.preview)
    return (
      <>
        <RetentionHome overview={data} now={now} actions={props.controls} onOpen={setOpened}>
          <section aria-label="Ask Retention" className="grid gap-2">
            {props.composer}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => props.ask(QUIET_PROMPT)}>
                <Sparkles aria-hidden />
                Find quiet clients
              </Button>
              <Button size="sm" variant="outline" render={<Link href={linkTo("retention") + "?work=records"} />}>
                <ListChecks aria-hidden />
                Review recovery
              </Button>
            </div>
          </section>
        </RetentionHome>
        <CaseDrawer id={opened} onClose={() => setOpened(null)} />
      </>
    );
  const overdue = new Set(data.overdue.map((row) => row.caseId));
  const decisions = [
    ...data.overdue.map((row) => ({
      title: row.title,
      detail: "Overdue · " + row.statusWords,
      at: row.dueAt,
      urgent: true,
      subject: { kind: "recovery" as const, id: row.caseId },
      href: href(row.caseId),
    })),
    ...data.needsOwner
      .filter((row) => !overdue.has(row.caseId))
      .map((row) => ({
        title: row.customer,
        detail: row.needs ?? row.doing,
        urgent: row.serious,
        at: row.dueAt,
        subject: { kind: "recovery" as const, id: row.caseId },
        href: href(row.caseId),
      })),
  ];
  return (
    <Records
      {...props}
      data={{
        label: "Review recovery",
        summary: quantity(data.counts.working, "case") + " in progress · " + quantity(data.counts.renewals, "renewal decision") + " coming up",
        prompt: QUIET_PROMPT,
        next: "Find quiet clients",
        handoff: "Re-engagement",
        address: linkTo("retention.re-engagement")!,
        decisions,
        records: [
          ...decisions,
          ...data.working.map((row) => ({
            title: row.customer,
            detail: row.doing,
            at: row.dueAt,
            subject: { kind: "recovery" as const, id: row.caseId },
            href: href(row.caseId),
          })),
          ...(former?.candidates ?? []).map((row) => ({
            title: row.name,
            at: row.lastServiceAt,
            detail: [row.lastService, row.basis, row.statedReason?.words, row.eligible ? "May be asked" : "Not now", row.why, row.contact.words].filter(Boolean).join(" · "),
            action: row.caseId ? "Open case" : "Open client",
            href: row.caseId ? href(row.caseId) : recordHref("client", row.customerId),
          })),
        ],
        recent: data.outcomes.filter((row) => row.outcome).map((row) => ({ title: row.title, detail: row.outcome?.words, at: row.outcome?.at, href: href(row.caseId) })),
      }}
    />
  );
}

function Care(props: Props) {
  const { companyId } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.clientCare.overview, now ? { companyId, asOf: now } : "skip");
  if (!data) return <Records {...props} />;
  const requests = [...data.urgent, ...data.decisions, ...data.dueUpdates, ...data.blocked];
  const decisions = requests
    .filter((row, i) => requests.findIndex((other) => other.id === row.id) === i)
    .map((row) => ({
      subject: { kind: "request" as const, id: row.id },
      title: row.customer.name,
      detail: [row.summary, row.blocker ?? row.waiting ?? row.nextAction].filter(Boolean).join(" · "),
      at: row.promisedBy ?? row.lastClientAt,
      urgent: row.urgency === "urgent",
      href: recordHref("careRequest", row.id),
      action: "Open request",
    }));
  return (
    <Records
      {...props}
      data={{
        label: "Review requests",
        summary: quantity(data.counts.dueUpdates, "promised update") + " due soon or overdue · " + quantity(data.troubled.length, "step") + " to recover",
        prompt: "Which clients still need a response today? Include promised follow-ups and draft replies for review without sending.",
        next: "Draft responses",
        handoff: "Follow-ups",
        address: linkTo("customer-care.follow-ups")!,
        decisions,
        warning: data.agent.available ? undefined : (data.agent.reason ?? "Care is recording requests only."),
        records: [
          ...data.troubled.map((row) => ({
            subject: { kind: "request" as const, id: row.requestId },
            title: row.summary,
            detail: row.result ?? row.words,
            href: recordHref("careRequest", row.requestId),
            action: "Review failed step",
          })),
          ...decisions,
        ],
        recent: data.activity.map((row) => ({ title: row.customer, detail: row.text, at: row.at, href: recordHref("careRequest", row.requestId) })),
      }}
    />
  );
}

function Quality(props: Props) {
  const { companyId } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.quality.overview, now ? { companyId, asOf: now } : "skip");
  if (!data) return <Records {...props} />;
  const decisions = [
    ...data.needsAttention.map((row) => ({
      subject: { kind: "qualityCase" as const, id: row.id },
      title: row.title,
      detail: row.needs ?? row.doing,
      urgent: row.serious,
      at: row.dueAt,
      href: recordHref("qualityCase", row.id),
    })),
    ...data.reviews.map((row) => ({
      subject: { kind: "review" as const, id: row.id },
      title: row.job ? [row.job.customer?.name, row.job.service, row.job.day].filter(Boolean).join(" · ") : "Visit review",
      detail: row.words ?? row.summary,
      href: linkTo("quality.reviews") + "?review=" + row.id,
    })),
  ];
  return (
    <Records
      {...props}
      data={{
        label: "Review exceptions",
        warning: data.problems[0]?.words,
        summary: quantity(data.reviews.length, "visit review") + " awaiting a decision · " + quantity(data.counts.serious, "serious concern"),
        prompt: "Show visits missing required photos. Compare the evidence with the checklist, flag existing cases and suggest corrective steps.",
        next: "Check evidence",
        handoff: "All reviews",
        address: linkTo("quality.reviews")!,
        decisions,
        recent: data.outcomes.filter((row) => row.closed).map((row) => ({ title: row.title, detail: row.stageWords, at: row.closed?.at, href: recordHref("qualityCase", row.id) })),
      }}
    />
  );
}

const CAMPAIGN_PROMPT = "Prepare a move-out cleaning campaign brief and copy variants for review. Flag unverified claims. Leave launch and spend to me.";

function Marketing(props: Props) {
  const { companyId } = useCompany();
  const data = useStableQuery(api.marketing.overview, { companyId });
  if (!data) return <Records {...props} />;
  if (!props.preview)
    return (
      <MarketingHome overview={data} canWork={data.canEdit && data.access.workspace.ok} actions={props.controls}>
        <section aria-label="Ask Marketing" className="grid gap-2.5">
          {props.composer}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => props.ask(CAMPAIGN_PROMPT)}>
              <Sparkles aria-hidden />
              Draft a campaign
            </Button>
            <Button size="sm" variant="outline" render={<Link href={linkTo("marketing") + "?work=records"} />}>
              <ListChecks aria-hidden />
              Review campaigns
            </Button>
          </div>
        </section>
      </MarketingHome>
    );
  const campaign = (id: string) => linkTo("marketing.campaigns") + "/" + id;
  const cards = data.campaigns.map((row) => ({
    subject: { kind: "campaign" as const, id: row.id },
    title: row.name,
    detail: [row.goalWords, row.channelWords, row.stateWords, row.version ? "Version " + row.version.number : null].filter(Boolean).join(" · "),
    at: row.updatedAt,
    href: campaign(row.id),
    action: "Open campaign",
  }));
  const waiting = cards.filter((_, i) => data.campaigns[i].state === "in_review");
  return (
    <Records
      {...props}
      data={{
        label: "Review campaigns",
        summary: quantity(data.counts.draft, "draft") + " · " + quantity(data.counts.approved, "campaign") + " approved for manual launch",
        prompt: CAMPAIGN_PROMPT,
        next: "Draft a campaign",
        handoff: "Creative Studio",
        address: linkTo("marketing.content-creative")!,
        decisions: [...waiting, ...data.reviews.map((row) => ({ title: row.campaign, detail: row.recommendation, href: campaign(row.campaignId) }))],
        records: [
          ...cards,
          ...data.reviews
            .filter((review) => !cards.some((card) => card.href === campaign(review.campaignId)))
            .map((review) => ({
              title: review.campaign,
              detail: review.recommendation,
              subject: { kind: "campaign" as const, id: review.campaignId },
              href: campaign(review.campaignId),
              action: "Open campaign",
            })),
        ],
        recent: cards.filter((_, i) => ["approved", "launched", "ended"].includes(data.campaigns[i].state)),
      }}
    />
  );
}

export const domains = { sales: Sales, dispatch: Dispatch, retention: Retention, "customer-care": Care, quality: Quality, marketing: Marketing };
