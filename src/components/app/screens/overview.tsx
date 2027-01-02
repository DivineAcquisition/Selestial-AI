"use client";

import { ConversationsLine } from "@/components/app/agent-collab/on-record";
import { IntakeReview } from "@/components/app/intake/review";
import { MigrationBanner } from "@/components/app/migration/entry";
import { SetupContinuation } from "@/components/app/setup/checklist";
import { LaunchHomeStrip } from "@/components/app/setup/launch/strip";
import { GettingStarted } from "@/components/app/tutorials/setup-help";
import { useUser } from "@clerk/nextjs";
import { useConvexConnectionState, useMutation, useQuery } from "convex/react";
import { Suspense, useRef, useState } from "react";

import { IssueCards } from "@/components/app/issues/issue-cards";
import { approvedResult, refusedResult, type DecisionResult } from "@/components/app/approvals/decision-result";
import { canManage, useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { messageOf } from "@/components/app/form";
import { AgentsWorking } from "@/components/app/activation/home";
import { OverviewView } from "@/components/app/overview/overview-view";
import { RightNow } from "@/components/app/overview/right-now";
import { SituationCards } from "@/components/app/overview/situation-cards";
import { ReferInvitation } from "@/components/app/referrals/invitation";
import { RecruiterHomeCard } from "@/components/app/recruiter/home-card";
import { TodayObjectives } from "@/components/app/objectives/today";
import { useEntitlements } from "@/components/app/billing/entitlements";
import type { PickedReason } from "@/components/app/reason-picker";
import type { ScheduleView } from "@/components/app/overview/schedule-table";
import { useCalm } from "@/components/motion/preferences";
import { Skeleton } from "@/components/ui/skeleton";
import { useNow } from "@/components/app/use-now";

import { api } from "../../../../convex/_generated/api";
import type { Decision, Link } from "../../../../convex/overview";

/** Approving from a card: one held press, and the words if it is refused. */
export function useApprove() {
  const { companyId } = useCompany();
  const decide = useMutation(api.approvals.decide);
  // The decisions sent and not refused. One that went through stays here until its card leaves the queue, so a second
  // press can never send it again; a refused one comes back out and can be tried again.
  const sent = useRef(new Set<string>());
  const [approving, setApproving] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const [results, setResults] = useState<DecisionResult[]>([]);
  const report = (result: DecisionResult) => setResults((before) => [result, ...before.filter((row) => row.id !== result.id)].slice(0, 3));
  const dismiss = (id: string) => setResults((before) => before.filter((row) => row.id !== id));
  async function approve(decision: Decision) {
    if (decision.ref.kind !== "approval") return;
    const id = decision.ref.id;
    if (sent.current.has(id)) return;
    sent.current.add(id);
    setApproving(new Set(sent.current));
    setError(null);
    dismiss(id);
    try {
      const { carriedOut } = await decide({ companyId, approvalId: id, decision: "approved" });
      report(approvedResult({ id, title: decision.title, agentName: decision.agentName }, carriedOut));
    } catch (caught) {
      sent.current.delete(id);
      setApproving(new Set(sent.current));
      const message = messageOf(caught);
      setError({ id, message });
      report(refusedResult({ id, title: decision.title }, message));
    }
  }
  /** Skipping from a card: the reason picker shows any refusal itself. */
  async function skip(decision: Decision, picked: PickedReason) {
    if (decision.ref.kind !== "approval") return;
    await decide({ companyId, approvalId: decision.ref.id, decision: "skipped", ...picked });
  }
  return { approve, skip, approving, error, results, dismiss };
}

export function OverviewScreen() {
  const { companyId, timezone, role } = useCompany();
  const { user } = useUser();
  const { isWebSocketConnected } = useConvexConnectionState();
  const calm = useCalm();
  const now = useNow();
  const open = useDetail();
  const [view, setView] = useState<ScheduleView>("today");
  const at = now ? { companyId, asOf: now } : "skip";
  const today = useQuery(api.overview.today, at);
  const decisions = useQuery(api.overview.decisions, at);
  const schedule = useQuery(api.overview.schedule, now ? { companyId, asOf: now, view } : "skip");
  const team = useQuery(api.overview.team, { companyId });
  const activity = useQuery(api.details.activity, now ? { companyId, asOf: now, limit: 12 } : "skip");
  const week = useQuery(api.overview.week, at);
  // To the half hour: last night does not change by the minute.
  const night = useQuery(api.overview.night, now ? { companyId, asOf: Math.floor(now / 1_800_000) * 1_800_000 } : "skip");
  const scope = useQuery(api.billing.planScope, { companyId });
  const entitlements = useEntitlements();
  const recruiterOnly = scope?.recruiterOnly === true;
  // While the Owner's own setup is on Home, the guides about setting up would list as undone what they have done.
  const setupView = useQuery(api.setup.state, role === "owner" ? { companyId } : "skip");
  const settingUp = Boolean(setupView?.workspace && setupView.setup && setupView.setup.completedAt === null && !setupView.setup.checklistDismissed);
  const recruiting = useQuery(api.recruiter.overview, recruiterOnly ? { companyId } : "skip");
  const applicants = recruiting
    ? recruiting.newApplications + recruiting.contactNeeded + recruiting.invitationsAwaitingApproval + recruiting.incompleteApplications + recruiting.awaitingScreening + recruiting.awaitingInterview + recruiting.decisionsAwaitingOwner + recruiting.offersOut + recruiting.awaitingOnboardingHandoff + recruiting.inOnboarding
    : undefined;
  const { approve, skip, approving, error, results, dismiss } = useApprove();

  function follow(link: Link) {
    if (link.kind !== "view") return open(link);
    if (link.view !== "decisions") setView(link.view === "schedule_tomorrow" ? "tomorrow" : "today");
    const part = document.getElementById(link.view === "decisions" ? "decisions" : "schedule");
    part?.scrollIntoView({ behavior: calm ? "instant" : "smooth", block: "start" });
    // It may be on screen already, where scrolling shows nothing: the part lights up, so the press is answered either way.
    part?.animate?.([{ outline: "3px solid var(--color-brand-400)", outlineOffset: "8px", borderRadius: "16px" }, { outline: "3px solid transparent", outlineOffset: "8px", borderRadius: "16px" }], { duration: 1400, easing: "ease-out" });
  }

  if (!scope || !entitlements) return <Skeleton className="h-56 rounded-2xl" />;
  return (
    <OverviewView
      activityNote={<ConversationsLine className="-mt-1 mb-3" />}
      key={companyId}
      connected={isWebSocketConnected}
      agentsWorking={
        <Suspense fallback={null}>
          {canManage(role) ? <RightNow /> : null}
          <AgentsWorking />
        </Suspense>
      }
      data={{ firstName: user?.firstName ?? null, now, timezone, today, decisions, schedule, team: team?.departments, activity, week: week?.measures, night: night?.events }}
      view={view}
      onView={setView}
      onOpen={open}
      onLink={follow}
      onApprove={(decision) => void approve(decision)}
      onSkip={skip}
      approving={approving}
      approveError={error}
      results={results}
      onDismissResult={dismiss}
      checklist={
        <>
          {recruiterOnly ? <RecruiterHomeCard applicants={applicants} /> : null}
          <MigrationBanner />
          <IntakeReview />
          {canManage(role) && !settingUp ? <GettingStarted placement="home.getting_started" compact /> : null}
        </>
      }
      attention={
        <>
          <SituationCards />
          <IssueCards place="home" />
        </>
      }
      setup={recruiterOnly ? null : <><LaunchHomeStrip /><SetupContinuation /></>}
      objectives={<TodayObjectives />}
      footer={<ReferInvitation />}
      recruiterOnly={recruiterOnly}
      access={entitlements?.agents}
    />
  );
}
