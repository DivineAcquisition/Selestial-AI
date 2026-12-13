import Link from "next/link";

import { AgentAvatar, eyebrow } from "@/components/app/agent";
import { type AgentAccess, isLocked, LockMark, useUpgrade } from "@/components/app/billing/entitlements";
import { EmptyState } from "@/components/app/agentic/empty";
import { ActivityFeed } from "@/components/app/overview/activity-feed";
import { Briefing, type Presence } from "@/components/app/overview/briefing";
import { DecisionCard, NoDecisions } from "@/components/app/overview/decision-card";
import { IndicatorRow, type Indicators } from "@/components/app/overview/indicators";
import { ScheduleTable, type ScheduleView, ViewSwitch } from "@/components/app/overview/schedule-table";
import { presenceLine, TeamAtWork, type TeamDepartment } from "@/components/app/overview/team-at-work";
import type { PickedReason } from "@/components/app/reason-picker";
import { WeekMeasures } from "@/components/app/overview/week-measures";
import { Panel } from "@/components/app/shell";
import { ArrowRight } from "@/components/icons";
import { linkTo } from "@/lib/app/navigation-helpers";
import { Skeleton } from "@/components/ui/skeleton";

import type { Described, EventRef } from "../../../../convex/lib/eventWords";
import type { Decision, Link as RecordLink, Measure, Statement, Visit } from "../../../../convex/overview";

export type OverviewData = {
  firstName: string | null;
  now: number;
  timezone: string;
  today?: { lastChangeAt: number | null; briefing: Statement[]; indicators: Indicators };
  decisions?: Decision[];
  schedule?: { visits: Visit[]; dayStarts: number[] };
  team?: TeamDepartment[];
  activity?: Described[];
  week?: Measure[];
};

const MAX_DECISIONS = 4;

function SectionHeading({ id, eyebrowText, title, count, action }: { id: string; eyebrowText: string; title: string; count?: number; action?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3">
      <div>
        <p className={eyebrow}>{eyebrowText}</p>
        <h2 id={id} className="mt-1 font-heading text-xl tracking-tight text-strong">
          {title}
          {count ? <span className="ml-2 rounded-full bg-warning px-2 py-0.5 align-middle text-xs font-semibold text-black tabular-nums">{count}</span> : null}
        </h2>
      </div>
      {action}
    </div>
  );
}

/** A link to a destination the navigation knows. When it does not resolve, nothing is drawn: never a silent link back Home. */
function NavLink({ to, children }: { to: Parameters<typeof linkTo>[0]; children: React.ReactNode }) {
  const href = linkTo(to);
  if (!href) return null;
  return (
    <Link href={href} className="inline-flex min-h-6 items-center gap-1 text-xs font-medium text-brand-300 underline-offset-4 hover:underline">
      {children}
      <ArrowRight className="size-3" aria-hidden />
    </Link>
  );
}

/**
 * Home, the owner's daily operating view, in the order an owner acts on it (decided December 7, 2026):
 * what needs you, what the agents are working on, what just happened, and what is coming up. Measures sit
 * last and link to Reports. A Recruiter-only company sees only what its plan includes: no schedule,
 * coverage or revenue it cannot use.
 */
export function OverviewView({
  data,
  agentsWorking,
  view,
  onView,
  onOpen,
  onLink,
  onApprove,
  onSkip,
  approving,
  approveError,
  checklist,
  attention,
  footer,
  objectives,
  recruiterOnly = false,
  access,
}: {
  data: OverviewData;
  /** "Your agents are working": the Owner's first agent work, when there is any (activation). */
  agentsWorking?: React.ReactNode;
  view: ScheduleView;
  onView: (view: ScheduleView) => void;
  onOpen: (ref: EventRef) => void;
  onLink: (link: RecordLink) => void;
  onApprove: (decision: Decision) => void;
  onSkip?: (decision: Decision, picked: PickedReason) => Promise<unknown>;
  approving?: string | null;
  approveError?: { id: string; message: string } | null;
  /** Shown under the briefing: for an Owner fresh from setup, what is left (components/app/setup/checklist.tsx). */
  checklist?: React.ReactNode;
  /** Problems affecting the company's work and what Selestial is doing about them (components/app/issues). */
  attention?: React.ReactNode;
  /** Below everything else: the occasional Refer & earn invitation (components/app/referrals/invitation.tsx). */
  footer?: React.ReactNode;
  /** "What would you like your team to accomplish?" and the open objectives (components/app/objectives/today.tsx). */
  objectives?: React.ReactNode;
  /** The verified plan is Recruiter only (billing.planScope): Home shows the Team department and no operations. */
  recruiterOnly?: boolean;
  /** What the plan includes (billing.entitlements): an agent outside it is shown locked, never as working. */
  access?: AgentAccess[];
}) {
  const { now, timezone, today, decisions, schedule, activity, week } = data;
  const lockOf = (agent: string) => access?.find((row) => row.agent === agent && isLocked(row)) ?? null;
  // Agents that are not built have nothing to show on a daily view; a Recruiter-only plan shows its own department.
  const team = (data.team ?? [])
    .filter((department) => !recruiterOnly || department.agents.some((agent) => agent.agent === "recruiter"))
    .map((department) => ({ ...department, agents: department.agents.filter((agent) => agent.state !== "not_built" && !lockOf(agent.agent) && (!recruiterOnly || agent.agent === "recruiter")) }))
    .filter((department) => department.agents.length > 0);
  const locked = (data.team ?? []).flatMap((department) => department.agents.flatMap((agent) => {
    const row = agent.state === "not_built" ? null : lockOf(agent.agent);
    return row ? [{ agent, row }] : [];
  }));
  const presence: Presence[] = team.flatMap((department) => department.agents.map((agent) => ({ agent: agent.agent, name: agent.name, state: agent.state, line: presenceLine(agent, now, timezone) })));
  const measured = (week ?? []).filter((measure) => measure.state === "measured");
  return (
    <div className="grid gap-6">
      {today ? (
        <Briefing firstName={data.firstName} now={now} timezone={timezone} lastChangeAt={today.lastChangeAt} statements={today.briefing} presence={presence} onOpen={onLink} />
      ) : (
        <Skeleton className="h-56 rounded-2xl" />
      )}

      {attention}

      <section id="decisions" className="scroll-mt-20" aria-labelledby="decisions-title">
        <SectionHeading
          id="decisions-title"
          eyebrowText="Where you decide"
          title="Needs you"
          count={decisions?.length}
          action={decisions && decisions.length > MAX_DECISIONS ? <NavLink to="approvals">See all {decisions.length}</NavLink> : null}
        />
        {decisions === undefined ? (
          <Skeleton className="h-32 rounded-2xl" />
        ) : decisions.length === 0 ? (
          <NoDecisions />
        ) : (
          <div className="grid gap-3 @3xl/main:grid-cols-2">
            {decisions.slice(0, MAX_DECISIONS).map((decision) => (
              <DecisionCard
                key={decision.ref.id}
                decision={decision}
                now={now}
                timezone={timezone}
                busy={approving === decision.ref.id}
                error={approveError?.id === decision.ref.id ? approveError.message : null}
                onApprove={onApprove}
                onSkip={onSkip}
                onOpen={onOpen}
              />
            ))}
          </div>
        )}
      </section>

      {/* What the owner asked the team to accomplish: after what needs them now, before setup's leftovers. */}
      {objectives}

      {/* Setup's leftovers and guides come after the decisions: what needs the owner now is read first. */}
      {checklist}

      {agentsWorking}

      <section aria-labelledby="team-title">
        <SectionHeading id="team-title" eyebrowText="What your agents are handling" title="In progress" />
        {data.team === undefined ? (
          <Skeleton className="h-44 rounded-2xl" />
        ) : (
          <TeamAtWork departments={team} now={now} timezone={timezone} onOpen={onOpen} />
        )}
        {locked.length > 0 ? <LockedTeam locked={locked} /> : null}
      </section>

      <section aria-labelledby="activity-title">
        <SectionHeading id="activity-title" eyebrowText="What just happened" title="Recent activity" />
        <Panel>{activity ? <ActivityFeed events={activity} now={now} timezone={timezone} onOpen={onOpen} /> : <Skeleton className="h-40" />}</Panel>
      </section>

      {recruiterOnly ? null : (
        <section id="schedule" className="scroll-mt-20" aria-labelledby="schedule-title">
          <SectionHeading id="schedule-title" eyebrowText="What's coming" title="Up next" action={<ViewSwitch view={view} onChange={onView} />} />
          <div className="grid gap-3">
            {today ? <IndicatorRow indicators={today.indicators} onSchedule={() => onLink({ kind: "view", view: "schedule_today" })} /> : <Skeleton className="h-24 rounded-2xl" />}
            <Panel flush>
              {schedule ? (
                <ScheduleTable
                  visits={schedule.visits}
                  dayStarts={schedule.dayStarts}
                  now={now}
                  timezone={timezone}
                  onOpen={onOpen}
                  emptyHint={<NavLink to="dispatch.schedule">Add a visit on the Schedule page</NavLink>}
                />
              ) : (
                <div className="grid gap-2 p-5">
                  <Skeleton className="h-10" />
                  <Skeleton className="h-10" />
                  <Skeleton className="h-10" />
                </div>
              )}
            </Panel>
          </div>
        </section>
      )}

      {recruiterOnly ? null : (
        <section aria-labelledby="week-title">
          <SectionHeading id="week-title" eyebrowText="Is the business improving" title="This week" action={<NavLink to="reports">Open Reports</NavLink>} />
          {week === undefined ? (
            <Skeleton className="h-28 rounded-2xl" />
          ) : measured.length ? (
            <>
              <WeekMeasures measures={week} compact />
              <p className="mt-2 text-xs text-muted-foreground">The last seven days against the seven before. Measures that can&apos;t be counted yet are listed in Reports.</p>
            </>
          ) : (
            <EmptyState title="Nothing can be measured for this week yet." detail="Reports says what each measure needs." />
          )}
        </section>
      )}

      {footer}
    </div>
  );
}

/** Agents outside the plan: visible, greyed, locked, and one press from the upgrade explanation. */
function LockedTeam({ locked }: { locked: { agent: { agent: TeamDepartment["agents"][number]["agent"]; name: string }; row: AgentAccess }[] }) {
  const upgrade = useUpgrade();
  return (
    <div className="mt-3 grid gap-2 rounded-2xl border border-dashed border-[#d9d2f3] bg-[#f8f9fc] p-4">
      <div>
        <p className="text-sm font-medium text-strong">Expand your AI team</p>
        <p className="text-xs text-muted-foreground">Add agents for sales, dispatch, customer follow-up and more with a full-platform plan.</p>
      </div>
      <ul className="flex flex-wrap gap-2">
        {locked.map(({ agent, row }) => (
          <li key={agent.agent}>
            <button type="button" onClick={() => upgrade(row)} className="flex items-center gap-2 rounded-full border border-[#e7e3f5] bg-white py-1 pr-3 pl-1 text-left opacity-75 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-[#6838ef]">
              <span className="grayscale">
                <AgentAvatar agent={agent.agent} state="not_built" size="xs" />
              </span>
              <span className="text-xs font-medium text-strong">{agent.name}</span>
              <LockMark access={row} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
