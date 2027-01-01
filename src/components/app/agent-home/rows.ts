"use client";

/** What waits on a person, as an agent's Home and its records both list it: one row a record, the most pressing first. */
import type { FunctionReturnType } from "convex/server";
import { useQuery } from "convex/react";

import type { Subject } from "@/components/app/agent-workspace/details";
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { Hand } from "@/components/icons";
import { whenLabel } from "@/lib/app/format";
import { linkTo } from "@/lib/app/navigation-helpers";
import { recordHref } from "@/lib/app/record-link";

import { api } from "../../../../convex/_generated/api";
import type { Need } from "./frame";

export type Row = { title: string; detail?: string | null; href: string; at?: number | null; action?: string; urgent?: boolean; subject?: Subject };

/** What the agent asked, the same list as Approvals. Read only when no record of its own waits. */
export function useAsked(agent: string, when: boolean): Row[] {
  const { companyId } = useCompany();
  const now = useNow();
  const asked = useQuery(api.overview.decisions, when && now ? { companyId, asOf: now } : "skip");
  return (asked ?? []).filter((row) => row.agent === agent).map((row) => ({ title: row.title, at: row.deadline, href: linkTo("approvals")!, action: "Decide" }));
}

/** Rows as the Home's cards, the urgent ones first. */
export function needsOf(rows: readonly Row[], now: number, timezone: string, press: string): Need[] {
  return [...rows]
    .sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent))
    .map((row, index) => ({
      key: `${row.href}${index}`,
      name: row.title,
      ...(row.action === "Decide" ? { icon: Hand } : {}),
      title: row.title,
      late: row.urgent ? "Urgent." : null,
      detail: [row.detail, row.at ? whenLabel(row.at, now, timezone) : null].filter(Boolean).join(" · "),
      press: row.action === "Decide" ? "Decide" : press,
      href: row.href,
    }));
}

export type Board = FunctionReturnType<typeof api.dispatchViews.board>;
export function dispatchRows(data: Board): Row[] {
  const missed = (job: Board["jobs"][number]) => job.crew.some((member) => member.contactStage !== null);
  const late = (job: Board["jobs"][number]) => job.crew.some((member) => member.late && !member.checkedInAt);
  return data.jobs
    .filter((job) => job.status !== "cancelled" && (late(job) || missed(job) || job.group === "awaiting_approval" || job.group === "awaiting_completion_review" || (job.status === "scheduled" && job.openPlaces > 0)))
    .map((job) => ({
      subject: { kind: "job" as const, id: job.jobId },
      title: job.customer ?? job.serviceType,
      href: recordHref("job", job.jobId),
      at: job.startsAt,
      urgent: late(job) || missed(job),
      detail: [
        job.serviceType,
        missed(job) ? "Check-in missing" : late(job) ? "Running late" : null,
        job.acceptedCrew + " of " + job.requiredCrew + " accepted",
        job.offersOut ? "Offer pending" : null,
        job.group === "awaiting_approval" ? "Approval needed" : job.group === "awaiting_completion_review" ? "Review completion" : null,
      ]
        .filter(Boolean)
        .join(" · "),
      action: "Open visit",
    }))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.at - b.at);
}

export type CareOverview = FunctionReturnType<typeof api.clientCare.overview>;
export function careRows(data: CareOverview): Row[] {
  const requests = [...data.urgent, ...data.decisions, ...data.dueUpdates, ...data.blocked];
  return requests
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
}

export type QualityOverview = FunctionReturnType<typeof api.quality.overview>;
export function qualityRows(data: QualityOverview): Row[] {
  return [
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
}
