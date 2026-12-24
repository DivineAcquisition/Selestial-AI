"use client";

import { IntakeReview } from "@/components/app/intake/review";
import { MigrationBanner } from "@/components/app/migration/entry";
import { SetupContinuation } from "@/components/app/setup/checklist";
import { GettingStarted } from "@/components/app/tutorials/setup-help";
import { useUser } from "@clerk/nextjs";
import { useConvexConnectionState, useMutation, useQuery } from "convex/react";
import { Suspense, useState } from "react";

import { IssueCards } from "@/components/app/issues/issue-cards";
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
  const [approving, setApproving] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  async function approve(decision: Decision) {
    if (decision.ref.kind !== "approval") return;
    setApproving(decision.ref.id);
    setError(null);
    try {
      await decide({ companyId, approvalId: decision.ref.id, decision: "approved" });
    } catch (caught) {
      setError({ id: decision.ref.id, message: messageOf(caught) });
    } finally {
      setApproving(null);
    }
  }
  /** Skipping from a card: the reason picker shows any refusal itself. */
  async function skip(decision: Decision, picked: PickedReason) {
    if (decision.ref.kind !== "approval") return;
    await decide({ companyId, approvalId: decision.ref.id, decision: "skipped", ...picked });
  }
  return { approve, skip, approving, error };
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
  const { approve, skip, approving, error } = useApprove();

  function follow(link: Link) {
    if (link.kind !== "view") return open(link);
    if (link.view === "decisions") return document.getElementById("decisions")?.scrollIntoView({ behavior: calm ? "instant" : "smooth", block: "start" });
    setView(link.view === "schedule_tomorrow" ? "tomorrow" : "today");
    document.getElementById("schedule")?.scrollIntoView({ behavior: calm ? "instant" : "smooth", block: "start" });
  }

  if (!scope || !entitlements) return <Skeleton className="h-56 rounded-2xl" />;
  return (
    <OverviewView
      key={companyId}
      connected={isWebSocketConnected}
      agentsWorking={
        <Suspense fallback={null}>
          {canManage(role) ? <RightNow /> : null}
          <AgentsWorking />
        </Suspense>
      }
      data={{ firstName: user?.firstName ?? null, now, timezone, today, decisions, schedule, team: team?.departments, activity, week: week?.measures }}
      view={view}
      onView={setView}
      onOpen={open}
      onLink={follow}
      onApprove={(decision) => void approve(decision)}
      onSkip={skip}
      approving={approving}
      approveError={error}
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
      setup={recruiterOnly ? null : <SetupContinuation />}
      objectives={<TodayObjectives />}
      footer={<ReferInvitation />}
      recruiterOnly={recruiterOnly}
      access={entitlements?.agents}
    />
  );
}
