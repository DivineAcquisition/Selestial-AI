/**
 * What people do in Dispatch, and the schedule that watches the day of service. Everything a person
 * does here is recorded with who did it. Nothing here is reachable by a cleaner's link.
 */
import { noticesReleased } from "./lib/notices/settings";
import { atSiteClock } from "./lib/commercial/facilities";
import { v } from "convex/values";
import { keepVersion } from "./lib/playbookHistory";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { AREA_RULES, TEMPLATE_TASKS } from "./lib/checklist/areas";
import { areaNamed, jobAreas, jobEvidence } from "./lib/checklist/records";
import { companyMutation, companyQuery, managerMutation, ownerMutation, type MemberAccess } from "./lib/builders";
import { coverRuleOf } from "./lib/dispatch/coverRule";
import { afterOfferTextRefused } from "./lib/dispatch/delivery";
import { assignmentLinks, issueLink, linkPath, linkState, liveLink, revokeLink, siteOrigin, tokenFor } from "./lib/dispatch/links";
import { reissueFocusLinks } from "./lib/dispatch/focusLinks";
import { cannotAttend, declareNoShow, jobChecklist, liveAssignment, noShowConditions, recordEta, watchJob } from "./lib/dispatch/live";
import { latestText, missingCheckIn } from "./lib/dispatch/prompts";
import { checkedPolicy, dispatchPolicy, POLICY_LIMITS, type DispatchPolicy } from "./lib/dispatch/policy";
import { jobCoverageRequests } from "./lib/dispatch/coverage";
import { lateCover, takesOffers } from "./lib/dispatch/offers";
import { offerMiles } from "./lib/dispatch/rankingFacts";
import { forVisit } from "./lib/dispatch/residential";
import { checkedSettings } from "./lib/dispatch/settings";
import { beforePhotosSms, checkInNudgeSms, confirmedSms, endedSms, offerSms, reminderSms, withdrawnSms } from "./lib/dispatch/sms";
import { newest, serviceKey, serviceRefOf } from "./lib/dispatch/templates";
import { coverJob } from "./lib/dispatch/workflow";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { messageByKey, queueMessage } from "./lib/messaging/outbox";
import { messagingProvider } from "./lib/messaging/provider";
import { setTaskState } from "./lib/taskState";
import { optionalText, text } from "./lib/text";
import { dispatchPolicyValidator } from "./schema";

const HOUR = 60 * 60 * 1000;

// ── The schedule ─────────────────────────────────────────────────────────────────────────────────

export const watch = internalMutation({
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    await watchJob(ctx, args.jobId);
    // Dispatch's own check for uncovered visits looks at visits that have not started (dispatch.sweep). A place lost near
    // the start while Dispatch was paused is picked up here, so resuming finds cover for it as the task says it will.
    const job = await ctx.db.get(args.jobId);
    if (job && takesOffers(job) && lateCover(job) && (await jobCoverageRequests(ctx, job)).some((row) => row.status === "open")) await coverJob(ctx, job._id);
    return null;
  },
});

/**
 * How many visits are looked at in the same moment, and the wait before the next few. A hundred at once took five times as long
 * each as ten did on a small test machine, and twice, when it was overloaded, some ran out of time and waited for the next
 * round. Twenty a second is 6,000 a round.
 */
const TOGETHER = 10;
const APART = 500;

/**
 * Run on a schedule: every job from twelve hours ago to two days ahead is looked at, each in its own
 * step, for a reminder that is due, an arrival that is overdue, or a visit running over.
 */
export const monitor = internalMutation({
  args: { status: v.optional(v.union(v.literal("scheduled"), v.literal("in_progress"))), cursor: v.optional(v.string()), now: v.optional(v.number()) },
  handler: async (ctx, args) => {
    // The first page's time, carried through: Convex refuses a cursor once the range it was given for has moved.
    const now = args.now ?? Date.now();
    const status = args.status ?? "scheduled";
    const page = await ctx.db
      .query("jobs")
      .withIndex("by_status_start", (q) => q.eq("status", status).gt("startsAt", now - 12 * HOUR).lt("startsAt", now + 49 * HOUR))
      .paginate({ numItems: 100, cursor: args.cursor ?? null });
    for (const [i, job] of page.page.entries()) await ctx.scheduler.runAfter(Math.floor(i / TOGETHER) * APART, internal.dispatchOps.watch, { jobId: job._id });
    const after = Math.ceil(page.page.length / TOGETHER) * APART;
    if (!page.isDone) await ctx.scheduler.runAfter(after, internal.dispatchOps.monitor, { status, cursor: page.continueCursor, now });
    else if (status === "scheduled") {
      await ctx.scheduler.runAfter(after, internal.dispatchOps.monitor, { status: "in_progress" });
      // Clients reminded several days ahead are further out than Dispatch looks (convex/notices.ts).
      if (noticesReleased()) await ctx.scheduler.runAfter(0, internal.notices.early, { now });
    }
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

/**
 * Sets one visit's own checklist. Once a cleaner has marked anything on it, it is theirs and is not replaced.
 *
 * A task that stays (named by its id, or by the same words in the same area) keeps its record, with its photos and what
 * its contract asks for. A contract's task can't be dropped here: that is agreed with the client. Nor can a task
 * someone already photographed. The visit then says its checklist was changed, not that it is the saved version.
 */
export const setChecklist = companyMutation({
  fullPlan: true,
  args: { jobId: v.id("jobs"), items: v.array(v.object({ itemId: v.optional(v.id("checklistItems")), label: v.string(), section: v.optional(v.string()), requiresPhoto: v.optional(v.boolean()) })) },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    if (job.status === "completed" || job.status === "cancelled") throw userError("This job is closed.");
    if (args.items.length > TEMPLATE_TASKS) throw userError(`A checklist can have up to ${TEMPLATE_TASKS} items.`);
    const existing = (await jobChecklist(ctx, job)).sort((a, b) => a.order - b.order);
    if (existing.some((item) => item.state !== "pending")) throw userError("The crew has started this checklist, so it can no longer be replaced.");
    const areas = await jobAreas(ctx, job);
    const wanted = args.items.map((item) => ({ itemId: item.itemId, section: optionalText(item.section, "The section", 80), label: text(item.label, "A checklist item", 200), requiresPhoto: item.requiresPhoto === true }));
    const free = new Map(existing.map((item) => [item._id, item]));
    const same = (a: string | undefined, b: string | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
    const plan = wanted.map((item) => ({ item, kept: item.itemId ? free.get(item.itemId) : undefined }));
    for (const row of plan) {
      if (row.item.itemId && !row.kept) throw userError("This checklist changed since you opened it. Reload it to see the changes before you save.", "conflict");
      if (row.kept) free.delete(row.kept._id);
    }
    for (const row of plan) {
      row.kept ??= [...free.values()].find((item) => same(item.label, row.item.label) && same(item.section, row.item.section));
      if (row.kept) free.delete(row.kept._id);
    }
    const pictured = new Set((await jobEvidence(ctx, job)).map((row) => row.checklistItemId));
    const contract = [...free.values()].find((item) => item.scopeTaskId);
    if (contract) throw userError(`"${contract.label}" is in the client's contract, so it can't be taken off this visit here. Change the contract's scope, or move or waive the work there.`);
    const photographed = [...free.values()].find((item) => pictured.has(item._id));
    if (photographed) throw userError(`"${photographed.label}" already has a photo, so it can't be taken off. Remove the photo first, or keep the task.`);
    for (const row of plan) {
      const words = row.kept?.scopeTaskId ? row.kept.label : row.item.label;
      if (words !== row.item.label) throw userError(`"${words}" is in the client's contract, so its words are changed there.`);
    }
    for (const item of free.values()) await ctx.db.delete(item._id);
    // A new task joins the room of that name, whether or not the room has a rule: one room stays one card.
    const roomOf = (section: string | undefined) => {
      const rooms = new Set(section ? existing.filter((item) => same(item.section, section)).map((item) => item.areaKey) : []);
      return areaNamed(areas, section) ?? (rooms.size === 1 ? [...rooms][0] : undefined);
    };
    let changed = free.size > 0;
    let order = 0;
    for (const { item, kept } of plan) {
      const fields = { order: order++, section: item.section, label: item.label, requiresPhoto: item.requiresPhoto, areaKey: kept && same(kept.section, item.section) ? kept.areaKey : roomOf(item.section) };
      if (!kept) {
        await ctx.db.insert("checklistItems", { companyId: ctx.companyId, jobId: job._id, ...fields, state: "pending" });
        changed = true;
      } else {
        changed ||= (["order", "section", "label", "requiresPhoto", "areaKey"] as const).some((key) => kept[key] !== fields[key]);
        await ctx.db.patch(kept._id, fields);
      }
    }
    if (changed && existing.length > 0) await ctx.db.patch(job._id, { checklistCustomized: { at: Date.now(), by: ctx.member._id } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "job.checklist_set", actor: byMember(ctx), subject: { table: "jobs", id: job._id }, data: { items: args.items.length } });
    return null;
  },
});

// ── Checklist templates ──────────────────────────────────────────────────────────────────────────

/**
 * Every service's checklist: the version in use, and which service it belongs to. A published service's checklist is
 * filed under the service itself, so two services with one name are two rows here, each told apart by what it is for.
 */
export const checklistTemplates = companyQuery({
  args: {},
  handler: async (ctx) => {
    const latest: Doc<"checklistTemplates">[] = [];
    let after = "";
    // One step per family, so a checklist saved many times never hides another.
    for (let families = 0; families < 300; families += 1) {
      const from = after;
      const next = await ctx.db
        .query("checklistTemplates")
        .withIndex("by_company_service_version", (q) => q.eq("companyId", ctx.companyId).gt("serviceKey", from))
        .first();
      if (!next) break;
      after = next.serviceKey;
      latest.push((await newest(ctx, ctx.companyId, next.serviceKey))!);
    }
    const describe = async (row: Doc<"checklistTemplates">) => {
      const ref = serviceRefOf(row.serviceKey);
      const service = ref
        ? await ctx.db
            .query("services")
            .withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", ref))
            .first()
        : null;
      return {
        templateId: row._id,
        serviceType: row.serviceType,
        /** The published service this checklist belongs to. Null: saved by name, for visits booked under that name. */
        service: service ? { name: service.name, category: service.category, status: service.status } : null,
        version: row.version,
        items: row.items,
        areas: row.areas ?? [],
        createdAt: row.createdAt,
        by: (await ctx.db.get(row.createdBy))?.name ?? null,
        retired: row.retiredAt !== undefined,
      };
    };
    const out = await Promise.all(latest.map(describe));
    const name = (row: (typeof out)[number]) => `${row.serviceType.toLowerCase()} ${row.service?.category ?? ""}`;
    return out.sort((a, b) => name(a).localeCompare(name(b)));
  },
});

const AREA_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * Saves a service's checklist as a new version. Visits created from now on start from it; visits that
 * already exist keep the checklist they were given.
 *
 * `templateId` names the checklist being edited. The company, the service and the newest version are read from that
 * record, never from the name on the screen, so a save always lands on the checklist it was opened from.
 */
export const setChecklistTemplate = managerMutation({
  fullPlan: true,
  args: {
    templateId: v.optional(v.id("checklistTemplates")),
    serviceType: v.string(),
    items: v.array(v.object({ label: v.string(), section: v.optional(v.string()), requiresPhoto: v.optional(v.boolean()), areaId: v.optional(v.string()) })),
    /** Areas that need photos of their own, or the crew lead's confirmation. Left out: none do. */
    areas: v.optional(v.array(v.object({ id: v.string(), photos: v.boolean(), confirm: v.boolean() }))),
    /**
     * The version the editor started from (0 for a new checklist). When given, the save is refused if someone
     * saved another version in between, so one person's edit never silently replaces another's.
     */
    expectedVersion: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const opened = args.templateId ? await owned(ctx, args.templateId) : null;
    const serviceType = opened ? opened.serviceType : text(args.serviceType, "The service", 80);
    if (args.items.length === 0) throw userError("A checklist needs at least one item. To stop using one, retire it.");
    if (args.items.length > TEMPLATE_TASKS) throw userError(`A checklist can have up to ${TEMPLATE_TASKS} items.`);
    const items = args.items.map((item) => ({ label: text(item.label, "A checklist item", 200), section: optionalText(item.section, "The section", 80), requiresPhoto: item.requiresPhoto === true, ...(item.areaId ? { areaId: item.areaId } : {}) }));
    const names = new Map<string, string>();
    for (const item of items) {
      if (!item.areaId) continue;
      if (!AREA_ID.test(item.areaId) || (names.has(item.areaId) && names.get(item.areaId) !== (item.section ?? ""))) throw userError("An area on this checklist couldn't be read. Reload it and try again.");
      names.set(item.areaId, item.section ?? "");
    }
    const rules = (args.areas ?? []).filter((area) => area.photos || area.confirm);
    if (rules.length > AREA_RULES) throw userError(`At most ${AREA_RULES} areas can ask for their own photos or confirmation.`);
    if (new Set(rules.map((area) => area.id)).size !== rules.length || rules.some((area) => !names.has(area.id))) throw userError("An area on this checklist couldn't be read. Reload it and try again.");
    const unnamed = rules.find((area) => !names.get(area.id));
    if (unnamed) throw userError("Name the area that asks for its own photos or confirmation, so the crew knows which one it is.");
    const areas = rules.map((area) => ({ id: area.id, name: names.get(area.id)!, photos: area.photos || area.confirm, confirm: area.confirm }));
    const key = opened ? opened.serviceKey : serviceKey(serviceType);
    const latest = await newest(ctx, ctx.companyId, key);
    if (!opened && args.expectedVersion === 0 && latest) {
      throw userError(latest.retiredAt === undefined ? `“${latest.serviceType}” already has a checklist. Choose “Edit checklist” on it instead of adding another.` : `“${latest.serviceType}” has a checklist you stopped using. Choose “Use again, edited” on it instead of adding another.`, "conflict");
    }
    if (args.expectedVersion !== undefined && (latest?.version ?? 0) !== args.expectedVersion) {
      throw userError(latest ? `Someone saved version ${latest.version} of this checklist since you opened it. Reload it to see their changes before you save.` : "This checklist is no longer saved. Reload the page before you save.", "conflict");
    }
    const version = (latest?.version ?? 0) + 1;
    const templateId = await ctx.db.insert("checklistTemplates", { companyId: ctx.companyId, serviceKey: key, serviceType, version, items, ...(areas.length ? { areas } : {}), edited: true, createdBy: ctx.member._id, createdAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "company.checklist_template_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { serviceType, version, items: items.length } });
    return { templateId, version };
  },
});

/** Stops using a service's checklist for new visits. Nothing already scheduled changes. */
export const retireChecklistTemplate = managerMutation({
  fullPlan: true,
  args: { templateId: v.id("checklistTemplates") },
  handler: async (ctx, args) => {
    const opened = await owned(ctx, args.templateId);
    // The version in use now, whichever one the screen was showing: retiring an older one would stop nothing.
    const template = (await newest(ctx, ctx.companyId, opened.serviceKey))!;
    if (template.retiredAt !== undefined) return null;
    if (template._id !== opened._id) throw userError(`Someone saved version ${template.version} of this checklist since you opened it. Reload it to see their changes before you stop using it.`, "conflict");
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

/** An imported visit waits for the Owner to release it. Until then nobody texts, links or decides anything about its crew. */
function refuseHeld(job: Doc<"jobs">) {
  if (job.migration?.held) throw userError("This visit came from your old system and is still held. Release the schedule in Migration first.");
}

// ── No-show ──────────────────────────────────────────────────────────────────────────────────────

/** A person confirms the no-show. The record says which of the configured steps had and had not run. */
export const confirmNoShow = managerMutation({
  fullPlan: true,
  args: { assignmentId: v.id("assignments"), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const assignment = await owned(ctx, args.assignmentId);
    const job = await ctx.db.get(assignment.jobId);
    if (!job || assignment.status !== "accepted") throw userError("Only an accepted assignment can be a no-show.");
    refuseHeld(job);
    const cleaner = await ctx.db.get(assignment.cleanerId);
    const rules = await forVisit(ctx, ctx.company, job);
    const nudge = cleaner ? await latestText(ctx, ctx.companyId, (await missingCheckIn(ctx, { assignment, job, company: rules, cleaner })).key) : null;
    const conditions = noShowConditions(assignment, job, dispatchPolicy(rules), Date.now(), nudge);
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
    const note = text(args.note, "The note", 500);
    await recordEta(ctx, await liveAssignment(ctx, assignment._id), { etaAt: Date.now() + args.etaMinutes * 60_000, reason: note }, byMember(ctx), "office");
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
    refuseHeld(job);
    if (!cleaner.phone) throw userError(`${cleaner.name} has no phone number on record. Add one on their record, or call them another way.`);
    // At most one text in any fifteen minutes. One that never left (no link, no texting set up) isn't one: it can be tried again.
    const latest = await ctx.db
      .query("messages")
      .withIndex("by_company_assignment", (q) => q.eq("companyId", ctx.companyId).eq("assignmentId", assignment._id))
      .order("desc")
      .take(50);
    const recent = latest.find((row) => row.dedupeKey.startsWith("manual_nudge:") && row.status !== "not_sent" && row.queuedAt > Date.now() - 15 * 60_000);
    if (recent) return { status: recent.status, problem: recent.problem ?? null, repeated: true };
    let dedupeKey = `manual_nudge:${assignment._id}:${Math.floor(Date.now() / (15 * 60_000))}`;
    let before = await messageByKey(ctx, ctx.companyId, dedupeKey);
    for (let i = 0; before?.status === "not_sent" && i < 10; i += 1) {
      dedupeKey = `manual_nudge:${assignment._id}:after:${before._id}`;
      before = await messageByKey(ctx, ctx.companyId, dedupeKey);
    }
    const repeated = before !== null;
    const message = await queueMessage(ctx, {
      companyId: ctx.companyId,
      purpose: "check_in_nudge",
      cleaner,
      jobId: job._id,
      assignmentId: assignment._id,
      link: await liveLink(ctx, assignment, "job"),
      linkPath: "/delay",
      body: checkInNudgeSms({ company: await atSiteClock(ctx, ctx.company, job), job, cleaner: cleaner.name, own: dispatchPolicy(await forVisit(ctx, ctx.company, job)).texts.checkInNudge }),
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
    refuseHeld(job);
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
      body: purpose === "offer" ? offerSms({ company: await atSiteClock(ctx, ctx.company, job), job, property: await ctx.db.get(job.propertyId), assignment, backup: assignment.offerKind === "backup", miles: await offerMiles(ctx, ctx.company, job, cleaner._id) }) : confirmedSms({ company: await atSiteClock(ctx, ctx.company, job), job }),
      dedupeKey: `reissue:${link._id}`,
      actor: byMember(ctx),
    });
    // A lost phone also holds the checklist and photos links: they close and come again on new links.
    if (purpose === "job") await reissueFocusLinks(ctx, { company: await forVisit(ctx, ctx.company, job), job, assignment, cleaner }, previous, byMember(ctx));
    return { linkId: link._id, messageStatus: message.status, problem: message.problem ?? null };
  },
});
