"use client";

/** What an agent is working through, record by record, each with its details (`?work=records`). */
import { lazy, Suspense, useState } from "react";
import { ChatBoundary } from "../chat/boundary";
import Link from "next/link";
import { Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { agentById, linkTo } from "@/lib/app/navigation-helpers";
import { recordHref } from "@/lib/app/record-link";
import { addLocalDays, localDayStart, whenLabel } from "@/lib/app/format";
import { api } from "../../../../convex/_generated/api";
import { useCompany } from "../company";
import { useNow } from "../use-now";
import { REPLIES_PROMPT } from "../agent-home/care";
import { COVER_PROMPT } from "../agent-home/dispatch";
import { CAMPAIGN_PROMPT } from "../agent-home/marketing";
import { EVIDENCE_PROMPT } from "../agent-home/quality";
import { QUIET_PROMPT } from "../agent-home/retention";
import { careRows, dispatchRows, qualityRows, useAsked, type Row } from "../agent-home/rows";
import { FOLLOW_UP_PROMPT } from "../agent-home/sales";

const Details = lazy(() => import("./details"));
type Props = { agent: string; ask: (prompt: string) => void };
type Work = {
  label: string;
  summary: string;
  prompt: string;
  handoff: string;
  address: string;
  decisions: Row[];
  records?: Row[];
  warning?: string;
};

function quantity(count: number, word: string, plural = word + "s") {
  return count + " " + (count === 1 ? word : plural);
}

function Records({ data, ...props }: Props & { data?: Work }) {
  const [selected, setSelected] = useState<string | null>(null);
  const { timezone } = useCompany();
  const now = useNow();
  const asked = useAsked(props.agent, Boolean(data && !data.decisions.length));
  if (!data) return <Skeleton className="h-48" />;
  const { label, summary, prompt, handoff, address, warning } = data;
  const records = data.records ?? (data.decisions.length ? data.decisions : asked);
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
}

function Sales(props: Props) {
  const { companyId } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.salesInquiries.overview, now ? { companyId, asOf: now } : "skip");
  if (!data) return <Records {...props} />;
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
  const short = data.jobs.filter((job) => job.startsAt >= tomorrow && job.status === "scheduled" && job.openPlaces > 0).length;
  return (
    <Records
      {...props}
      data={{
        label: "Review coverage",
        summary: short === 1 ? "One visit still needs coverage tomorrow." : short + " visits still need coverage tomorrow.",
        prompt: COVER_PROMPT,
        handoff: "Dispatch Board",
        address: linkTo("dispatch.dispatch-board")!,
        decisions: dispatchRows(data),
        warning: data.truncated ? "Showing the first 200 visits. Open Dispatch Board to check the rest." : undefined,
      }}
    />
  );
}

function Retention(props: Props) {
  const { companyId } = useCompany();
  const now = useNow();
  const former = useStableQuery(api.retentionAgent.reengagement, now ? { companyId, asOf: now } : "skip");
  const data = useStableQuery(api.retentionAgent.overview, now ? { companyId, asOf: now } : "skip");
  if (!data || !former) return <Records {...props} />;
  const href = (id: string) => linkTo("retention.recovery") + "?case=" + id;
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
      }}
    />
  );
}

function Care(props: Props) {
  const { companyId } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.clientCare.overview, now ? { companyId, asOf: now } : "skip");
  if (!data) return <Records {...props} />;
  const decisions = careRows(data);
  return (
    <Records
      {...props}
      data={{
        label: "Review requests",
        summary: quantity(data.counts.dueUpdates, "promised update") + " due soon or overdue · " + quantity(data.troubled.length, "step") + " to recover",
        prompt: REPLIES_PROMPT,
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
      }}
    />
  );
}

function Quality(props: Props) {
  const { companyId } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.quality.overview, now ? { companyId, asOf: now } : "skip");
  if (!data) return <Records {...props} />;
  return (
    <Records
      {...props}
      data={{
        label: "Review exceptions",
        warning: data.problems[0]?.words,
        summary: quantity(data.reviews.length, "visit review") + " awaiting a decision · " + quantity(data.counts.serious, "serious concern"),
        prompt: EVIDENCE_PROMPT,
        handoff: "All reviews",
        address: linkTo("quality.reviews")!,
        decisions: qualityRows(data),
      }}
    />
  );
}

function Marketing(props: Props) {
  const { companyId } = useCompany();
  const data = useStableQuery(api.marketing.overview, { companyId });
  if (!data) return <Records {...props} />;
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
      }}
    />
  );
}

export const domains = { sales: Sales, dispatch: Dispatch, retention: Retention, "customer-care": Care, quality: Quality, marketing: Marketing };
