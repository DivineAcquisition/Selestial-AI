/**
 * Builds the plan card for an objective from the company's own records: what is eligible and where it came from,
 * what is already covered, what is missing, which steps the team would take, what stays with people, which actions
 * would wait for approval and how much agent work it could use. Nothing here writes. Estimates that can't be
 * known are said to be unknown.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { availability, type Access } from "../../agents/chat/start";
import { authorityFor } from "../authority";
import { actionDef } from "../permissionCatalog";
import { ACTIVE_STAGES, AWAITING_FORM } from "../recruiter/schema";
import { deadlineWords, resolveDeadline, type Deadline, DAY_MS } from "./dates";
import { objectivesOff } from "./guard";
import { DISPATCH_ACTIONS, DISPATCH_KIND, DISPATCH_METRIC, DISPATCH_WITH_YOU, openShortage, uncoveredSoon, weekAhead, WINDOW_DAYS } from "./dispatch";
import { cleanerFacts, measure, normalizeZip, RECRUITER_ACTIONS, RECRUITER_KIND, RECRUITER_METRIC, RECRUITER_WITH_YOU } from "./recruiter";

type Ctx = QueryCtx | MutationCtx;

export type RecruiterRequest = {
  kind: typeof RECRUITER_KIND;
  target: number;
  deadline: Deadline;
  needId?: Id<"hiringNeeds">;
  /** Overrides the role's postal codes, when the person narrowed or widened them. */
  zips?: string[];
  minWeekdays?: number;
  request?: string;
};
export type DispatchRequest = {
  kind: typeof DISPATCH_KIND;
  target: number;
  leadHours?: number;
  deadline?: Deadline;
  request?: string;
};
export type ObjectiveRequest = RecruiterRequest | DispatchRequest;

export type Need =
  | { kind: "question"; key: string; words: string; choices?: { value: string; label: string }[] }
  | { kind: "setup"; words: string; href: string }
  | { kind: "locked"; words: string; href?: string }
  | { kind: "off"; words: string };

export type Step = { key: string; agent: Doc<"agentRuns">["agent"]; words: string; allowedActions: string[]; dependsOn: string[]; cadenceHours: number; maxRuns: number };

export type PlanCard = {
  kind: string;
  type: "target" | "standard";
  title: string;
  metric: { key: string; version: string; unit: string };
  target: number;
  deadline: { at: number; words: string } | null;
  lead: Doc<"agentRuns">["agent"];
  facts: { label: string; value: number; source: string }[];
  summary: string;
  firstSteps: string;
  withYou: string[];
  approvals: { action: string; label: string }[];
  usage: { maxRuns: number; words: string };
  scope: { kind: typeof RECRUITER_KIND; needId?: Id<"hiringNeeds">; zips: string[]; minWeekdays: number } | { kind: typeof DISPATCH_KIND; leadHours: number; windowDays: number };
  scopeWords: string[];
  steps: Step[];
  needs: Need[];
  /** Start is offered only when nothing above blocks it. */
  canStart: boolean;
};

export type PlanResult = { ok: true; card: PlanCard } | { ok: false; why: string };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export async function planFor(ctx: Ctx, access: Access, request: ObjectiveRequest, now: number): Promise<PlanResult> {
  if (request.kind === RECRUITER_KIND) return recruiterPlan(ctx, access, request, now);
  if (request.kind === DISPATCH_KIND) return dispatchPlan(ctx, access, request, now);
  return { ok: false, why: "That kind of objective isn't supported yet." };
}

/** The request a saved revision stands for, to re-check it against the records now. */
export function requestFromRevision(revision: Pick<Doc<"objectiveRevisions">, "scope" | "target" | "deadlineAt">): ObjectiveRequest {
  const scope = revision.scope;
  if (scope.kind === DISPATCH_KIND) return { kind: DISPATCH_KIND, target: revision.target, leadHours: scope.leadHours, ...(revision.deadlineAt ? { deadline: { kind: "at", at: revision.deadlineAt } } : {}) };
  return { kind: RECRUITER_KIND, target: revision.target, deadline: { kind: "at", at: revision.deadlineAt ?? 0 }, needId: scope.needId, zips: scope.zips, minWeekdays: scope.minWeekdays };
}

async function dispatchPlan(ctx: Ctx, access: Access, request: DispatchRequest, now: number): Promise<PlanResult> {
  const company = access.company;
  const target = Math.round(request.target * 10) / 10;
  if (!Number.isFinite(target) || target < 50 || target > 100) return { ok: false, why: "Give a coverage level between 50% and 100%." };
  const leadHours = Math.round(request.leadHours ?? 48);
  if (leadHours < 1 || leadHours > 168) return { ok: false, why: "Check coverage between 1 hour and 7 days ahead." };
  let due: number | null = null;
  if (request.deadline) {
    const at = resolveDeadline(request.deadline, now, company.timezone);
    if (typeof at !== "number") return { ok: false, why: at.error };
    due = at;
  }
  const needs: Need[] = [];
  const off = await objectivesOff(ctx, company._id);
  if (off) needs.push({ kind: "off", words: off });
  const state = await availability(ctx, access, "dispatch");
  if (!state.ok) {
    needs.push({ kind: "locked", words: `${state.why} You can still watch coverage on the Schedule and offer visits yourself.`, ...(state.fix === "plan" ? { href: "/app/settings/billing" } : state.fix === "settings" ? { href: "/app/settings/agents" } : {}) });
  }
  const week = await weekAhead(ctx, company._id, now);
  const soon = await uncoveredSoon(ctx, company._id, leadHours, now);
  const shortage = await openShortage(ctx, company._id);
  const facts: PlanCard["facts"] = [
    { label: "Visits in the next 7 days", value: week.visits, source: "Schedule" },
    { label: "Covered now", value: week.covered, source: "Assignments" },
    { label: "Offered, not yet accepted", value: week.offered, source: "Assignments" },
    { label: `Not covered and inside ${leadHours} hours now`, value: soon.uncovered.length, source: "Schedule" },
  ];
  const approvals: PlanCard["approvals"] = [];
  for (const action of DISPATCH_ACTIONS) {
    const authority = await authorityFor(ctx, company._id, action, now);
    if (authority.kind === "level" && authority.level === "propose") approvals.push({ action, label: actionDef(action)?.label ?? action });
  }
  const summary = [
    week.visits ? `${week.covered} of ${week.visits} visits in the next 7 days are covered now.` : "There are no visits scheduled in the next 7 days, so there's nothing to measure yet.",
    soon.uncovered.length ? `${plural(soon.uncovered.length, "visit")} inside ${leadHours} hours ${soon.uncovered.length === 1 ? "isn't" : "aren't"} covered.` : "",
    shortage ? `Dispatch already sees a staffing shortage: ${shortage.title}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const maxRuns = 60;
  return {
    ok: true,
    card: {
      kind: DISPATCH_KIND,
      type: "standard",
      title: `Keep ${target}% of visits covered ${leadHours} hours ahead`,
      metric: { ...DISPATCH_METRIC },
      target,
      deadline: due ? { at: due, words: deadlineWords(due, company.timezone) } : null,
      lead: "dispatch",
      facts,
      summary,
      firstSteps: soon.noOffer.length ? `Offer the ${plural(soon.noOffer.length, "uncovered visit")} with no offer out to eligible cleaners, then keep checking each visit ${leadHours} hours before it starts.` : `Check each visit ${leadHours} hours before it starts and step in only when one isn't covered.`,
      withYou: [...DISPATCH_WITH_YOU],
      approvals,
      usage: { maxRuns, words: `Dispatch is woken only when a visit inside ${leadHours} hours has no offer out, at most every 6 hours, up to ${maxRuns} runs before you're asked to renew. Checking coverage itself uses no credits.` },
      scope: { kind: DISPATCH_KIND, leadHours, windowDays: WINDOW_DAYS },
      scopeWords: [
        `Each visit is checked ${leadHours} hours before it starts. Covered means every place has an accepted cleaner; an offer that's out doesn't count.`,
        `The level is judged over the last ${WINDOW_DAYS} days. A visit's result stands if it's cancelled or moved later.`,
        `Visits booked less than ${leadHours} hours ahead are shown separately, not in the percentage.`,
      ],
      steps: [{ key: "cover", agent: "dispatch", words: "Offer uncovered visits to eligible cleaners, replace no-answers and find backup cover, under Dispatch's own rules.", allowedActions: [...DISPATCH_ACTIONS], dependsOn: [], cadenceHours: 6, maxRuns }],
      needs,
      canStart: !needs.length,
    },
  };
}

async function recruiterPlan(ctx: Ctx, access: Access, request: RecruiterRequest, now: number): Promise<PlanResult> {
  const company = access.company;
  const target = Math.floor(request.target);
  if (!Number.isFinite(target) || target < 1) return { ok: false, why: "Say how many cleaners you want ready (at least one)." };
  if (target > 200) return { ok: false, why: "That's more cleaners than one objective can track. Split it by area or role." };
  const due = resolveDeadline(request.deadline, now, company.timezone);
  if (typeof due !== "number") return { ok: false, why: due.error };
  const minWeekdays = Math.min(5, Math.max(0, Math.floor(request.minWeekdays ?? 0)));
  const needs: Need[] = [];

  // The role: reuse the one named, or the only open one. Several open roles: ask which.
  const open = await ctx.db
    .query("hiringNeeds")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "open"))
    .take(50);
  let need: Doc<"hiringNeeds"> | null = null;
  if (request.needId) {
    const found = await ctx.db.get(request.needId);
    if (!found || found.companyId !== company._id) return { ok: false, why: "That hiring role isn't in this company." };
    need = found;
    if (found.status !== "open") needs.push({ kind: "setup", words: `"${found.title}" isn't open. Open it so applicants can apply.`, href: "/app/agents/recruiter" });
  } else if (open.length === 1) need = open[0];
  else if (open.length > 1) {
    needs.push({ kind: "question", key: "needId", words: "Which role is this for?", choices: open.map((row) => ({ value: row._id, label: `${row.title} · ${row.location}` })) });
  } else {
    needs.push({ kind: "setup", words: "There's no open hiring role yet. Set one up with an application form first; the objective can track it once it's open.", href: "/app/agents/recruiter" });
  }

  const zips = (request.zips && request.zips.length ? request.zips : need?.coverageAreas ?? []).map(normalizeZip).filter((zip) => /^\d{5}$/.test(zip));
  const uniqueZips = [...new Set(zips)].slice(0, 200);
  if (!uniqueZips.length && need) needs.push({ kind: "question", key: "zips", words: `"${need.title}" has no ZIP codes yet. Which ZIP codes should count?` });
  if (request.minWeekdays === undefined) {
    needs.push({
      kind: "question",
      key: "minWeekdays",
      words: "How many weekdays should a cleaner be available to count?",
      choices: [
        { value: "1", label: "Any weekday" },
        { value: "3", label: "At least 3 weekdays" },
        { value: "5", label: "Monday to Friday" },
        { value: "0", label: "Any availability" },
      ],
    });
  }

  // Who can do it: Recruiter's runtime for this person, and the company's objectives switch.
  const off = await objectivesOff(ctx, company._id);
  if (off) needs.push({ kind: "off", words: off });
  const state = await availability(ctx, access, "recruiter");
  if (!state.ok) needs.push({ kind: "locked", words: state.why, ...(state.fix === "plan" ? { href: "/app/settings/billing" } : state.fix === "settings" ? { href: "/app/settings/agents" } : {}) });

  // What the records say now.
  const facts = await cleanerFacts(ctx, company, now);
  const m = measure(facts, { zips: uniqueZips, minWeekdays });
  const counts: PlanCard["facts"] = [{ label: "Ready cleaners in scope now (your starting point)", value: m.readyInScope.length, source: "Cleaners" }];
  counts.push({ label: "In onboarding and in scope", value: m.pipeline.length, source: "Cleaners" });
  let awaitingForm = 0;
  let active = 0;
  let interviewing = 0;
  if (need) {
    const apps = await ctx.db
      .query("applications")
      .withIndex("by_company_need", (q) => q.eq("companyId", company._id).eq("needId", need!._id))
      .take(2000);
    for (const app of apps) {
      if (!ACTIVE_STAGES.includes(app.stage)) continue;
      active += 1;
      if (AWAITING_FORM.includes(app.stage)) awaitingForm += 1;
      if (app.stage === "interview" || app.stage === "decision_pending") interviewing += 1;
    }
    counts.push({ label: `Active applicants for ${need.title}`, value: active, source: "Applications" });
    counts.push({ label: "Haven't finished the application", value: awaitingForm, source: "Applications" });
    counts.push({ label: "Interviewing or awaiting a decision", value: interviewing, source: "Applications" });
  }

  const days = Math.max(1, Math.ceil((due - now) / DAY_MS));
  const maxRuns = Math.min(days, 60);
  const steps: Step[] = [
    {
      key: "recruit",
      agent: "recruiter",
      words: "Follow up on unfinished applications, answer applicants' questions, offer interview times and remind new cleaners about onboarding steps.",
      allowedActions: [...RECRUITER_ACTIONS],
      dependsOn: [],
      cadenceHours: 24,
      maxRuns,
    },
  ];

  const approvals: PlanCard["approvals"] = [];
  for (const action of RECRUITER_ACTIONS) {
    const authority = await authorityFor(ctx, company._id, action, now);
    const label = actionDef(action)?.label ?? action;
    if (authority.kind === "level" && authority.level === "propose") approvals.push({ action, label });
  }

  const summaryParts = [];
  if (need) summaryParts.push(`You have ${plural(active, "active applicant")} for ${need.title}.`);
  if (awaitingForm) summaryParts.push(`${awaitingForm === 1 ? "One still needs" : `${awaitingForm} still need`} to finish the application.`);
  if (m.pipeline.length) summaryParts.push(`${plural(m.pipeline.length, "cleaner")} in this area ${m.pipeline.length === 1 ? "is" : "are"} in onboarding now.`);
  if (!summaryParts.length) summaryParts.push("No applicants or cleaners in onboarding match this yet.");
  if (need && active < target) summaryParts.push(`That's fewer applicants than the ${target} you want, so new applications will be needed. Recruiter can't source candidates on its own; share the application link to bring more in.`);

  const title = `Get ${plural(target, "new cleaner")} ready${need ? ` for the ${need.title} role` : ""}`;
  const scopeWords = [
    uniqueZips.length ? `Works in: ${uniqueZips.slice(0, 12).join(", ")}${uniqueZips.length > 12 ? ` and ${uniqueZips.length - 12} more` : ""}` : "Area: not chosen yet",
    minWeekdays === 0 ? "Availability: any" : minWeekdays === 5 ? "Availability: Monday to Friday" : `Availability: at least ${plural(minWeekdays, "weekday")}`,
    "Counts cleaners who become ready after you start, however they were added. Anyone ready today is your starting point.",
  ];
  const canStart = !needs.length && need !== null;
  return {
    ok: true,
    card: {
      kind: RECRUITER_KIND,
      type: "target",
      title,
      metric: { ...RECRUITER_METRIC },
      target,
      deadline: { at: due, words: deadlineWords(due, company.timezone) },
      lead: "recruiter",
      facts: counts,
      summary: summaryParts.join(" "),
      firstSteps: awaitingForm
        ? `Follow up with the ${plural(awaitingForm, "applicant")} who haven't finished, then offer interview times from your calendar.`
        : "Check the applications in progress, offer interview times from your calendar and remind new cleaners about onboarding.",
      withYou: [...RECRUITER_WITH_YOU],
      approvals,
      usage: { maxRuns, words: `Up to ${plural(maxRuns, "Recruiter run")} over the objective, at most one a day, each charged like any other agent run on your plan. Messages use your usual messaging allowance.` },
      scope: { kind: RECRUITER_KIND, ...(need ? { needId: need._id } : {}), zips: uniqueZips, minWeekdays },
      scopeWords,
      steps,
      needs,
      canStart,
    },
  };
}
