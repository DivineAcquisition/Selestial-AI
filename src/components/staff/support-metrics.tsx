"use client";

/**
 * Support metrics, for Selestial's support staff (docs/support/00-architecture.md, Phase 4). Plain measurements:
 * how long replies and resolutions take, by priority and area; how often resolved requests come back; how the
 * assistant is used and what it costs; and which problems come up most.
 *
 * No targets and nothing framed as on time or late. Selestial makes no response-time promise to companies, and
 * none of this is shown to them. The server (convex/supportMetrics.ts) answers only staff who work support
 * requests and returns counts and times only: no company, person or customer's words.
 */
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { PageHeader, Panel } from "@/components/app/shell";
import { ArrowLeft } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { SegmentedControl } from "@/components/ui/selection";
import { DeskBoundary } from "@/components/staff/support-desk";
import { EmptyState, StatTile, formatWhen } from "@/components/staff/ui";

import { api } from "../../../convex/_generated/api";

const WINDOWS = [7, 30, 90] as const;
type Days = (typeof WINDOWS)[number];
type Overview = FunctionReturnType<typeof api.supportMetrics.overview>;
type Group = Overview["requests"]["overall"];
type Problem = Overview["problems"]["byAgent"][number];

const MINUTE = 60_000;

/** A length of time, in the unit a person would say it in. */
export function span(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < MINUTE) return "under 1 min";
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 60) return `${minutes} min`;
  const hours = ms / (60 * MINUTE);
  if (hours < 48) return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)} h`;
  const days = hours / 24;
  return `${days < 10 ? days.toFixed(1) : Math.round(days)} days`;
}

const share = (rate: number | null | undefined) => (rate === null || rate === undefined ? "—" : `${Math.round(rate * 100)}%`);
const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;
const monthWords = (month: string) => new Date(`${month}-01T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

export function SupportMetrics() {
  return (
    <DeskBoundary>
      <Metrics />
    </DeskBoundary>
  );
}

function Metrics() {
  const [days, setDays] = useState<Days>(30);
  const data = useQuery(api.supportMetrics.overview, { days });
  return (
    <>
      <Link href="/staff/support" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-strong">
        <ArrowLeft className="size-4" aria-hidden /> Support
      </Link>
      <PageHeader
        eyebrow="Operate"
        title="Support metrics"
        lead="How Help & Support is going, measured. These are measurements, not targets: Selestial makes no response-time promise, and companies never see this page."
        actions={<SegmentedControl label="Period" hideLabel density="compact" value={String(days)} options={WINDOWS.map((value) => ({ id: String(value), label: `${value} days` }))} onChange={(value) => setDays(Number(value) as Days)} />}
      />
      {data === undefined ? <Skeleton className="h-96 rounded-2xl" /> : <Body data={data} />}
    </>
  );
}

function Body({ data }: { data: Overview }) {
  const { requests, assistant, emailAgent, problems } = data;
  const thisMonth = assistant.spend[0];
  return (
    <div className="grid gap-5">
      <p className="text-xs text-muted-foreground">
        Requests sent to the team since {formatWhen(data.since)}, read {formatWhen(data.readAt)}. Times run from when a request reached the team. A shared incident update isn&apos;t counted as a personal first reply.
        {data.partial ? " This period has more requests than the page reads at once, so the figures cover the most recent ones it read." : ""}
      </p>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Requests" value={requests.overall.requests} hint={`${requests.overall.open} still open`} />
        <StatTile label="First reply, median" value={span(requests.overall.reply.median)} hint={requests.overall.reply.count ? `90% within ${span(requests.overall.reply.p90)} · ${requests.overall.reply.count} replied` : "No replies yet in this period"} />
        <StatTile label="Resolution, median" value={span(requests.overall.resolution.median)} hint={requests.overall.resolution.count ? `90% within ${span(requests.overall.resolution.p90)} · ${requests.overall.resolution.count} resolved` : "None resolved yet in this period"} />
        <StatTile label="Reopened" value={share(requests.reopen.rate)} hint={requests.reopen.resolved ? `${requests.reopen.reopened} of ${requests.reopen.resolved} resolved came back` : "Nothing resolved yet"} />
      </div>

      {requests.overall.awaitingReply ? (
        <p className="text-sm text-muted-foreground">
          {requests.overall.awaitingReply} open {requests.overall.awaitingReply === 1 ? "request has" : "requests have"} no reply from a person yet; the longest has waited {span(requests.oldestWaiting)}.{" "}
          <Link href="/staff/support" className="font-medium text-strong underline underline-offset-2">
            Open the queue
          </Link>
        </p>
      ) : null}

      <Panel title="By priority" flush>
        <TimesTable caption="Reply and resolution times by priority" first="Priority" rows={requests.byPriority} />
      </Panel>
      <Panel title="By area" flush>
        <TimesTable caption="Reply and resolution times by area" first="Area" rows={requests.byArea} />
      </Panel>

      <Panel title="Email answered by AI" action={<span className="text-xs text-muted-foreground">Confirmed means the customer said so in the app</span>}>
        {emailAgent.eligible + emailAgent.drafted === 0 ? (
          <EmptyState title="No email was answered or drafted by AI in this period" />
        ) : (
          <div className="grid gap-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatTile label="Could be answered" value={emailAgent.eligible} hint={`${emailAgent.open} still open · ${emailAgent.drafted} drafted for staff only`} />
              <StatTile label="First answer sent, median" value={span(emailAgent.firstAnswer.median)} hint={`${emailAgent.answered} of ${emailAgent.eligible} got an email`} />
              <StatTile label="Confirmed without staff" value={share(emailAgent.confirmedRate)} hint={`${emailAgent.confirmedWithoutStaff} of ${emailAgent.eligible}. Silence isn't counted`} />
              <StatTile label="Reopened" value={share(emailAgent.reopenRate)} hint={`${emailAgent.reopened} of ${emailAgent.resolvedOnce} resolved came back`} />
              <StatTile label="Passed to a person" value={emailAgent.handedOff} hint={`of ${emailAgent.eligible}`} />
              <StatTile label="Didn't arrive" value={emailAgent.deliveryFailures} tone={emailAgent.deliveryFailures ? "warning" : "neutral"} hint="Bounced, marked as spam, or not known" />
              <StatTile label="Overdue with us" value={emailAgent.overdue} tone={emailAgent.overdue ? "warning" : "neutral"} hint="Passed over a day ago, and still waiting" />
              <StatTile label="AI cost" value={dollars(emailAgent.costMicros)} hint="Selestial's, never a company's credits" />
            </div>
            {emailAgent.handoffs.length ? (
              <ul className="grid gap-1 text-sm" aria-label="Why they went to a person">
                {emailAgent.handoffs.map((row) => (
                  <li key={row.key} className="flex justify-between gap-3">
                    <span className="text-strong">{row.label}</span>
                    <span className="text-muted-foreground">{row.count}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}
      </Panel>

      <Panel title="The assistant" action={<span className="text-xs text-muted-foreground">Support AI cost is tracked apart from a company&apos;s credits</span>}>
        {assistant.questions === 0 ? (
          <EmptyState title="No questions in this period" />
        ) : (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Questions" value={assistant.questions} hint={`${assistant.conversations} conversations · ${assistant.failed} couldn't answer · ${assistant.limited} hit a limit`} />
            <StatTile label="Rated helpful" value={share(assistant.helpfulRate)} hint={assistant.helpful + assistant.unhelpful ? `${assistant.helpful} helpful, ${assistant.unhelpful} not, of the answers people rated` : "No ratings yet"} />
            <StatTile label="Sent to the team" value={share(assistant.sentToTeamRate)} hint={`${assistant.escalations} of ${assistant.conversations} conversations`} />
            <StatTile label="Backup model" value={share(assistant.backupRate)} hint={`${assistant.backups} of ${assistant.answers} answers used the backup`} />
          </div>
        )}
        <div className="mt-4">
          <table className="w-full text-sm">
            <caption className="py-1 text-left text-xs font-semibold text-muted-foreground uppercase">Cost by month</caption>
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Month</th>
                <th scope="col" className="py-1.5 text-right font-medium">Runs</th>
                <th scope="col" className="py-1.5 text-right font-medium">Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {assistant.spend.map((row) => (
                <tr key={row.month}>
                  <th scope="row" className="py-1.5 text-left font-medium text-strong">
                    {monthWords(row.month)}
                    {row === thisMonth ? <span className="ml-1 text-xs font-normal text-muted-foreground">(so far)</span> : null}
                  </th>
                  <td className="py-1.5 text-right tabular-nums">{row.runs}</td>
                  <td className="py-1.5 text-right tabular-nums">{dollars(row.micros)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted-foreground">In this period: {dollars(assistant.costMicros)} across {assistant.answers} answers.</p>
        </div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <ProblemList title="Agents" sub="Requests about an agent" rows={problems.byAgent} />
        <ProblemList title="Integrations" sub="Requests about email, texting and calendar" rows={problems.byIntegration} />
        <ProblemList title="Account and other" sub="Requests about everything else" rows={problems.byAccount} />
        <ProblemList title="Incidents by kind" sub="Detected problems; a shared outage counts once" rows={problems.incidentsByKind} />
        <ProblemList title="Incidents by area" sub="Where detected problems were" rows={problems.incidentsByArea} />
        <ProblemList title="Incidents by provider" sub="Outside services involved" rows={problems.incidentsByProvider} />
      </div>
    </div>
  );
}

function TimesTable({ caption, first, rows }: { caption: string; first: string; rows: Group[] }) {
  if (!rows.length) return <EmptyState title="No requests in this period" className="m-4" />;
  return (
    // Wider than a phone: the box scrolls sideways, and takes focus so the keyboard can scroll it too.
    <div className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-brand-500" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full min-w-[44rem] text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="px-4 py-2 font-medium sm:pl-5">{first}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Requests</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Open</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">No reply yet</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">First reply, median</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">90th percentile</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Resolution, median</th>
            <th scope="col" className="px-4 py-2 text-right font-medium sm:pr-5">90th percentile</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row" className="px-4 py-2 text-left font-medium text-strong sm:pl-5">{row.label}</th>
              <td className="px-3 py-2 text-right tabular-nums">{row.requests}</td>
              <td className="px-3 py-2 text-right tabular-nums">{row.open}</td>
              <td className="px-3 py-2 text-right tabular-nums">{row.awaitingReply}</td>
              <td className="px-3 py-2 text-right tabular-nums">{span(row.reply.median)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{span(row.reply.p90)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{span(row.resolution.median)}</td>
              <td className="px-4 py-2 text-right tabular-nums text-muted-foreground sm:pr-5">{span(row.resolution.p90)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProblemList({ title, sub, rows }: { title: string; sub: string; rows: Problem[] }) {
  const top = rows[0]?.count ?? 0;
  return (
    <Panel title={title}>
      <p className="-mt-1 mb-3 text-xs text-muted-foreground">{sub}</p>
      {!rows.length ? (
        <p className="text-sm text-muted-foreground">Nothing in this period.</p>
      ) : (
        <ol className="grid gap-2.5">
          {rows.map((row) => (
            <li key={row.key} className="grid gap-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-medium text-strong">{row.label}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {row.count} · {row.open} open
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div className="h-full rounded-full bg-brand-500" style={{ width: `${top ? Math.max(4, (row.count / top) * 100) : 0}%` }} />
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
