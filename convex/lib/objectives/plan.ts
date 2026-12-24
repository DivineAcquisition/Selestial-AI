/**
 * Builds the plan card for an objective from the company's own records: what is eligible and where it came from,
 * what is already covered, what is missing, which steps the team would take, what stays with people, which actions
 * would wait for approval and how much agent work it could use. Nothing here writes. Estimates that can't be
 * known are said to be unknown.
 */
import type { StepCheck } from "./graph";
import { EXCLUSION_WORDS, reportWords, withoutExcluded, type Compose } from "./compose";
import { RESEARCH_KIND, RESEARCH_METRIC, RESEARCH_WITH_YOU, SECTION_WORDS, SECTIONS, type Section } from "./research";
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
import { businessSettingsOf } from "../settings/business";
import { conflictsFor } from "./conflicts";
import { CARE_ACTIONS, CARE_KIND, CARE_METRIC, CARE_WINDOW_DAYS, CARE_WITH_YOU, careRequestsSince, judgeRequest, minutesWords } from "./care";
import { QUALITY_ACTIONS, QUALITY_KIND, QUALITY_METRIC, QUALITY_WINDOW_DAYS, QUALITY_WITH_YOU, qualityChecks } from "./quality";
import { campaignBookings, MARKETING_ACTIONS, MARKETING_EXECUTION_ACTIONS, MARKETING_KIND, MARKETING_METRIC, MARKETING_STEP_ACTIONS, MARKETING_WITH_YOU } from "./marketing";
import { outreachGate, PROSPECTOR_ACTIONS, PROSPECTOR_KIND, PROSPECTOR_METRIC, PROSPECTOR_WITH_YOU, walkthroughsSince } from "./prospector";
import { inactiveCohort, RETENTION_ACTIONS, RETENTION_KIND, RETENTION_METRIC, RETENTION_WITH_YOU } from "./retention";
import { dollars, recurringValues, SALES_ACTIONS, SALES_DISCOUNT_ACTION, SALES_KIND, SALES_METRIC, SALES_WITH_YOU } from "./sales";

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
export type SalesRequest = {
  kind: typeof SALES_KIND;
  mode: "add" | "reach";
  amountCents: number;
  deadline: Deadline;
  allowDiscounts?: boolean;
  /** The whole team on it: Retention protects current customers and Marketing prepares demand when the pipeline is short. */
  team?: boolean;
  /** One area: the place as said ("Columbia"), and the ZIP codes confirmed for it. Without zips, they're proposed. */
  area?: string;
  zips?: string[];
  /** What to work first. */
  focus?: ("open_quotes" | "former_customers")[];
  /** A ceiling for planning ad spend, in whole cents. Never an authorization. */
  adCeilingCents?: number;
  request?: string;
};
export type RetentionRequest = {
  kind: typeof RETENTION_KIND;
  amountCents: number;
  deadline: Deadline;
  inactiveDays?: number;
  discountCeiling?: number;
  request?: string;
};
export type CareRequest = {
  kind: typeof CARE_KIND;
  /** The percentage of routine requests answered in time. */
  target: number;
  /** Business minutes to a first reply. */
  minutes?: number;
  deadline?: Deadline;
  request?: string;
};
export type QualityRequest = {
  kind: typeof QUALITY_KIND;
  /** The percentage of done visits reviewed in time with complete evidence. */
  target: number;
  /** Hours after the crew reports a visit done. */
  hours?: number;
  deadline?: Deadline;
  request?: string;
};
export type MarketingRequest = { kind: typeof MARKETING_KIND; target: number; deadline: Deadline; request?: string };
export type ProspectorRequest = { kind: typeof PROSPECTOR_KIND; target: number; deadline: Deadline; request?: string };
/** An assessment: a sourced deliverable, with no authority to act (lib/objectives/research.ts). */
export type ResearchRequest = { kind: typeof RESEARCH_KIND; topic: string; location: string; questions?: string[]; deadline: Deadline; request?: string };
export type ObjectiveRequest = RecruiterRequest | DispatchRequest | SalesRequest | RetentionRequest | CareRequest | QualityRequest | MarketingRequest | ProspectorRequest | ResearchRequest;

export type Need =
  | { kind: "question"; key: string; words: string; choices?: { value: string; label: string }[] }
  | { kind: "setup"; words: string; href: string }
  | { kind: "locked"; words: string; href?: string }
  | { kind: "off"; words: string }
  /** Said plainly, doesn't block: a tension with other work (lib/objectives/conflicts.ts). */
  | { kind: "note"; words: string; href?: string };

export type Step = { key: string; agent: Doc<"agentRuns">["agent"]; words: string; allowedActions: string[]; dependsOn: string[]; cadenceHours: number; maxRuns: number; startWhen?: StepCheck[]; completeWhen?: StepCheck };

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
  scope:
    | { kind: typeof RECRUITER_KIND; needId?: Id<"hiringNeeds">; zips: string[]; minWeekdays: number }
    | { kind: typeof DISPATCH_KIND; leadHours: number; windowDays: number }
    | { kind: typeof SALES_KIND; mode: "add" | "reach"; allowDiscounts: boolean; team?: boolean; area?: string; zips?: string[]; focus?: ("open_quotes" | "former_customers")[]; adCeilingCents?: number }
    | { kind: typeof RETENTION_KIND; inactiveDays: number; discountCeiling: number }
    | { kind: typeof CARE_KIND; minutes: number; windowDays: number }
    | { kind: typeof QUALITY_KIND; hours: number; windowDays: number }
    | { kind: typeof MARKETING_KIND }
    | { kind: typeof PROSPECTOR_KIND }
    | { kind: typeof RESEARCH_KIND; topic: string; location: string; questions: string[]; sections: string[] };
  scopeWords: string[];
  steps: Step[];
  needs: Need[];
  /** Start is offered only when nothing above blocks it. */
  canStart: boolean;
};

export type PlanResult = { ok: true; card: PlanCard } | { ok: false; why: string };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Needs that stop a start. A question is answered in the conversation; a note only informs. */
export function blocking(need: Need): boolean {
  return need.kind !== "question" && need.kind !== "note";
}

/**
 * The plan card for a request, with conflicts against the company's other objectives (lib/objectives/conflicts.ts):
 * a duplicate blocks, a tension is noted. `self` is the objective being started or changed, left out of the check.
 */
export async function planFor(ctx: Ctx, access: Access, request: ObjectiveRequest, now: number, self?: Id<"objectives">): Promise<PlanResult> {
  const plan = await buildPlan(ctx, access, request, now);
  if (!plan.ok) return plan;
  const conflicts = await conflictsFor(ctx, access.companyId, plan.card.scope, self);
  if (!conflicts.length) return plan;
  const needs = [...plan.card.needs, ...conflicts];
  return { ok: true, card: { ...plan.card, needs, canStart: plan.card.canStart && !conflicts.some(blocking) } };
}

async function buildPlan(ctx: Ctx, access: Access, request: ObjectiveRequest, now: number): Promise<PlanResult> {
  if (request.kind === RECRUITER_KIND) return recruiterPlan(ctx, access, request, now);
  if (request.kind === DISPATCH_KIND) return dispatchPlan(ctx, access, request, now);
  if (request.kind === SALES_KIND) return salesPlan(ctx, access, request, now);
  if (request.kind === RETENTION_KIND) return retentionPlan(ctx, access, request, now);
  if (request.kind === CARE_KIND) return carePlan(ctx, access, request, now);
  if (request.kind === QUALITY_KIND) return qualityPlan(ctx, access, request, now);
  if (request.kind === MARKETING_KIND) return marketingPlan(ctx, access, request, now);
  if (request.kind === PROSPECTOR_KIND) return prospectorPlan(ctx, access, request, now);
  if (request.kind === RESEARCH_KIND) return researchPlan(access, request, now);
  return { ok: false, why: "That kind of objective isn't supported yet." };
}

/**
 * A plan with what the person composed applied on top (lib/objectives/compose.ts): excluded actions taken out of every
 * step (a step that only existed for them goes, with what waits on it), and the reporting cadence stated on the card.
 */
export async function composedPlanFor(ctx: Ctx, access: Access, request: ObjectiveRequest, compose: Compose | undefined, now: number, self?: Id<"objectives">): Promise<PlanResult> {
  const plan = await planFor(ctx, access, request, now, self);
  if (!plan.ok || !compose) return plan;
  const card = plan.card;
  const excluded = compose.excluded ?? [];
  const { steps, dropped } = withoutExcluded(card.steps, excluded);
  const lines: string[] = [];
  if (excluded.length) lines.push(`Ruled out by you: ${excluded.map((e) => EXCLUSION_WORDS[e]).join(", ")}. No step may do these${dropped.length ? `, so ${dropped.map((key) => `"${key}"`).join(" and ")} ${dropped.length === 1 ? "isn't" : "aren't"} part of it` : ""}, and a later replan can't add them back.`);
  if (compose.report) lines.push(`You get an update ${reportWords(compose.report)} on your clock, in Selestial, written from the records.`);
  return { ok: true, card: { ...card, steps, scopeWords: [...card.scopeWords, ...lines], withYou: excluded.length ? [...card.withYou, `Anything involving ${excluded.map((e) => EXCLUSION_WORDS[e]).join(", ")}.`] : card.withYou } };
}

/** The request a saved revision stands for, to re-check it against the records now. */
/** ZIP codes of the company's own customer properties in a place, by its city name. Read only. */
export async function zipsIn(ctx: Ctx, companyId: Id<"companies">, place: string): Promise<string[]> {
  const name = place.trim().toLowerCase().replace(/,.*$/, "");
  const rows = await ctx.db
    .query("properties")
    .withIndex("by_company_postal", (q) => q.eq("companyId", companyId))
    .take(3000);
  return [...new Set(rows.filter((row) => row.address.city.trim().toLowerCase() === name).map((row) => row.address.postalCode.trim().slice(0, 5)).filter((zip) => /^\d{5}$/.test(zip)))].sort().slice(0, 60);
}

export function requestFromRevision(revision: Pick<Doc<"objectiveRevisions">, "scope" | "target" | "deadlineAt">): ObjectiveRequest {
  const scope = revision.scope;
  if (scope.kind === DISPATCH_KIND) return { kind: DISPATCH_KIND, target: revision.target, leadHours: scope.leadHours, ...(revision.deadlineAt ? { deadline: { kind: "at", at: revision.deadlineAt } } : {}) };
  if (scope.kind === SALES_KIND) return { kind: SALES_KIND, mode: scope.mode, amountCents: revision.target, deadline: { kind: "at", at: revision.deadlineAt ?? 0 }, allowDiscounts: scope.allowDiscounts, ...(scope.team ? { team: true } : {}), ...(scope.area ? { area: scope.area } : {}), ...(scope.zips ? { zips: scope.zips } : {}), ...(scope.focus ? { focus: scope.focus } : {}), ...(scope.adCeilingCents !== undefined ? { adCeilingCents: scope.adCeilingCents } : {}) };
  if (scope.kind === MARKETING_KIND || scope.kind === PROSPECTOR_KIND) return { kind: scope.kind, target: revision.target, deadline: { kind: "at", at: revision.deadlineAt ?? 0 } };
  if (scope.kind === CARE_KIND) return { kind: CARE_KIND, target: revision.target, minutes: scope.minutes, ...(revision.deadlineAt ? { deadline: { kind: "at", at: revision.deadlineAt } } : {}) };
  if (scope.kind === QUALITY_KIND) return { kind: QUALITY_KIND, target: revision.target, hours: scope.hours, ...(revision.deadlineAt ? { deadline: { kind: "at", at: revision.deadlineAt } } : {}) };
  if (scope.kind === RESEARCH_KIND) return { kind: RESEARCH_KIND, topic: scope.topic, location: scope.location, questions: scope.questions, deadline: { kind: "at", at: revision.deadlineAt ?? 0 } };
  if (scope.kind === RETENTION_KIND) return { kind: RETENTION_KIND, amountCents: revision.target, deadline: { kind: "at", at: revision.deadlineAt ?? 0 }, inactiveDays: scope.inactiveDays, discountCeiling: scope.discountCeiling };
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
      canStart: !needs.some(blocking),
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

// ── Sales: net recurring monthly value ─────────────────────────────────────────────────────────────

async function salesPlan(ctx: Ctx, access: Access, request: SalesRequest, now: number): Promise<PlanResult> {
  const company = access.company;
  const amount = Math.round(request.amountCents);
  if (!Number.isFinite(amount) || amount < 10_000 || amount > 100_000_000) return { ok: false, why: "Give an amount between $100 and $1,000,000 a month." };
  const at = resolveDeadline(request.deadline, now, company.timezone);
  if (typeof at !== "number") return { ok: false, why: at.error };
  const needs: Need[] = [];
  const off = await objectivesOff(ctx, company._id);
  if (off) needs.push({ kind: "off", words: off });
  // Revenue is the Owner's to see (role-based financial visibility, decision D18): only the Owner plans or starts it.
  if (access.role !== "owner") needs.push({ kind: "locked", words: "Revenue objectives are the Owner's: amounts are shown to the Owner only. Ask the Owner to start this one." });
  const state = await availability(ctx, access, "sales");
  if (!state.ok) needs.push({ kind: "locked", words: `${state.why} You can still follow up quotes yourself from Sales.`, ...(state.fix === "plan" ? { href: "/app/settings/billing" } : state.fix === "settings" ? { href: "/app/settings/agents" } : {}) });
  // One area: the ZIP codes come from the person, or are proposed from the company's own customers there.
  let zips = (request.zips ?? []).map((zip) => zip.trim().slice(0, 5)).filter((zip) => /^\d{5}$/.test(zip));
  const area = request.area?.trim().slice(0, 80) || undefined;
  if (area && !zips.length) {
    zips = await zipsIn(ctx, company._id, area);
    if (!zips.length) needs.push({ kind: "question", key: "zips", words: `Which ZIP codes count as ${area}? None of your customers' addresses name it, so the plan can't tell which work counts.` });
  }
  const adCeiling = request.adCeilingCents !== undefined ? Math.round(request.adCeilingCents) : undefined;
  if (adCeiling !== undefined && (!Number.isFinite(adCeiling) || adCeiling < 0 || adCeiling > 10_000_000)) return { ok: false, why: "Keep the advertising ceiling between $0 and $100,000." };
  const focus = [...new Set(request.focus ?? [])];
  const now$ = await recurringValues(ctx, company, now, zips.length ? zips : undefined);
  const active = now$.values.filter((row) => row.cents > 0);
  const target = amount;
  if (request.mode === "reach" && now$.total >= amount) return { ok: false, why: `Recurring service is already ${dollars(now$.total)} a month, at or above ${dollars(amount)}. Try "add" an amount instead.` };
  const gap = request.mode === "add" ? amount : amount - now$.total;
  const actions: string[] = [...SALES_ACTIONS, ...(request.allowDiscounts ? [SALES_DISCOUNT_ACTION] : [])];
  const approvals: PlanCard["approvals"] = [];
  for (const action of actions) {
    const authority = await authorityFor(ctx, company._id, action, now);
    if (authority.kind === "level" && authority.level === "propose") approvals.push({ action, label: actionDef(action)?.label ?? action });
  }
  const facts: PlanCard["facts"] = [
    { label: "Recurring customers now", value: active.length, source: "Recurring plans" },
    { label: "Paused now", value: now$.values.filter((row) => row.why === "paused").length, source: "Recurring plans" },
  ];
  const average = active.length ? Math.round(now$.total / active.length) : null;
  const summary = [
    `Recurring service is ${dollars(now$.total)} a month today, from ${plural(active.length, "plan")}${now$.partial ? " (read in part: the company has more plans than one read covers)" : ""}.`,
    average ? `At about ${dollars(average)} a month per customer, ${dollars(gap)} is roughly ${Math.ceil(gap / average)} more recurring customers, before any losses.` : "There's no recurring service yet to estimate from, so how many customers this takes isn't known.",
    "This counts scheduled recurring service value, not cash collected, and never quotes that haven't become a recurring plan.",
  ].join(" ");
  const maxRuns = 40;
  const team = request.team ? await teamFor(ctx, access, company._id, { gap, average, recurring: active.length, now, adCeilingCents: adCeiling, formerFirst: focus.includes("former_customers") }) : null;
  if (team) facts.push(...team.facts);
  const composed: string[] = [];
  if (area) composed.push(zips.length ? `Only ${area}: recurring plans at properties in ${zips.join(", ")} count${request.zips?.length ? "" : " (proposed from your customers' addresses there; change them if that isn't the area)"}.` : `Only ${area}, once you say which ZIP codes count.`);
  if (focus.length) composed.push(`First: ${focus.map((f) => (f === "open_quotes" ? "open quotes" : "eligible former customers")).join(", then ")}. Marketing's launch waits until they've had their chance.`);
  if (adCeiling !== undefined) composed.push(team?.steps.some((step) => step.key === "launch") ? `Up to ${dollars(adCeiling)} in ads is the most this plan works within. It authorizes no spending: each campaign still needs your ad-spend authorization, checked again before it turns on.` : `Up to ${dollars(adCeiling)} in ads was mentioned, but ads aren't part of this plan${request.team ? ": there are enough open quotes, or Marketing isn't available" : ": ask for the team to include Marketing"}.`);
  return {
    ok: true,
    card: {
      kind: SALES_KIND,
      type: "target",
      title: `${request.mode === "add" ? `Add ${dollars(amount)}` : `Reach ${dollars(amount)}`} a month in recurring service${area ? ` in ${area}` : ""}`,
      metric: { ...SALES_METRIC },
      target,
      deadline: { at, words: deadlineWords(at, company.timezone) },
      lead: "sales",
      facts,
      summary,
      firstSteps: "Follow up open quotes and inquiries with your approved prices, and offer one-time customers a recurring plan at the times they choose.",
      withYou: [...SALES_WITH_YOU],
      approvals,
      usage: { maxRuns, words: `Sales is woken at most every 12 hours, up to ${maxRuns} runs before you're asked to renew. Reading recurring value uses no credits.` },
      scope: { kind: SALES_KIND, mode: request.mode, allowDiscounts: Boolean(request.allowDiscounts), ...(team ? { team: true } : {}), ...(area ? { area } : {}), ...(zips.length ? { zips } : {}), ...(focus.length ? { focus } : {}), ...(adCeiling !== undefined ? { adCeilingCents: adCeiling } : {}) },
      scopeWords: [
        request.mode === "add" ? `Counts the net change from ${dollars(now$.total)} a month: new and grown plans add, lost, shrunk and paused plans subtract.` : `Counts the total recurring value a month, against ${dollars(amount)}.`,
        "A plan's value is its price in force today times its visits per year, divided by twelve. A price change waiting for you isn't used.",
        request.allowDiscounts ? "Discounts inside your rules are allowed; anything beyond them comes to you." : "No discounts: any price below your rates comes to you.",
        ...composed,
        ...(team?.words ?? []),
      ],
      steps: [{ key: "grow", agent: "sales", words: "Follow up open quotes and inquiries, answer with approved prices, and confirm the times customers choose.", allowedActions: actions, dependsOn: [], cadenceHours: 12, maxRuns }, ...(team?.steps ?? [])],
      needs,
      canStart: !needs.some(blocking),
    },
  };
}

// ── Retention: recovered bookings ───────────────────────────────────────────────────────────────────

async function retentionPlan(ctx: Ctx, access: Access, request: RetentionRequest, now: number): Promise<PlanResult> {
  const company = access.company;
  const amount = Math.round(request.amountCents);
  if (!Number.isFinite(amount) || amount < 5_000 || amount > 10_000_000) return { ok: false, why: "Give an amount between $50 and $100,000." };
  const ceiling = Math.round((request.discountCeiling ?? 0) * 10) / 10;
  if (ceiling < 0 || ceiling > 50) return { ok: false, why: "Keep the discount ceiling between 0% and 50%." };
  const inactiveDays = Math.round(request.inactiveDays ?? 60);
  if (inactiveDays < 14 || inactiveDays > 730) return { ok: false, why: "Count customers inactive between 14 days and 2 years." };
  const at = resolveDeadline(request.deadline, now, company.timezone);
  if (typeof at !== "number") return { ok: false, why: at.error };
  const needs: Need[] = [];
  const off = await objectivesOff(ctx, company._id);
  if (off) needs.push({ kind: "off", words: off });
  if (access.role !== "owner") needs.push({ kind: "locked", words: "Revenue objectives are the Owner's: amounts are shown to the Owner only. Ask the Owner to start this one." });
  const state = await availability(ctx, access, "retention");
  if (!state.ok) needs.push({ kind: "locked", words: `${state.why} You can still reach out to past customers yourself.`, ...(state.fix === "plan" ? { href: "/app/settings/billing" } : state.fix === "settings" ? { href: "/app/settings/agents" } : {}) });
  const cohort = await inactiveCohort(ctx, company._id, inactiveDays, now);
  if (!cohort.members.length) needs.push({ kind: "setup", words: `No customer has been inactive ${inactiveDays} days or more, so there's no one to win back yet. Try a shorter period.`, href: "/app/agents/retention" });
  const approvals: PlanCard["approvals"] = [];
  for (const action of RETENTION_ACTIONS) {
    const authority = await authorityFor(ctx, company._id, action, now);
    if (authority.kind === "level" && authority.level === "propose") approvals.push({ action, label: actionDef(action)?.label ?? action });
  }
  const maxRuns = 40;
  return {
    ok: true,
    card: {
      kind: RETENTION_KIND,
      type: "target",
      title: `Win back ${dollars(amount)} in bookings from past customers`,
      metric: { ...RETENTION_METRIC },
      target: amount,
      deadline: { at, words: deadlineWords(at, company.timezone) },
      lead: "retention",
      facts: [
        { label: `Inactive ${inactiveDays}+ days`, value: cohort.members.length, source: "Visits" },
        { label: "Left out: open serious case or complaint", value: cohort.excluded.serious, source: "Retention cases" },
      ],
      summary: [
        cohort.members.length ? `${plural(cohort.members.length, "customer")} ${cohort.members.length === 1 ? "hasn't" : "haven't"} had a visit in ${inactiveDays} days or more and ${cohort.members.length === 1 ? "has" : "have"} nothing scheduled.` : `No customer is inactive ${inactiveDays} days or more yet.`,
        cohort.excluded.serious ? `${plural(cohort.excluded.serious, "customer")} with an open complaint or serious concern ${cohort.excluded.serious === 1 ? "is" : "are"} left out.` : "",
        cohort.partial ? "The company has more customers than one read covers, so the group was read in part." : "",
        "Counts confirmed bookings that follow return outreach, at their price after any discount. It doesn't claim outreach caused every booking.",
      ]
        .filter(Boolean)
        .join(" "),
      firstSteps: "Open a return case for each eligible customer and send a return offer under your contact rules. Retention names no price or discount: those follow your approved pricing.",
      withYou: [...RETENTION_WITH_YOU],
      approvals,
      usage: { maxRuns, words: `Retention is woken at most every 12 hours, up to ${maxRuns} runs before you're asked to renew. Reading bookings uses no credits.` },
      scope: { kind: RETENTION_KIND, inactiveDays, discountCeiling: ceiling },
      scopeWords: [
        `Customers inactive ${inactiveDays}+ days with nothing scheduled; anyone with an open complaint or serious concern is left out. Eligibility is checked again before each message.`,
        ceiling ? `Retention's messages name no price or discount. A booking discounted up to ${ceiling}% counts; one discounted more is shown but not counted.` : "Retention's messages name no price or discount. A discounted booking is shown but not counted.",
        "A cancelled booking stops counting. Replies are shown as progress, never as value.",
      ],
      steps: [{ key: "win_back", agent: "retention", words: `Reach out to customers inactive ${inactiveDays}+ days with a return offer that names no price or discount, and hand interested replies to Sales.`, allowedActions: [...RETENTION_ACTIONS], dependsOn: [], cadenceHours: 12, maxRuns }],
      needs,
      canStart: !needs.some(blocking),
    },
  };
}

/** The availability check's need, shared by the standards: a locked lane says why and what the person can still do. */
function lockedNeed(state: { why: string; fix?: string }, still: string): Need {
  return { kind: "locked", words: `${state.why} ${still}`, ...(state.fix === "plan" ? { href: "/app/settings/billing" } : state.fix === "settings" ? { href: "/app/settings/agents" } : {}) };
}

async function approvalsFor(ctx: Ctx, companyId: Id<"companies">, actions: readonly string[], now: number): Promise<PlanCard["approvals"]> {
  const approvals: PlanCard["approvals"] = [];
  for (const action of actions) {
    const authority = await authorityFor(ctx, companyId, action, now);
    if (authority.kind === "level" && authority.level === "propose") approvals.push({ action, label: actionDef(action)?.label ?? action });
  }
  return approvals;
}

async function carePlan(ctx: Ctx, access: Access, request: CareRequest, now: number): Promise<PlanResult> {
  const company = access.company;
  const target = Math.round(request.target * 10) / 10;
  if (!Number.isFinite(target) || target < 50 || target > 100) return { ok: false, why: "Give a standard between 50% and 100% of requests." };
  const minutes = Math.round(request.minutes ?? 30);
  if (minutes < 5 || minutes > 480) return { ok: false, why: "Give a response time between 5 business minutes and 8 business hours." };
  let due: number | null = null;
  if (request.deadline) {
    const at = resolveDeadline(request.deadline, now, company.timezone);
    if (typeof at !== "number") return { ok: false, why: at.error };
    due = at;
  }
  const needs: Need[] = [];
  const off = await objectivesOff(ctx, company._id);
  if (off) needs.push({ kind: "off", words: off });
  const hours = businessSettingsOf(company).hours;
  if (!hours.length) needs.push({ kind: "setup", words: "Set your booking hours first (Business settings): the response clock runs only during them, so a message at night isn't counted against you.", href: "/app/settings/business" });
  const state = await availability(ctx, access, "customer-care");
  if (!state.ok) needs.push(lockedNeed(state, "You can still answer client messages yourself in Conversations."));
  // The last week as it stands, judged the same way the objective will judge it.
  const { rows } = await careRequestsSince(ctx, company._id, now - CARE_WINDOW_DAYS * DAY_MS);
  const judged = hours.length ? rows.filter((row) => row.excluded === null).map((row) => judgeRequest({ requestId: row.request._id, createdAt: row.request.createdAt, repliedAt: row.repliedAt, reopened: row.request.reopened.length }, minutes, hours, company.timezone, now)) : [];
  const within = judged.filter((row) => row.state === "within").length;
  const decided = judged.filter((row) => row.state !== "waiting").length;
  const waiting = judged.filter((row) => row.state === "waiting").length;
  const facts: PlanCard["facts"] = [
    { label: "Routine requests in the last 7 days", value: judged.length, source: "Client requests" },
    { label: `Answered within ${minutesWords(minutes)}`, value: within, source: "Messages sent" },
    { label: "Left out: complaints, urgent or entered by your team", value: rows.length - judged.length, source: "Client requests" },
    { label: "Waiting for a first reply now", value: waiting, source: "Client requests" },
  ];
  const approvals = await approvalsFor(ctx, company._id, CARE_ACTIONS, now);
  const summary = [
    decided ? `${within} of ${decided} routine requests in the last 7 days had a first reply within ${minutesWords(minutes)}.` : "No routine client requests in the last 7 days to compare with.",
    "Complaints and urgent requests go to a person, as they do today, and aren't part of the percentage.",
  ].join(" ");
  const maxRuns = 60;
  return {
    ok: true,
    card: {
      kind: CARE_KIND,
      type: "standard",
      title: `Answer ${target}% of routine requests within ${minutesWords(minutes)}`,
      metric: { ...CARE_METRIC },
      target,
      deadline: due ? { at: due, words: deadlineWords(due, company.timezone) } : null,
      lead: "customer-care",
      facts,
      summary,
      firstSteps: waiting ? `Answer the ${plural(waiting, "request")} waiting for a first reply, then keep each new one inside ${minutesWords(minutes)}.` : `Watch each new routine request and step in when one gets close to ${minutesWords(minutes)} without a reply.`,
      withYou: [...CARE_WITH_YOU],
      approvals,
      usage: { maxRuns, words: `Customer Care is woken only when a request is halfway to ${minutesWords(minutes)} with nobody on it, at most every hour, up to ${maxRuns} runs before you're asked to renew. Measuring response times uses no credits.` },
      scope: { kind: CARE_KIND, minutes, windowDays: CARE_WINDOW_DAYS },
      scopeWords: [
        `The clock starts when the client writes and runs only in your booking hours, on your own time zone. A message after hours starts at the next opening.`,
        "It stops at the first reply that reached the client for that request. An automatic acknowledgment, a note to your team, a hand-off or a message that failed doesn't stop it.",
        `The level is judged over the last ${CARE_WINDOW_DAYS} days, request by request. Reopened requests are shown, but don't change the first-response result.`,
      ],
      steps: [{ key: "answer", agent: "customer-care", words: "Answer routine client requests from the records, under Customer Care's own rules, and hand anything else to the right person.", allowedActions: [...CARE_ACTIONS], dependsOn: [], cadenceHours: 1, maxRuns }],
      needs,
      canStart: !needs.some(blocking),
    },
  };
}

async function qualityPlan(ctx: Ctx, access: Access, request: QualityRequest, now: number): Promise<PlanResult> {
  const company = access.company;
  const target = Math.round(request.target * 10) / 10;
  if (!Number.isFinite(target) || target < 50 || target > 100) return { ok: false, why: "Give a standard between 50% and 100% of visits." };
  const hours = Math.round(request.hours ?? 24);
  if (hours < 1 || hours > 168) return { ok: false, why: "Give a review time between 1 hour and 7 days after a visit is done." };
  let due: number | null = null;
  if (request.deadline) {
    const at = resolveDeadline(request.deadline, now, company.timezone);
    if (typeof at !== "number") return { ok: false, why: at.error };
    due = at;
  }
  const needs: Need[] = [];
  const off = await objectivesOff(ctx, company._id);
  if (off) needs.push({ kind: "off", words: off });
  const state = await availability(ctx, access, "quality");
  if (!state.ok) needs.push(lockedNeed(state, "You can still review completed visits yourself."));
  const since = now - QUALITY_WINDOW_DAYS * DAY_MS;
  const { checks } = await qualityChecks(ctx, company._id, hours, since, since, now);
  const counted = checks.filter((check) => check.state !== "left_out");
  const reviewed = counted.filter((check) => check.state === "reviewed").length;
  const facts: PlanCard["facts"] = [
    { label: `Visits done in the last 7 days, past ${hours} hours`, value: counted.length, source: "Visits" },
    { label: `Reviewed within ${hours} hours, evidence complete`, value: reviewed, source: "Completion reviews" },
    { label: "Exceptions: late, or a required photo or answer missing", value: counted.length - reviewed, source: "Completion reviews" },
  ];
  const approvals = await approvalsFor(ctx, company._id, QUALITY_ACTIONS, now);
  const maxRuns = 60;
  return {
    ok: true,
    card: {
      kind: QUALITY_KIND,
      type: "standard",
      title: `Review ${target}% of completed visits within ${hours} hours`,
      metric: { ...QUALITY_METRIC },
      target,
      deadline: due ? { at: due, words: deadlineWords(due, company.timezone) } : null,
      lead: "quality",
      facts,
      summary: counted.length ? `${reviewed} of ${counted.length} visits done in the last 7 days were reviewed within ${hours} hours with the evidence your standard asks for.` : "No completed visits in the last 7 days to compare with.",
      firstSteps: counted.length > reviewed ? `Review the ${plural(counted.length - reviewed, "visit")} still missing a complete review and ask cleaners for missing photos, then keep each new visit inside ${hours} hours.` : `Review each visit within ${hours} hours of the crew reporting it done, and ask for anything missing.`,
      withYou: [...QUALITY_WITH_YOU],
      approvals,
      usage: { maxRuns, words: `Quality is woken only when a done visit has no complete review, at most every 6 hours, up to ${maxRuns} runs before you're asked to renew. Checking reviews uses no credits.` },
      scope: { kind: QUALITY_KIND, hours, windowDays: QUALITY_WINDOW_DAYS },
      scopeWords: [
        `Each visit is checked ${hours} hours after the crew reports it done. It counts when its review has run and no required photo or answer is missing.`,
        "A visit missing evidence at its check stays an exception, even if the photo arrives later. Imported visits are left out.",
        `The level is judged over the last ${QUALITY_WINDOW_DAYS} days. Findings, corrections and refunds stay with you.`,
      ],
      steps: [{ key: "review", agent: "quality", words: "Review completed visits against the standard that applied and ask cleaners for missing photos or answers, under Quality's own rules.", allowedActions: [...QUALITY_ACTIONS], dependsOn: [], cadenceHours: 6, maxRuns }],
      needs,
      canStart: !needs.some(blocking),
    },
  };
}

/** A count target's amount and date, checked the same way for each acquisition kind. */
function countAndDate(request: { target: number; deadline: Deadline }, max: number, noun: string, now: number, timezone: string): { target: number; at: number } | { why: string } {
  const target = Math.round(request.target);
  if (!Number.isFinite(target) || target < 1 || target > max) return { why: `Give a number of ${noun} between 1 and ${max}.` };
  const at = resolveDeadline(request.deadline, now, timezone);
  if (typeof at !== "number") return { why: at.error };
  return { target, at };
}

async function marketingPlan(ctx: Ctx, access: Access, request: MarketingRequest, now: number): Promise<PlanResult> {
  const company = access.company;
  const checked = countAndDate(request, 500, "bookings", now, company.timezone);
  if ("why" in checked) return { ok: false, why: checked.why };
  const { target, at } = checked;
  const needs: Need[] = [];
  const off = await objectivesOff(ctx, company._id);
  if (off) needs.push({ kind: "off", words: off });
  const state = await availability(ctx, access, "marketing");
  if (!state.ok) needs.push(lockedNeed(state, "You can still run your own campaigns; add utm_campaign to your links and bookings are matched."));
  const recent = await campaignBookings(ctx, company._id, now - 30 * DAY_MS);
  const booked = recent.booked.filter((row) => row.counted).length;
  const approvals = await approvalsFor(ctx, company._id, MARKETING_STEP_ACTIONS, now);
  const maxRuns = 30;
  return {
    ok: true,
    card: {
      kind: MARKETING_KIND,
      type: "target",
      title: `Get ${plural(target, "booking")} from your campaigns`,
      metric: { ...MARKETING_METRIC },
      target,
      deadline: { at, words: deadlineWords(at, company.timezone) },
      lead: "marketing",
      facts: [
        { label: "Campaigns ready for you to launch", value: recent.stages.ready, source: "Marketing" },
        { label: "Campaigns live (launched by you)", value: recent.stages.live, source: "Marketing" },
        { label: "Bookings from campaigns, last 30 days", value: booked, source: "Bookings and inquiries" },
      ],
      summary: [
        "Marketing drafts campaigns for you to approve. Once you approve one, it can publish approved posts and create an approved Google Search campaign paused, each under your Agent Controls (Ask me first still asks). Turning a campaign on and every dollar of spend need that campaign's own ad-spend authorization.",
        recent.stages.ready ? `${plural(recent.stages.ready, "campaign")} ${recent.stages.ready === 1 ? "is" : "are"} ready for you to launch now.` : "",
        "Counts visits and confirmed bookings that came through a campaign's own link, each once. A launch or a click isn't a booking.",
      ]
        .filter(Boolean)
        .join(" "),
      firstSteps: recent.stages.ready ? "Remind you which campaigns are ready to launch, and draft another for the services and areas with room." : "Draft a campaign for the services and areas with room, for you to approve and launch.",
      withYou: [...MARKETING_WITH_YOU],
      approvals,
      usage: { maxRuns, words: `Marketing is woken at most once a day, up to ${maxRuns} runs before you're asked to renew. Counting bookings uses no credits; ad spend is yours, on your own accounts.` },
      scope: { kind: MARKETING_KIND },
      scopeWords: [
        "Ready, live and booked are kept apart: only a booking counts.",
        "A booking counts when its own record carries a campaign's tracking code from a link clicked after the start. A cancelled one stops counting.",
        "Booked through a campaign doesn't mean caused by it: the evidence names the campaign's link, nothing more.",
      ],
      steps: [{ key: "campaigns", agent: "marketing", words: "Draft campaigns for the services and areas with room, publish approved posts and set approved Google Search campaigns up paused under your Agent Controls, review launched ones each week, and hand capacity questions to Dispatch.", allowedActions: [...MARKETING_STEP_ACTIONS], dependsOn: [], cadenceHours: 24, maxRuns }],
      needs,
      canStart: !needs.some(blocking),
    },
  };
}

async function prospectorPlan(ctx: Ctx, access: Access, request: ProspectorRequest, now: number): Promise<PlanResult> {
  const company = access.company;
  const checked = countAndDate(request, 200, "walkthroughs", now, company.timezone);
  if ("why" in checked) return { ok: false, why: checked.why };
  const { target, at } = checked;
  const needs: Need[] = [];
  const off = await objectivesOff(ctx, company._id);
  if (off) needs.push({ kind: "off", words: off });
  const state = await availability(ctx, access, "prospector");
  if (!state.ok) needs.push(lockedNeed(state, "You can still add commercial leads to Sales yourself."));
  const settings = await ctx.db
    .query("prospectorSettings")
    .withIndex("by_company", (q) => q.eq("companyId", company._id))
    .first();
  const gate = outreachGate(settings, now);
  if (gate) needs.push({ kind: "setup", words: gate, href: "/app/agents/prospector/strategy" });
  const recent = await walkthroughsSince(ctx, company._id, now - 90 * DAY_MS);
  const approvals = await approvalsFor(ctx, company._id, PROSPECTOR_ACTIONS, now);
  const maxRuns = 30;
  return {
    ok: true,
    card: {
      kind: PROSPECTOR_KIND,
      type: "target",
      title: `Book ${plural(target, "walkthrough")} with new commercial accounts`,
      metric: { ...PROSPECTOR_METRIC },
      target,
      deadline: { at, words: deadlineWords(at, company.timezone) },
      lead: "prospector",
      facts: [
        { label: "Businesses handed to Sales so far", value: recent.handedOff, source: "Prospector" },
        { label: "Walkthroughs booked, last 90 days", value: recent.rows.filter((row) => row.counted).length, source: "Calendar" },
        { label: "Monthly credit limit (unchanged)", value: settings?.limits.monthlyCreditCap ?? 0, source: "Prospector setup" },
      ],
      summary: [
        "Prospector finds and writes to commercial businesses under the strategy, limit and approval level you confirmed, and hands interest to Sales, who books the walkthrough.",
        "Each business counts once, when its first walkthrough is on the calendar with a time. A reply or a request isn't a walkthrough.",
      ].join(" "),
      firstSteps: "Research suitable businesses in your area, write to the right person, and hand any interest to Sales the same day.",
      withYou: [...PROSPECTOR_WITH_YOU],
      approvals,
      usage: { maxRuns, words: `Prospector is woken at most once a day, up to ${maxRuns} runs before you're asked to renew. Its research uses credits only within the monthly limit you set; the objective never raises it.` },
      scope: { kind: PROSPECTOR_KIND },
      scopeWords: [
        "Outreach follows Prospector's own rules: your confirmed strategy, the first email you approved, opt-outs, sending hours and the monthly credit limit.",
        "A walkthrough counts when it's saved on the calendar with a time, after the business was handed to Sales and after the start. A cancelled one stops counting.",
      ],
      steps: [{ key: "prospect", agent: "prospector", words: "Research suitable businesses, write to the person who buys cleaning, qualify replies and hand interest to Sales.", allowedActions: [...PROSPECTOR_ACTIONS], dependsOn: [], cadenceHours: 24, maxRuns }],
      needs,
      canStart: !needs.some(blocking),
    },
  };
}

// ── Assessment: a sourced deliverable, no authority ─────────────────────────────────────────────────

/**
 * "Explore opening Annapolis": Prospector researches commercial demand and Recruiter checks staffing alongside each
 * other; Marketing writes the launch plan and the Owner's decisions once both are in (lib/objectives/graph.ts). The only
 * catalog action any step may take is Prospector's research (which contacts nobody), so none can contact, publish, hire,
 * change a price or spend.
 */
function researchPlan(access: Access, request: ResearchRequest, now: number): PlanResult {
  const company = access.company;
  const location = request.location.trim().slice(0, 80);
  if (!location) return { ok: false, why: "Say which place to assess." };
  const at = resolveDeadline(request.deadline, now, company.timezone);
  if (typeof at !== "number") return { ok: false, why: at.error };
  if (at - now < 2 * DAY_MS) return { ok: false, why: "Give the assessment at least two days: research and a staffing check take longer than that. The smallest change: move the date out a few days." };
  const topic = (request.topic || `Opening ${location}`).trim().slice(0, 160);
  const questions = (request.questions ?? []).map((q) => q.trim()).filter(Boolean).slice(0, 8);
  const sections = [...SECTIONS];
  const read = (section: Section) => ({ kind: "section" as const, section });
  return {
    ok: true,
    card: {
      kind: RESEARCH_KIND,
      type: "target",
      title: `Assess: ${topic}`,
      metric: { ...RESEARCH_METRIC },
      target: sections.length,
      deadline: { at, words: deadlineWords(at, company.timezone) },
      lead: "prospector",
      facts: [{ label: "Sections to hand in", value: sections.length, source: "This plan" }],
      summary: [
        `A sourced assessment of ${location}: commercial demand, staffing, a launch plan, and the decisions only you can make.`,
        "Done when each section is handed in with its sources, or its unknowns said plainly. Nothing is estimated to look like progress.",
        "It grants no authority: no area is opened, no price changed, no business contacted and nothing spent.",
      ].join(" "),
      firstSteps: "Prospector researches commercial demand and Recruiter checks staffing, side by side; Marketing writes the launch plan and your decisions once both are in.",
      withYou: [...RESEARCH_WITH_YOU],
      approvals: [],
      usage: { maxRuns: 12, words: "Each part runs at most a few times, 12 runs in all. Reading the company's records uses no credits; any outside research uses credits within your plan." },
      scope: { kind: RESEARCH_KIND, topic, location, questions, sections },
      scopeWords: [
        ...sections.map((s) => `${SECTION_WORDS[s]}.`),
        ...(questions.length ? [`Also answers: ${questions.join(" · ")}`] : []),
        "Every fact names the page it came from; what's inferred or unknown is marked so.",
      ],
      steps: [
        { key: "demand", agent: "prospector", words: `Research commercial cleaning demand in ${location} from public sources and your records, each fact with its source.`, allowedActions: ["prospector.research_accounts"], dependsOn: [], cadenceHours: 24, maxRuns: 4, completeWhen: read("demand") },
        { key: "staffing", agent: "recruiter", words: `Check who could clean in ${location}: cleaners and applicants near it, and what hiring would take.`, allowedActions: [], dependsOn: [], cadenceHours: 24, maxRuns: 4, completeWhen: read("staffing") },
        { key: "plan", agent: "marketing", words: "Once demand and staffing are in, write the launch plan step by step and list the decisions only you can make, with their options.", allowedActions: [], dependsOn: ["demand", "staffing"], cadenceHours: 24, maxRuns: 4, completeWhen: read("decisions") },
      ],
      needs: [],
      canStart: true,
    },
  };
}

/**
 * Cleaner time one new recurring customer adds over two weeks, for Dispatch's room check: one standard visit (three
 * cleaner-hours). An assumption stated on the step, not a measurement; the check itself reads the real schedule.
 */
const NEW_CUSTOMER_MINUTES = 180;
/** Days existing quotes and returning customers get before Marketing's step may carry anything out. */
const LAUNCH_CHECKPOINT_DAYS = 14;

/** Retention's first-focus part when asked: win back eligible former customers at the standard price, no discounts. */
const WIN_BACK_ACTIONS = ["retention.reactivation_offer", "retention.send_case_message", "retention.hand_off"] as const;

/** Retention's part in a team growth plan: keeping the customers you have. Never win-back offers or discounts. */
const PROTECT_ACTIONS = ["retention.send_case_message", "retention.request_feedback", "retention.hand_off"] as const;

/**
 * Who else joins a growth plan, and why, from the records (phase 6). Retention protects the baseline when there are
 * recurring customers; Marketing prepares demand only when open quotes and inquiries are fewer than the customers the
 * gap needs; Dispatch's capacity is read, not run, and Recruiter joins only through Dispatch's existing handoff. An
 * agent that isn't available is left out and the card says why. The objective is still measured once, from the
 * recurring plans, never by adding up what each agent did.
 */
async function teamFor(ctx: Ctx, access: Access, companyId: Id<"companies">, input: { gap: number; average: number | null; recurring: number; now: number; adCeilingCents?: number; formerFirst?: boolean }) {
  const steps: Step[] = [];
  const words: string[] = [];
  const facts: PlanCard["facts"] = [];
  const retention = await availability(ctx, access, "retention");
  if (!retention.ok) words.push(`Retention isn't part of this: ${retention.why}`);
  else {
    // Former customers first, when asked: win-back at the standard price, whether or not anyone is recurring today.
    if (input.formerFirst) steps.push({ key: "win_back", agent: "retention", words: "Reach eligible former customers first (no visit in 60 days, nothing scheduled, no open complaint) with a return offer at your standard price, and hand interested replies to Sales.", allowedActions: [...WIN_BACK_ACTIONS], dependsOn: [], cadenceHours: 24, maxRuns: 20 });
    if (input.recurring) steps.push({ key: "protect", agent: "retention", words: `Keep the ${plural(input.recurring, "recurring customer")} you have: answer anyone who asks to pause or cancel, ask how it's going, and hand anyone who wants more to Sales.`, allowedActions: [...PROTECT_ACTIONS], dependsOn: [], cadenceHours: 24, maxRuns: 30 });
    else if (!input.formerFirst) words.push("Retention isn't part of this: there are no recurring customers to protect yet.");
  }
  let open = 0;
  for (const stage of ["new", "qualifying", "quoting"] as const) {
    open += (
      await ctx.db
        .query("salesOpportunities")
        .withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", stage))
        .take(500)
    ).length;
  }
  const needed = input.average ? Math.ceil(input.gap / input.average) : null;
  facts.push({ label: "Open quotes and inquiries", value: open, source: "Sales" });
  if (needed !== null && open >= needed) words.push(`Marketing isn't part of this: ${open} open quotes and inquiries already cover the roughly ${needed} customers needed.`);
  else {
    const marketing = await availability(ctx, access, "marketing");
    if (!marketing.ok) words.push(`Marketing isn't part of this: ${marketing.why}`);
    else {
      // Marketing prepares while it waits; what it may carry out waits on Dispatch confirming room, the checkpoint that
      // gives open quotes and returning customers their chance first, and a gap still open (lib/objectives/graph.ts).
      const minutes = Math.max(1, needed ?? 1) * NEW_CUSTOMER_MINUTES;
      steps.push({ key: "demand", agent: "marketing", words: `Prepare campaigns and posts for you to approve: ${open} open quotes and inquiries for ${needed === null ? "an unknown number of" : `roughly ${needed}`} customers needed. Nothing goes out from this step.`, allowedActions: [...MARKETING_ACTIONS], dependsOn: [], cadenceHours: 24, maxRuns: 20 });
      steps.push({ key: "capacity", agent: "dispatch", words: `Confirm the schedule has room for the new work: about ${Math.round(minutes / 60)} hours of open cleaner time over the next two weeks. Read from the schedule, nothing is changed.`, allowedActions: [], dependsOn: [], cadenceHours: 0, maxRuns: 0, completeWhen: { kind: "capacity", minutes, days: 14 } });
      steps.push({ key: "launch", agent: "marketing", words: `Only once Dispatch confirms room, after ${LAUNCH_CHECKPOINT_DAYS} days for open quotes and returning customers, and only while the target still has a gap: publish approved posts and set approved Google Search campaigns up paused, under your Agent Controls.${input.adCeilingCents !== undefined ? ` Plans within ${dollars(input.adCeilingCents)} of ads.` : ""} Turning a campaign on and spending need its own ad-spend authorization.`, allowedActions: ["marketing.read_results", ...MARKETING_EXECUTION_ACTIONS], dependsOn: ["capacity"], cadenceHours: 24, maxRuns: 10, startWhen: [{ kind: "checkpoint", afterDays: LAUNCH_CHECKPOINT_DAYS }, { kind: "gap_open" }] });
    }
  }
  const week = await weekAhead(ctx, companyId, input.now);
  facts.push({ label: "Visits next 7 days without an accepted cleaner", value: week.visits - week.covered, source: "Schedule" });
  const shortage = await openShortage(ctx, companyId);
  words.push(shortage ? `Dispatch sees a staffing shortage (${shortage.title}): new recurring customers add visits, and staffing goes through Dispatch's usual handoff to Recruiter.` : "Dispatch's capacity is read, not run: no staffing shortage is open now. Recruiter joins only through Dispatch's usual handoff.");
  return { steps, words, facts };
}
