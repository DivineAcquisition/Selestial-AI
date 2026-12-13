/**
 * Recruiter: "Get three weekday cleaners ready in Baltimore within 21 days."
 *
 * What counts: distinct cleaners who became ready for work after the objective started, in its scope (the role, the
 * postal codes, the weekdays they said they can work), who came through hiring, and whom a person marked ready with
 * every onboarding requirement met (lib/cleaners/readiness.ts, the rule Dispatch uses). Cleaners already ready at
 * the start are the baseline. An interview, a signed offer or paperwork in progress is a milestone, never a count.
 * A counted cleaner who stops being ready is reversed, with the reason kept.
 *
 * What stays with people: hiring decisions, sending offers, and anything with employment consequences. Recruiter
 * follows up, schedules interviews and reminds about onboarding under its own levels; nothing here rejects anyone.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import { cleanerReadiness } from "../../cleaners/records";
import { ACTIVE_STAGES, AWAITING_FORM, type Stage } from "../../recruiter/schema";
import type { Ctx, EvidenceItem, KindDef, Measured, Prepared, PrepareInput } from "../registry";
import type { Scope, Step } from "../schema";

const DAY = 24 * 60 * 60 * 1000;
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const APPLICANTS = "/app/agents/recruiter/applicants";
const MAX_APPLICATIONS = 300;
const MAX_CLEANERS = 300;
const MAX_NEW_CHECKED = 60;

/** Stages from the form onward that can still end in a ready cleaner before the deadline. */
const IN_PIPELINE: readonly Stage[] = ["application_submitted", "screening", "interview", "decision_pending", "offer_sent", "accepted", "onboarding_handoff"];

const ALLOWED = [
  "recruiter.follow_up",
  "recruiter.send_invitation",
  "recruiter.acknowledge_and_collect",
  "recruiter.answer_questions",
  "recruiter.reply_inquiry",
  "recruiter.run_interview",
  "recruiter.interview_reminder",
  "recruiter.onboarding_reminder",
];

const OWNER_KEEPS = ["Hiring decisions", "Sending offers", "Anything with employment consequences"];

function weekdayWords(days: number[] | undefined): string {
  if (!days?.length) return "";
  const sorted = [...days].sort();
  if (sorted.join(",") === "1,2,3,4,5") return "weekday";
  if (sorted.join(",") === "0,6") return "weekend";
  return sorted.map((d) => WEEKDAY_NAMES[d]).join("/");
}

/** The plan's "Days" fact: "Weekdays", "Weekends" or the days by name. */
function daysFact(days: number[]): string {
  const words = weekdayWords(days);
  if (words === "weekday") return "Weekdays";
  if (words === "weekend") return "Weekends";
  return [...days].sort().map((d) => WEEKDAY_NAMES[d]).join(", ");
}

function titleFor(input: PrepareInput, scope: Scope, roleTitle: string | null): string {
  const days = weekdayWords(scope.weekdays);
  const who = `${days ? `${days} ` : ""}${input.target.amount === 1 ? "cleaner" : "cleaners"}`;
  const where = scope.place ? ` in ${scope.place}` : roleTitle ? ` for the ${roleTitle} role` : "";
  return input.target.mode === "add" ? `Get ${input.target.amount} ${who} ready${where}` : `Reach ${input.target.amount} ready ${who}${where}`;
}

async function openNeeds(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"hiringNeeds">[]> {
  return ctx.db
    .query("hiringNeeds")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "open"))
    .take(25);
}

function needMatches(need: Doc<"hiringNeeds">, scope: Scope): boolean {
  const place = scope.place?.trim().toLowerCase();
  if (place && !need.location.toLowerCase().includes(place)) return false;
  if (scope.areas?.length && need.coverageAreas.length && !need.coverageAreas.some((area) => scope.areas!.includes(area))) return false;
  return true;
}

async function applicationsFor(ctx: Ctx, companyId: Id<"companies">, needIds: Id<"hiringNeeds">[]): Promise<{ rows: Doc<"applications">[]; complete: boolean }> {
  const rows: Doc<"applications">[] = [];
  let complete = true;
  for (const needId of needIds) {
    const page = await ctx.db
      .query("applications")
      .withIndex("by_company_need", (q) => q.eq("companyId", companyId).eq("needId", needId))
      .order("desc")
      .take(MAX_APPLICATIONS + 1);
    if (page.length > MAX_APPLICATIONS) complete = false;
    rows.push(...page.slice(0, MAX_APPLICATIONS));
  }
  return { rows, complete };
}

/** Weekdays the cleaner said they can work, from their weekly windows. */
async function cleanerWeekdays(ctx: Ctx, companyId: Id<"companies">, cleanerId: Id<"cleaners">): Promise<Set<number>> {
  const windows = await ctx.db
    .query("availabilityWindows")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId))
    .take(50);
  return new Set(windows.map((w) => w.weekday));
}

function inArea(cleaner: Doc<"cleaners">, scope: Scope): boolean {
  return !scope.areas?.length || cleaner.serviceAreas.some((area) => scope.areas!.includes(area));
}

function onDays(days: Set<number>, scope: Scope): boolean {
  return !scope.weekdays?.length || scope.weekdays.some((d) => days.has(d));
}

async function measure(ctx: Ctx, company: Doc<"companies">, objective: Pick<Doc<"objectives">, "scope" | "activatedAt" | "createdAt">, now: number): Promise<Measured> {
  const scope = objective.scope;
  const start = objective.activatedAt ?? now;
  const needs = scope.needId ? [await ctx.db.get(scope.needId)].filter((n): n is Doc<"hiringNeeds"> => !!n && n.companyId === company._id) : (await openNeeds(ctx, company._id)).filter((n) => needMatches(n, scope));
  const apps = await applicationsFor(ctx, company._id, needs.map((n) => n._id));
  let complete = apps.complete;

  // Cleaners marked ready, in scope. The baseline is everyone in scope; counted are the new hires since the start.
  const readyRows = await ctx.db
    .query("cleaners")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "ready"))
    .take(MAX_CLEANERS + 1);
  if (readyRows.length > MAX_CLEANERS) complete = false;
  let total = 0;
  const baseline: Measured["baseline"] = [];
  const counted: EvidenceItem[] = [];
  let checked = 0;
  for (const cleaner of readyRows.slice(0, MAX_CLEANERS)) {
    if (cleaner.migration || !inArea(cleaner, scope)) continue;
    const days = await cleanerWeekdays(ctx, company._id, cleaner._id);
    if (!onDays(days, scope)) continue;
    total += 1;
    baseline.push({ table: "cleaners", recordId: cleaner._id, label: `${cleaner.name.split(/\s+/)[0]} was already ready` });
    const readyAt = cleaner.statusChangedAt ?? cleaner.createdAt;
    const hired = cleaner.hiredFrom ? await ctx.db.get(cleaner.hiredFrom) : null;
    const throughHiring = !!hired && hired.companyId === company._id;
    if (readyAt < start || !(throughHiring || cleaner.createdAt >= start)) continue;
    if (scope.needId && hired && hired.needId !== scope.needId) continue;
    if (checked >= MAX_NEW_CHECKED) {
      complete = false;
      continue;
    }
    checked += 1;
    // Marked ready by a person is not enough: every onboarding requirement Dispatch checks has to be met too.
    const { readiness } = await cleanerReadiness(ctx, company, cleaner, now);
    if (!readiness.eligible) continue;
    counted.push({ table: "cleaners", recordId: cleaner._id, milestone: "ready", label: `${cleaner.name.split(/\s+/)[0]} is ready for assignments`, counted: true, reason: "Marked ready by a person, with every onboarding requirement met, after this started.", value: 1, eventAt: readyAt, href: `/app/cleaners/${cleaner._id}` });
  }

  const milestones: EvidenceItem[] = [];
  const stageCount = (stages: readonly Stage[]) => apps.rows.filter((a) => stages.includes(a.stage)).length;
  const appIds = new Set(apps.rows.map((a) => a._id as string));
  const confirmed = await ctx.db
    .query("interviews")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "confirmed"))
    .take(200);
  const booked = confirmed.filter((i) => appIds.has(i.applicationId));
  for (const app of apps.rows) {
    if (app.createdAt < start - 90 * DAY) continue;
    if (app.invitedAt && app.invitedAt >= start) milestones.push({ table: "applications", recordId: app._id, milestone: "invited", label: "Invitation sent", counted: false, reason: "The provider accepted the invitation.", value: 1, eventAt: app.invitedAt, href: `${APPLICANTS}?open=${app._id}` });
    if (app.submittedAt && app.submittedAt >= start) milestones.push({ table: "applications", recordId: app._id, milestone: "submitted", label: "Application finished", counted: false, reason: "The applicant submitted the form.", value: 1, eventAt: app.submittedAt, href: `${APPLICANTS}?open=${app._id}` });
  }
  for (const interview of booked) {
    if (interview._creationTime < start) continue;
    milestones.push({ table: "interviews", recordId: interview._id, milestone: "interview_booked", label: "Interview booked", counted: false, reason: "The interview time is confirmed.", value: 1, eventAt: interview._creationTime, href: `${APPLICANTS}?open=${interview.applicationId}` });
  }

  const pipeline = stageCount(IN_PIPELINE);
  const awaitingForm = stageCount(AWAITING_FORM);
  const decisions = stageCount(["decision_pending"]);
  const funnel = [
    { label: "Open applications", value: stageCount(ACTIVE_STAGES) },
    { label: "Finished the form", value: stageCount(IN_PIPELINE) },
    { label: "Interview booked", value: booked.length },
    { label: "Offer or onboarding", value: stageCount(["offer_sent", "accepted", "onboarding_handoff"]) },
    { label: "Newly ready", value: counted.length, counted: true as const },
  ];

  const pending = await ctx.db
    .query("approvals")
    .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", company._id).eq("status", "pending"))
    .take(100);
  const waiting = pending.filter((a) => a.agent === "recruiter").length;

  let blocker: Measured["blocker"];
  if (!needs.length) blocker = { kind: "no_role", words: "There's no open role for this yet.", impact: "Recruiter can't follow up or schedule interviews without a role to hire for.", action: { label: "Set up the role", href: "/app/agents/recruiter/setup" } };
  else if (waiting) blocker = { kind: "approvals", words: `${waiting} Recruiter ${waiting === 1 ? "message is" : "messages are"} waiting for your approval.`, impact: "Applicants hear nothing until you decide.", action: { label: "Review approvals", href: "/app/approvals" } };
  else if (decisions) blocker = { kind: "decisions", words: `${decisions} ${decisions === 1 ? "candidate is" : "candidates are"} waiting for your hiring decision.`, impact: "Only you decide who is hired.", action: { label: "Open applicants", href: `${APPLICANTS}?view=decisions` } };

  const nextStep = !needs.length
    ? "Set up the role so Recruiter can work on it."
    : awaitingForm
      ? `Follow up with ${awaitingForm} ${awaitingForm === 1 ? "applicant who hasn't" : "applicants who haven't"} finished the form.`
      : pipeline
        ? "Coordinate interviews and onboarding for applicants in progress."
        : "Find more applicants: share the application link.";

  const onboarding = stageCount(["accepted", "onboarding_handoff"]);
  const interviewing = stageCount(["application_submitted", "screening", "interview"]);
  const stepStates: Measured["stepStates"] = {
    follow_up: !needs.length ? "blocked" : awaitingForm ? "running" : "done",
    interviews: !needs.length ? "blocked" : interviewing ? "running" : booked.length ? "done" : "pending",
    decide: decisions || stageCount(["offer_sent"]) ? "waiting_owner" : "pending",
    // Done only once the objective is reached (the engine settles it then): people counted so far say nothing about the rest.
    onboard: onboarding ? "running" : "pending",
  };
  return { total, baseline, counted, milestones, pipeline, complete, funnel, blocker, nextStep, stepStates };
}

async function prepare(ctx: Ctx, company: Doc<"companies">, input: PrepareInput, now: number): Promise<Prepared> {
  const { target } = input;
  if (!Number.isInteger(target.amount) || target.amount < 1 || target.amount > 200) return { ok: false, why: "Say how many cleaners, as a whole number from 1 to 200." };
  const scope: Scope = { ...input.scope };
  const needs = (await openNeeds(ctx, company._id)).filter((n) => (scope.needId ? n._id === scope.needId : needMatches(n, scope)));
  let question: { key: string; text: string; choices: string[] } | undefined;
  if (!scope.needId && needs.length === 1) scope.needId = needs[0]._id;
  if (!scope.needId && needs.length > 1) question = { key: "role", text: "Which role is this for?", choices: needs.slice(0, 4).map((n) => n.title) };
  const role = scope.needId ? (needs.find((n) => n._id === scope.needId) ?? null) : null;

  const measured = await measure(ctx, company, { scope, activatedAt: now, createdAt: now }, now);
  const apps = role ? (await applicationsFor(ctx, company._id, [role._id])).rows : [];
  const open = apps.filter((a) => ACTIVE_STAGES.includes(a.stage)).length;
  const unfinished = apps.filter((a) => AWAITING_FORM.includes(a.stage)).length;

  const facts = [
    { label: "Ready cleaners in scope now", value: String(measured.total), source: "Cleaners marked ready" },
    { label: "Open applications for this role", value: role ? String(open) : "No open role", source: role ? `Applications for ${role.title}` : undefined },
    ...(role ? [{ label: "Still need to finish the form", value: String(unfinished), source: "Applications awaiting the form" }] : []),
    ...(scope.place ? [{ label: "Where", value: scope.place }] : []),
    ...(scope.weekdays?.length ? [{ label: "Days", value: daysFact(scope.weekdays) }] : []),
  ];
  const gaps: string[] = [];
  if (!role && !question) gaps.push("You don't have an open role for this yet. Recruiter can draft one for you to review and publish; nothing goes live until you do.");
  if (role && !role.publicApply) gaps.push("The role's public application page is off, so only people sent a link can apply.");
  if (role && open < target.amount) gaps.push(`There are fewer open applications (${open}) than cleaners wanted (${target.amount}). Sharing the application link is the usual next step; Recruiter doesn't source candidates on job boards by itself.`);

  const steps: Step[] = [
    { key: "check", agent: "recruiter", title: "Check the applications", detail: "Read every open application for the role and what each applicant still needs to do.", actions: [], dependsOn: [], completion: "Recruiter has reviewed the open applications.", state: "pending" },
    { key: "follow_up", agent: "recruiter", title: "Follow up with unfinished applications", detail: "Remind applicants who haven't finished the form, and answer their questions.", actions: ["recruiter.follow_up", "recruiter.send_invitation", "recruiter.acknowledge_and_collect", "recruiter.answer_questions", "recruiter.reply_inquiry"], dependsOn: ["check"], completion: "No applicant in scope is still waiting to finish the form.", state: "pending", cadenceHours: 24 },
    { key: "interviews", agent: "recruiter", title: "Offer interview times", detail: "Offer times from your calendar to applicants who finished, and remind them before the interview.", actions: ["recruiter.run_interview", "recruiter.interview_reminder"], dependsOn: ["check"], completion: "Applicants who finished have an interview booked or a decision.", state: "pending", cadenceHours: 24 },
    { key: "decide", agent: "recruiter", title: "Your hiring decisions and offers", detail: "You decide who to hire and send each offer. Recruiter prepares what you need.", actions: [], dependsOn: ["interviews"], completion: "Every interviewed candidate has a decision.", state: "pending" },
    { key: "onboard", agent: "recruiter", title: "Onboarding until ready", detail: "Remind new hires about what onboarding still needs, until a person marks them ready.", actions: ["recruiter.onboarding_reminder"], dependsOn: ["decide"], completion: "New hires are marked ready with every requirement met.", state: "pending", cadenceHours: 24 },
  ];
  const days = input.deadline ? Math.max(1, Math.ceil((input.deadline - now) / DAY)) : 30;
  return {
    ok: true,
    title: titleFor(input, scope, role?.title ?? null),
    scope,
    steps,
    firstActions: role
      ? `Check the ${open} open ${open === 1 ? "application" : "applications"} for ${role.title}${unfinished ? `, follow up with the ${unfinished} who ${unfinished === 1 ? "hasn't" : "haven't"} finished` : ""} and offer interview times from your calendar.`
      : "Help you set up the role first. Recruiter drafts it for you to review and publish; nothing goes live until you do.",
    facts,
    gaps,
    approvals: ["Any message your Recruiter permissions set to Ask me first", "Publishing a role or application"],
    usage: { words: `Up to 1 agent credit for each day Recruiter works on this (at most ${days}). Texts and emails count toward your messaging allowance as usual. Checking progress is free.`, credits: days },
    question,
  };
}

function goalFor(objective: Doc<"objectives">, step: Step): string {
  const scope = objective.scope;
  const parts = [
    `You are working on the owner's objective "${objective.title}" (target: ${objective.target.mode === "add" ? `${objective.target.amount} more` : `${objective.target.amount} in total`} ready cleaners${objective.deadlineDay ? `, by ${objective.deadlineDay}` : ""}).`,
    scope.needId ? `The role is hiring need ${scope.needId}.` : "There is no open role yet: draft one for the owner with prepare_draft and tell them it needs their review; do not publish it.",
    scope.place ? `Location: ${scope.place}.` : "",
    scope.weekdays?.length ? `Days needed: ${scope.weekdays.map((d) => WEEKDAY_NAMES[d]).join(", ")}.` : "",
    `Current step: ${step.title}. ${step.detail}`,
    "Do the work now with your tools: check the open applications, follow up with applicants who haven't finished the form, and offer interview times to those who finished.",
    "Never decide who is hired, never send or promise an offer, and never reject anyone: those stay with the owner. Only applicants on the role's records may be contacted.",
    "End with a short summary of what you did and what is waiting for the owner.",
  ];
  return parts.filter(Boolean).join(" ");
}

export const RECRUITER_READY: KindDef = {
  key: "recruiter.ready_cleaners",
  agent: "recruiter",
  agents: ["recruiter"],
  type: "target",
  label: "Hiring target",
  metric: { key: "new_ready_cleaners", version: 1, unit: "cleaner", unitPlural: "cleaners", label: "Newly ready cleaners" },
  starters: ["Get 2 weekday cleaners ready within 21 days", "Get 2 weekend cleaners ready within 30 days"],
  ownerKeeps: OWNER_KEEPS,
  allowedActions: ALLOWED,
  wakeOn: ["cleaner.status_changed", "application.form_submitted", "application.reply_received", "interview.confirmed", "onboarding.completed", "message.sent", "approval.requested", "approval.approved", "approval.skipped", "approval.carried_out", "approval.expired"],
  scopeFields: ["needId", "place", "areas", "weekdays"],
  prepare,
  measure,
  goalFor,
};
