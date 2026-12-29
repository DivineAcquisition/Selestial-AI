/**
 * Situational Awareness for capacity (scenario A: demand exceeds capacity). One pass per company:
 *
 *   1. Read supply and demand for the next HORIZON_DAYS and judge them (capacity.ts). Deterministic, no model.
 *   2. Keep one open situation per company: refresh it while the condition holds, resolve it when it clears.
 *   3. Respond once, governed by the Owner's level for "Ask Recruiter for an urgent hire"
 *      (dispatch.request_urgent_hire), read on the server:
 *        Act / Act and notify me  -> a typed staffing handoff to Recruiter (handoffs.ts), and a notice
 *        Ask me first             -> a decision for the Owner on the situation itself; nothing goes to Recruiter until then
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
import { normalizePostalCode } from "../lib/settings/business";
import { ACTIVE_ASSIGNMENT } from "../lib/statuses";
import { recordEvent, type Actor } from "../lib/events";
import { setTaskState } from "../lib/taskState";
import { capacityReliability, CAPACITY_RULES_VERSION, dayWords, forecastAreas, forecastCapacity, forecastSkills, HORIZON_DAYS, judgeCapacity, staffingDays, teamTime, type AreaDemand, type CapacityFinding, type Forecast } from "./capacity";
import { ContractError, closeHandoff, openHandoff, type Opened } from "./handoffs";
import { dismissDetected } from "./detectors";
import { recordOutcome } from "./outcomes";
import { shadowCapacity } from "./improvementJobs";
import { simulateCapacity } from "./simulate";
import type { CheckStatus, ResponseState, Severity } from "./schema";

export const STAFFING_ACTION = "dispatch.request_urgent_hire";
export const CAPACITY_KEY = "capacity_shortfall";
/** After the Owner dismisses a shortfall, the same or a milder one is not raised again for this long. */
export const DISMISS_QUIET_MS = 7 * 86_400_000;
const DAY = 86_400_000;
const MINUTE = 60_000;
/** Scheduled visits one area read takes, nearest first. Past it, later days are not split by area (reliability says so). */
export const AREA_VISIT_READ = 300;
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

function shortWords(finding: CapacityFinding): string {
  const team = finding.shortDays.length;
  const areas = new Set(finding.areaShort.map((a) => a.area)).size;
  const skills = new Set(finding.skillShort.map((k) => k.skill)).size;
  const daysOf = (rows: { day: string }[]) => {
    const n = new Set(rows.map((r) => r.day)).size;
    return `${n} ${n === 1 ? "day" : "days"}`;
  };
  const parts = [
    team > 0 ? `${team} short ${team === 1 ? "day" : "days"} for the whole team` : null,
    areas > 0 ? `${areas} ${areas === 1 ? "area" : "areas"} short on ${daysOf(finding.areaShort)}` : null,
    skills > 0 ? `${skills} ${skills === 1 ? "skill" : "skills"} short on ${daysOf(finding.skillShort)}` : null,
  ];
  return `${parts.filter(Boolean).join("; ")}.`;
}

function skillNote(finding: CapacityFinding, skipFirst = false): string {
  const skills = [...new Set(finding.skillShort.map((k) => k.skill))].slice(skipFirst ? 1 : 0);
  return skills.length > 0 ? ` ${skipFirst ? "Also short" : "Skills short on their own"}: ${skills.map((k) => `"${k}"`).join(", ")}.` : "";
}

function minutesWords(minutes: number): string {
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
}

function describe(forecast: Forecast, finding: CapacityFinding): { title: string; summary: string } {
  if (!finding.needsStaffing) {
    const days = finding.nearDays.map((d) => dayWords(d.day)).join("; ");
    return { title: "The team is close to fully booked", summary: `Booked work fills at least 90% of the team's available time on ${finding.nearDays.length} of the next ${HORIZON_DAYS} days (${days}).` };
  }
  if (finding.shortDays.length === 0 && finding.areaShort.length === 0) {
    const worst = finding.skillShort.reduce((a, b) => (b.shortMinutes > a.shortMinutes ? b : a));
    const skills = [...new Set(finding.skillShort.map((k) => k.skill))];
    const days = staffingDays(finding);
    const what = skills.length === 1 ? `with "${skills[0]}"` : `with ${skills.length} skills visits need`;
    return {
      title: days.length === 1 ? `Not enough cleaners ${what} on ${dayWords(days[0]!)}` : `Not enough cleaners ${what} on ${days.length} of the next ${HORIZON_DAYS} days`,
      summary: `Visits needing "${worst.skill}" on ${dayWords(worst.day)} need ${minutesWords(worst.shortMinutes)} more than the ${worst.cleaners === 0 ? "no ready cleaners with it have" : `${worst.cleaners} ready ${worst.cleaners === 1 ? "cleaner with it has" : "cleaners with it have"}`} free, about ${finding.cleanersNeeded} more ${finding.cleanersNeeded === 1 ? "cleaner" : "cleaners"} with it. The team as a whole has room that day.${skillNote(finding, true)}`,
    };
  }
  if (finding.shortDays.length === 0) {
    const worst = finding.areaShort.reduce((a, b) => (b.shortMinutes > a.shortMinutes ? b : a));
    const areas = [...new Set(finding.areaShort.map((a) => a.area))];
    const days = staffingDays(finding);
    const where = areas.length === 1 ? areas[0]! : `${areas.length} service areas`;
    return {
      title: days.length === 1 ? `Not enough cleaners for ${where} on ${dayWords(days[0]!)}` : `Not enough cleaners for ${where} on ${days.length} of the next ${HORIZON_DAYS} days`,
      summary: `Visits in ${worst.area} on ${dayWords(worst.day)} need ${minutesWords(worst.shortMinutes)} more than the ${worst.cleaners === 0 ? "no ready cleaners who serve it have" : `${worst.cleaners} ready ${worst.cleaners === 1 ? "cleaner who serves it has" : "cleaners who serve it have"}`} free, about ${finding.cleanersNeeded} more ${finding.cleanersNeeded === 1 ? "cleaner" : "cleaners"} there. The team as a whole has room that day.${skillNote(finding)}`,
    };
  }
  const worst = finding.shortDays.reduce((a, b) => (b.shortMinutes > a.shortMinutes ? b : a));
  const count = finding.shortDays.length;
  const shortAreas = [...new Set(finding.areaShort.map((a) => a.area))];
  const areaNote = shortAreas.length > 0 ? ` Areas short on their own: ${shortAreas.join(", ")}.` : "";
  return {
    title: count === 1 ? `Not enough cleaner time on ${dayWords(worst.day)}` : `Not enough cleaner time on ${count} of the next ${HORIZON_DAYS} days`,
    summary: `Booked work is ${minutesWords(worst.shortMinutes)} more than the ready team said it can work on ${dayWords(worst.day)}, about ${finding.cleanersNeeded} more ${finding.cleanersNeeded === 1 ? "cleaner" : "cleaners"} for that day. ${forecast.cleaners} ready ${forecast.cleaners === 1 ? "cleaner has" : "cleaners have"} stated availability.${areaNote}${skillNote(finding)}`,
  };
}

/**
 * Each scheduled visit's unaccepted crew places with its postal code and the skills it needs, nearest first. Holds carry no address and stay in
 * the company-wide count. `cut` is true when the read stopped before the window's end.
 */
export async function loadAreaDemand(ctx: QueryCtx, companyId: Id<"companies">, from: number, to: number): Promise<{ demand: AreaDemand[]; cut: boolean }> {
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", companyId).eq("status", "scheduled").gte("startsAt", from - DAY).lt("startsAt", to))
    .take(AREA_VISIT_READ);
  const postal = new Map<string, string>();
  const demand: AreaDemand[] = [];
  for (const job of jobs) {
    const span = { startsAt: job.startsAt, endsAt: job.endsAt + (job.arrivalWindowMinutes ?? 0) * MINUTE };
    if (span.endsAt <= from) continue;
    const assignments = await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", job._id))
      .take(30);
    const crew = Math.max(0, (job.requiredCrew ?? 1) - assignments.filter((a) => ACTIVE_ASSIGNMENT.includes(a.status)).length);
    if (crew === 0) continue;
    let code = postal.get(job.propertyId);
    if (code === undefined) {
      const property = await ctx.db.get(job.propertyId);
      code = property ? normalizePostalCode(property.address.postalCode) : "";
      postal.set(job.propertyId, code);
    }
    demand.push({ postalCode: code, skills: job.requiredSkills, span, crew });
  }
  return { demand, cut: jobs.length === AREA_VISIT_READ };
}

export type Observed = { situationId: Id<"situations"> | null; outcome: "none" | "opened" | "refreshed" | "resolved" | "quiet"; state?: ResponseState };

/** One capacity pass for one company. Safe to run any number of times: it changes nothing when nothing changed. */
export async function observeCapacity(ctx: MutationCtx, companyId: Id<"companies">, now = Date.now()): Promise<Observed> {
  const company = await ctx.db.get(companyId);
  if (!company || company.deletedAt !== undefined || company.closingAt !== undefined) return { situationId: null, outcome: "none" };

  const supply = await loadSupply(ctx, company, now, now + (HORIZON_DAYS + 1) * DAY);
  const time = teamTime(supply.timezone, now);
  const forecast = forecastCapacity(supply, now, HORIZON_DAYS, time);
  const areaRead = await loadAreaDemand(ctx, companyId, now, now + (HORIZON_DAYS + 1) * DAY);
  const groups = { areas: forecastAreas(supply, areaRead.demand, now, HORIZON_DAYS, time), skills: forecastSkills(supply, areaRead.demand, now, HORIZON_DAYS, time) };
  const finding = judgeCapacity(forecast, groups);
  // Shadow experiments judge the same forecast with other thresholds and only count how they compare.
  await shadowCapacity(ctx, companyId, forecast, groups, finding, now);
  const open = await ctx.db
    .query("situations")
    .withIndex("by_company_key_status", (q) => q.eq("companyId", companyId).eq("key", CAPACITY_KEY).eq("status", "open"))
    .first();

  if (!finding) {
    if (!open) return { situationId: null, outcome: "none" };
    await resolve(ctx, open, now);
    return { situationId: open._id, outcome: "resolved" };
  }

  const reliability = capacityReliability(forecast, finding, { areasCut: areaRead.cut, sharedCleaners: supply.cleaners.some((c) => c.areas.length > 1), multiSkilled: supply.cleaners.some((c) => c.skills.length > 1) });
  const capacity = { horizonDays: HORIZON_DAYS, days: forecast.days, cleanersNeeded: finding.cleanersNeeded, firstShortDay: finding.firstShortDay ?? finding.nearDays[0]!.day, ...(finding.areaShort.length > 0 ? { areas: finding.areaShort } : {}), ...(finding.skillShort.length > 0 ? { skills: finding.skillShort } : {}),
    // What would clear it, tried on a copy of the forecast (simulate.ts). Nothing is changed.
    ...(finding.needsStaffing ? (({ options, assessment }) => ({ options, ...(assessment ? { assessment } : {}) }))(simulateCapacity(supply, areaRead.demand, now, time)) : {}) };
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
  const responded = situation.handoffId !== undefined || situation.responseState === "awaiting_owner" || situation.responseState === "declined";
  if (responded && open) return { situationId: situation._id, outcome: "refreshed", state: situation.responseState };

  const authority = await levelFor(ctx, companyId, STAFFING_ACTION);
  const plan = planFor(authority, finding, reliability.level !== "low");
  if (open && plan.state === situation.responseState && plan.response === situation.response) return { situationId: situation._id, outcome: "refreshed", state: situation.responseState };

  const checks: { name: string; status: CheckStatus; detail: string }[] = [
    { name: "Forecast read", status: forecast.through === undefined ? "passed" : "missing_information", detail: forecast.through === undefined ? "Every visit and hold in the window was read." : "The read was cut short." },
    { name: "Shortfall found", status: "passed", detail: finding.needsStaffing ? shortWords(finding) : "Busy, not short." },
    { name: "Authority", ...plan.check },
  ];

  let state = plan.state;
  let response = plan.response;
  let handoffId: Id<"agentHandoffs"> | undefined;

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
    // The decision lives on the situation, decided from its card on Home (api.ts `decide`). No separate task:
    // Home's decision list can't carry this decision out, so a task there would be a second card that does nothing.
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
      ...finding.areaShort.slice(0, 5).map((a) => ({
        fact: `${a.area} on ${dayWords(a.day)}: ${minutesWords(a.openMinutes)} of visits nobody has accepted, ${minutesWords(a.freeMinutes)} free among ${a.cleaners} ready ${a.cleaners === 1 ? "cleaner" : "cleaners"} who serve it.`,
        kind: "verified" as const,
        source: { table: "jobs", read: `scheduled visits in ${a.area}` },
        asOf: now,
      })),
      ...finding.skillShort.slice(0, 5).map((k) => ({
        fact: `"${k.skill}" on ${dayWords(k.day)}: ${minutesWords(k.openMinutes)} of visits needing it that nobody has accepted, ${minutesWords(k.freeMinutes)} free among ${k.cleaners} ready ${k.cleaners === 1 ? "cleaner" : "cleaners"} with it.`,
        kind: "verified" as const,
        source: { table: "jobs", read: `scheduled visits needing "${k.skill}"` },
        asOf: now,
      })),
    ],
    constraints: ["Only the Owner opens a hiring role or sets pay.", "Recruiter's own levels decide any message to an applicant."],
    assumptions: [
      "Visits booked later will add to demand; the forecast counts only what is booked now.",
      "Per area, a cleaner who serves several areas counts in each, and customers' unfinished bookings count only company-wide.",
      "Per skill, each skill is checked on its own, so a cleaner with several skills counts for each.",
    ],
    alternatives: [
      { option: "Ask Recruiter to find cleaners for the short days", chosen: plan.state === "acted" || plan.state === "awaiting_owner", why: plan.authorityWords },
      { option: "Wait and check again", chosen: plan.state === "held" || (plan.state === "observed" && !finding.needsStaffing), why: plan.state === "held" ? "The evidence was incomplete." : "No day is short yet." },
      { option: "Tell the Owner only", chosen: plan.state === "observed" && finding.needsStaffing, why: plan.authorityWords },
      ...(capacity.options ?? []).map((o) => ({ option: `Simulated: ${o.label}`, chosen: false, why: o.clears ? "Would clear every short day. Only the Owner can do this." : `Would leave ${o.shortDaysLeft} short ${o.shortDaysLeft === 1 ? "day" : "days"}.` })),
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

  await ctx.db.patch(situation._id, { response, responseState: state, decisionId, ...(handoffId ? { handoffId } : {}) });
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
  const shortDays = staffingDays(finding);
  const first = shortDays[0];
  const areas = [...new Set(finding.areaShort.map((a) => a.area))];
  const skills = [...new Set(finding.skillShort.map((k) => k.skill))];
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
        shortDaysInWords: shortDays.map(dayWords).join("; "),
        firstShortDay: first ?? null,
        shortAreas: areas.length > 0 ? areas.join(", ") : null,
        shortAreaDays: finding.areaShort.length > 0 ? finding.areaShort.map((a) => `${a.area} ${dayWords(a.day)}`).join("; ") : null,
        shortSkills: skills.length > 0 ? skills.join(", ") : null,
        shortSkillDays: finding.skillShort.length > 0 ? finding.skillShort.map((k) => `${k.skill} ${dayWords(k.day)}`).join("; ") : null,
        cleanersNeeded: finding.cleanersNeeded,
        worstShortHours: Math.round((Math.max(0, ...finding.shortDays.map((d) => d.shortMinutes), ...finding.areaShort.map((a) => a.shortMinutes), ...finding.skillShort.map((k) => k.shortMinutes)) / 60) * 10) / 10,
        severity: finding.severity,
      },
      capabilities: ["recruiter.urgent_outreach", "recruiter.send_invitation", "recruiter.follow_up"],
      expectedOutput: "Applicants who could be ready in time contacted at Recruiter's levels, and the Owner told whether a new role is needed.",
      verification: "A later capacity check shows no short day, or the Owner has decided how to cover them.",
      dedupKey: `situation:${situation._id}:staffing`,
      situationId: situation._id,
      evidenceAsOf: situation.lastSeenAt,
      tracked: { workflow: "staffing_request", key: `situation:${situation._id}`, about: "staffing" },
      ...(existingTaskId ? { existingTaskId } : {}),
      task: {
        key: `recruiter.staffing_gap:forecast:${situation._id}`,
        title: `Staffing gap: about ${finding.cleanersNeeded} more ${finding.cleanersNeeded === 1 ? "cleaner" : "cleaners"} needed${areas.length === 1 ? ` in ${areas[0]}` : ""} from ${first ? dayWords(first) : "soon"}`.slice(0, 200),
        nextAction: "Review who could be ready for the short days, and tell the owner whether a new role is needed",
        completionCondition: "Enough ready cleaners cover the short days, or the Owner has decided how to cover them",
        dueAt: Math.max(Date.now(), (first && dayStartOf(first, company.timezone)) || Date.now() + DAY),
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

async function resolve(ctx: MutationCtx, situation: Doc<"situations">, now: number): Promise<void> {
  await ctx.db.patch(situation._id, { status: "resolved", closedAt: now, closedBy: "condition_cleared", lastSeenAt: now });
  if (situation.handoffId) {
    const handoff = await ctx.db.get(situation.handoffId);
    if (handoff) await closeHandoff(ctx, handoff, "done", "A later capacity check shows no short day.", DISPATCH, { kind: "forecast_clear", ref: { table: "situations", id: situation._id } });
  }
  // The forecast is the evidence: the open visits now have cleaners who accepted them. Counted as associated, since
  // cleaners may have come from anywhere, not only from Recruiter's outreach.
  await recordOutcome(ctx, { companyId: situation.companyId, workflow: "staffing_request", key: `situation:${situation._id}`, state: "verified", kind: "forecast_clear", ref: { table: "situations", id: situation._id }, attribution: "associated", at: now });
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
  // A detector's situation (detectors.ts) asks nothing of another agent: it can only be dismissed.
  if (situation.kind !== "capacity_shortfall") {
    if (decision === "dismiss" && situation.status === "open") {
      await dismissDetected(ctx, member, situation);
      return { state: "dismissed" };
    }
    return { state: situation.status === "dismissed" ? "dismissed" : situation.responseState };
  }
  if (situation.status !== "open" || situation.responseState !== "awaiting_owner") return { state: situation.status === "dismissed" ? "dismissed" : situation.responseState };
  const actor: Actor = { kind: "member", memberId: member._id };
  const now = Date.now();
  const task = situation.ownerTaskId ? await ctx.db.get(situation.ownerTaskId) : null;
  const closeTask = async (outcome: string) => {
    if (task && task.status !== "done" && task.status !== "cancelled") await setTaskState(ctx, task, decision === "send" ? "done" : "cancelled", { outcome, closedAt: now }, actor);
  };

  if (decision === "dismiss") {
    await ctx.db.patch(situation._id, { status: "dismissed", responseState: "declined", response: "Dismissed by the Owner.", closedAt: now, closedBy: "owner" });
    await recordOutcome(ctx, { companyId: situation.companyId, workflow: "staffing_request", key: `situation:${situation._id}`, state: "unverifiable", kind: "dismissed", ref: { table: "situations", id: situation._id }, at: now, detail: "The Owner dismissed it." });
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
  const areaShort = situation.capacity!.areas ?? [];
  const skillShort = situation.capacity!.skills ?? [];
  const all = staffingDays({ shortDays, areaShort, skillShort });
  return { severity: situation.severity, shortDays, nearDays: days.filter((d) => d.shortMinutes === 0 && d.utilization !== null && d.utilization >= 0.9), firstShortDay: all[0] ?? null, cleanersNeeded: situation.capacity!.cleanersNeeded, areaShort, skillShort, needsStaffing: all.length > 0 };
}
