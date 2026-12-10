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
import { companyQuery, type MemberAccess } from "./lib/builders";
import { agentVerdict, verifiedPlan } from "./lib/billing/access";
import { isFullPlan } from "./lib/billing/catalog";
import { AGENT_PROFILES, departmentOf, DEPARTMENTS } from "./lib/departments";
import { staffing } from "./lib/dispatch/crew";
import { coverRun, type RunStep } from "./lib/dispatch/run";
import { dispatchSettings } from "./lib/dispatch/settings";
import { coverKey, jobApprovals } from "./lib/dispatch/workflow";
import { maySee, qualityTaskHidden } from "./lib/quality/cases";
import { STAGES as APPLICATION_STAGES, type Stage as ApplicationStage } from "./lib/recruiter/schema";
import { memberMayUse, type Area } from "./lib/areas";
import { ownerCard } from "./lib/operations/owner";
import { liveTaskByKey } from "./lib/taskState";
import { isManager } from "./lib/roles";
import { AGENTS, type Agent } from "./lib/statuses";
import { addLocalDays, clock, startOfLocalDay, when } from "./lib/time";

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

async function visitsBetween(ctx: Ctx, from: number, to: number): Promise<Visit[]> {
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
      briefing.push({ text: "Nothing is waiting on your decision.", certainty: "confirmed", link: null });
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
  /**
   * The open situation this decision belongs to (convex/intelligence), when there is one. Home shows it once, on the
   * situation's card, and not again under Needs you; the Approvals page lists it with the situation named.
   */
  partOf: { id: Id<"situations">; title: string } | null;
};

/** Open situations' owner tasks, so a decision that is part of one is shown once. */
async function situationTasks(ctx: Ctx): Promise<Map<string, { id: Id<"situations">; title: string }>> {
  const open = await ctx.db
    .query("situations")
    .withIndex("by_company_status_seen", (q) => q.eq("companyId", ctx.companyId).eq("status", "open"))
    .take(50);
  const byTask = new Map<string, { id: Id<"situations">; title: string }>();
  for (const row of open) if (row.ownerTaskId) byTask.set(row.ownerTaskId, { id: row._id, title: row.title });
  return byTask;
}

async function runFor(ctx: Ctx, agent: Agent, about: Doc<"tasks">["about"], asOf: number): Promise<RunStep[]> {
  if (agent !== "dispatch" || about?.table !== "jobs") return [];
  const job = await ctx.db.get(about.id);
  return job && job.companyId === ctx.companyId ? coverRun(ctx, ctx.company, job, asOf) : [];
}

export const decisions = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args): Promise<Decision[]> => {
    const { approvals, tasks } = await openDecisions(ctx);
    const partOf = await situationTasks(ctx);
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
        partOf: approval.taskId ? (partOf.get(approval.taskId) ?? null) : null,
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
        partOf: partOf.get(task._id) ?? null,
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

// ── Business health ───────────────────────────────────────────────────────────────────────────────

/** Rows read per status for a health count. A count that reaches it is shown as "N+". */
const HEALTH_CAP = 500;

export type HealthRow = {
  key: "sales" | "coverage" | "recruiting" | "customers" | "quality" | "systems";
  label: string;
  /** The headline, counted from the record. */
  value: string;
  /** What is behind it, in one clause. Null when the headline says it all. */
  detail: string | null;
  /** attention: a person has a step to take, or something is late or short. ok: nothing is waiting on anyone here. */
  tone: "ok" | "attention";
  /** Where the page behind it is: a navigation destination id (src/lib/app/navigation.ts), or a settings path. */
  to: { nav: string } | { href: string };
};

/** Whether Home shows this agent's part of the business: the plan includes the agent and this person works in its area. */
function covers(ctx: Ctx, agent: Agent, area: Area = "operations"): boolean {
  return agentVerdict(ctx.company, agent).ok && memberMayUse(ctx.member, ctx.role, area);
}

/** A count from reads bounded by HEALTH_CAP. It reads "N+" when any read came back full, so a big number is never shown short. */
function tally() {
  let n = 0;
  let full = false;
  return {
    /** `read` is how many rows the read returned, when `rows` is a filtered part of them. */
    add<T>(rows: T[], read = rows.length): T[] {
      n += rows.length;
      if (read >= HEALTH_CAP) full = true;
      return rows;
    },
    get n() {
      return n;
    },
    get words() {
      return `${n}${full ? "+" : ""}`;
    },
  };
}

/** Applications in each stage that is still in progress (not withdrawn or closed). */
async function applicantCounts(ctx: Ctx): Promise<{ byStage: Record<ApplicationStage, number>; active: ReturnType<typeof tally> }> {
  const byStage = Object.fromEntries(APPLICATION_STAGES.map((stage) => [stage, 0])) as Record<ApplicationStage, number>;
  const active = tally();
  for (const stage of APPLICATION_STAGES) {
    if (stage === "withdrawn" || stage === "closed") continue;
    const rows = await ctx.db
      .query("applications")
      .withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", stage))
      .take(HEALTH_CAP);
    byStage[stage] = active.add(rows).length;
  }
  return { byStage, active };
}

/**
 * The state of each part of the business this company has and this person works in, one row each, counted from the
 * record. A part the plan does not include is left out rather than shown as zero; nothing here is estimated.
 */
export const health = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args): Promise<HealthRow[]> => {
    const rows: HealthRow[] = [];
    const withYou = async (agent: Agent) =>
      (
        await ctx.db
          .query("tasks")
          .withIndex("by_company_agent_status", (q) => q.eq("companyId", ctx.companyId).eq("agent", agent).eq("status", "needs_decision"))
          .take(HEALTH_CAP)
      ).length;

    if (covers(ctx, "sales")) {
      const stage = (name: "new" | "qualifying" | "quoting") =>
        ctx.db
          .query("salesOpportunities")
          .withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", name))
          .take(HEALTH_CAP);
      const open = tally();
      open.add(await stage("new"));
      open.add(await stage("qualifying"));
      const quotesOut = open.add(await stage("quoting")).filter((row) => row.milestone === "quote_sent").length;
      const yours = await withYou("sales");
      rows.push({
        key: "sales",
        label: "Sales",
        value: open.n === 0 ? "No open opportunities" : `${open.words} open ${open.n === 1 ? "opportunity" : "opportunities"}`,
        detail: yours > 0 ? `${yours} waiting on you` : quotesOut > 0 ? `${plural(quotesOut, "quote")} out, waiting on the customer` : null,
        tone: yours > 0 ? "attention" : "ok",
        to: { nav: "sales.pipeline" },
      });
    }

    if (covers(ctx, "dispatch")) {
      const ahead = (await visitsBetween(ctx, args.asOf, args.asOf + 7 * DAY)).filter((visit) => visit.state !== "cancelled" && visit.state !== "completed");
      const short = ahead.filter((visit) => isUnstaffed(visit.state));
      const soon = short.filter((visit) => visit.startsAt < args.asOf + DAY).length;
      rows.push({
        key: "coverage",
        label: "Coverage",
        value: ahead.length === 0 ? "No visits in the next 7 days" : short.length === 0 ? "Every visit covered" : `${plural(short.length, "visit")} short of a cleaner`,
        detail:
          ahead.length === 0
            ? null
            : short.length === 0
              ? `${plural(ahead.length, "visit")} in the next 7 days, each with every cleaner accepted`
              : `Of ${plural(ahead.length, "visit")} in the next 7 days${soon > 0 ? `; ${soon} start${soon === 1 ? "s" : ""} within a day` : ""}`,
        tone: short.length > 0 ? "attention" : "ok",
        to: { nav: "dispatch.offers-coverage" },
      });
    }

    if (covers(ctx, "recruiter", "recruiting")) {
      const { byStage, active } = await applicantCounts(ctx);
      const yours = byStage.decision_pending + byStage.invitation_awaiting_approval;
      const needs = (
        await ctx.db
          .query("hiringNeeds")
          .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "open"))
          .take(200)
      ).length;
      rows.push({
        key: "recruiting",
        label: "Recruiting",
        value: active.n === 0 ? "No applicants in progress" : `${active.words} ${active.n === 1 ? "applicant" : "applicants"} in progress`,
        detail: yours > 0 ? `${yours} waiting on your decision` : needs > 0 ? `${plural(needs, "open hiring need")}` : null,
        tone: yours > 0 ? "attention" : "ok",
        to: { nav: "recruiter.applicants" },
      });
    }

    const care = covers(ctx, "customer-care");
    const retention = covers(ctx, "retention");
    if (care || retention) {
      const open = tally();
      let urgent = 0;
      let late = 0;
      if (care) {
        for (const status of ["new", "in_progress", "waiting_customer", "waiting_team", "waiting_owner"] as const) {
          const found = await ctx.db
            .query("careRequests")
            .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status))
            .take(HEALTH_CAP);
          open.add(found);
          urgent += found.filter((row) => row.urgency === "urgent" && row.owner.kind !== "member").length;
          late += found.filter((row) => row.promised && row.promised.by < args.asOf).length;
        }
      }
      if (retention) {
        for (const status of ["needs_attention", "needs_context", "action_underway", "waiting_on_customer", "monitoring"] as const) {
          const found = await ctx.db
            .query("retentionCases")
            .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status))
            .take(HEALTH_CAP);
          open.add(found);
          if (status === "needs_attention" || status === "needs_context") urgent += found.filter((row) => row.serious && !row.heldBy).length;
          if (status !== "waiting_on_customer" && status !== "monitoring") late += found.filter((row) => row.dueAt < args.asOf).length;
        }
      }
      const [one, many] = care && retention ? ["request or case", "requests and cases"] : care ? ["request", "requests"] : ["case", "cases"];
      rows.push({
        key: "customers",
        label: "Customers",
        value: open.n === 0 ? `No open ${many}` : `${open.words} open ${open.n === 1 ? one : many}`,
        detail: urgent > 0 ? `${urgent} urgent or serious, not taken yet` : late > 0 ? `${late} past the time promised` : null,
        tone: urgent > 0 || late > 0 ? "attention" : "ok",
        to: { nav: care ? "customer-care.requests" : "retention.needs-attention" },
      });
    }

    if (covers(ctx, "quality")) {
      const open = tally();
      let serious = 0;
      let deciding = 0;
      let overdue = 0;
      for (const stage of ["needs_context", "investigating", "needs_decision", "action_underway", "verifying"] as const) {
        // Only cases this person may see, so a restricted case is not hinted at by a count.
        const read = await ctx.db
          .query("qualityCases")
          .withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", stage))
          .take(HEALTH_CAP);
        const found = open.add(
          read.filter((row) => maySee(row, { role: ctx.role, memberId: ctx.member._id })),
          read.length,
        );
        serious += found.filter((row) => row.serious && !row.serious.decision).length;
        if (stage === "needs_decision") deciding += found.length;
        overdue += found.filter((row) => row.dueAt < args.asOf).length;
      }
      rows.push({
        key: "quality",
        label: "Quality",
        value: open.n === 0 ? "No open cases" : `${open.words} open ${open.n === 1 ? "case" : "cases"}`,
        detail: serious > 0 ? `${serious} serious, waiting on the Owner` : deciding > 0 ? `${deciding} waiting on a decision` : overdue > 0 ? `${overdue} past due` : null,
        tone: serious > 0 || deciding > 0 || overdue > 0 ? "attention" : "ok",
        to: { nav: "quality.cases" },
      });
    }

    // Problems with connections and Selestial's own systems: the same incidents the issue cards show, counted.
    if (isManager(ctx.role)) {
      const open = await ctx.db
        .query("incidents")
        .withIndex("by_company_resolved", (q) => q.eq("companyId", ctx.companyId).eq("resolvedAt", 0))
        .take(50);
      const cards = open.flatMap((incident) => {
        const card = ownerCard(incident);
        return card ? [card] : [];
      });
      const yours = cards.filter((card) => card.tone === "action").length;
      rows.push({
        key: "systems",
        label: "Connections",
        value: cards.length === 0 ? "No known problems" : yours > 0 ? `${plural(yours, "problem")} need${yours === 1 ? "s" : ""} you` : `${plural(cards.length, "problem")} being fixed`,
        detail: cards.length === 0 ? null : yours > 0 && cards.length > yours ? `${cards.length - yours} more being fixed by Selestial` : yours > 0 ? null : "Selestial is handling it; nothing is needed from you",
        tone: yours > 0 ? "attention" : "ok",
        to: { href: "/app/settings/integrations" },
      });
    }
    return rows;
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

/**
 * What an agent has actually carried out, from the runtime's run records (convex/agents/runtime) and closed tasks.
 * Counts only what the record shows; an agent that has done nothing today shows zeros, never an estimate.
 */
export type Execution = {
  /** Runtime runs queued or running now. */
  running: number;
  /** Runtime runs stopped on an approval. */
  waitingApproval: number;
  /** Runtime runs that ended done since the start of today, company time. */
  doneToday: number;
  /** Runtime runs that failed since the start of today. */
  failedToday: number;
  /** Tasks this agent closed since the start of today. */
  closedToday: number;
  /** Why the agent takes no steps, when it takes none: paused, not in the plan, or not released. Null when it may work. */
  blocked: string | null;
};

/** The newest runs and closed tasks read per agent for Execution: today's work and anything still live sits within them. */
const EXECUTION_READ = 100;

async function executionOf(ctx: Ctx, agent: Agent, asOf: number): Promise<Execution> {
  const dayStart = startOfLocalDay(asOf, ctx.company.timezone);
  const runs = await ctx.db
    .query("agentRuns")
    .withIndex("by_company_agent_created", (q) => q.eq("companyId", ctx.companyId).eq("agent", agent))
    .order("desc")
    .take(EXECUTION_READ);
  const closed = await ctx.db
    .query("tasks")
    .withIndex("by_company_agent_status", (q) => q.eq("companyId", ctx.companyId).eq("agent", agent).eq("status", "done"))
    .order("desc")
    .take(EXECUTION_READ);
  const today = (at: number | undefined) => at !== undefined && at >= dayStart && at <= asOf;
  const verdict = agentVerdict(ctx.company, agent);
  return {
    running: runs.filter((run) => run.status === "queued" || run.status === "running").length,
    waitingApproval: runs.filter((run) => run.status === "waiting_approval").length,
    doneToday: runs.filter((run) => run.status === "done" && today(run.finishedAt)).length,
    failedToday: runs.filter((run) => run.status === "failed" && today(run.finishedAt)).length,
    closedToday: closed.filter((task) => today(task.closedAt)).length,
    blocked: ctx.company.pausedAgents.includes(agent) ? "Paused. It takes no steps until it is resumed." : verdict.ok ? null : verdict.message,
  };
}

async function agentWork(ctx: Ctx, agent: Agent, asOf?: number) {
  const read = (status: "open" | "waiting" | "needs_decision") =>
    ctx.db
      .query("tasks")
      .withIndex("by_company_agent_status", (q) => q.eq("companyId", ctx.companyId).eq("agent", agent).eq("status", status))
      .take(200);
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
    /** Present when the caller passed the time: Home's "In progress" shows it. */
    execution: asOf !== undefined && profile.built ? await executionOf(ctx, agent, asOf) : null,
  };
}

function summarize(agents: Awaited<ReturnType<typeof agentWork>>[]): string {
  const built = agents.filter((agent) => agent.state !== "not_built");
  if (built.length === 0) return "No agent is working here yet.";
  const total = (key: "open" | "waiting" | "needsDecision") => built.reduce((sum, agent) => sum + agent.counts[key], 0);
  const parts: string[] = [];
  if (total("needsDecision") > 0) parts.push(`${plural(total("needsDecision"), "item")} ${total("needsDecision") === 1 ? "needs" : "need"} your decision`);
  if (total("open") > 0) parts.push(`${total("open")} in progress`);
  if (total("waiting") > 0) parts.push(`${total("waiting")} waiting on a response`);
  const paused = built.filter((agent) => agent.state === "paused").map((agent) => agent.name);
  if (paused.length > 0) parts.push(`${paused.join(" and ")} paused`);
  if (parts.length === 0) return "Nothing open right now.";
  const sentence = parts.join("; ");
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`;
}

/** Departments with the agents inside them and the actual state of their work. */
export const team = companyQuery({
  args: { asOf: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const out = [];
    for (const department of DEPARTMENTS) {
      const agents = [];
      for (const agent of department.agents) agents.push(await agentWork(ctx, agent, args.asOf));
      out.push({ id: department.id, name: department.name, purpose: department.purpose, summary: summarize(agents), agents });
    }
    return { timezone: ctx.company.timezone, departments: out };
  },
});

export type Measure = {
  key: string;
  label: string;
  why: string;
  /** not_set_up: the part of the product that would know this is not built or not connected. */
  state: "measured" | "not_set_up";
  kind: "count" | "cents";
  value: number | null;
  previous: number | null;
  /** What the number leaves out, in words. */
  limitation: string | null;
};

/** The compact weekly view: the last seven days against the seven before. */
export const week = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    const tz = ctx.company.timezone;
    const tomorrowStart = addLocalDays(startOfLocalDay(args.asOf, tz), 1, tz);
    const thisFrom = addLocalDays(tomorrowStart, -7, tz);
    const lastFrom = addLocalDays(tomorrowStart, -14, tz);
    // Inquiries the Sales agent filed in a period (deals a person entered by hand are not inquiries).
    const inquiriesBetween = async (from: number, to: number) =>
      (
        await ctx.db
          .query("salesOpportunities")
          .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId).gte("updatedAt", from))
          .take(2000)
      ).filter((row) => row.intake !== undefined && row.createdAt >= from && row.createdAt < to);
    const completedBetween = async (from: number, to: number) =>
      ctx.db
        .query("jobs")
        .withIndex("by_company_status_start", (q) => q.eq("companyId", ctx.companyId).eq("status", "completed").gte("startsAt", from).lt("startsAt", to))
        .take(1000);
    const [thisWeek, lastWeek] = [await completedBetween(thisFrom, tomorrowStart), await completedBetween(lastFrom, thisFrom)];
    // A correction visit's price is a pay basis, not revenue.
    const revenue = (jobs: Doc<"jobs">[]) => jobs.reduce((sum, job) => sum + (job.recovery ? 0 : (job.priceCents ?? 0)), 0);
    const unpriced = thisWeek.filter((job) => job.priceCents === undefined).length;
    const upcoming = await visitsBetween(ctx, args.asOf, addLocalDays(tomorrowStart, 7, tz));
    const gaps = upcoming.filter((visit) => isUnstaffed(visit.state)).length;
    const recurringRunning =
      (await ctx.db.query("servicePlans").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "active")).take(1000)).filter((plan) => plan.kind === "recurring").length +
      (await ctx.db.query("recurringPlans").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "active")).take(1000)).length;
    let openIssues = 0;
    for (const status of ["needs_context", "needs_attention", "action_underway", "waiting_on_customer", "monitoring"] as const) {
      openIssues += (await ctx.db.query("retentionCases").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(500)).filter((row) => row.kind === "recovery").length;
    }
    const notSetUp = (key: string, label: string, why: string, limitation: string, kind: "count" | "cents" = "count"): Measure => ({ key, label, why, state: "not_set_up", kind, value: null, previous: null, limitation });

    const measures: Measure[] = [
      { key: "completed_visits", label: "Completed visits", why: "Work actually delivered.", state: "measured", kind: "count", value: thisWeek.length, previous: lastWeek.length, limitation: null },
      {
        key: "completed_revenue",
        label: "Completed service revenue",
        why: "Value of work actually delivered. This is not cash collected.",
        state: "measured",
        kind: "cents",
        value: revenue(thisWeek),
        previous: revenue(lastWeek),
        limitation: unpriced > 0 ? `${plural(unpriced, "completed visit")} ${unpriced === 1 ? "has" : "have"} no price, so ${unpriced === 1 ? "it is" : "they are"} left out.` : null,
      },
      { key: "coverage_gaps", label: "Coverage gaps", why: "Visits in the next seven days short of an accepted cleaner.", state: "measured", kind: "count", value: gaps, previous: null, limitation: null },
      {
        key: "conversion",
        label: "Inquiries booked",
        why: "Inquiries received in the period that became a confirmed booking. A booking is a confirmed visit, not a quote sent or accepted.",
        state: "measured",
        kind: "count",
        value: (await inquiriesBetween(thisFrom, tomorrowStart)).filter((row) => row.stage === "won").length,
        previous: (await inquiriesBetween(lastFrom, thisFrom)).filter((row) => row.stage === "won").length,
        limitation: `Out of ${plural((await inquiriesBetween(thisFrom, tomorrowStart)).length, "inquiry", "inquiries")} received. An inquiry still open may yet book.`,
      },
      notSetUp("cash", "Cash collected", "Money actually received.", "Payments are not connected.", "cents"),
      {
        key: "recurring",
        label: "Recurring plans running",
        why: "Size of the repeat customer base.",
        state: "measured",
        kind: "count",
        value: recurringRunning,
        previous: null,
        limitation: "Plans running now, from both plan systems. Paused plans are not counted, and a plan is not a customer: one customer can have several.",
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
