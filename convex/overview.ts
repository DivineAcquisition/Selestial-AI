/**
 * What the owner's Overview reads. Every sentence and number here is built by code from the shared
 * record, each statement points at the record behind it, and anything that is not connected yet says
 * "not set up" instead of showing a number.
 */
import { agentStage } from "./lib/sales/agentOpportunity";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { needsOneByOne, reasonsFor, type DecisionReasons } from "./lib/approvalReasons";
import { deskItem, type DeskItem } from "./lib/deskPreview";
import { companyQuery, type MemberAccess } from "./lib/builders";
import { agentVerdict } from "./lib/billing/access";
import { AGENT_PROFILES, departmentOf, DEPARTMENTS } from "./lib/departments";
import { staffing } from "./lib/dispatch/crew";
import { describeEvents, type Described } from "./lib/eventWords";
import { coverRun, type RunStep } from "./lib/dispatch/run";
import { dispatchSettings } from "./lib/dispatch/settings";
import { coverKey, jobApprovals } from "./lib/dispatch/workflow";
import { maySee, qualityTaskHidden } from "./lib/quality/cases";
import { liveTaskByKey } from "./lib/taskState";
import { isManager } from "./lib/roles";
import { AGENTS, type Agent } from "./lib/statuses";
import { addLocalDays, atLocalMinute, clock, startOfLocalDay, when } from "./lib/time";
import { localParts } from "./lib/availability";
import { memberMayUse } from "./lib/areas";
import { holds } from "./lib/finance/authority";
import { definitionOf } from "./lib/metrics/contract";
import { cohortOf } from "./lib/metrics/conversion";
import { inquiriesIn, PlaceCache, planHistories, READ_CAP, revenueRows, visitsIn } from "./lib/metrics/read";
import { cashBetween, summarizeRevenue } from "./lib/metrics/revenue";
import { clientStates, planStateOn } from "./lib/metrics/retention";

type Ctx = QueryCtx & MemberAccess;

export type RecordRef = { kind: "job"; id: Id<"jobs"> } | { kind: "approval"; id: Id<"approvals"> } | { kind: "task"; id: Id<"tasks"> };
export type Link = RecordRef | { kind: "view"; view: "schedule_today" | "schedule_tomorrow" | "decisions" };

/** confirmed: the record says so. pending: waiting on someone's answer. attention: needs a person. */
export type Statement = {
  text: string;
  certainty: "confirmed" | "pending" | "attention";
  link: Link | null;
  /** The agent on it, and where its work stands, when an agent is carrying this. */
  handling?: { agent: Agent; text: string };
};

/**
 * accepted: every required place has an accepted cleaner. partly_staffed: some places are accepted, none
 * of the rest has an offer out. awaiting_acceptance: places are open and at least one offer is out.
 */
export type VisitState = "completed" | "in_progress" | "accepted" | "partly_staffed" | "awaiting_acceptance" | "needs_coverage" | "cancelled";

/** A scheduled visit that is short at least one accepted cleaner. */
export const isUnstaffed = (state: VisitState) => state === "needs_coverage" || state === "awaiting_acceptance" || state === "partly_staffed";

export type Visit = {
  jobId: Id<"jobs">;
  startsAt: number;
  endsAt: number;
  customer: string;
  place: string;
  serviceType: string;
  state: VisitState;
  /** The first cleaner who accepted, or the one an offer is out to. Null when nobody has been asked. */
  cleaner: string | null;
  /** Everyone who accepted. A job that needs three shows three names only when three accepted. */
  crew: string[];
  /** Required and accepted are separate numbers; a visit is accepted only when they are equal. */
  requiredCrew: number;
  acceptedCrew: number;
  /** When the open offer must be answered by. */
  respondBy: number | null;
};

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export async function visitsBetween(ctx: Ctx, from: number, to: number): Promise<Visit[]> {
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", ctx.companyId).gte("startsAt", from).lt("startsAt", to))
    .take(300);
  const names = new Map<string, string>();
  const nameOf = async (id: Id<"customers"> | Id<"cleaners">) => {
    if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? "Unknown");
    return names.get(id)!;
  };
  const visits: Visit[] = [];
  for (const job of jobs) {
    const assignments = await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
      .take(50);
    const crew = assignments.filter((row) => row.status === "accepted");
    const accepted = crew[0];
    const staff = staffing(job, assignments);
    const offered = assignments.filter((row) => row.status === "offered").sort((a, b) => a.respondBy - b.respondBy)[0];
    const property = await ctx.db.get(job.propertyId);
    let state: VisitState;
    if (job.status === "completed" || job.status === "in_progress" || job.status === "cancelled") state = job.status;
    else if (staff.open === 0) state = "accepted";
    else if (offered) state = "awaiting_acceptance";
    else state = staff.accepted > 0 ? "partly_staffed" : "needs_coverage";
    const holder = accepted ?? (job.status === "scheduled" ? offered : undefined);
    const crewNames: string[] = [];
    for (const row of crew) crewNames.push(await nameOf(row.cleanerId));
    visits.push({
      jobId: job._id,
      startsAt: job.startsAt,
      endsAt: job.endsAt,
      customer: await nameOf(job.customerId),
      place: property ? (property.label ?? `${property.address.line1}, ${property.address.city}`) : "Unknown property",
      serviceType: job.serviceType,
      state,
      cleaner: holder ? await nameOf(holder.cleanerId) : null,
      crew: crewNames,
      requiredCrew: staff.required,
      acceptedCrew: staff.accepted,
      respondBy: staff.open > 0 && offered && job.status === "scheduled" ? offered.respondBy : null,
    });
  }
  return visits;
}

/** The objective a decision serves, named for the card: only one in this company. */
async function objectiveFor(ctx: Ctx, objectiveId: Id<"objectives"> | undefined): Promise<Decision["objective"]> {
  if (!objectiveId) return null;
  const objective = await ctx.db.get(objectiveId);
  return objective && objective.companyId === ctx.companyId ? { id: objective._id, title: objective.title } : null;
}

async function openDecisions(ctx: Ctx) {
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_company_status_due", (q) => q.eq("companyId", ctx.companyId).eq("status", "needs_decision"))
    .take(200);
  const pending = await ctx.db
    .query("approvals")
    .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", ctx.companyId).eq("status", "pending"))
    .take(200);
  // A task that is only waiting on one of these approvals is the same decision, shown once: as the approval.
  const covered = new Set(pending.map((row) => row.taskId).filter(Boolean));
  // Approvals belong to Owners and Managers. Office sees the tasks handed to a person, not the approval queue.
  const approvals = isManager(ctx.role) ? pending : [];
  const shown: Doc<"tasks">[] = [];
  for (const task of tasks) {
    if (covered.has(task._id)) continue;
    // A restricted Quality case's task is the Owner's, as the case is (platform review P4-069).
    if (await qualityTaskHidden(ctx, task, { role: ctx.role, memberId: ctx.member._id })) continue;
    shown.push(task);
  }
  return { approvals, tasks: shown };
}

/** Where Dispatch's work on an uncovered visit stands, in one clause. */
async function handlingOf(ctx: Ctx, jobId: Id<"jobs">): Promise<Statement["handling"]> {
  const job = await ctx.db.get(jobId);
  if (!job) return undefined;
  const task = await liveTaskByKey(ctx, ctx.companyId, coverKey(jobId));
  if (!task) return undefined;
  if (task.withPersonSince !== undefined) return { agent: "dispatch", text: "You are handling it; Dispatch is standing by." };
  if (ctx.company.pausedAgents.includes("dispatch")) return { agent: "dispatch", text: "Dispatch is paused." };
  if (task.status === "needs_decision") {
    const pending = (await jobApprovals(ctx, job)).some((row) => row.status === "pending");
    return { agent: "dispatch", text: pending ? "Dispatch proposed a cleaner and is waiting for your approval." : "Dispatch could not cover it and handed it to you." };
  }
  return { agent: "dispatch", text: "Dispatch is finding a cleaner." };
}

export const today = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    const tz = ctx.company.timezone;
    const dayStart = startOfLocalDay(args.asOf, tz);
    const tomorrowStart = addLocalDays(dayStart, 1, tz);
    const visits = await visitsBetween(ctx, dayStart, tomorrowStart);
    const tomorrow = await visitsBetween(ctx, tomorrowStart, addLocalDays(dayStart, 2, tz));
    const { approvals, tasks } = await openDecisions(ctx);

    const count = (state: VisitState) => visits.filter((visit) => visit.state === state).length;
    const live = visits.filter((visit) => visit.state !== "cancelled");
    const accepted = live.filter((visit) => !isUnstaffed(visit.state)).length;
    const deadlines = [...approvals.map((row) => row.decideBy), ...tasks.map((row) => row.dueAt)];
    const decisions = approvals.length + tasks.length;

    const briefing: Statement[] = [];
    if (live.length === 0) {
      briefing.push({ text: "No visits are scheduled today.", certainty: "confirmed", link: { kind: "view", view: "schedule_today" } });
    } else if (accepted === live.length) {
      briefing.push({
        text: live.length === 1 ? "Today's one visit has every cleaner it needs, accepted." : `All ${live.length} of today's visits have every cleaner they need, accepted.`,
        certainty: "confirmed",
        link: { kind: "view", view: "schedule_today" },
      });
    } else {
      briefing.push({
        text: `${accepted} of today's ${plural(live.length, "visit")} ${accepted === 1 ? "has" : "have"} every cleaner needed, accepted.`,
        certainty: "confirmed",
        link: { kind: "view", view: "schedule_today" },
      });
    }
    for (const visit of visits.filter((row) => row.state === "needs_coverage").slice(0, 3)) {
      briefing.push({ text: `The ${clock(visit.startsAt, tz)} visit for ${visit.customer} has no cleaner.`, certainty: "attention", link: { kind: "job", id: visit.jobId }, handling: await handlingOf(ctx, visit.jobId) });
    }
    for (const visit of visits.filter((row) => row.state === "partly_staffed").slice(0, 3)) {
      briefing.push({
        text: `The ${clock(visit.startsAt, tz)} visit for ${visit.customer} has ${visit.acceptedCrew} of ${visit.requiredCrew} cleaners accepted, and no offer out for the rest.`,
        certainty: "attention",
        link: { kind: "job", id: visit.jobId },
        handling: await handlingOf(ctx, visit.jobId),
      });
    }
    for (const visit of visits.filter((row) => row.state === "awaiting_acceptance").slice(0, 3)) {
      briefing.push({
        text: `The ${clock(visit.startsAt, tz)} visit for ${visit.customer} ${visit.requiredCrew > 1 ? `has ${visit.acceptedCrew} of ${visit.requiredCrew} cleaners accepted and ` : ""}is waiting on an answer${visit.respondBy ? `, due ${when(visit.respondBy, args.asOf, tz)}` : ""}.`,
        certainty: "pending",
        link: { kind: "job", id: visit.jobId },
        handling: { agent: "dispatch", text: "Dispatch follows up when the answer is due." },
      });
    }
    const tomorrowOpen = tomorrow.filter((row) => isUnstaffed(row.state)).length;
    if (tomorrowOpen > 0) {
      briefing.push({
        text: `Tomorrow has ${plural(tomorrowOpen, "visit")} short of an accepted cleaner.`,
        certainty: "attention",
        link: { kind: "view", view: "schedule_tomorrow" },
      });
    } else if (tomorrow.some((row) => row.state !== "cancelled")) {
      briefing.push({ text: "Every visit tomorrow has every cleaner it needs, accepted.", certainty: "confirmed", link: { kind: "view", view: "schedule_tomorrow" } });
    }
    if (decisions > 0) {
      briefing.push({
        text: `${plural(decisions, "decision")} ${decisions === 1 ? "is" : "are"} waiting for you; the earliest is due ${when(Math.min(...deadlines), args.asOf, tz)}.`,
        certainty: "attention",
        link: { kind: "view", view: "decisions" },
      });
    } else {
      briefing.push({ text: "No approvals are waiting for you.", certainty: "confirmed", link: null });
    }

    const latest = await ctx.db
      .query("events")
      .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .first();

    return {
      company: ctx.company.name,
      timezone: tz,
      /** When the record behind this briefing last changed. */
      lastChangeAt: latest?.at ?? null,
      briefing,
      indicators: {
        jobs: { total: live.length, completed: count("completed"), inProgress: count("in_progress"), upcoming: live.length - count("completed") - count("in_progress") },
        coverage: { needing: live.length, accepted, awaiting: count("awaiting_acceptance"), partly: count("partly_staffed"), uncovered: count("needs_coverage") },
        decisions: { count: decisions, nextDeadline: deadlines.length > 0 ? Math.min(...deadlines) : null },
        // Payments are not built. The screen says so instead of showing an amount.
        payments: { state: "not_set_up" as const },
      },
    };
  },
});

export const schedule = companyQuery({
  args: { asOf: v.number(), view: v.union(v.literal("today"), v.literal("tomorrow"), v.literal("week")) },
  handler: async (ctx, args) => {
    const tz = ctx.company.timezone;
    const todayStart = startOfLocalDay(args.asOf, tz);
    const from = args.view === "tomorrow" ? addLocalDays(todayStart, 1, tz) : todayStart;
    const days = args.view === "week" ? 7 : 1;
    const dayStarts = Array.from({ length: days }, (_, index) => addLocalDays(from, index, tz));
    const to = addLocalDays(from, days, tz);
    return { timezone: tz, from, to, dayStarts, visits: await visitsBetween(ctx, from, to) };
  },
});

async function aboutContext(ctx: Ctx, about: Doc<"tasks">["about"], asOf: number): Promise<{ label: string; value: string; ref: RecordRef | null }[]> {
  if (!about) return [];
  const tz = ctx.company.timezone;
  const jobContext = async (jobId: Id<"jobs">) => {
    const job = await ctx.db.get(jobId);
    if (!job || job.companyId !== ctx.companyId) return [];
    const customer = await ctx.db.get(job.customerId);
    return [
      { label: "Visit", value: `${when(job.startsAt, asOf, tz)} · ${job.serviceType}`, ref: { kind: "job" as const, id: job._id } },
      { label: "Customer", value: customer?.name ?? "Unknown", ref: null },
    ];
  };
  if (about.table === "jobs") return jobContext(about.id);
  if (about.table === "assignments") {
    const assignment = await ctx.db.get(about.id);
    if (!assignment || assignment.companyId !== ctx.companyId) return [];
    const cleaner = await ctx.db.get(assignment.cleanerId);
    return [...(await jobContext(assignment.jobId)), { label: "Cleaner", value: cleaner?.name ?? "Unknown", ref: null }];
  }
  const doc = await ctx.db.get(about.id);
  if (!doc || doc.companyId !== ctx.companyId) return [];
  if (about.table === "customers") return [{ label: "Customer", value: (doc as Doc<"customers">).name, ref: null }];
  if (about.table === "cleaners") return [{ label: "Cleaner", value: (doc as Doc<"cleaners">).name, ref: null }];
  if (about.table === "salesOpportunities") {
    const opportunity = doc as Doc<"salesOpportunities">;
    const customer = opportunity.customerId ? await ctx.db.get(opportunity.customerId) : null;
    return [
      { label: "Prospect", value: customer?.name ?? opportunity.title, ref: null },
      { label: "Stage", value: agentStage(opportunity).replace(/_/g, " "), ref: null },
    ];
  }
  if (about.table !== "properties") return [];
  const property = doc as Doc<"properties">;
  return [{ label: "Property", value: property.label ?? property.address.line1, ref: null }];
}

export type Decision = {
  ref: RecordRef;
  agent: Agent;
  agentName: string;
  department: string;
  title: string;
  /** The problem, in the agent's words. */
  situation: string;
  /** The specific proposed action. Null when the agent has no proposal and a person must choose. */
  recommended: string | null;
  authorizes: string | null;
  ifWaiting: string | null;
  deadline: number;
  context: { label: string; value: string; ref: RecordRef | null }[];
  /** The objective whose work asked for this decision, when one did. */
  objective: { id: Id<"objectives">; title: string } | null;
  /** True when this person may approve, change or skip it. */
  canDecide: boolean;
  /** True when approving carries the action out, not only records the decision. */
  carriesOut: boolean;
  /** The agent's work so far on the visit this is about, step by step. Empty when it is not about a visit. */
  run: RunStep[];
  /** The reasons offered for skipping or taking over a proposal. Null for a task a person must decide. */
  reasons: DecisionReasons | null;
  /** Prices, refunds above the limit and hiring outcomes: decided one at a time, never in bulk. */
  oneByOne: boolean;
  /** The message, price, visit, interview or offer itself, when the proposal has one. */
  shows: DeskItem | null;
};

async function runFor(ctx: Ctx, agent: Agent, about: Doc<"tasks">["about"], asOf: number): Promise<RunStep[]> {
  if (agent !== "dispatch" || about?.table !== "jobs") return [];
  const job = await ctx.db.get(about.id);
  return job && job.companyId === ctx.companyId ? coverRun(ctx, ctx.company, job, asOf) : [];
}

export const decisions = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args): Promise<Decision[]> => {
    const { approvals, tasks } = await openDecisions(ctx);
    const items: Decision[] = [];
    for (const approval of approvals) {
      const context = await aboutContext(ctx, approval.about, args.asOf);
      if (approval.proposal?.kind === "offer_assignment") {
        const cleaner = await ctx.db.get(approval.proposal.cleanerId);
        if (cleaner && !context.some((row) => row.label === "Cleaner")) context.push({ label: "Cleaner", value: cleaner.name, ref: null });
      }
      items.push({
        ref: { kind: "approval", id: approval._id },
        agent: approval.agent,
        agentName: AGENT_PROFILES[approval.agent].name,
        department: departmentOf(approval.agent).name,
        title: approval.summary,
        situation: approval.reason,
        recommended: approval.summary,
        authorizes: approval.authorizes ?? null,
        ifWaiting: approval.ifWaiting ?? null,
        deadline: approval.decideBy,
        context,
        canDecide: true,
        carriesOut: Boolean(approval.proposal),
        run: await runFor(ctx, approval.agent, approval.about, args.asOf),
        reasons: reasonsFor(approval),
        oneByOne: needsOneByOne(approval),
        shows: await deskItem(ctx, approval, args.asOf),
        objective: await objectiveFor(ctx, approval.objective?.objectiveId),
      });
    }
    for (const task of tasks) {
      items.push({
        ref: { kind: "task", id: task._id },
        agent: task.agent,
        agentName: AGENT_PROFILES[task.agent].name,
        department: departmentOf(task.agent).name,
        title: task.title,
        situation: task.openQuestion ?? "This task was handed to a person.",
        recommended: null,
        authorizes: null,
        ifWaiting: null,
        deadline: task.dueAt,
        context: await aboutContext(ctx, task.about, args.asOf),
        canDecide: true,
        carriesOut: false,
        run: await runFor(ctx, task.agent, task.about, args.asOf),
        reasons: null,
        oneByOne: false,
        shows: null,
        objective: null,
      });
    }
    return items.sort((a, b) => a.deadline - b.deadline);
  },
});

/** The count behind the badge that follows the owner to every page. */
export const decisionCount = companyQuery({
  args: {},
  handler: async (ctx) => {
    const { approvals, tasks } = await openDecisions(ctx);
    return approvals.length + tasks.length;
  },
});

const DAY = 24 * 60 * 60 * 1000;

/**
 * The facts behind the sidebar's badges: things a person can act on, counted from the record. A badge
 * is never a count of messages sent or of activity.
 */
export const sidebar = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    const { approvals, tasks } = await openDecisions(ctx);
    const ahead = await visitsBetween(ctx, args.asOf, args.asOf + dispatchSettings(ctx.company).lookAheadDays * DAY);
    const unfilled = ahead.filter((visit) => visit.state === "needs_coverage" || visit.state === "partly_staffed");
    const work = await agentWork(ctx, "dispatch");
    const salesWork = await agentWork(ctx, "sales");
    const salesRunning = await ctx.db
      .query("salesRuns")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "running"))
      .take(20);
    const careCases = async (status: "needs_attention" | "needs_context" | "action_underway" | "waiting_on_customer" | "monitoring") =>
      ctx.db
        .query("retentionCases")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status))
        .take(200);
    const [careAttention, careContext, careUnderway, careWaiting, careMonitoring] = await Promise.all([careCases("needs_attention"), careCases("needs_context"), careCases("action_underway"), careCases("waiting_on_customer"), careCases("monitoring")]);
    const careWithPerson = [...careAttention, ...careContext];
    // Quality: only cases this person may see, so a restricted case is not hinted at by a count.
    const qualityStage = async (stage: "needs_decision" | "needs_context" | "investigating" | "action_underway" | "verifying") =>
      (await ctx.db.query("qualityCases").withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", stage)).take(200)).filter((row) => maySee(row, { role: ctx.role, memberId: ctx.member._id }));
    const [qDecision, qContext, qInvestigating, qUnderway, qVerifying] = await Promise.all([qualityStage("needs_decision"), qualityStage("needs_context"), qualityStage("investigating"), qualityStage("action_underway"), qualityStage("verifying")]);
    const qReviews = await ctx.db.query("qualityReviews").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "needs_decision")).take(200);
    const qOpen = [...qDecision, ...qContext, ...qInvestigating, ...qUnderway, ...qVerifying];
    const careStatus = async (status: "new" | "in_progress" | "waiting_customer" | "waiting_team" | "waiting_owner") => ctx.db.query("careRequests").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(200);
    const [cNew, cProgress, cClient, cTeam, cOwner] = await Promise.all([careStatus("new"), careStatus("in_progress"), careStatus("waiting_customer"), careStatus("waiting_team"), careStatus("waiting_owner")]);
    const cOpen = [...cNew, ...cProgress, ...cClient, ...cTeam, ...cOwner];
    return {
      /** Approvals and handed-over tasks waiting on this person. */
      decisions: approvals.length + tasks.length,
      dispatch: {
        paused: ctx.company.pausedAgents.includes("dispatch"),
        withYou: work.counts.needsDecision,
        inProgress: work.counts.open,
        waiting: work.counts.waiting,
        /** Visits Dispatch is looking at that nobody has been asked to take. */
        unfilled: unfilled.length,
        /** Of those, the ones that start within a day. */
        unfilledWithinDay: unfilled.filter((visit) => visit.startsAt < args.asOf + DAY).length,
        /** Visits with an offer out and no answer yet. */
        awaitingAnswer: ahead.filter((visit) => visit.state === "awaiting_acceptance").length,
      },
      sales: {
        paused: ctx.company.pausedAgents.includes("sales"),
        /** Opportunities whose next step is a person's. */
        withYou: salesWork.counts.needsDecision,
        /** Opportunities the agent is working on at this moment: a run is in progress. */
        running: salesRunning.length,
        /** Opportunities waiting on a customer's reply. */
        waiting: salesWork.counts.waiting,
      },
      retention: {
        paused: ctx.company.pausedAgents.includes("retention"),
        /** Safety, damage, theft or staff-conduct concerns nobody has taken yet. */
        serious: careWithPerson.filter((row) => row.serious && !row.heldBy).length,
        /** Customer cases whose next step is a person's. */
        withYou: careWithPerson.length,
        /** Open cases whose commitment to the customer has passed its deadline. */
        overdue: [...careWithPerson, ...careUnderway].filter((row) => row.dueAt < args.asOf).length,
        /** Cases with a step being carried out now: a visit booked, a handoff out. */
        underway: careUnderway.length,
        /** Cases waiting on the customer's answer or on the next service. */
        waiting: careWaiting.length + careMonitoring.length,
      },
      quality: {
        paused: ctx.company.pausedAgents.includes("quality"),
        /** Serious concerns still waiting for the Owner's decision. */
        serious: qOpen.filter((row) => row.serious && !row.serious.decision).length,
        /** Cases and completion reviews whose next step is a person's. */
        withYou: qDecision.length + qReviews.length,
        /** Open cases past their due time. */
        overdue: qOpen.filter((row) => row.dueAt < args.asOf).length,
        /** Cases being investigated, corrected or verified. */
        underway: qInvestigating.length + qUnderway.length + qVerifying.length,
        /** Cases waiting on evidence or an account. */
        waiting: qContext.length,
      },
      care: {
        paused: ctx.company.pausedAgents.includes("customer-care"),
        /** Urgent requests nobody has taken. */
        urgent: cOpen.filter((row) => row.urgency === "urgent" && row.owner.kind !== "member").length,
        /** Requests waiting on a person. */
        withYou: cOwner.length,
        /** Requests whose promised update time has passed. */
        overdue: cOpen.filter((row) => row.promised && row.promised.by < args.asOf).length,
        underway: cNew.length + cProgress.length,
        waiting: cClient.length + cTeam.length,
      },
    };
  },
});

export type AgentState = "not_built" | "paused" | "needs_you" | "waiting" | "working" | "clear";
export type WorkLine = {
  taskId: Id<"tasks">;
  title: string;
  status: "open" | "waiting" | "needs_decision";
  nextAction: string | null;
  dueAt: number;
  waitingOn: string | null;
  followUpAt: number | null;
};

async function agentWork(ctx: Ctx, agent: Agent) {
  const read = async (status: "open" | "waiting" | "needs_decision") => {
    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_company_agent_status", (q) => q.eq("companyId", ctx.companyId).eq("agent", agent).eq("status", status))
      .take(200);
    if (agent !== "quality" || ctx.role === "owner") return tasks;
    // Match the decision queue before computing task counts, lines or department summaries.
    const viewer = { role: ctx.role, memberId: ctx.member._id };
    const hidden = await Promise.all(tasks.map(task => qualityTaskHidden(ctx, task, viewer)));
    return tasks.filter((_, index) => !hidden[index]);
  };
  const [open, waiting, needsDecision] = [await read("open"), await read("waiting"), await read("needs_decision")];
  const profile = AGENT_PROFILES[agent];
  let state: AgentState;
  if (!profile.built) state = "not_built";
  else if (ctx.company.pausedAgents.includes(agent)) state = "paused";
  else if (needsDecision.length > 0) state = "needs_you";
  else if (open.length > 0) state = "working";
  else if (waiting.length > 0) state = "waiting";
  else state = "clear";
  const line = (task: Doc<"tasks">): WorkLine => ({
    taskId: task._id,
    title: task.title,
    status: task.status as WorkLine["status"],
    nextAction: task.nextAction ?? null,
    dueAt: task.dueAt,
    waitingOn: task.waitingOn ?? null,
    followUpAt: task.followUpAt ?? null,
  });
  const lines = [
    ...needsDecision.sort((a, b) => a.dueAt - b.dueAt),
    ...open.sort((a, b) => a.dueAt - b.dueAt),
    ...waiting.sort((a, b) => (a.followUpAt ?? 0) - (b.followUpAt ?? 0)),
  ].map(line);
  return {
    agent,
    name: profile.name,
    responsibility: profile.responsibility,
    state,
    counts: { open: open.length, waiting: waiting.length, needsDecision: needsDecision.length },
    lines,
  };
}

function summarize(agents: Awaited<ReturnType<typeof agentWork>>[]): string {
  const built = agents.filter((agent) => agent.state !== "not_built");
  if (built.length === 0) return "No agent is working here yet.";
  const total = (key: "open" | "waiting" | "needsDecision") => built.reduce((sum, agent) => sum + agent.counts[key], 0);
  const parts: string[] = [];
  if (total("needsDecision") > 0) parts.push(`${plural(total("needsDecision"), "item")} ${total("needsDecision") === 1 ? "needs" : "need"} your decision`);
  if (total("open") > 0) parts.push(`${total("open")} open`);
  if (total("waiting") > 0) parts.push(`${total("waiting")} waiting on a response`);
  const paused = built.filter((agent) => agent.state === "paused").map((agent) => agent.name);
  if (paused.length > 0) parts.push(`${paused.join(" and ")} paused`);
  if (parts.length === 0) return "Nothing open right now.";
  const sentence = parts.join("; ");
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`;
}

/** Departments with the agents inside them and the actual state of their work. */
export const team = companyQuery({
  args: {},
  handler: async (ctx) => {
    const out = [];
    for (const department of DEPARTMENTS) {
      const agents = [];
      for (const agent of department.agents) agents.push(await agentWork(ctx, agent));
      out.push({ id: department.id, name: department.name, purpose: department.purpose, summary: summarize(agents), agents });
    }
    return { timezone: ctx.company.timezone, departments: out };
  },
});

export type Measure = {
  key: string;
  label: string;
  why: string;
  /**
   * not_set_up: the part of the product that would know this is not built or not connected.
   * restricted: the person's access does not include it; no value is sent.
   * incomplete: the read was cut short; the value is a lower bound and is not compared.
   */
  state: "measured" | "not_set_up" | "restricted" | "incomplete";
  kind: "count" | "cents" | "rate";
  value: number | null;
  previous: number | null;
  /** For a rate: the counts it is made of, summed before dividing. */
  numerator?: number | null;
  denominator?: number | null;
  previousNumerator?: number | null;
  previousDenominator?: number | null;
  /** The measure's definition in the shared contract (convex/lib/metrics/contract.ts), when it has one. */
  definition?: { id: string; version: number };
  /** What the number leaves out, in words. */
  limitation: string | null;
};

/**
 * The compact weekly view: the last seven days against the seven before. Calculated by the same library as the
 * Performance dashboard (convex/lib/metrics), from complete indexed reads: an inquiry is found by when it arrived, so a
 * later update never moves it out of its week, and a read that would be cut short says so instead of passing for a
 * total. Cash is the Owner's (Finance); anyone else gets "restricted" and no figure.
 */
export const week = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    const tz = ctx.company.timezone;
    const tomorrowStart = addLocalDays(startOfLocalDay(args.asOf, tz), 1, tz);
    const thisFrom = addLocalDays(tomorrowStart, -7, tz);
    const lastFrom = addLocalDays(tomorrowStart, -14, tz);
    const thisWeek = { from: thisFrom, to: tomorrowStart };
    const lastWeek = { from: lastFrom, to: thisFrom };
    const places = new PlaceCache(ctx, ctx.companyId);
    const none = new Set<string>();
    const completedRead = await visitsIn(ctx, ctx.companyId, "completed", thisWeek.from, thisWeek.to);
    const completedPrevRead = await visitsIn(ctx, ctx.companyId, "completed", lastWeek.from, lastWeek.to);
    const done = summarizeRevenue(await revenueRows(completedRead.rows, places, none));
    const donePrev = summarizeRevenue(await revenueRows(completedPrevRead.rows, places, none));
    const visitsComplete = completedRead.complete && completedPrevRead.complete;
    const cut = (what: string) => `More than ${READ_CAP.toLocaleString("en-US")} ${what}: the figure is the first ${READ_CAP.toLocaleString("en-US")} and is not compared.`;

    const upcoming = await visitsBetween(ctx, args.asOf, addLocalDays(tomorrowStart, 7, tz));
    const gaps = upcoming.filter((visit) => isUnstaffed(visit.state)).length;

    // Conversion: a cohort rate, booked out of eligible, with the comparison cohort observed for the same time.
    const inquiries = await inquiriesIn(ctx, ctx.companyId, thisWeek);
    const inquiriesPrev = await inquiriesIn(ctx, ctx.companyId, lastWeek);
    const cohort = cohortOf(inquiries.rows, args.asOf);
    const cohortPrev = cohortOf(inquiriesPrev.rows, lastWeek.to + Math.max(0, args.asOf - thisWeek.to));

    // Recurring: distinct clients, from both plan systems. Plan counts are a separate diagnostic.
    const plans = await planHistories(ctx, ctx.companyId);
    const today = localParts(args.asOf, tz).day;
    const clientsNow = [...clientStates(plans.rows, today).values()].filter((state) => state === "active").length;
    const plansNow = plans.rows.filter((plan) => planStateOn(plan, today) === "active").length;

    let openIssues = 0;
    for (const status of ["needs_context", "needs_attention", "action_underway", "waiting_on_customer", "monitoring"] as const) {
      openIssues += (await ctx.db.query("retentionCases").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(READ_CAP)).filter((row) => row.kind === "recovery").length;
    }

    // Cash: the Owner's Finance figure, from the Finance records themselves.
    let cashMeasure: Measure;
    if (!(holds(ctx.role, "read") && memberMayUse(ctx.member, ctx.role, "finance"))) {
      cashMeasure = { key: "cash", label: "Cash collected", why: "Money actually received, less refunds.", state: "restricted", kind: "cents", value: null, previous: null, limitation: "Finance figures are the Owner's." };
    } else {
      const payments = await ctx.db.query("payments").withIndex("by_company_succeeded", (q) => q.eq("companyId", ctx.companyId).gte("succeededAt", lastWeek.from).lt("succeededAt", thisWeek.to)).take(READ_CAP + 1);
      const refunds = await ctx.db.query("refunds").withIndex("by_company_settled", (q) => q.eq("companyId", ctx.companyId).gte("settledAt", lastWeek.from).lt("settledAt", thisWeek.to)).take(READ_CAP + 1);
      const pay = payments.slice(0, READ_CAP).map((p) => ({ id: p._id, amountCents: p.amountCents, status: p.status, succeededAt: p.succeededAt ?? null }));
      const ref = refunds.slice(0, READ_CAP).map((r) => ({ id: r._id, amountCents: r.amountCents, status: r.status, settledAt: r.settledAt ?? null }));
      const stripe = await ctx.db.query("stripeAccounts").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).first();
      const square = await ctx.db.query("squareConnections").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).first();
      const anyPayment = await ctx.db.query("payments").withIndex("by_company_succeeded", (q) => q.eq("companyId", ctx.companyId).gt("succeededAt", 0)).first();
      const ready = Boolean(stripe?.accountId) || square?.status === "ready" || anyPayment !== null;
      const now = cashBetween(pay, ref, thisWeek.from, thisWeek.to);
      const before = cashBetween(pay, ref, lastWeek.from, lastWeek.to);
      const complete = payments.length <= READ_CAP && refunds.length <= READ_CAP;
      cashMeasure = ready
        ? { key: "cash", label: "Cash collected", why: "Money actually received, less refunds, by the day each settled.", state: complete ? "measured" : "incomplete", kind: "cents", value: now.netCents, previous: complete ? before.netCents : null, definition: { id: "net_collections", version: definitionOf("net_collections").version }, limitation: complete ? (now.pendingCount ? `${plural(now.pendingCount, "payment")} still processing ${now.pendingCount === 1 ? "is" : "are"} not counted.` : null) : cut("payments") }
        : { key: "cash", label: "Cash collected", why: "Money actually received.", state: "not_set_up", kind: "cents", value: null, previous: null, limitation: "No payment processor is connected and no payment has been recorded. A payment recorded by hand counts." };
    }

    const left: string[] = [];
    if (done.unpricedVisits) left.push(`${plural(done.unpricedVisits, "completed visit")} without a price ${done.unpricedVisits === 1 ? "is" : "are"} left out`);
    if (done.correctionVisits) left.push(`${plural(done.correctionVisits, "correction visit")} ${done.correctionVisits === 1 ? "is" : "are"} not revenue`);
    const measures: Measure[] = [
      { key: "completed_visits", label: "Completed visits", why: "Work actually delivered.", state: visitsComplete ? "measured" : "incomplete", kind: "count", value: done.completedVisits, previous: visitsComplete ? donePrev.completedVisits : null, definition: { id: "completed_visits", version: definitionOf("completed_visits").version }, limitation: visitsComplete ? null : cut("completed visits") },
      {
        key: "completed_revenue",
        label: "Completed service revenue",
        why: "Value of work actually delivered. This is not cash collected.",
        state: visitsComplete ? "measured" : "incomplete",
        kind: "cents",
        value: done.revenueCents,
        previous: visitsComplete ? donePrev.revenueCents : null,
        definition: { id: "completed_revenue", version: definitionOf("completed_revenue").version },
        limitation: visitsComplete ? (left.length ? `${left.join("; ")}.` : null) : cut("completed visits"),
      },
      { key: "coverage_gaps", label: "Coverage gaps", why: "Visits in the next seven days short of an accepted cleaner.", state: "measured", kind: "count", value: gaps, previous: null, limitation: upcoming.length >= 300 ? "Only the next 300 visits were checked." : null },
      {
        key: "conversion",
        label: "Inquiry conversion",
        why: "Inquiries received in the period that reached a confirmed booking. A quote sent or accepted is not a booking.",
        state: inquiries.complete && inquiriesPrev.complete ? "measured" : "incomplete",
        kind: "rate",
        value: cohort.eligible ? cohort.booked / cohort.eligible : null,
        previous: cohortPrev.eligible ? cohortPrev.booked / cohortPrev.eligible : null,
        numerator: cohort.booked,
        denominator: cohort.eligible,
        previousNumerator: cohortPrev.booked,
        previousDenominator: cohortPrev.eligible,
        definition: { id: "inquiry_conversion", version: definitionOf("inquiry_conversion").version },
        limitation: `${cohort.booked} booked of ${plural(cohort.eligible, "eligible inquiry", "eligible inquiries")}.${cohort.open ? ` ${plural(cohort.open, "inquiry", "inquiries")} still open may yet book.` : ""}`,
      },
      cashMeasure,
      {
        key: "recurring",
        label: "Recurring clients",
        why: "Distinct clients with an active recurring plan today.",
        state: plans.complete ? "measured" : "incomplete",
        kind: "count",
        value: clientsNow,
        previous: null,
        limitation: `${plural(plansNow, "active plan")} across both plan systems; one client can have several. Paused clients are not counted.`,
      },
      {
        key: "issues",
        label: "Customer issues unresolved",
        why: "Service problems that could damage retention.",
        state: "measured",
        kind: "count",
        value: openIssues,
        previous: null,
        limitation: "Open recovery cases in Retention. A customer who has not reported a problem is not thereby satisfied.",
      },
    ];
    return { from: thisFrom, to: tomorrowStart, previousFrom: lastFrom, measures };
  },
});

/** Every agent, for the AI Team page: what it is responsible for, where it sits, and what it is doing. */
export const agents = companyQuery({
  args: {},
  handler: async (ctx) => {
    const out = [];
    for (const agent of AGENTS) {
      const work = await agentWork(ctx, agent);
      const done = await ctx.db
        .query("tasks")
        .withIndex("by_company_agent_status", (q) => q.eq("companyId", ctx.companyId).eq("agent", agent).eq("status", "done"))
        .order("desc")
        .take(5);
      const department = departmentOf(agent);
      out.push({
        ...work,
        completion: AGENT_PROFILES[agent].completion,
        department: { id: department.id, name: department.name },
        // Whether the company's plan and the release schedule let this agent work, kept apart from paused.
        access: agentVerdict(ctx.company, agent),
        recentOutcomes: done.map((task) => ({ taskId: task._id, title: task.title, outcome: task.outcome ?? "", closedAt: task.closedAt ?? null })),
      });
    }
    return { timezone: ctx.company.timezone, canPause: ctx.role === "owner", agents: out };
  },
});

/** The night Home's morning header looks back on: from 6 PM the evening before, and never past 7 AM. */
const NIGHT_FROM = 18 * 60;
const NIGHT_TO = 7 * 60;
/** Home shows it from 4 AM until noon, when the night is still news. */
const MORNING = { from: 4 * 60, to: 12 * 60 };
/** One line for each agent, and room for four of them on the arc. */
const NIGHT_LINES = 4;
const NIGHT_READ = 200;

/**
 * What the agents did while the office was closed, for Home's header in the morning: each agent's latest event of the
 * night, oldest first. Only events the record has words for; an event a person, the system or an integration made is
 * not an agent's work. Null outside the morning, and null when no agent did anything, so a quiet night is never
 * dressed up as a busy one.
 */
export const night = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args): Promise<{ from: number; to: number; events: Described[] } | null> => {
    const tz = ctx.company.timezone;
    const { minute } = localParts(args.asOf, tz);
    if (minute < MORNING.from || minute >= MORNING.to) return null;
    const today = startOfLocalDay(args.asOf, tz);
    const from = atLocalMinute(addLocalDays(today, -1, tz), NIGHT_FROM, tz);
    const to = atLocalMinute(today, NIGHT_TO, tz);
    const rows = await ctx.db
      .query("events")
      .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId).gte("at", from).lt("at", Math.min(to, args.asOf)))
      .order("desc")
      .take(NIGHT_READ);
    const events: Described[] = [];
    // Described a few at a time, so a busy night reads the records behind four lines and not two hundred.
    const seen = new Set<string>();
    for (const row of rows) {
      if (events.length === NIGHT_LINES) break;
      if (row.actor.kind !== "agent" || seen.has(row.actor.agent)) continue;
      const [event] = await describeEvents(ctx, ctx.company, [row], args.asOf);
      if (!event?.described) continue;
      seen.add(row.actor.agent);
      events.push(event);
    }
    return events.length ? { from, to, events: events.reverse() } : null;
  },
});

/**
 * Where Home opens for this person: Today, or the Performance dashboard if they chose it as their own starting view
 * (convex/performance.ts saveView). Read here, outside the Reporting area, so a member without Reporting still gets
 * Today and no switch, rather than a refusal. Another member's choice never moves this one.
 */
export const landing = companyQuery({
  args: {},
  handler: async (ctx) => {
    const reporting = memberMayUse(ctx.member, ctx.role, "reporting");
    if (!reporting) return { landing: "today" as const, performance: false };
    const row = await ctx.db.query("performanceViews").withIndex("by_company_member", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id)).unique();
    return { landing: row?.landing ?? ("today" as const), performance: true };
  },
});
