"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { Skeleton } from "@/components/ui/skeleton";
import { money, whenLabel } from "@/lib/app/format";
import { recordHref } from "@/lib/app/record-link";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useCompany } from "../company";
import { useNow } from "../use-now";

// Only mount a reader for the expanded row. IDs come from the current agent's authorized list.
export type Subject =
  | { kind: "opportunity"; id: Id<"salesOpportunities"> }
  | { kind: "job"; id: Id<"jobs"> }
  | { kind: "recovery"; id: Id<"retentionCases"> }
  | { kind: "request"; id: Id<"careRequests"> }
  | { kind: "review"; id: Id<"qualityReviews"> }
  | { kind: "qualityCase"; id: Id<"qualityCases"> }
  | { kind: "campaign"; id: Id<"marketingCampaigns"> };

const loading = <Skeleton className="h-20 rounded-lg" />;

function Opportunity({ id }: { id: Id<"salesOpportunities"> }) {
  const { companyId } = useCompany();
  const data = useQuery(api.salesInquiries.opportunity, { companyId, opportunityId: id });
  if (!data) return loading;
  return (
    <>
      <p>{data.quote ? data.quote.service + " · " + money(data.quote.totalCents) + " quoted" : "No quote on file"}</p>
      <p>
        {data.takeover
          ? "A person has taken over this conversation."
          : data.reach?.ok
            ? "Contact channel · " + data.reach.channel
            : (data.reach?.words ?? "Contact eligibility is unknown.")}
      </p>
      {data.followUps.slice(0, 3).map((row) => (
        <div key={row.followUpId} className="rounded-lg bg-muted p-3">
          <p className="font-medium">
            {row.purposeWords} · {row.status}
          </p>
          <p>{row.preview}</p>
          {row.stopReason && <p>{row.stopReason}</p>}
        </div>
      ))}
      <p className="text-xs text-muted-foreground">Review recipients, exclusions and approvals in the pipeline before sending.</p>
    </>
  );
}

function Coverage({ id }: { id: Id<"jobs"> }) {
  const { companyId } = useCompany();
  const data = useQuery(api.dispatch.candidates, { companyId, jobId: id });
  if (!data) return loading;
  return (
    <>
      <p className="font-medium">Eligible cleaners · {data.candidates.length}</p>
      {data.candidates.slice(0, 5).map((row) => (
        <p key={row.cleanerId}>
          {row.name} · {row.otherVisitsThatDay} other visits that day
        </p>
      ))}
      {data.excluded.length > 0 && (
        <details>
          <summary className="cursor-pointer">Excluded · {data.excluded.length}</summary>
          {data.excluded.map((row) => (
            <p key={row.cleanerId}>
              {row.name} · {row.reason}
            </p>
          ))}
        </details>
      )}
      <p className="text-xs text-muted-foreground">
        {data.pendingApprovalId
          ? "An offer needs approval."
          : data.withPerson
            ? "A person is handling coverage."
            : "Only accepted offers count toward coverage."}
      </p>
    </>
  );
}

function Recovery({ id }: { id: Id<"retentionCases"> }) {
  const { companyId } = useCompany();
  const now = useNow();
  const data = useQuery(api.retentionAgent.caseDetail, now ? { companyId, caseId: id, asOf: now } : "skip");
  if (!data) return loading;
  return (
    <>
      {data.service && (
        <p>
          {data.service.service} · {data.service.when}
        </p>
      )}
      <p>{data.diagnosis?.words ?? "No diagnosis recorded."}</p>
      {data.heldBy && <p>Held by {data.heldBy.name}</p>}
      {data.conversation && <p>{data.conversation}</p>}
      {data.evidenceGaps.map((gap, i) => (
        <p key={i}>{gap}</p>
      ))}
    </>
  );
}

function Request({ id }: { id: Id<"careRequests"> }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const data = useQuery(api.clientCare.detail, { companyId, requestId: id });
  if (!data) return loading;
  return (
    <>
      {data.conversation.held && <p>{data.conversation.held}</p>}
      {data.thread.slice(-3).map((row) => (
        <div key={row.id} className="rounded-lg bg-muted p-3">
          <p className="text-xs font-medium">
            {row.by} · {whenLabel(row.at, now, timezone)} {row.statusWords}
          </p>
          {row.withheld ? "Message withheld" : row.body}
        </div>
      ))}
      {data.steps
        .filter((row) => row.message || row.retry)
        .slice(-3)
        .map((row) => (
          <div key={row.id}>
            <p className="font-medium">
              {row.statusWords} · {row.summary}
            </p>
            {row.message && <p>{row.message}</p>}
            {row.retry && <p>Open the request to retry delivery.</p>}
          </div>
        ))}
      {!data.thread.length && !data.steps.length && <p>No conversation or steps recorded yet.</p>}
    </>
  );
}

function Review({ id }: { id: Id<"qualityReviews"> }) {
  const { companyId } = useCompany();
  const data = useQuery(api.quality.review, { companyId, reviewId: id });
  if (!data) return loading;
  return (
    <>
      <p>{data.summary}</p>
      <p>
        {data.results.length} checklist items · {data.photos.length} photos
      </p>
      {data.evidence.flatMap((section) =>
        section.gaps.map((gap, i) => (
          <p key={section.title + i}>
            {section.title} · {gap.what}
          </p>
        )),
      )}
      {data.case && (
        <Link className="underline" href={recordHref("qualityCase", data.case.id)}>
          {data.case.title} · {data.case.stage}
        </Link>
      )}
    </>
  );
}

function QualityCase({ id }: { id: Id<"qualityCases"> }) {
  const { companyId } = useCompany();
  const data = useQuery(api.quality.caseDetail, { companyId, caseId: id });
  if (!data) return loading;
  return (
    <>
      <p>
        {data.findings.length} findings · {data.corrections.length} corrections
      </p>
      {data.findings.slice(0, 3).map((row) => (
        <p key={row.id}>
          {row.categoryWords} · {row.statement}
        </p>
      ))}
      {data.corrections.map((row) => (
        <p key={row.id}>
          {row.stateWords} · {row.why}
        </p>
      ))}
    </>
  );
}

function Campaign({ id }: { id: Id<"marketingCampaigns"> }) {
  const { companyId } = useCompany();
  const data = useQuery(api.marketing.campaign, { companyId, campaignId: id });
  if (!data) return loading;
  const stages = data.current?.stages;
  return (
    <>
      {stages && <p>{[stages.goal.why, stages.audience.who, stages.offer.headline].filter(Boolean).join(" · ")}</p>}
      {stages?.creative.headlines.map((text, i) => (
        <p key={i} className="font-medium">
          {text}
        </p>
      ))}
      {stages?.creative.primaryTexts.map((text, i) => (
        <p key={i} className="rounded-lg bg-muted p-3">
          {text}
        </p>
      ))}
      {data.assets.map((asset) => (
        <p key={asset.id}>
          {asset.label} · {asset.kind}
        </p>
      ))}
      {data.problems
        .filter((p) => p.level === "block")
        .slice(0, 2)
        .map((p, i) => (
          <p key={i}>{p.words}</p>
        ))}
      <p className="text-xs text-muted-foreground">Edit copy in the campaign. The owner controls launch and spend.</p>
    </>
  );
}

export default function Details({ subject }: { subject: Subject }) {
  switch (subject.kind) {
    case "opportunity":
      return <Opportunity id={subject.id} />;
    case "job":
      return <Coverage id={subject.id} />;
    case "recovery":
      return <Recovery id={subject.id} />;
    case "request":
      return <Request id={subject.id} />;
    case "review":
      return <Review id={subject.id} />;
    case "qualityCase":
      return <QualityCase id={subject.id} />;
    case "campaign":
      return <Campaign id={subject.id} />;
  }
}
