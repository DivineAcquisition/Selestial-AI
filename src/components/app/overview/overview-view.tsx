import { nightEvents } from "@/components/art/night";
import Link from "next/link";

import { AgentCard } from "@/components/app/billing/agent-card";
import { type AgentAccess, isLocked, LockMark, useUpgrade } from "@/components/app/billing/entitlements";
import { EmptyState } from "@/components/app/agentic/empty";
import { ActivityFeed } from "@/components/app/overview/activity-feed";
import { Briefing } from "@/components/app/overview/briefing";
import { AgentActivity, HomeHeader } from "@/components/app/overview/live-team";
import { DecisionResults, type DecisionResult } from "@/components/app/approvals/decision-result";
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
  /** What the agents did overnight, in the morning only (convex/overview.ts night). */
  night?: Described[];
};

/** Two rows of two in the leading column; the rest are one link away on Approvals. */
const MAX_DECISIONS = 4;

function SectionHeading({ id, title, count, action, detail }: { id: string; title: string; count?: number; action?: React.ReactNode; detail?: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
      <div className="min-w-0">
        <h2 id={id} className="flex items-center gap-2 font-heading type-section text-strong">
          {title}
          {count ? <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-soft px-1.5 type-meta font-semibold text-brand-pressed dark:text-brand-200">{count}</span> : null}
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
  results = [],
  onDismissResult,
  checklist,
  attention,
  objectives,
  setup,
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
  approving?: ReadonlySet<string>;
  approveError?: { id: string; message: string } | null;
  /** What came of the decisions just made here (approvals/decision-result.tsx). */
  results?: DecisionResult[];
  onDismissResult?: (id: string) => void;
  /** The Owner's setup and first results (components/app/setup/checklist.tsx): under problems, above the day. */
  setup?: React.ReactNode;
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
      <HomeHeader firstName={data.firstName} now={now} timezone={timezone} connected={connected} decisions={decisions?.length} night={nightEvents(data.night, included)} onOpen={onOpen} />

      {/* Problems affecting the company's work come before everything else. */}
      {attention}

      {/* For an Owner whose first agent work is waiting for them: before the day, because it is the reason they are here. */}
      {setup}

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
            <DecisionResults results={results} shown={new Set((decisions ?? []).slice(0, MAX_DECISIONS).map((decision) => decision.ref.id as string))} onDismiss={(id) => onDismissResult?.(id)} />
            {decisions === undefined ? (
              <Skeleton className="h-32 rounded-2xl" />
            ) : decisions.length === 0 ? (
              <NoDecisions />
            ) : (
              // Three decisions stand as one beside two, so the third is in view rather than under the taller of a pair.
              <div className="grid items-start gap-3 @3xl/main:grid-cols-2 @3xl/main:[&>:first-child:nth-last-child(3)]:row-span-2">
                <LiveGroup initial={false} mode="popLayout">
                {decisions.slice(0, MAX_DECISIONS).map((decision) => (
                  <LiveRow as="div" key={decision.ref.id} arrived={decisionArrivals.has(decision.ref.id)} className="min-w-0">
                  <DecisionCard
                    key={decision.ref.id}
                    decision={decision}
                    now={now}
                    timezone={timezone}
                    busy={approving?.has(decision.ref.id)}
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
            <EmptyState art="chart" title="Nothing can be measured for this week yet." detail="Performance says what each measure needs." />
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

/** Agents outside the plan: shown as the ads show them, each one press from its upgrade explanation. */
function LockedTeam({ locked }: { locked: { agent: { agent: TeamDepartment["agents"][number]["agent"]; name: string }; row: AgentAccess }[] }) {
  const upgrade = useUpgrade();
  return (
    <div className="mt-4 grid gap-4">
      <div>
        <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-[#5E5872] uppercase dark:text-white/70">
          <span aria-hidden className="size-2.5 rounded-[3px] bg-gradient-to-br from-[#9C7DFF] to-[#3E2A9E]" />
          Expand your AI team
        </p>
        <h3 className="mt-1 font-heading text-2xl leading-tight font-bold tracking-tight text-strong">
          More of the work, <span className="bg-[linear-gradient(95deg,#9C7DFF,#6A43F0_45%,#3E2A9E)] bg-clip-text text-transparent dark:bg-[linear-gradient(95deg,#D6CCFF,#9A88FC_50%,#7B57FA)]">handled.</span>
        </h3>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {locked.map(({ agent, row }) => (
          <li key={agent.agent} className="flex">
            <AgentCard
              agent={agent.agent}
              name={agent.name}
              className="w-full"
              badge={
                <span className="inline-flex items-center rounded-full bg-white/85 px-2 py-1 shadow-sm backdrop-blur dark:bg-black/40">
                  <LockMark access={row} />
                </span>
              }
              footer={
                <button
                  type="button"
                  onClick={() => upgrade(row)}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-[#7B57FA]/20 bg-white text-sm font-semibold text-strong hover:border-[#7B57FA]/45 hover:bg-[#FAF8FF] focus-visible:outline-2 focus-visible:outline-[#6838ef] dark:border-white/15 dark:bg-white/5 dark:hover:bg-white/10"
                >
                  See what {agent.name} does
                  <ArrowRight aria-hidden className="size-4" />
                </button>
              }
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
