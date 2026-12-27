/**
 * What people do in Dispatch, and the schedule that watches the day of service. Everything a person
 * does here is recorded with who did it. Nothing here is reachable by a cleaner's link.
 */
import { atSiteClock } from "./lib/commercial/facilities";
import { v } from "convex/values";
import { keepVersion } from "./lib/playbookHistory";

import { internal } from "./_generated/api";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { companyMutation, companyQuery, managerMutation, ownerMutation, type MemberAccess } from "./lib/builders";
import { coverRuleOf } from "./lib/dispatch/coverRule";
import { afterOfferTextRefused } from "./lib/dispatch/delivery";
import { assignmentLinks, issueLink, linkPath, linkState, liveLink, revokeLink, siteOrigin, tokenFor } from "./lib/dispatch/links";
import { reissueFocusLinks } from "./lib/dispatch/focusLinks";
import { cannotAttend, declareNoShow, jobChecklist, noCheckInKey, noShowConditions, watchJob } from "./lib/dispatch/live";
import { checkedPolicy, dispatchPolicy, POLICY_LIMITS, type DispatchPolicy } from "./lib/dispatch/policy";
import { checkedSettings } from "./lib/dispatch/settings";
import { beforePhotosSms, checkInNudgeSms, confirmedSms, endedSms, offerSms, reminderSms, withdrawnSms } from "./lib/dispatch/sms";
import { serviceKey } from "./lib/dispatch/templates";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { messageByKey, queueMessage } from "./lib/messaging/outbox";
import { messagingProvider } from "./lib/messaging/provider";
import { liveTaskByKey, setTaskState } from "./lib/taskState";
import { optionalText, text } from "./lib/text";
import { dispatchPolicyValidator } from "./schema";

const HOUR = 60 * 60 * 1000;

// ── The schedule ─────────────────────────────────────────────────────────────────────────────────

export const watch = internalMutation({
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    await watchJob(ctx, args.jobId);
    return null;
  },
});

/**
 * Run on a schedule: every job from twelve hours ago to two days ahead is looked at, each in its own
 * step, for a reminder that is due, an arrival that is overdue, or a visit running over.
 */
export const monitor = internalMutation({
  args: { status: v.optional(v.union(v.literal("scheduled"), v.literal("in_progress"))), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const status = args.status ?? "scheduled";
    const page = await ctx.db
      .query("jobs")
      .withIndex("by_status_start", (q) => q.eq("status", status).gt("startsAt", now - 12 * HOUR).lt("startsAt", now + 49 * HOUR))
      .paginate({ numItems: 100, cursor: args.cursor ?? null });
    for (const job of page.page) await ctx.scheduler.runAfter(0, internal.dispatchOps.watch, { jobId: job._id });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.dispatchOps.monitor, { status, cursor: page.continueCursor });
    else if (status === "scheduled") await ctx.scheduler.runAfter(0, internal.dispatchOps.monitor, { status: "in_progress" });
    return page.page.length;
  },
});

/** The sending policy refused an offer's text. Dispatch ends the offer or tells a person, in its own step. */
export const offerTextRefused = internalMutation({
  args: { messageId: v.id("messages"), byAgent: v.boolean() },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (message) await afterOfferTextRefused(ctx, message, args.byAgent);
    return null;
  },
});

// ── Policy ───────────────────────────────────────────────────────────────────────────────────────

export const policy = companyQuery({
  args: {},
  handler: async (ctx) => ({
    ...dispatchPolicy(ctx.company),
    limits: POLICY_LIMITS,
    /** Whether texts can go out at all, and whether links can be issued. Unknown is never shown as working. */
    messaging: messagingProvider()?.name ?? null,
    linksReady: (await tokenFor({ publicId: "probe" })) !== null,
    /** The owner's published callout rule while Selestial Workflows are on for the company (convex/workflows.ts); null otherwise. */
    coverRule: coverRuleOf(ctx.company),
  }),
});

export const setPolicy = ownerMutation({
  fullPlan: true,
  args: { policy: dispatchPolicyValidator },
  handler: async (ctx, args) => {
    const next = checkedPolicy(ctx.company.dispatchPolicy, args.policy);
    await ctx.db.patch(ctx.companyId, { dispatchPolicy: next });
    await keepVersion(ctx, { companyId: ctx.companyId, agent: "dispatch", memberId: ctx.member._id, before: { policy: ctx.company.dispatchPolicy }, after: { policy: next } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "company.dispatch_policy_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { changed: Object.keys(args.policy).join(",") } });
    return null;
  },
});

/**
 * Dispatch's timing (dispatch.settings) and its policy together, checked in full before either is
 * written, then written in one patch. A form that changes both saves all of it or none of it, so a
 * refusal of one part never leaves the other part saved. Either part may be left out.
 */
export const setRules = ownerMutation({
  fullPlan: true,
  args: {
    settings: v.optional(v.object({ offerWindowMinutes: v.number(), travelBufferMinutes: v.number(), lookAheadDays: v.number() })),
    policy: v.optional(dispatchPolicyValidator),
  },
  handler: async (ctx, args) => {
    await saveDispatchRules(ctx, args);
    return null;
  },
});

/** setRules' work, shared with Company Chat (lib/actions/dispatch.ts). Answers with what it changed. */
export async function saveDispatchRules(
  ctx: MutationCtx & MemberAccess,
  args: { settings?: { offerWindowMinutes: number; travelBufferMinutes: number; lookAheadDays: number }; policy?: Partial<DispatchPolicy> },
): Promise<{ settings: boolean; policy: boolean }> {
  const settings = args.settings ? checkedSettings(args.settings) : undefined;
  const policy = args.policy ? checkedPolicy(ctx.company.dispatchPolicy, args.policy) : undefined;
  if (!settings && !policy) return { settings: false, policy: false };
  await ctx.db.patch(ctx.companyId, { ...(settings ? { dispatch: settings } : {}), ...(policy ? { dispatchPolicy: policy } : {}) });
  await keepVersion(ctx, {
    companyId: ctx.companyId,
    agent: "dispatch",
    memberId: ctx.member._id,
    before: { settings: ctx.company.dispatch, policy: ctx.company.dispatchPolicy },
    after: { settings: settings ?? ctx.company.dispatch, policy: policy ?? ctx.company.dispatchPolicy },
  });
  const subject = { table: "companies" as const, id: ctx.companyId };
  if (settings) await recordEvent(ctx, { companyId: ctx.companyId, type: "company.dispatch_settings_changed", actor: byMember(ctx), subject, data: settings });
  if (policy && args.policy) await recordEvent(ctx, { companyId: ctx.companyId, type: "company.dispatch_policy_changed", actor: byMember(ctx), subject, data: { changed: Object.keys(args.policy).join(",") } });
  return { settings: settings !== undefined, policy: policy !== undefined };
}

// ── Checklist ────────────────────────────────────────────────────────────────────────────────────

/** Sets the job's checklist. Once a cleaner has marked anything on it, it is theirs and is not replaced. */
export const setChecklist = companyMutation({
  fullPlan: true,
  args: { jobId: v.id("jobs"), items: v.array(v.object({ label: v.string(), section: v.optional(v.string()), requiresPhoto: v.optional(v.boolean()) })) },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    if (job.status === "completed" || job.status === "cancelled") throw userError("This job is closed.");
    if (args.items.length > 200) throw userError("A checklist can have up to 200 items.");
    const existing = await jobChecklist(ctx, job);
    if (existing.some((item) => item.state !== "pending")) throw userError("The crew has started this checklist, so it can no longer be replaced.");
    for (const item of existing) await ctx.db.delete(item._id);
    let order = 0;
    for (const item of args.items) {
      await ctx.db.insert("checklistItems", { companyId: ctx.companyId, jobId: job._id, order: order++, section: optionalText(item.section, "The section", 80), label: text(item.label, "A checklist item", 200), requiresPhoto: item.requiresPhoto === true, state: "pending" });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "job.checklist_set", actor: byMember(ctx), subject: { table: "jobs", id: job._id }, data: { items: args.items.length } });
    return null;
  },
});

// ── Checklist templates ──────────────────────────────────────────────────────────────────────────

/** Every service's checklist template: the version in use, and how many came before it. */
export const checklistTemplates = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("checklistTemplates")
      .withIndex("by_company_service_version", (q) => q.eq("companyId", ctx.companyId))
      .take(500);
    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) if ((latest.get(row.serviceKey)?.version ?? 0) < row.version) latest.set(row.serviceKey, row);
    const out = [];
    for (const row of latest.values()) {
      out.push({ templateId: row._id, serviceType: row.serviceType, version: row.version, items: row.items, createdAt: row.createdAt, by: (await ctx.db.get(row.createdBy))?.name ?? null, retired: row.retiredAt !== undefined });
    }
    return out.sort((a, b) => a.serviceType.localeCompare(b.serviceType));
  },
});

/**
 * Saves a service's checklist as a new version. Visits created from now on start from it; visits that
 * already exist keep the checklist they were given.
 */
export const setChecklistTemplate = managerMutation({
  fullPlan: true,
  args: {
    serviceType: v.string(),
    items: v.array(v.object({ label: v.string(), section: v.optional(v.string()), requiresPhoto: v.optional(v.boolean()) })),
    /**
     * The version the editor started from (0 for a new checklist). When given, the save is refused if someone
     * saved another version in between, so one person's edit never silently replaces another's.
     */
    expectedVersion: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const serviceType = text(args.serviceType, "The service", 80);
    if (args.items.length === 0) throw userError("A checklist needs at least one item. To stop using one, retire it.");
    if (args.items.length > 200) throw userError("A checklist can have up to 200 items.");
    const items = args.items.map((item) => ({ label: text(item.label, "A checklist item", 200), section: optionalText(item.section, "The section", 80), requiresPhoto: item.requiresPhoto === true }));
    const key = serviceKey(serviceType);
    const latest = await ctx.db
      .query("checklistTemplates")
      .withIndex("by_company_service_version", (q) => q.eq("companyId", ctx.companyId).eq("serviceKey", key))
      .order("desc")
      .first();
    if (args.expectedVersion !== undefined && (latest?.version ?? 0) !== args.expectedVersion) {
      throw userError(`Someone saved version ${latest?.version ?? 0} of this checklist since you opened it. Reload it to see their changes before you save.`);
    }
    const version = (latest?.version ?? 0) + 1;
    const templateId = await ctx.db.insert("checklistTemplates", { companyId: ctx.companyId, serviceKey: key, serviceType, version, items, createdBy: ctx.member._id, createdAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "company.checklist_template_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { serviceType, version, items: items.length } });
    return { templateId, version };
  },
});

/** Stops using a service's checklist for new visits. Nothing already scheduled changes. */
export const retireChecklistTemplate = managerMutation({
  fullPlan: true,
  args: { templateId: v.id("checklistTemplates") },
  handler: async (ctx, args) => {
    const template = await owned(ctx, args.templateId);
    if (template.retiredAt !== undefined) return null;
    await ctx.db.patch(template._id, { retiredAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "company.checklist_template_retired", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { serviceType: template.serviceType, version: template.version } });
    return null;
  },
});

// ── The texts cleaners receive ───────────────────────────────────────────────────────────────────

/** Every text Dispatch sends a cleaner, worded exactly as it goes out, for an example visit. */
export const messageSamples = companyQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const job = { startsAt: now + 26 * HOUR, endsAt: now + 29 * HOUR, serviceType: "Standard clean", arrivalWindowMinutes: 30, requiredCrew: 2 };
    const company = { name: ctx.company.name, timezone: ctx.company.timezone };
    const assignment = { payCents: 9000, respondBy: now + 2 * HOUR, role: "lead" as const };
    const property = { address: { line1: "12 Example St", city: "Austin", region: "TX", postalCode: "78701" } };
    return [
      { purpose: "Job offer", when: "When a cleaner is offered a visit", body: offerSms({ company, job, property, assignment, backup: false }) },
      { purpose: "Cover needed", when: "When a place lost its cleaner and someone is asked to cover", body: offerSms({ company, job, property, assignment, backup: true }) },
      { purpose: "Moved visit", when: "When a visit a cleaner accepted is moved and they are asked again", body: offerSms({ company, job, property, assignment, backup: false, moved: true }) },
      { purpose: "Confirmed", when: "When a cleaner accepts", body: confirmedSms({ company, job }) },
      { purpose: "Reminder", when: "Before the visit, at the reminder lead time", body: reminderSms({ company, job }) },
      { purpose: "Check-in nudge", when: "When nobody has checked in after the arrival window", body: checkInNudgeSms({ company, job }) },
      { purpose: "Before photos", when: "At check-in, when the before-photo link is on", body: beforePhotosSms({ company, count: dispatchPolicy(ctx.company).beforePhotosRequired }) },
      { purpose: "Offer withdrawn", when: "When an open offer is withdrawn or the place is filled", body: withdrawnSms({ company, job }) },
      { purpose: "Taken off a visit", when: "When a cleaner is no longer on a visit", body: endedSms({ company, job }) },
    ];
  },
});

// ── No-show ──────────────────────────────────────────────────────────────────────────────────────

/** A person confirms the no-show. The record says which of the configured steps had and had not run. */
export const confirmNoShow = managerMutation({
  fullPlan: true,
  args: { assignmentId: v.id("assignments"), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const assignment = await owned(ctx, args.assignmentId);
    const job = await ctx.db.get(assignment.jobId);
    if (!job || assignment.status !== "accepted") throw userError("Only an accepted assignment can be a no-show.");
    const nudge = assignment.contact ? await messageByKey(ctx, ctx.companyId, `check_in_nudge:${assignment._id}:${Math.max(job.startsAt + (job.arrivalWindowMinutes ?? 0) * 60_000, assignment.late?.etaAt ?? 0)}`) : null;
    const conditions = noShowConditions(assignment, job, dispatchPolicy(ctx.company), Date.now(), nudge);
    if (Date.now() < job.startsAt) throw userError("The visit has not started, so nobody can be a no-show yet. Release the cleaner instead.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "assignment.no_show_confirmed", actor: byMember(ctx), subject: { table: "assignments", id: assignment._id }, data: { jobId: job._id, stepsComplete: conditions.met, notMet: conditions.missing.join("; ").slice(0, 300) } });
    await declareNoShow(ctx, assignment._id, byMember(ctx), optionalText(args.note, "The note", 500));
    return { stepsComplete: conditions.met, notMet: conditions.missing };
  },
});

/** A person reached the cleaner and they are coming. The no-check-in steps start over from now. */
export const cleanerIsComing = managerMutation({
  fullPlan: true,
  args: { assignmentId: v.id("assignments"), note: v.string(), etaMinutes: v.number() },
  handler: async (ctx, args) => {
    const assignment = await owned(ctx, args.assignmentId);
    if (assignment.status !== "accepted" || assignment.checkIn) throw userError("This only applies to an accepted cleaner who has not checked in.");
    if (!Number.isInteger(args.etaMinutes) || args.etaMinutes < 1 || args.etaMinutes > 480) throw userError("Give the ETA in minutes, from 1 to 480.");
    const now = Date.now();
    const note = text(args.note, "The note", 500);
    await ctx.db.patch(assignment._id, { late: { reportedAt: now, etaAt: now + args.etaMinutes * 60_000, reason: note }, contact: undefined });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "assignment.delay_recorded", actor: byMember(ctx), subject: { table: "assignments", id: assignment._id }, data: { jobId: assignment.jobId, etaAt: now + args.etaMinutes * 60_000 } });
    const task = await liveTaskByKey(ctx, ctx.companyId, noCheckInKey(assignment._id));
    if (task) await setTaskState(ctx, task, "done", { outcome: `Reached by a person: ${note}`, closedAt: now, withPersonSince: null }, byMember(ctx));
    return null;
  },
});

/**
 * A person texts a cleaner who has not checked in, asking them to check in, send an ETA or say they
 * cannot come. One text per cleaner per quarter hour at most, however often the button is pressed, so a
 * failing number is never sent a stream of texts. The text says nothing about the cleaner being late.
 */
export const askCleaner = managerMutation({
  fullPlan: true,
  args: { assignmentId: v.id("assignments") },
  handler: async (ctx, args) => {
    const assignment = await owned(ctx, args.assignmentId);
    const job = await ctx.db.get(assignment.jobId);
    const cleaner = await ctx.db.get(assignment.cleanerId);
    if (!job || !cleaner) notFound();
    if (assignment.status !== "accepted" || assignment.checkIn) throw userError("This only applies to an accepted cleaner who has not checked in.");
    if (job.status !== "scheduled" && job.status !== "in_progress") throw userError("This visit is closed.");
    if (!cleaner.phone) throw userError(`${cleaner.name} has no phone number on record. Add one on their record, or call them another way.`);
    const dedupeKey = `manual_nudge:${assignment._id}:${Math.floor(Date.now() / (15 * 60_000))}`;
    const repeated = (await messageByKey(ctx, ctx.companyId, dedupeKey)) !== null;
    const message = await queueMessage(ctx, {
      companyId: ctx.companyId,
      purpose: "check_in_nudge",
      cleaner,
      jobId: job._id,
      assignmentId: assignment._id,
      link: await liveLink(ctx, assignment, "job"),
      linkPath: "/delay",
      body: checkInNudgeSms({ company: await atSiteClock(ctx, ctx.company, job), job }),
      dedupeKey,
      actor: byMember(ctx),
    });
    if (!repeated) await recordEvent(ctx, { companyId: ctx.companyId, type: "assignment.cleaner_asked", actor: byMember(ctx), subject: { table: "assignments", id: assignment._id }, data: { jobId: job._id, messageStatus: message.status } });
    return { status: message.status, problem: message.problem ?? null, repeated };
  },
});

/**
 * A person records that the cleaner told them they cannot come. Their place opens and cover starts at
 * once, exactly as when the cleaner says so through their link. This is not a no-show.
 */
export const recordCannotAttend = managerMutation({
  supervisor: true,
  fullPlan: true,
  args: { assignmentId: v.id("assignments"), reason: v.string() },
  handler: async (ctx, args) => {
    const assignment = await owned(ctx, args.assignmentId);
    if (assignment.status !== "accepted") throw userError("Only a cleaner on the visit can drop out of it.");
    return cannotAttend(ctx, assignment._id, text(args.reason, "What the cleaner said", 500), byMember(ctx));
  },
});

// ── Reports from the job ─────────────────────────────────────────────────────────────────────────

/** A person's decision on a cleaner's report or add-on request. Approving a request charges nobody. */
export const decideReport = managerMutation({
  fullPlan: true,
  args: { reportId: v.id("jobReports"), decision: v.union(v.literal("acknowledged"), v.literal("approved"), v.literal("declined")), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const report = await owned(ctx, args.reportId);
    if (report.status !== "awaiting_decision") throw userError("This was already decided.");
    const note = optionalText(args.note, "The note", 500);
    await ctx.db.patch(report._id, { status: args.decision, decidedBy: ctx.member._id, decidedAt: Date.now(), decisionNote: note });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "job.report_decided", actor: byMember(ctx), subject: { table: "jobs", id: report.jobId }, data: { kind: report.kind, decision: args.decision } });
    if (report.taskId) {
      const task = await ctx.db.get(report.taskId);
      if (task && task.status !== "done" && task.status !== "cancelled") await setTaskState(ctx, task, "done", { outcome: `${args.decision}${note ? `: ${note}` : ""}`, closedAt: Date.now(), withPersonSince: null }, byMember(ctx));
    }
    return null;
  },
});

// ── Links and messages ───────────────────────────────────────────────────────────────────────────

export const revokeActionLink = managerMutation({
  args: { linkId: v.id("actionLinks"), reason: v.string() },
  handler: async (ctx, args) => {
    const link = await owned(ctx, args.linkId);
    await revokeLink(ctx, link, text(args.reason, "The reason", 300), byMember(ctx));
    return null;
  },
});

/**
 * Shows a live link's address to a manager so they can pass it on by hand. The reveal is recorded. The
 * address is returned to this caller only and written nowhere.
 */
export const revealActionLink = managerMutation({
  fullPlan: true,
  args: { linkId: v.id("actionLinks") },
  handler: async (ctx, args) => {
    const link = await owned(ctx, args.linkId);
    if (linkState(link, Date.now()) !== "active") throw userError("This link is no longer active. Issue a new one.");
    const token = await tokenFor(link);
    if (!token) throw userError("Action links aren’t available right now.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "link.revealed", actor: byMember(ctx), subject: { table: "actionLinks", id: link._id }, data: { purpose: link.purpose, assignmentId: link.assignmentId } });
    return { url: `${siteOrigin()}${linkPath(link.purpose, token)}` };
  },
});

/**
 * Closes the assignment's current link of its kind, issues a fresh one and texts it. For an offer that
 * is still open, or an accepted cleaner who lost their link.
 */
export const reissueLink = managerMutation({
  fullPlan: true,
  args: { assignmentId: v.id("assignments") },
  handler: async (ctx, args) => {
    const assignment = await owned(ctx, args.assignmentId);
    const job = await ctx.db.get(assignment.jobId);
    const cleaner = await ctx.db.get(assignment.cleanerId);
    if (!job || !cleaner) notFound();
    if (assignment.status !== "offered" && assignment.status !== "accepted") throw userError("This assignment has ended, so it has no link to issue.");
    if (job.status === "cancelled" || job.status === "completed") throw userError("This job is closed.");
    const purpose = assignment.status === "offered" ? ("offer" as const) : ("job" as const);
    const now = Date.now();
    const expiresAt = purpose === "offer" ? assignment.respondBy : job.endsAt + dispatchPolicy(ctx.company).jobAccessGraceHours * HOUR;
    if (expiresAt <= now) throw userError("The time this link would cover has passed.");
    const previous = await assignmentLinks(ctx, assignment);
    for (const old of previous) if (old.purpose === purpose) await revokeLink(ctx, old, "Replaced by a new link.", byMember(ctx));
    const link = await issueLink(ctx, { assignment, purpose, expiresAt, actor: byMember(ctx) });
    if (!link) throw userError("Action links aren’t available right now.");
    const message = await queueMessage(ctx, {
      companyId: ctx.companyId,
      purpose: purpose === "offer" ? (assignment.offerKind === "backup" ? "backup_offer" : "offer") : "assignment_confirmed",
      cleaner,
      jobId: job._id,
      assignmentId: assignment._id,
      link,
      body: purpose === "offer" ? offerSms({ company: await atSiteClock(ctx, ctx.company, job), job, property: await ctx.db.get(job.propertyId), assignment, backup: assignment.offerKind === "backup" }) : confirmedSms({ company: await atSiteClock(ctx, ctx.company, job), job }),
      dedupeKey: `reissue:${link._id}`,
      actor: byMember(ctx),
    });
    // A lost phone also holds the checklist and photos links: they close and come again on new links.
    if (purpose === "job") await reissueFocusLinks(ctx, { company: ctx.company, job, assignment, cleaner }, previous, byMember(ctx));
    return { linkId: link._id, messageStatus: message.status, problem: message.problem ?? null };
  },
});
