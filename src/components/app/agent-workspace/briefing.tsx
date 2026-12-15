"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ArrowRight, CalendarIcon, CheckCircle2, FileText, Users } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ago, whenLabel } from "@/lib/app/format";
import { linkTo } from "@/lib/app/navigation-helpers";
import { api } from "../../../../convex/_generated/api";
import { useCompany } from "../company";
import { useNow } from "../use-now";
import { AgentOrb, type Activity } from "../agent-chat/orb";
import { cn } from "@/lib/utils";

export type Entry = { title: string; detail?: string | null; href: string; at?: number | null; action?: string; urgent?: boolean };
export type Brief = {
  title: string;
  summary: string;
  decisions: Entry[];
  recent: Entry[];
  shortcuts: { label: string; icon: typeof Users; href?: string; prompt?: string; create?: boolean }[];
  warning?: string;
  fix?: string;
};
export type BriefProps = {
  agent: string;
  activity: Activity;
  composer: ReactNode;
  ask: (prompt: string) => void;
  create: () => void;
  operations: string;
};

function Rows({ entries, recent, operations }: { entries: Entry[]; recent?: boolean; operations: string }) {
  const now = useNow();
  const { timezone } = useCompany();
  const [expanded, setExpanded] = useState(false);
  const limit = recent ? 3 : 2;
  if (!entries.length) return null;
  const ordered = recent
    ? entries.filter((row, i) => entries.findIndex((other) => other.href === row.href && other.detail === row.detail) === i)
    : [...entries].sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent));
  const rows = expanded ? ordered : ordered.slice(0, limit);
  const moreUrgent = ordered.slice(limit).filter((row) => row.urgent).length;
  return (
    <section className="mt-6">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold tracking-tight text-strong">{recent ? "Recent activity" : "Needs your decision"}</h2>
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          {!recent && <span>{entries.length}</span>}
          {recent ? (
            <Link className="text-brand-300 hover:underline" href={operations}>
              View all
            </Link>
          ) : (
            entries.length > limit && (
              <button className="text-brand-300 hover:underline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                {expanded ? "Show less" : moreUrgent ? "View all · " + moreUrgent + " more urgent" : "View all"}
              </button>
            )
          )}
        </div>
      </div>
      <ul className="divide-y divide-border">
        {rows.map(({ title, detail, href, at, action, urgent }, i) => (
          <li key={href + i}>
            <Link href={href} className="group flex items-center gap-3 rounded-lg py-3 text-sm focus-visible:outline-brand-500">
              {recent ? (
                <CheckCircle2 aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <span
                  aria-hidden
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-full text-xs font-medium",
                    // One tone for people, amber only when the decision is urgent: colour carries meaning, not order.
                    urgent ? "bg-warning/10 text-warning-foreground" : "bg-brand-500/10 text-brand-300",
                  )}
                >
                  {title
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((w) => w[0])
                    .join("")
                    .toUpperCase()}
                </span>
              )}
              <span className="min-w-0 flex-1 wrap-anywhere">
                <span className="block font-medium text-strong group-hover:text-brand-300">
                  {urgent && <span className="text-warning-foreground">Urgent · </span>}
                  {title}
                </span>
                {detail && <span className="mt-0.5 text-xs leading-5 text-muted-foreground">{detail}</span>}
                {at && !recent ? <span className="text-xs text-muted-foreground"> · {whenLabel(at, now, timezone)}</span> : null}
              </span>
              {recent ? (
                at && <span className="max-w-28 text-right text-xs text-muted-foreground">{ago(at, now, timezone)}</span>
              ) : (
                <span className="flex shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium group-hover:border-brand-500/50">
                  {action ?? "Review"} <ArrowRight aria-hidden className="size-3.5" />
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Briefing({ data, agent, activity, composer, ask, create, operations }: BriefProps & { data?: Brief }) {
  return (
    <div className="mx-auto w-full max-w-3xl pt-5 sm:pt-[clamp(1rem,3.5vh,3rem)]">
      <div className="mb-4 text-center sm:mb-6">
        <AgentOrb agent={agent} size="xl" className="size-14 ring-4 ring-brand-500/10" activity={activity} />
        {data ? (
          <>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight text-strong sm:text-[2rem] sm:leading-tight">{data.title}</h1>
            <p className="mt-1.5 text-sm text-muted-foreground sm:text-base">{data.summary}</p>
          </>
        ) : (
          <Skeleton className="mx-auto mt-5 h-12 w-2/3" />
        )}
      </div>
      {composer}
      {data && (
        <>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {data.shortcuts.slice(0, 3).map(({ label, icon: Icon, href, prompt, create: starts }) => (
              <Button
                key={label}
                size="sm"
                variant="outline"
                className="h-10 bg-card px-3"
                render={href ? <Link href={href} /> : undefined}
                onClick={starts ? create : prompt ? () => ask(prompt) : undefined}
              >
                <Icon aria-hidden className="text-brand-300" />
                {label}
              </Button>
            ))}
          </div>
          {data.warning && (
            <p className="mt-4 rounded-xl bg-warning/10 px-4 py-3 text-sm text-warning-foreground">
              {data.warning}{" "}
              <Link className="font-medium underline" href={data.fix ?? operations}>
                Review setup
              </Link>
            </p>
          )}
          <Rows entries={data.decisions} operations={operations} />
          <Rows entries={data.recent} operations={operations} recent />
        </>
      )}
    </div>
  );
}

export function RecruiterBrief(props: BriefProps) {
  const { companyId, role } = useCompany();
  const now = useNow();
  const overview = useQuery(api.recruiter.overview, { companyId });
  const findings = useQuery(api.recruiterFindings.list, now ? { companyId, outcomesSince: now - 7 * 86400000 } : "skip");
  const waiting = useQuery(api.applications.waitingForReview, { companyId });
  const requests = useQuery(api.recruiter.staffingRequests, { companyId });
  if (!overview || !findings || !waiting) return <Briefing {...props} />;
  const applicants = linkTo("recruiter.applicants")!;
  const open = (id: string) => applicants + "?open=" + id;
  const broken = overview.inbox.some((box) => box.status === "expired" || box.status === "error");
  const queued = new Set(waiting.map((row) => row.applicationId));
  const other = findings.open.filter((f) => f.status === "needs_attention" && !queued.has(f.applicationId));
  const ready = findings.open.filter((f) => f.status === "ready");
  const decisions: Entry[] = [
    ...(requests ?? [])
      .filter((row) => row.kind === "urgent_hire")
      .map((row) => ({ title: row.title, detail: row.what, at: row.dueAt, urgent: true, href: props.operations + "#recruiter-working" })),
    ...waiting.map((f) => ({
      title: f.name || "Submitted application",
      detail: [f.role, "Review application"].filter(Boolean).join(" · "),
      at: f.at,
      href: open(f.applicationId),
    })),
    ...[...other, ...ready].map((f) => ({
      title: f.name || f.headline,
      detail: [f.role, f.next].filter(Boolean).join(" · "),
      at: f.discoveredAt,
      href: f.status === "ready" ? props.operations + "#findings-ready" : open(f.applicationId),
      action: f.status === "ready" ? "Review message" : "Review",
    })),
  ];
  const count = queued.size;
  const title = count
    ? (count === 1 ? "One applicant is" : (count === 2 ? "Two" : count) + " applicants are") + " ready for review."
    : decisions.length
      ? "Your hiring decisions are ready."
      : "Who are you hiring next?";
  const scheduled = findings.open.filter((f) => f.status === "scheduled").length;
  const summary = scheduled
    ? scheduled + " follow-up" + (scheduled === 1 ? " is" : "s are") + " scheduled."
    : count
      ? "Review the applications and choose who moves forward."
      : "Prepare a role, review applications or plan interviews.";
  return (
    <Briefing
      {...props}
      data={{
        title,
        summary,
        decisions,
        recent: findings.outcomes.map((f) => ({ title: f.headline, detail: f.outcome, href: open(f.applicationId), at: f.updatedAt })),
        warning: broken
          ? "A hiring inbox needs attention. New mail may be missing."
          : !overview.inboxConnected
            ? "Connect a hiring inbox to see new applications by email."
            : undefined,
        fix: linkTo("recruiter.hiring-setup") + "#inbox",
        shortcuts: [
          ...(role !== "office" ? [{ label: "Create application", icon: FileText, create: true }] : []),
          { label: "Review applicants", icon: Users, href: applicants + (count ? "?view=decisions" : "") },
          { label: "View interviews", icon: CalendarIcon, href: linkTo("recruiter.interviews")! },
        ],
      }}
    />
  );
}
