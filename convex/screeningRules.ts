/**
 * A role's screening (docs/recruiter/15-screening-and-hiring-path.md): the draft an Owner or Manager works on, what it would
 * have said about real and example applicants, and the Owner's approval of exactly what was on screen. Approving sends
 * nothing and changes nobody's result: people who start applying from then on are screened by it.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { owned } from "./lib/access";
import { agentVerdict } from "./lib/billing/access";
import { areaBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { literals } from "./lib/statuses";
import { approveRubric, describeRubric, draftFromTemplate, questionDropOff, saveRubricDraft, simulateChange } from "./lib/recruiter/match/setup";
import { SCREENING_TEMPLATES, TEMPLATE_KEYS } from "./lib/recruiter/match/templates";
import { EQUIPMENT, rubricValidator } from "./lib/recruiter/match/rules";
import { afterLearning } from "./lib/recruiter/match/clarify";
import { answerValidator } from "./lib/recruiter/schema";
import { EVIDENCE_SOURCES } from "./lib/recruiter/match/shapes";
import { lookOver } from "./lib/recruiter/match/watch";
import { matchingAvailable, matchingOn, recordEvidence, rubricOf, screenByRules, settleConflict, type Learned } from "./lib/recruiter/match/store";
import { syncSearch } from "./lib/recruiter/match/search";
import { askMissing } from "./lib/recruiter/match/clarify";
import { leaveRoute } from "./lib/recruiter/match/route";
import { isActive } from "./lib/recruiter/applications";
import { optionalText, text } from "./lib/text";

const { companyQuery, managerMutation, managerQuery, ownerMutation } = areaBuilders("recruiting");

const shiftValidator = v.object({ days: v.array(v.string()), match: v.union(v.literal("all"), v.literal("any")), from: v.union(v.number(), v.null()), to: v.union(v.number(), v.null()) });
export const templateInput = {
  template: literals(TEMPLATE_KEYS),
  shift: shiftValidator,
  jobsPerWeek: v.optional(v.number()),
  equipment: v.optional(literals(EQUIPMENT)),
  experience: v.optional(v.union(v.literal("preferred"), v.literal("required"))),
};

function assertOn(company: Doc<"companies">) {
  if (!matchingAvailable()) throw userError("Screening by rules isn't available on Selestial yet.", "not_allowed");
  if (company.recruiter?.screening !== true) throw userError("Screening by rules is off for your company. The Owner turns it on in Recruiter's settings.", "not_allowed");
  const verdict = agentVerdict(company, "recruiter");
  if (!verdict.ok) throw userError(verdict.message, "not_allowed");
}

/** Everything the Screening section of a role shows: the rules, each question they read, problems beside their rule, and examples. */
export const forRole = companyQuery({
  args: { needId: v.id("hiringNeeds") },
  handler: async (ctx, args) => {
    const need = await owned(ctx, args.needId);
    return {
      available: matchingAvailable(),
      companyOn: matchingAvailable() && ctx.company.recruiter?.screening === true,
      templates: SCREENING_TEMPLATES.map((row) => ({ key: row.key, name: row.name, blurb: row.blurb, fits: row.serviceTypes.some((type) => need.serviceTypes.includes(type)) })),
      canDraft: ctx.role === "owner" || ctx.role === "manager",
      canApprove: ctx.role === "owner",
      ...(await describeRubric(ctx, ctx.company, need)),
    };
  },
});

/** Turns screening by rules on or off for the company. Off: new applicants are read as before, and results already found are kept. */
export const setCompany = ownerMutation({
  args: { on: v.boolean() },
  handler: async (ctx, args) => {
    if (args.on && !matchingAvailable()) throw userError("Screening by rules isn't available on Selestial yet.", "not_allowed");
    await ctx.db.patch(ctx.companyId, { recruiter: { ...(ctx.company.recruiter ?? {}), screening: args.on, ...(args.on ? {} : { autoHiring: false }) } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "company.recruiter_settings_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { screening: args.on } });
    if (args.on) await ctx.scheduler.runAfter(0, internal.applicantSearch.build, { companyId: ctx.companyId });
    if (!args.on) await ctx.scheduler.runAfter(0, internal.hiringPath.recheckCompany, { companyId: ctx.companyId });
    return null;
  },
});

/** Starts a role's draft from a template, with the questions it needs added to the application's draft. Nothing is published. */
export const start = managerMutation({
  args: { needId: v.id("hiringNeeds"), ...templateInput, expectedRevision: v.optional(v.number()) },
  handler: async (ctx, args) => {
    assertOn(ctx.company);
    const { needId, expectedRevision, ...input } = args;
    return draftFromTemplate(ctx, await owned(ctx, needId), input, { by: "person", expectedRevision });
  },
});

/** Saves the draft. A copy someone else saved since is never written over. */
export const save = managerMutation({
  args: { needId: v.id("hiringNeeds"), rubric: rubricValidator, expectedRevision: v.number() },
  handler: async (ctx, args) => {
    assertOn(ctx.company);
    return saveRubricDraft(ctx, await owned(ctx, args.needId), args.rubric, { by: "person", expectedRevision: args.expectedRevision });
  },
});

/** What a draft would change, on this role's own recent applications and on examples. Writes nothing and touches nobody. */
export const simulate = managerQuery({
  args: { needId: v.id("hiringNeeds"), rubric: v.optional(rubricValidator) },
  handler: async (ctx, args) => simulateChange(ctx, ctx.company, await owned(ctx, args.needId), args.rubric),
});

/**
 * The Owner approves exactly the draft they were shown: this role, these rules, this application and these revisions. If
 * any of it moved since, nothing is approved. The application's own unpublished questions are published with it.
 */
export const approve = ownerMutation({
  args: { needId: v.id("hiringNeeds"), hash: v.string() },
  handler: async (ctx, args) => {
    assertOn(ctx.company);
    return approveRubric(ctx, await owned(ctx, args.needId), args.hash);
  },
});

/** Turns one role's screening off, or on again with the rules last approved. */
export const setRole = ownerMutation({
  args: { needId: v.id("hiringNeeds"), on: v.boolean() },
  handler: async (ctx, args) => {
    if (args.on) assertOn(ctx.company);
    const need = await owned(ctx, args.needId);
    const row = await rubricOf(ctx, need);
    if (!row || (args.on && row.publishedVersion === undefined)) throw userError("Approve this role's screening first.");
    await ctx.db.patch(row._id, { on: args.on, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.on ? "screening_rules.on" : "screening_rules.off", actor: byMember(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { version: row.publishedVersion ?? null } });
    await ctx.scheduler.runAfter(0, internal.hiringPath.recheck, { needId: need._id });
    return null;
  },
});

// ── One application ──────────────────────────────────────────────────────────────────────────────

const sourceByPerson = literals(EVIDENCE_SOURCES.filter((source) => source !== "form" && source !== "applicant_link") as unknown as readonly ["phone", "email_reply", "document", "office"]);

/** A person records an answer they checked, or what they found for something the role leaves to them. The applicant's own answer is never changed. */
export const record = managerMutation({
  args: { applicationId: v.id("applications"), key: v.string(), value: v.optional(answerValidator), outcome: v.optional(v.union(v.literal("met"), v.literal("unmet"))), source: sourceByPerson, note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!isActive(application)) throw userError("This application has ended.");
    if ((args.value === undefined) === (args.outcome === undefined)) throw userError("Record an answer, or what you found. One at a time.");
    const learned: Learned = args.value !== undefined ? { kind: "answer", key: args.key, value: args.value } : { kind: "check", key: args.key, outcome: args.outcome! };
    const done = await recordEvidence(ctx, application, learned, { source: args.source, by: ctx.member._id, note: args.note });
    if (!done.ok) throw userError(done.why);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.answer_recorded", actor: byMember(ctx), subject: { table: "applications", id: application._id }, data: { key: args.key, source: args.source, conflict: done.conflict } });
    const { standing } = await afterLearning(ctx, application._id, byMember(ctx), ctx.member._id, optionalText(args.note, "The note", 500));
    return { conflict: done.conflict, standing };
  },
});

/** Two answers disagree: a person says which one stands, and why. Both are kept. */
export const settle = managerMutation({
  args: { applicationId: v.id("applications"), key: v.string(), stands: v.union(v.literal("submitted"), v.literal("recorded")), reason: v.string() },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!isActive(application)) throw userError("This application has ended.");
    const reason = text(args.reason, "The reason", 500);
    if (!(await settleConflict(ctx, application, args.key, args.stands, ctx.member._id, reason))) throw userError("There is no disagreement about that answer now.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.conflict_settled", actor: byMember(ctx), subject: { table: "applications", id: application._id }, data: { key: args.key, stands: args.stands } });
    return afterLearning(ctx, application._id, byMember(ctx), ctx.member._id, reason);
  },
});

/**
 * A person sets the result aside and says why. The result, its points and its history stay exactly as found: this only
 * says a person looked past them. The role's automatic path never acts on an override, so it lets go of the applicant.
 */
export const override = managerMutation({
  args: { applicationId: v.id("applications"), reason: v.string() },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!isActive(application)) throw userError("This application has ended.");
    const reason = text(args.reason, "The reason", 500);
    await ctx.db.insert("matchEvidence", { companyId: ctx.companyId, applicationId: application._id, kind: "override", key: "result", source: "office", note: reason, by: ctx.member._id, at: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.match_overridden", actor: byMember(ctx), subject: { table: "applications", id: application._id } });
    await leaveRoute(ctx, application, `${ctx.member.name} set the screening result aside and will decide.`, "override");
    return null;
  },
});

/** Screens one application again on the rules it was submitted under. The same answers give the same result, and record nothing new. */
export const rescreen = managerMutation({
  args: { applicationId: v.id("applications"), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const done = await screenByRules(ctx, application._id, { trigger: "rescreened", actor: byMember(ctx), by: ctx.member._id, reason: optionalText(args.reason, "The reason", 500) });
    await syncSearch(ctx, application._id);
    return done.ok ? { screened: true as const, repeated: done.repeated } : { screened: false as const, why: done.why };
  },
});

/** Asks one applicant for everything missing, in one message with their own link. Choosing it is the approval; every sending check still applies. */
export const ask = managerMutation({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => askMissing(ctx, await owned(ctx, args.applicationId), byMember(ctx)),
});

// ── Screening earlier applications ───────────────────────────────────────────────────────────────

const BACKFILL_BATCH = 50;

/** How many earlier applications could be screened by the rules in force, before anything is done. */
export const backfillPreview = managerQuery({
  args: { needId: v.id("hiringNeeds") },
  handler: async (ctx, args) => {
    const need = await owned(ctx, args.needId);
    const row = await rubricOf(ctx, need);
    const rows = await ctx.db.query("applications").withIndex("by_company_need", (q) => q.eq("companyId", ctx.companyId).eq("needId", need._id)).order("desc").take(2_000);
    const running = await ctx.db.query("matchBackfills").withIndex("by_company_need", (q) => q.eq("companyId", ctx.companyId).eq("needId", need._id)).order("desc").first();
    return { version: row?.publishedVersion ?? null, submitted: rows.filter((application) => application.submittedAt !== undefined && isActive(application) && !application.redactedAt).length, counted: rows.length, more: rows.length === 2_000, latest: running };
  },
});

/** Screens this role's open, earlier applications by the rules in force. It sends, moves, declines and charges nothing, and can be stopped. */
export const backfill = ownerMutation({
  args: { needId: v.id("hiringNeeds"), version: v.number() },
  handler: async (ctx, args) => {
    assertOn(ctx.company);
    const need = await owned(ctx, args.needId);
    const row = await rubricOf(ctx, need);
    if (!row?.on || row.publishedVersion !== args.version) throw userError("The role's screening changed since you looked. Look again before screening earlier applications.");
    const latest = await ctx.db.query("matchBackfills").withIndex("by_company_need", (q) => q.eq("companyId", ctx.companyId).eq("needId", need._id)).order("desc").first();
    if (latest?.status === "running") return latest._id;
    const id = await ctx.db.insert("matchBackfills", { companyId: ctx.companyId, needId: need._id, rubricVersion: args.version, status: "running", looked: 0, screened: 0, skipped: 0, startedBy: ctx.member._id, startedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "screening_rules.backfill_started", actor: byMember(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { version: args.version } });
    await ctx.scheduler.runAfter(0, internal.screeningRules.backfillStep, { backfillId: id });
    return id;
  },
});

export const stopBackfill = ownerMutation({
  args: { backfillId: v.id("matchBackfills") },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.backfillId);
    if (row.status === "running") await ctx.db.patch(row._id, { status: "stopped", finishedAt: Date.now() });
    return null;
  },
});

/** One batch. Every application is read again as it is now, so one whose details were removed, or that ended, is passed over. */
export const backfillStep = internalMutation({
  args: { backfillId: v.id("matchBackfills") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.backfillId);
    if (!row || row.status !== "running") return null;
    const need = await ctx.db.get(row.needId);
    const rules = need ? await rubricOf(ctx, need) : null;
    if (!need || !rules?.on || rules.publishedVersion !== row.rubricVersion) {
      await ctx.db.patch(row._id, { status: "stopped", finishedAt: Date.now() });
      return null;
    }
    const batch = await ctx.db
      .query("applications")
      .withIndex("by_company_need", (q) => (row.cursor === undefined ? q.eq("companyId", row.companyId).eq("needId", row.needId) : q.eq("companyId", row.companyId).eq("needId", row.needId).gt("_creationTime", row.cursor)))
      .take(BACKFILL_BATCH);
    let screened = 0;
    for (const application of batch) {
      if (!isActive(application) || application.redactedAt || application.submittedAt === undefined) continue;
      const done = await screenByRules(ctx, application._id, { trigger: "backfill", actor: { kind: "member", memberId: row.startedBy }, by: row.startedBy, version: row.rubricVersion });
      if (done.ok && !done.repeated) screened += 1;
      await syncSearch(ctx, application._id);
    }
    const done = batch.length < BACKFILL_BATCH;
    await ctx.db.patch(row._id, { looked: row.looked + batch.length, screened: row.screened + screened, skipped: row.skipped + batch.length - screened, ...(batch.length ? { cursor: batch[batch.length - 1]._creationTime } : {}), ...(done ? { status: "done" as const, finishedAt: Date.now() } : {}) });
    if (!done) await ctx.scheduler.runAfter(0, internal.screeningRules.backfillStep, args);
    return null;
  },
});

// ── Counts ───────────────────────────────────────────────────────────────────────────────────────

/** How screening is going for one role and version: counts only, never a name or an answer. Says when it counted only the most recent. */
export const measures = managerQuery({
  args: { needId: v.id("hiringNeeds") },
  handler: async (ctx, args) => {
    const need = await owned(ctx, args.needId);
    const row = await rubricOf(ctx, need);
    const version = row?.publishedVersion ?? 0;
    const cap = 1_000;
    const rows = await ctx.db.query("applicationSearch").withIndex("by_company_need_applied", (q) => q.eq("companyId", ctx.companyId).eq("needId", need._id)).order("desc").take(cap);
    const now = Date.now();
    const evaluations = await ctx.db.query("matchEvaluations").withIndex("by_company_need_version", (q) => q.eq("companyId", ctx.companyId).eq("needId", need._id).eq("rubricVersion", version)).order("desc").take(cap);
    const overrides = new Set<Id<"applications">>();
    const waits: number[] = [];
    for (const item of rows.slice(0, 200)) {
      if (item.submittedAt === undefined) continue;
      const decision = await ctx.db.query("hiringDecisions").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", item.applicationId)).first();
      if (decision) waits.push(decision.at - item.submittedAt);
      const evidence = await ctx.db.query("matchEvidence").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", item.applicationId)).take(20);
      if (evidence.some((entry) => entry.kind === "override")) overrides.add(item.applicationId);
    }
    waits.sort((a, b) => a - b);
    return {
      version, counted: rows.length, more: rows.length === cap,
      started: rows.length, submitted: rows.filter((item) => item.submittedAt !== undefined).length,
      screened: rows.filter((item) => item.evaluationId).length, unavailable: rows.filter((item) => item.submittedAt !== undefined && !item.evaluationId).length,
      stale: rows.filter((item) => item.stale).length, incomplete: rows.filter((item) => item.evaluationId && !item.complete).length,
      overdue: rows.filter((item) => item.open === "yes" && item.next === "you" && item.dueAt < now).length,
      corrected: evaluations.filter((item) => item.trigger === "corrected").length, overrides: overrides.size,
      medianHoursToFirstDecision: waits.length ? Math.round((waits[Math.floor(waits.length / 2)] / 3_600_000) * 10) / 10 : null,
    };
  },
});

/**
 * Where people stop on this role's application: for each question, how many who started have answered it. Counts of open,
 * unfinished applications only, so an Owner can see which question to reword. Nobody's answer is read out.
 */
export const dropOff = managerQuery({
  args: { needId: v.id("hiringNeeds") },
  handler: async (ctx, args) => {
    const need = await owned(ctx, args.needId);

    return questionDropOff(ctx, need);
  },
});


// ── Once a day ───────────────────────────────────────────────────────────────────────────────────

/** Each open role screened by approved rules is looked over in a change of its own (lib/recruiter/match/watch.ts). */
export const watchAll = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("applicationSearchState").withIndex("by_status", (q) => q.eq("status", "ready")).paginate({ numItems: 100, cursor: args.cursor ?? null });
    for (const state of page.page) {
      const company = await ctx.db.get(state.companyId);
      if (!company || company.suspendedAt !== undefined || company.pausedAgents.includes("recruiter") || !matchingOn(company) || !agentVerdict(company, "recruiter").ok) continue;
      for (const need of await ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "open")).take(50)) await ctx.scheduler.runAfter(0, internal.screeningRules.watch, { needId: need._id });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.screeningRules.watchAll, { cursor: page.continueCursor });
    return null;
  },
});

export const watch = internalMutation({
  args: { needId: v.id("hiringNeeds") },
  handler: async (ctx, args) => {
    const need = await ctx.db.get(args.needId);
    if (need?.status === "open" && (await rubricOf(ctx, need))?.on) await lookOver(ctx, need, Date.now());
    return null;
  },
});
