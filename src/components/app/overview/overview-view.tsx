import Link from "next/link";

import { AgentAvatar } from "@/components/app/agent";
import { type AgentAccess, isLocked, LockMark, useUpgrade } from "@/components/app/billing/entitlements";
import { EmptyState } from "@/components/app/agentic/empty";
import { ActivityFeed } from "@/components/app/overview/activity-feed";
import { Briefing } from "@/components/app/overview/briefing";
import { AgentActivity, HomeHeader } from "@/components/app/overview/live-team";
import { DecisionCard, NoDecisions } from "@/components/app/overview/decision-card";
import { IndicatorRow, type Indicators } from "@/components/app/overview/indicators";
import { ScheduleTable, type ScheduleView, ViewSwitch } from "@/components/app/overview/schedule-table";
import { TeamAtWork, type TeamDepartment } from "@/components/app/overview/team-at-work";
import type { PickedReason } from "@/components/app/reason-picker";
import { WeekMeasures } from "@/components/app/overview/week-measures";
import { Panel } from "@/components/app/shell";
import { ArrowRight } from "@/components/icons";
import { LiveGroup, LiveRow, useArrivals } from "@/components/motion/live";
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

/** Two rows of two in the leading column; the rest are one link away on Approvals. */
const MAX_DECISIONS = 4;

function SectionHeading({ id, title, count, action, detail }: { id: string; title: string; count?: number; action?: React.ReactNode; detail?: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
      <div className="min-w-0">
        <h2 id={id} className="flex items-center gap-2 font-heading type-section text-strong">
          {title}
          {count ? <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-brand-soft px-1.5 type-meta font-semibold text-brand-pressed dark:text-brand-200">{count}</span> : null}
        </h2>
        {detail ? <p className="mt-0.5 text-sm text-muted-foreground">{detail}</p> : null}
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
    <Link href={href} className="inline-flex min-h-8 items-center gap-1 rounded-md text-sm font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
      {children}
      <ArrowRight className="size-3.5" aria-hidden />
    </Link>
  );
}

/** Decisions and today first, the briefing and agent activity beside them; the team, the week and the full history below. */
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
  objectives,
  footer,
  connected = false,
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
  /** What the team is working toward, and where to ask for more (components/app/objectives/today.tsx). After the decisions. */
  objectives?: React.ReactNode;
  /** Below everything else: the occasional Refer & earn invitation (components/app/referrals/invitation.tsx). */
  footer?: React.ReactNode;
  /** The verified plan is Recruiter only (billing.planScope): Home shows the Team department and no operations. */
  recruiterOnly?: boolean;
  connected?: boolean;
  /** What the plan includes (billing.entitlements): an agent outside it is shown locked, never as working. */
  access?: AgentAccess[];
}) {
  const { now, timezone, today, schedule, activity, week } = data;
  const lockOf = (agent: string) => access?.find((row) => row.agent === agent && isLocked(row)) ?? null;
  const included = (id: string) =>
    (!recruiterOnly || id === "recruiter") && (!access || access.some(row => row.agent === id && row.executable));
  const decisions = data.decisions?.filter(decision => included(decision.agent));
  // A decision that comes in while Home is open steps in; one that is decided folds away as the queue answers.
  const decisionArrivals = useArrivals((decisions ?? []).slice(0, MAX_DECISIONS).map((decision) => decision.ref.id as string));
  const team = (data.team ?? [])
    .map((department) => {
      const built = department.agents.filter(agent => agent.state !== "not_built");
      const agents = built.filter(agent => included(agent.agent));
      // Department totals cover all built agents, including any outside this plan.
      return { ...department, agents, summary: agents.length === built.length ? department.summary : "" };
    })
    .filter((department) => department.agents.length > 0);
  const locked = (data.team ?? []).flatMap((department) => department.agents.flatMap((agent) => {
    const row = agent.state === "not_built" ? null : lockOf(agent.agent);
    return row ? [{ agent, row }] : [];
  }));
  const agents = team.flatMap(department => department.agents);
  const allowed = new Set(agents.map(agent => agent.agent));
  const events = data.team === undefined ? undefined : activity?.filter(event =>
    event.actor.agent ? allowed.has(event.actor.agent) : !recruiterOnly,
  );
  const measured = (week ?? []).filter((measure) => measure.state === "measured");
  return (
    <div className="grid gap-6">
      <HomeHeader firstName={data.firstName} now={now} timezone={timezone} connected={connected} decisions={decisions?.length} />

      {/* Problems affecting the company's work come before everything else. */}
      {attention}

      {/*
        The owner's order: what needs them, then today's work, in the leading column; the briefing and the agents'
        live work beside it. On a narrower page the side column follows, in the same order.
      */}
      <div className="grid gap-6 @5xl/main:grid-cols-12 @5xl/main:items-start @5xl/main:gap-6">
        <div className="grid min-w-0 gap-6 @5xl/main:col-span-8">
          <section id="decisions" tabIndex={-1} className="min-w-0 scroll-mt-20" aria-labelledby="decisions-title">
            <SectionHeading
              id="decisions-title"
              title="Needs you"
              count={decisions?.length}
              action={decisions && decisions.length > MAX_DECISIONS ? <NavLink to="approvals">See all {decisions.length}</NavLink> : decisions?.length ? <NavLink to="approvals">Approvals</NavLink> : null}
            />
            {decisions === undefined ? (
              <Skeleton className="h-32 rounded-2xl" />
            ) : decisions.length === 0 ? (
              <NoDecisions />
            ) : (
              <div className="grid items-start gap-3 @3xl/main:grid-cols-2">
                <LiveGroup initial={false} mode="popLayout">
                {decisions.slice(0, MAX_DECISIONS).map((decision) => (
                  <LiveRow as="div" key={decision.ref.id} arrived={decisionArrivals.has(decision.ref.id)} className="min-w-0">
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
                    compact
                  />
                  </LiveRow>
                ))}
                </LiveGroup>
              </div>
            )}
          </section>

          {recruiterOnly ? null : (
            <section id="schedule" className="min-w-0 scroll-mt-20" aria-labelledby="schedule-title">
              <SectionHeading id="schedule-title" title="Up next" action={<ViewSwitch view={view} onChange={onView} />} />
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
        </div>

        <div className="grid min-w-0 gap-6 @5xl/main:col-span-4">
          {!recruiterOnly && !today && <Skeleton className="h-32 rounded-2xl" />}
          {!recruiterOnly && today && today.briefing.length > 0 && (
            <Briefing now={now} timezone={timezone} lastChangeAt={today.lastChangeAt} statements={today.briefing} onOpen={onLink} />
          )}
          <AgentActivity now={now} timezone={timezone} agents={data.team ? agents : undefined} events={events} onOpen={onOpen} />
        </div>
      </div>

      {objectives}

      {/* Setup's leftovers and guides come after the decisions and the day: keep the owner’s queue near the top. */}
      {checklist}

      {agentsWorking}

      <section id="team" tabIndex={-1} className="scroll-mt-20" aria-labelledby="team-title">
        <SectionHeading id="team-title" title="In progress" detail="What each agent is handling, by department." />
        {data.team === undefined ? (
          <Skeleton className="h-44 rounded-2xl" />
        ) : (
          <TeamAtWork departments={team} now={now} timezone={timezone} onOpen={onOpen} />
        )}
        {locked.length > 0 ? <LockedTeam locked={locked} /> : null}
      </section>

      {recruiterOnly ? null : (
        <section aria-labelledby="week-title">
          <SectionHeading id="week-title" title="This week" detail="The last seven days against the seven before." action={<NavLink to="reports">Open Performance</NavLink>} />
          {week === undefined ? (
            <Skeleton className="h-28 rounded-2xl" />
          ) : measured.length ? (
            <>
              <WeekMeasures measures={week} compact />
              <p className="mt-2 text-xs text-muted-foreground">Measures that can&apos;t be counted yet are listed in Performance.</p>
            </>
          ) : (
            <EmptyState title="Nothing can be measured for this week yet." detail="Performance says what each measure needs." />
          )}
        </section>
      )}

      {/* The full history, people included; the side column's preview links here. */}
      <section id="activity" tabIndex={-1} className="scroll-mt-20" aria-labelledby="activity-title">
        <SectionHeading id="activity-title" title="Recent activity" detail="Everything that happened recently, by people and agents." />
        <Panel>{events ? <ActivityFeed events={events} now={now} timezone={timezone} onOpen={onOpen} /> : <Skeleton className="h-40" />}</Panel>
      </section>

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
