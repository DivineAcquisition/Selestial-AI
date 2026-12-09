/**
 * Situational Awareness for capacity (scenario A: demand exceeds capacity). One pass per company:
 *
 *   1. Read supply and demand for the next HORIZON_DAYS and judge them (capacity.ts). Deterministic, no model.
 *   2. Keep one open situation per company: refresh it while the condition holds, resolve it when it clears.
 *   3. Respond once, governed by the Owner's level for "Ask Recruiter for an urgent hire"
 *      (dispatch.request_urgent_hire), read on the server:
 *        Act / Act and notify me  -> a typed staffing handoff to Recruiter (handoffs.ts), and a notice
 *        Ask me first             -> a decision for the Owner; nothing goes to Recruiter until they say so
 *        Off, paused, not on plan -> the Owner is told; nothing is handed off
 *      Evidence that is not reliable enough (a cut-short read) holds the response until a full read.
 *   4. Write a decision record with the evidence, alternatives, checks and reliability.
 *
 * The situation is the company's record of the condition; the Recruiter task is the receiver's work item. Neither
 * opens a hiring role, sets pay or messages anyone: those stay with the Owner and with Recruiter's own levels.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { noticeInApp } from "../lib/activation/notices";
import { authorityFor, type Authority } from "../lib/authority";
import { dayStartOf, loadSupply } from "../lib/booking/capacity";
import { notFound } from "../lib/errors";
import { recordEvent, type Actor } from "../lib/events";
import { setTaskState, liveTaskByKey, openTask } from "../lib/taskState";
import { capacityReliability, CAPACITY_RULES_VERSION, forecastCapacity, HORIZON_DAYS, judgeCapacity, type CapacityFinding, type Forecast } from "./capacity";
import { ContractError, closeHandoff, openHandoff, type Opened } from "./handoffs";
import type { CheckStatus, ResponseState, Severity } from "./schema";

export const STAFFING_ACTION = "dispatch.request_urgent_hire";
export const CAPACITY_KEY = "capacity_shortfall";
/** After the Owner dismisses a shortfall, the same or a milder one is not raised again for this long. */
export const DISMISS_QUIET_MS = 7 * 86_400_000;
const DAY = 86_400_000;
const SEVERITY_RANK: Record<Severity, number> = { watch: 0, warning: 1, critical: 2 };
const DISPATCH: Actor = { kind: "agent", agent: "dispatch" };

/**
 * The Owner's level for an action as every agent path reads it. The agent runtime makes older automatic paths read
 * an agent as paused while it handles that agent; this layer is not one of those paths, so it reads the level the
 * way a query does (lib/authority.ts runtimeHandles skips a context without a scheduler). Pause, plan and
 * person-only checks still apply.
 */
export async function levelFor(ctx: MutationCtx | QueryCtx, companyId: Id<"companies">, action: string): Promise<Authority> {
  return authorityFor({ db: ctx.db } as QueryCtx, companyId, action);
}

type Plan = { state: ResponseState; response: string; authorityWords: string; check: { status: CheckStatus; detail: string } };

function planFor(authority: Authority, finding: CapacityFinding, reliable: boolean): Plan {
  if (!finding.needsStaffing) {
    return { state: "observed", response: "Selestial is watching the days ahead. Nothing needs doing yet.", authorityWords: "No staffing request is needed for a busy stretch alone.", check: { status: "passed", detail: "Near capacity, not short: no handoff." } };
  }
  if (!reliable) {
    return { state: "held", response: "Selestial will check again with a complete read before asking Recruiter for help.", authorityWords: "Held: the evidence is not reliable enough to act on.", check: { status: "missing_information", detail: "The read was cut short." } };
  }
  if (authority.kind === "level" && (authority.level === "execute" || authority.level === "execute_and_report")) {
    return { state: "acted", response: "Recruiter has been asked to find cleaners for these days. Opening a role or setting pay stays with you.", authorityWords: `Level: ${authority.level === "execute" ? "Act" : "Act and notify me"}.`, check: { status: "passed", detail: `Allowed at ${authority.level}.` } };
  }
  if (authority.kind === "level" && authority.level === "propose") {
    return { state: "awaiting_owner", response: "Selestial suggests asking Recruiter to find cleaners for these days. Nothing is sent to Recruiter until you decide.", authorityWords: "Level: Ask me first.", check: { status: "requires_approval", detail: "Ask me first: the Owner decides." } };
  }
  const why = authority.kind === "paused" ? "Dispatch is paused." : authority.kind === "unavailable" ? authority.why : authority.kind === "level" ? "Asking Recruiter for staffing is switched off." : "This action is not available.";
  return { state: "observed", response: `Nothing was handed to Recruiter. ${why}`, authorityWords: why, check: { status: "blocked", detail: why } };
}

function minutesWords(minutes: number): string {
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
}

function describe(forecast: Forecast, finding: CapacityFinding): { title: string; summary: string } {
  if (!finding.needsStaffing) {
    const days = finding.nearDays.map((d) => d.day).join(", ");
    return { title: "The team is close to fully booked", summary: `Booked work fills at least 90% of the team's available time on ${finding.nearDays.length} of the next ${HORIZON_DAYS} days (${days}).` };
  }
  const worst = finding.shortDays.reduce((a, b) => (b.shortMinutes > a.shortMinutes ? b : a));
  const count = finding.shortDays.length;
  return {
    title: count === 1 ? `Not enough cleaner time on ${worst.day}` : `Not enough cleaner time on ${count} of the next ${HORIZON_DAYS} days`,
    summary: `Booked work is ${minutesWords(worst.shortMinutes)} more than the ready team said it can work on ${worst.day}, about ${finding.cleanersNeeded} more ${finding.cleanersNeeded === 1 ? "cleaner" : "cleaners"} for that day. ${forecast.cleaners} ready ${forecast.cleaners === 1 ? "cleaner has" : "cleaners have"} stated availability.`,
  };
}

export type Observed = { situationId: Id<"situations"> | null; outcome: "none" | "opened" | "refreshed" | "resolved" | "quiet"; state?: ResponseState };

/** One capacity pass for one company. Safe to run any number of times: it changes nothing when nothing changed. */
export async function observeCapacity(ctx: MutationCtx, companyId: Id<"companies">, now = Date.now()): Promise<Observed> {
  const company = await ctx.db.get(companyId);
  if (!company || company.deletedAt !== undefined || company.closingAt !== undefined) return { situationId: null, outcome: "none" };

  const supply = await loadSupply(ctx, company, now, now + (HORIZON_DAYS + 1) * DAY);
  const forecast = forecastCapacity(supply, now);
  const finding = judgeCapacity(forecast);
  const open = await ctx.db
    .query("situations")
    .withIndex("by_company_key_status", (q) => q.eq("companyId", companyId).eq("key", CAPACITY_KEY).eq("status", "open"))
    .first();

  if (!finding) {
    if (!open) return { situationId: null, outcome: "none" };
    await resolve(ctx, open, now);
    return { situationId: open._id, outcome: "resolved" };
  }

  const reliability = capacityReliability(forecast, finding);
  const capacity = { horizonDays: HORIZON_DAYS, days: forecast.days, cleanersNeeded: finding.cleanersNeeded, firstShortDay: finding.firstShortDay ?? finding.nearDays[0]!.day };
  const { title, summary } = describe(forecast, finding);

  if (!open) {
    const dismissed = await ctx.db
      .query("situations")
      .withIndex("by_company_key_status", (q) => q.eq("companyId", companyId).eq("key", CAPACITY_KEY).eq("status", "dismissed"))
      .order("desc")
      .first();
    if (dismissed && (dismissed.closedAt ?? 0) > now - DISMISS_QUIET_MS && SEVERITY_RANK[finding.severity] <= SEVERITY_RANK[dismissed.severity]) return { situationId: dismissed._id, outcome: "quiet" };
  }

  let situation: Doc<"situations">;
  if (open) {
    await ctx.db.patch(open._id, { severity: finding.severity, title, summary, reliability, capacity, lastSeenAt: now, rulesVersion: CAPACITY_RULES_VERSION });
    situation = (await ctx.db.get(open._id))!;
  } else {
    const id = await ctx.db.insert("situations", {
      companyId,
      kind: "capacity_shortfall",
      key: CAPACITY_KEY,
      status: "open",
      severity: finding.severity,
      observedBy: "dispatch",
      concerns: ["dispatch", "recruiter", "sales"],
      title,
      summary,
      response: "",
      responseState: "observed",
      reliability,
      capacity,
      rulesVersion: CAPACITY_RULES_VERSION,
      firstSeenAt: now,
      lastSeenAt: now,
    });
    await recordEvent(ctx, { companyId, type: "intelligence.situation_opened", actor: DISPATCH, subject: { table: "companies", id: companyId }, data: { situationId: id, kind: "capacity_shortfall", severity: finding.severity } });
    situation = (await ctx.db.get(id))!;
  }

  // Respond once per situation, and again only when a held or watched one becomes something to act on.
  const responded = situation.handoffId !== undefined || situation.ownerTaskId !== undefined || situation.responseState === "declined";
  if (responded && open) return { situationId: situation._id, outcome: "refreshed", state: situation.responseState };

  const authority = await levelFor(ctx, companyId, STAFFING_ACTION);
  const plan = planFor(authority, finding, reliability.level !== "low");
  if (open && plan.state === situation.responseState && plan.response === situation.response) return { situationId: situation._id, outcome: "refreshed", state: situation.responseState };

  const checks: { name: string; status: CheckStatus; detail: string }[] = [
    { name: "Forecast read", status: forecast.through === undefined ? "passed" : "missing_information", detail: forecast.through === undefined ? "Every visit and hold in the window was read." : "The read was cut short." },
    { name: "Shortfall found", status: "passed", detail: finding.needsStaffing ? `${finding.shortDays.length} short ${finding.shortDays.length === 1 ? "day" : "days"}.` : "Busy, not short." },
    { name: "Authority", ...plan.check },
  ];

  let state = plan.state;
  let response = plan.response;
  let handoffId: Id<"agentHandoffs"> | undefined;
  let ownerTaskId: Id<"tasks"> | undefined;

  if (plan.state === "acted") {
    const opened = await staffingHandoff(ctx, company, situation, finding, DISPATCH);
    if (opened.ok) {
      handoffId = opened.opened.handoff._id;
      const task = opened.opened.handoff.taskId ? await ctx.db.get(opened.opened.handoff.taskId) : null;
      checks.push({ name: "Handoff opened", status: task ? "passed" : "execution_failed", detail: task ? `Recruiter task "${task.title}".` : "The Recruiter task was not found after opening." });
      checks.push({ name: "Recruiter run", status: "passed", detail: opened.opened.run === "runtime_off" ? "Recruiter's runtime is off; the task waits in Recruiter's queue." : `Runtime run ${opened.opened.run}.` });
      if (!task) state = "held";
      if (authority.kind === "level" && authority.level === "execute_and_report" && task) {
        await recordEvent(ctx, { companyId, type: "dispatch.reported", actor: DISPATCH, subject: { table: "tasks", id: task._id }, data: { action: STAFFING_ACTION, ref: handoffId, stage: "completed" } });
      }
    } else {
      state = "held";
      response = "Selestial could not hand this to Recruiter. It will try again on the next check.";
      checks.push({ name: "Handoff opened", status: "execution_failed", detail: opened.error });
    }
  } else if (plan.state === "awaiting_owner") {
    ownerTaskId = await ownerDecisionTask(ctx, company, situation, finding);
    checks.push({ name: "Owner decision", status: "requires_approval", detail: "A decision is waiting for the Owner." });
  }

  const decisionId = await ctx.db.insert("decisionRecords", {
    companyId,
    agent: "dispatch",
    situationId: situation._id,
    objective: "Keep enough cleaner time for the work booked in the next two weeks.",
    evidence: [
      { fact: summary, kind: "verified", source: { table: "jobs", read: `scheduled and in-progress visits, ${forecast.days[0]!.day} to ${forecast.days.at(-1)!.day}` }, asOf: now },
      { fact: `${forecast.cleaners} ready cleaners with stated weekly availability, less time off.`, kind: "verified", source: { table: "availabilityWindows", read: "ready cleaners" }, asOf: now },
      { fact: `An average working day for this team is ${minutesWords(forecast.averageDayMinutes)}.`, kind: "observation", source: { table: "availabilityWindows" }, asOf: now },
    ],
    constraints: ["Only the Owner opens a hiring role or sets pay.", "Recruiter's own levels decide any message to an applicant."],
    assumptions: ["Visits booked later will add to demand; the forecast counts only what is booked now.", "Capacity is counted company-wide, not per service area."],
    alternatives: [
      { option: "Ask Recruiter to find cleaners for the short days", chosen: plan.state === "acted" || plan.state === "awaiting_owner", why: plan.authorityWords },
      { option: "Wait and check again", chosen: plan.state === "held" || (plan.state === "observed" && !finding.needsStaffing), why: plan.state === "held" ? "The evidence was incomplete." : "No day is short yet." },
      { option: "Tell the Owner only", chosen: plan.state === "observed" && finding.needsStaffing, why: plan.authorityWords },
    ],
    selected: response,
    rationale: `${title}. ${plan.authorityWords}`,
    approvalsRequired: plan.state === "awaiting_owner" ? ["Owner: send the staffing request to Recruiter"] : [],
    expectedOutcome: finding.needsStaffing ? "Enough ready cleaners to cover the short days, or the Owner told in time to move work." : "No action; the next check confirms whether the stretch eases.",
    verification: ["A later forecast shows no short day, which resolves this situation.", "Recruiter's task closes when a ready cleaner can cover the short days."],
    checks,
    reliability,
    compute: { level: 3, tier: "deterministic", costMicros: 0 },
    rulesVersion: CAPACITY_RULES_VERSION,
    createdAt: now,
  });

  await ctx.db.patch(situation._id, { response, responseState: state, decisionId, ...(handoffId ? { handoffId } : {}), ...(ownerTaskId ? { ownerTaskId } : {}) });
  await noticeInApp(ctx, {
    companyId,
    kind: state === "awaiting_owner" ? "approval_required" : state === "acted" ? "task_completed" : "needs_information",
    agent: "dispatch",
    headline: title,
    summary: `${summary} ${response}`,
    target: { table: "situations", id: situation._id, label: "Recruiter", href: "/app/agents/recruiter" },
    key: `situation:${situation._id}:${state}`,
  });
  return { situationId: situation._id, outcome: open ? "refreshed" : "opened", state };
}

/** The staffing contract to Recruiter. Errors in the contract are returned, never thrown into the caller's pass. */
export async function staffingHandoff(ctx: MutationCtx, company: Doc<"companies">, situation: Doc<"situations">, finding: CapacityFinding, actor: Actor): Promise<{ ok: true; opened: Opened } | { ok: false; error: string }> {
  const shortDays = finding.shortDays.map((d) => d.day);
  const first = finding.shortDays[0];
  const existingTaskId = await existingGapTask(ctx, company, shortDays);
  try {
    const opened = await openHandoff(ctx, {
      companyId: company._id,
      from: "dispatch",
      to: "recruiter",
      kind: "staffing_need",
      objective: `Find enough cleaners to cover ${shortDays.length} short ${shortDays.length === 1 ? "day" : "days"} in the next ${HORIZON_DAYS} days.`,
      context: {
        shortDays: shortDays.join(", "),
        firstShortDay: first?.day ?? null,
        cleanersNeeded: finding.cleanersNeeded,
        worstShortHours: Math.round((Math.max(...finding.shortDays.map((d) => d.shortMinutes)) / 60) * 10) / 10,
        severity: finding.severity,
      },
      capabilities: ["recruiter.urgent_outreach", "recruiter.send_invitation", "recruiter.follow_up"],
      expectedOutput: "Applicants who could be ready in time contacted at Recruiter's levels, and the Owner told whether a new role is needed.",
      verification: "A later capacity check shows no short day, or the Owner has decided how to cover them.",
      dedupKey: `situation:${situation._id}:staffing`,
      situationId: situation._id,
      ...(existingTaskId ? { existingTaskId } : {}),
      task: {
        key: `recruiter.staffing_gap:forecast:${situation._id}`,
        title: `Staffing gap: about ${finding.cleanersNeeded} more ${finding.cleanersNeeded === 1 ? "cleaner" : "cleaners"} needed from ${first?.day ?? "soon"}`.slice(0, 200),
        nextAction: "Review who could be ready for the short days, and tell the owner whether a new role is needed",
        completionCondition: "Enough ready cleaners cover the short days, or the Owner has decided how to cover them",
        dueAt: Math.max(Date.now(), (first && dayStartOf(first.day, company.timezone)) || Date.now() + DAY),
      },
      actor,
    });
    return { ok: true, opened };
  } catch (error) {
    if (error instanceof ContractError) return { ok: false, error: error.message };
    throw error;
  }
}

/**
 * Dispatch already opens a Recruiter staffing-gap task when one visit finds nobody (lib/dispatch/workflow.ts
 * ensureGapTask, keyed recruiter.staffing_gap:<area>:<day>). When one is live for a short day, the forecast's contract
 * attaches to it, so Recruiter and the Owner see one item for one need, not two.
 */
async function existingGapTask(ctx: MutationCtx, company: Doc<"companies">, days: string[]): Promise<Id<"tasks"> | undefined> {
  const spans = days.map((day) => dayStartOf(day, company.timezone)).filter((start): start is number => start !== null).map((start) => ({ start, end: start + DAY }));
  for (const status of ["open", "needs_decision", "waiting"] as const) {
    const rows = await ctx.db
      .query("tasks")
      .withIndex("by_company_agent_status", (q) => q.eq("companyId", company._id).eq("agent", "recruiter").eq("status", status))
      .take(200);
    const hit = rows.find((task) => task.key?.startsWith("recruiter.staffing_gap:") && !task.key.startsWith("recruiter.staffing_gap:forecast:") && spans.some((span) => task.dueAt >= span.start && task.dueAt < span.end));
    if (hit) return hit._id;
  }
  return undefined;
}

async function ownerDecisionTask(ctx: MutationCtx, company: Doc<"companies">, situation: Doc<"situations">, finding: CapacityFinding): Promise<Id<"tasks">> {
  const key = `intelligence.capacity:${situation._id}`;
  const live = await liveTaskByKey(ctx, company._id, key);
  if (live) return live._id;
  const dueAt = Math.max(Date.now(), (finding.firstShortDay && dayStartOf(finding.firstShortDay, company.timezone)) || Date.now() + DAY);
  const taskId = await openTask(ctx, {
    companyId: company._id,
    agent: "dispatch",
    title: situation.title,
    nextAction: "Decide whether to ask Recruiter to find cleaners",
    completionCondition: "The Owner sent the staffing request to Recruiter or dismissed it",
    dueAt,
    key,
    actor: DISPATCH,
  });
  const task = (await ctx.db.get(taskId))!;
  await setTaskState(ctx, task, "needs_decision", { openQuestion: `${situation.summary} Ask Recruiter to find cleaners for these days?`.slice(0, 1000), dueAt }, DISPATCH);
  return taskId;
}

async function resolve(ctx: MutationCtx, situation: Doc<"situations">, now: number): Promise<void> {
  await ctx.db.patch(situation._id, { status: "resolved", closedAt: now, closedBy: "condition_cleared", lastSeenAt: now });
  if (situation.handoffId) {
    const handoff = await ctx.db.get(situation.handoffId);
    if (handoff) await closeHandoff(ctx, handoff, "done", "A later capacity check shows no short day.", DISPATCH);
  }
  if (situation.ownerTaskId) {
    const task = await ctx.db.get(situation.ownerTaskId);
    if (task && (task.status === "open" || task.status === "needs_decision" || task.status === "waiting")) await setTaskState(ctx, task, "cancelled", { outcome: "The days ahead fit the team's time again.", closedAt: now }, DISPATCH);
  }
  await recordEvent(ctx, { companyId: situation.companyId, type: "intelligence.situation_resolved", actor: DISPATCH, subject: { table: "companies", id: situation.companyId }, data: { situationId: situation._id, kind: situation.kind } });
}

/** The Owner's decision on a situation waiting for them. Checked again on the server at the moment it is made. */
export async function decideSituation(ctx: MutationCtx, member: Doc<"members">, situationId: Id<"situations">, decision: "send" | "dismiss"): Promise<{ state: ResponseState | "dismissed" }> {
  const situation = await ctx.db.get(situationId);
  if (!situation || situation.companyId !== member.companyId) notFound();
  if (situation.status !== "open" || situation.responseState !== "awaiting_owner") return { state: situation.status === "dismissed" ? "dismissed" : situation.responseState };
  const actor: Actor = { kind: "member", memberId: member._id };
  const now = Date.now();
  const task = situation.ownerTaskId ? await ctx.db.get(situation.ownerTaskId) : null;
  const closeTask = async (outcome: string) => {
    if (task && task.status !== "done" && task.status !== "cancelled") await setTaskState(ctx, task, decision === "send" ? "done" : "cancelled", { outcome, closedAt: now }, actor);
  };

  if (decision === "dismiss") {
    await ctx.db.patch(situation._id, { status: "dismissed", responseState: "declined", response: "Dismissed by the Owner.", closedAt: now, closedBy: "owner" });
    await closeTask("Dismissed by the Owner.");
    await recordEvent(ctx, { companyId: situation.companyId, type: "intelligence.situation_dismissed", actor, subject: { table: "companies", id: situation.companyId }, data: { situationId: situation._id } });
    return { state: "dismissed" };
  }

  const company = (await ctx.db.get(situation.companyId))!;
  const finding = situation.capacity ? findingFrom(situation) : null;
  if (!finding) return { state: situation.responseState };
  const opened = await staffingHandoff(ctx, company, situation, finding, actor);
  if (!opened.ok) throw new Error(opened.error);
  await ctx.db.patch(situation._id, { responseState: "acted", handoffId: opened.opened.handoff._id, response: "Recruiter has been asked to find cleaners for these days, at your decision." });
  await closeTask("Sent to Recruiter by the Owner.");
  return { state: "acted" };
}

function findingFrom(situation: Doc<"situations">): CapacityFinding {
  const days = situation.capacity!.days;
  const shortDays = days.filter((d) => d.shortMinutes > 0);
  return { severity: situation.severity, shortDays, nearDays: days.filter((d) => d.shortMinutes === 0 && d.utilization !== null && d.utilization >= 0.9), firstShortDay: shortDays[0]?.day ?? null, cleanersNeeded: situation.capacity!.cleanersNeeded, needsStaffing: shortDays.length > 0 };
}
