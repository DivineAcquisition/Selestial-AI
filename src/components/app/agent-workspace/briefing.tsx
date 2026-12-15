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
import type { Activity } from "../agent-chat/orb";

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

function initials(title: string): string {
  return title
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

function order(entries: Entry[], recent?: boolean): Entry[] {
  return recent
    ? entries.filter((row, i) => entries.findIndex((other) => other.href === row.href && other.detail === row.detail) === i)
    : [...entries].sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent));
}

/**
 * What waits on the owner: one row per decision, the person or record first, what the agent needs and by when, and the
 * one action. Urgency is a word chip, not a coloured row, so a long queue stays calm to scan.
 */
function Decisions({ entries, operations }: { entries: Entry[]; operations: string }) {
  const now = useNow();
  const { timezone } = useCompany();
  const [expanded, setExpanded] = useState(false);
  const limit = 4;
  const ordered = order(entries);
  const rows = expanded ? ordered : ordered.slice(0, limit);
  const moreUrgent = ordered.slice(limit).filter((row) => row.urgent).length;
  return (
    <section aria-labelledby="brief-decisions" className="min-w-0">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 id="brief-decisions" className="flex items-center gap-2 type-card text-strong">
          Needs your decision
          {entries.length ? <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-brand-soft px-1.5 type-meta font-semibold text-brand-pressed dark:text-brand-200">{entries.length}</span> : null}
        </h2>
        {entries.length > limit ? (
          <button className="type-support font-medium text-brand-300 hover:underline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? "Show less" : moreUrgent ? "View all · " + moreUrgent + " more urgent" : "View all " + entries.length}
          </button>
        ) : null}
      </div>
      {entries.length === 0 ? (
        <p className="flex items-center gap-2 rounded-xl border border-dashed border-line px-4 py-4 type-support text-muted-foreground">
          <CheckCircle2 aria-hidden className="size-4 shrink-0 text-status-success" />
          Nothing is waiting on you.{" "}
          <Link className="font-medium text-brand-300 hover:underline" href={operations}>
            See the work
          </Link>
        </p>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-(--panel-border) bg-card shadow-(--elevation-xs)">
          {rows.map(({ title, detail, href, at, action, urgent }, i) => (
            <li key={href + i} className="border-line-subtle not-first:border-t">
              <Link
                href={href}
                className="group flex items-center gap-3 px-3.5 py-3 transition-colors duration-(--duration-fast) ease-standard hover:bg-state-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500"
              >
                <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-secondary text-xs font-semibold text-fg-secondary">
                  {initials(title)}
                </span>
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="type-ui font-semibold text-strong">{title}</span>
                    {urgent ? <span className="rounded-md bg-status-warning-soft px-1.5 py-0.5 type-meta font-semibold text-status-warning">Urgent</span> : null}
                  </span>
                  <span className="mt-0.5 block type-support text-muted-foreground">
                    {detail}
                    {at ? <span className="text-fg-tertiary">{detail ? " · " : ""}{whenLabel(at, now, timezone)}</span> : null}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 rounded-lg border border-control bg-card px-2.5 py-1.5 type-support font-medium text-strong transition-colors group-hover:border-brand-500/50">
                  {action ?? "Review"} <ArrowRight aria-hidden className="size-3.5" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What the agent finished lately, as a timeline: each step a dot on one line, newest first. */
function Recent({ entries, operations }: { entries: Entry[]; operations: string }) {
  const now = useNow();
  const { timezone } = useCompany();
  const rows = order(entries, true).slice(0, 6);
  return (
    <section aria-labelledby="brief-recent" className="min-w-0">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 id="brief-recent" className="type-card text-strong">Recent activity</h2>
        <Link className="type-support font-medium text-brand-300 hover:underline" href={operations}>
          View all
        </Link>
      </div>
      {rows.length === 0 ? (
        <p className="type-support text-muted-foreground">Finished work shows here as it happens.</p>
      ) : (
        <ol className="relative grid gap-0.5 before:absolute before:top-3 before:bottom-3 before:left-[0.6875rem] before:w-px before:bg-line">
          {rows.map(({ title, detail, href, at }, i) => (
            <li key={href + i} className="relative">
              <Link href={href} className="group grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2.5 rounded-lg py-2 pe-2 transition-colors duration-(--duration-fast) hover:bg-state-hover focus-visible:outline-2 focus-visible:outline-brand-500">
                <span aria-hidden className="relative z-[1] mt-0.5 grid size-[1.375rem] place-items-center rounded-full border border-line bg-card">
                  <CheckCircle2 className="size-3.5 text-status-success" />
                </span>
                <span className="min-w-0 wrap-anywhere">
                  <span className="block type-ui font-medium text-strong group-hover:text-brand-300">{title}</span>
                  {detail ? <span className="block type-support text-muted-foreground">{detail}</span> : null}
                  {at ? <span className="mt-0.5 block type-meta text-fg-tertiary">{ago(at, now, timezone)}</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * An agent's home (Pattern B in docs/design-system/02-components-and-layout.md): what the agent is on about in one
 * line, the composer to hand it work, what waits on the owner, and what it finished lately. On a wide page the
 * activity sits in a column beside the decisions; on a narrow one it follows them. Every row is a real record.
 */
export function Briefing({ data, composer, ask, create, operations }: BriefProps & { data?: Brief }) {
  return (
    <div className="mx-auto w-full max-w-6xl pt-5">
      {/* The workspace header above already names the agent with its portrait and state; the brief opens on the work. */}
      <div className="mb-4 flex items-start">
        {data ? (
          <div className="min-w-0">
            <h1 className="type-section text-strong sm:text-[1.375rem] sm:leading-7">{data.title}</h1>
            <p className="mt-0.5 type-ui text-muted-foreground">{data.summary}</p>
          </div>
        ) : (
          <div className="grid min-w-0 flex-1 gap-2">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        )}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-8 gap-y-6 @5xl/main:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid min-w-0 gap-5">
          <div className="min-w-0">
            {composer}
            {data && (
              <div className="mt-2.5 flex flex-wrap gap-2">
                {data.shortcuts.slice(0, 3).map(({ label, icon: Icon, href, prompt, create: starts }) => (
                  <Button
                    key={label}
                    size="sm"
                    variant="outline"
                    render={href ? <Link href={href} /> : undefined}
                    onClick={starts ? create : prompt ? () => ask(prompt) : undefined}
                  >
                    <Icon aria-hidden className="text-brand-300" />
                    {label}
                  </Button>
                ))}
              </div>
            )}
          </div>
          {data?.warning && (
            <p role="status" className="flex flex-wrap items-center gap-x-2 rounded-xl bg-status-warning-soft px-4 py-3 type-support text-status-warning">
              {data.warning}
              <Link className="font-semibold underline underline-offset-2" href={data.fix ?? operations}>
                Review setup
              </Link>
            </p>
          )}
          {data ? <Decisions entries={data.decisions} operations={operations} /> : <Skeleton className="h-40 rounded-xl" />}
        </div>
        <aside aria-label="Recent activity" className="min-w-0 @5xl/main:border-s @5xl/main:border-line-subtle @5xl/main:ps-6">
          {data ? <Recent entries={data.recent} operations={operations} /> : <Skeleton className="h-48 rounded-xl" />}
        </aside>
      </div>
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
