"use client";

/**
 * Plan & usage › Plan: what the company has used so far, one line each: AI credits, the messaging balance, and the team
 * measured against the plan (subscriptions.teamOnPlan, the same numbers every add is checked against on the server). A line
 * opens to what the number means and where to go. Nothing here changes a limit or a plan. Over a limit nobody is removed: adding more waits until the team is under it.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import type { ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { ChevronRight } from "@/components/icons";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { formatUnits } from "../../../../convex/lib/messagingBilling/money";

type Team = NonNullable<ReturnType<typeof useQuery<typeof api.subscriptions.teamOnPlan>>>;
type Credits = { granted: number; used: number; remaining: number; nextResetAt: number | null };

const n = (value: number) => value.toLocaleString("en-US");
const link = "font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500";

/** One line: its name, how full it is, the number. Pressed, what it means. */
function Line({ label, note, value, share, tone, children }: { label: string; note?: string; value: string; share?: number; tone?: "full" | "near" | "quiet" | "danger"; children: ReactNode }) {
  return (
    <li>
      <details className="group/line">
        <summary className="flex min-h-13 cursor-pointer list-none items-center gap-3 px-4 py-2 text-sm hover:bg-state-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1 font-medium text-strong">
            {label}
            {note ? <span className="block text-xs font-normal text-muted-foreground">{note}</span> : null}
          </span>
          {share !== undefined ? (
            <span aria-hidden className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-muted @md/usage:w-24">
              <span className={cn("block h-full rounded-full", tone === "full" ? "bg-warning" : tone === "near" ? "bg-warning/60" : tone === "quiet" ? "bg-brand-500/50" : "bg-brand-500")} style={{ width: `${Math.min(100, Math.round(share * 100))}%` }} />
            </span>
          ) : null}
          <span className={cn("min-w-[4.5rem] shrink-0 text-right font-semibold whitespace-nowrap tabular-nums", tone === "danger" ? "text-destructive-foreground" : "text-strong")}>{value}</span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-open/line:rotate-90 motion-reduce:transition-none" aria-hidden />
        </summary>
        <div className="grid gap-2 px-4 pb-3.5 text-sm text-muted-foreground">{children}</div>
      </details>
    </li>
  );
}

const WHERE: Record<string, { href: string; label: string }> = {
  office_users: { href: "/app/settings/people", label: "Open Office team & access" },
  active_cleaners: { href: "/app/cleaners", label: "Open Cleaners" },
};

// Every company is one location (convex/lib/subscriptions/plans.ts), so 1 of 1 is how things are, not a limit being reached.
const only = (row: { resource: string; limit: number }) => row.resource === "locations" && row.limit <= 1;
const near = (team: Team) => team.status === "in_force" && (team.rows.some((row) => !only(row) && row.limit > 0 && row.used / row.limit >= 0.8) || (team.objectives !== null && team.objectives.limit > 0 && team.objectives.running / team.objectives.limit >= 0.8));
const toneOf = (used: number, limit: number, reference: boolean) => (reference ? "quiet" : used >= limit ? "full" : used / limit >= 0.8 ? "near" : undefined);

function statusWords(team: Team): string {
  if (team.status === "exempt") return `You were on ${team.planName} before team limits started, so they don't apply while you stay on Operate or higher. They're shown here for reference.`;
  if (team.status === "not_yet") return "Team limits haven't started yet. They're shown here so you know what your plan includes.";
  return "Nobody is ever removed for being over a limit: adding more waits until the team is under it.";
}

const useTeam = () => {
  const { companyId } = useCompany();
  const team = useQuery(api.subscriptions.teamOnPlan, { companyId });
  return team && team.status !== "none" && team.rows.length ? team : null;
};

export function UsedSoFar({ credits, reserved, day }: { credits: Credits | null; reserved: number; day: (at: number) => string }) {
  const { companyId } = useCompany();
  const messaging = useQuery(api.messagingUsage.overview, { companyId });
  const balance = messaging?.connected ? messaging.balance : null;
  const team = useTeam();
  const reference = team !== null && team.status !== "in_force";
  return (
    <section aria-labelledby="used-so-far" className="@container/usage min-w-0">
      <h2 id="used-so-far" className="mb-2 px-1 text-sm font-semibold text-strong">
        What you’ve used so far
      </h2>
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
        {credits ? (
          <Line label="AI credits" note={credits.nextResetAt ? `Resets ${day(credits.nextResetAt)}` : undefined} value={`${n(credits.remaining)} left`} share={credits.granted > 0 ? credits.used / credits.granted : 1} tone={credits.remaining <= 0 ? "full" : credits.remaining < credits.granted * 0.1 ? "near" : undefined}>
            <p>
              {n(credits.used)} of this cycle’s {n(credits.granted)} credits used, and {n(reserved)} reserved for work running now.
            </p>
            <p>For AI work: writing, reading and creating. Sending a ready message never uses credits.</p>
            <Link href="/app/settings/billing?tab=usage" className={link}>
              See where credits went
            </Link>
          </Line>
        ) : null}
        <Line label="Messaging balance" note="For texts and business email" value={balance ? formatUnits(balance.available) : messaging === undefined ? "…" : "$0.00"} tone={balance && balance.available <= 0 ? "danger" : undefined}>
          <p>Prepaid funds for texts and business email. Never expires.</p>
          <Link href="/app/settings/billing?tab=messaging" className={link}>
            Manage messaging
          </Link>
        </Line>
        {team?.rows.map((row) => (
          <Line key={row.resource} label={row.label.charAt(0).toUpperCase() + row.label.slice(1)} value={`${n(row.used)} of ${n(row.limit)}`} share={row.limit > 0 ? row.used / row.limit : 1} tone={only(row) ? undefined : toneOf(row.used, row.limit, reference)}>
            <p>{row.hint}</p>
            {WHERE[row.resource] ? (
              <Link href={WHERE[row.resource].href} className={link}>
                {WHERE[row.resource].label}
              </Link>
            ) : null}
          </Line>
        ))}
        {team?.objectives ? (
          <Line label="Running objectives" value={`${n(team.objectives.running)} of ${n(team.objectives.limit)}`} share={team.objectives.limit > 0 ? team.objectives.running / team.objectives.limit : 1} tone={toneOf(team.objectives.running, team.objectives.limit, reference)}>
            <p>Objectives running now. Paused and finished ones don&apos;t count.</p>
            <Link href="/app/objectives" className={link}>
              Open Objectives
            </Link>
          </Line>
        ) : null}
      </ul>
      {team ? <p className="mt-2 px-1 text-xs text-muted-foreground">{statusWords(team)}</p> : null}
      {team && near(team) ? <NextPlan team={team} among={false} /> : null}
    </section>
  );
}

/** What the next plan up has room for: beside the usage once a limit is close, and always among the plans. Moving there is the bill's and the plan card's own button. */
function NextPlan({ team, among }: { team: Team; among: boolean }) {
  const next = team.next;
  if (!next) return null;
  return (
    <p className="mt-3 rounded-2xl border border-brand-500/40 bg-brand-500/[0.06] px-4 py-3 text-sm text-muted-foreground">
      <span className="font-medium text-strong">{next.name}</span> supports up to {next.limits.office_users} office users, {next.limits.active_cleaners} active cleaners, {next.limits.locations} {next.limits.locations === 1 ? "location" : "locations"} and {next.objectives} running objectives.
      {next.open ? "" : ` It isn’t open to new companies yet: join the ${next.name} waitlist ${among ? "below" : "under Change plan"}.`}
    </p>
  );
}

export function NextPlanRoom() {
  const team = useTeam();
  return team ? <NextPlan team={team} among /> : null;
}
