/**
 * Dispatch › Live Jobs: one day of visits on a map, a board and a list, all from the same records
 * (docs/field/00-architecture.md). Every visit carries its six dimensions side by side (assignment,
 * execution, Quality, payment, cleaner pay, customer response), where it is on the map or why it is not,
 * why it needs a person, and one next step with its owner.
 *
 * Nothing here moves a visit. The office's actions stay where they were (Dispatch, Quality, Team Pay); this
 * adds what Live Jobs needs that nothing else did: the day's projection, a visit's drawer, locating
 * addresses, retrying a failed review, the customer's visit link, and the field settings.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { countBetween, jobsBetween, liveRow } from "./dispatchViews";
import { owned } from "./lib/access";
import { missingPair } from "./lib/checklist/areas";
import { bookedExtras, visitRepeats } from "./lib/checklist/customerScope";
import { jobAreas } from "./lib/checklist/records";
import { authorityFor } from "./lib/authority";
import { atSiteClock } from "./lib/commercial/facilities";
import { companyQuery, managerMutation, ownerMutation, type MemberAccess } from "./lib/builders";
import { jobChecklist, jobEvidence } from "./lib/dispatch/live";
import { signedPhotoUrl, signingTime } from "./lib/dispatch/photoLinks";
import { SEND_REMINDER } from "./lib/dispatch/prompts";
import { userError } from "./lib/errors";
import { describeEvents } from "./lib/eventWords";
import { recordEvent } from "./lib/events";
import { needsLookup } from "./lib/field/geo";
import { visitNotices } from "./lib/notices/visitBlock";
import { saidAbout } from "./lib/field/history";
import { DEFAULT_EMERGENCY, ISSUE_RULES, OWNER_WORDS, responseWords, type IssueOwner } from "./lib/field/issues";
import { visitFacts } from "./lib/field/project";
import { fieldSettingsValidator } from "./lib/field/schema";
import { summarize, type Summary } from "./lib/field/states";
import { summarize as summarizeTime } from "./lib/field/time";
import { enqueueQualityRun } from "./lib/quality/runs";
import { careLinkUrl, issueCareLink, revokeCareLink } from "./lib/retention/links";
import { readOnce } from "./lib/readOnce";
import { retentionSettings } from "./lib/retention/settings";
import { isManager } from "./lib/roles";
import { businessSettingsOf, coverageConfig } from "./lib/settings/business";
import type { QueryCtx } from "./_generated/server";
import { fileUrl } from "./lib/files/intake";

type Ctx = QueryCtx & MemberAccess;
const byMember = (ctx: MemberAccess) => ({ kind: "member" as const, memberId: ctx.member._id });
const DAY = 86_400_000;

/** The company's coverage as it is configured, for the map's layer. Circles are drawn; ZIP lists are listed, never drawn as shapes. */
function coverageLayer(company: Doc<"companies">) {
  const config = coverageConfig(businessSettingsOf(company));
  const method = config.radii.length && config.serviceAreas.length ? "mixed" : config.radii.length ? "radius" : config.serviceAreas.length ? "zip" : "anywhere";
  return {
    method,
    radii: config.radii.map((r) => ({ id: r.id, label: r.label, lat: r.lat, lng: r.lng, miles: r.miles })),
    zips: config.serviceAreas.slice(0, 300),
    zipCount: config.serviceAreas.length,
    excludedCount: config.excludedAreas.length,
    /** What the layer shows and does not, in words, so a circle is never read as a promise it is not. */
    words:
      method === "anywhere"
        ? "No service area is set, so every address counts as covered."
        : method === "zip"
          ? `Covered by a list of ${config.serviceAreas.length} ZIP codes. ZIP boundaries are not drawn; visits outside the list are marked.`
          : method === "radius"
            ? "Circles are straight-line distance from each operating location, not driving distance."
            : `Circles are straight-line distance, not driving distance. ${config.serviceAreas.length} listed ZIP codes are covered too; their boundaries are not drawn.`,
  };
}

/** Permanent crews and their current members, for the Team filter and the Team assignments layer. */
async function teams(ctx: Ctx) {
  const crews = await ctx.db
    .query("crews")
    .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "active"))
    .take(100);
  const out: { id: Id<"crews">; name: string; cleanerIds: Id<"cleaners">[] }[] = [];
  const now = Date.now();
  for (const crew of crews.filter((c) => c.kind === "permanent")) {
    const members = await ctx.db
      .query("crewMemberships")
      .withIndex("by_company_crew", (q) => q.eq("companyId", ctx.companyId).eq("crewId", crew._id))
      .take(50);
    out.push({ id: crew._id, name: crew.name, cleanerIds: members.filter((m) => m.from <= now && (m.to === undefined || m.to > now)).map((m) => m.cleanerId) });
  }
  return out;
}

/**
 * The day (or any range) on Live Jobs. Each visit is the Live Jobs row Dispatch already reads, plus its field
 * facts. The summary's figures overlap on purpose (lib/field/states.ts summarize) and are never added up.
 */
export const day = companyQuery({
  args: { from: v.number(), to: v.number() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const all = await jobsBetween(ctx, args.from, args.to);
    const config = coverageConfig(businessSettingsOf(ctx.company));
    const seesMoney = isManager(ctx.role);
    const once = readOnce(ctx);
    // Side by side: one after another, each visit waits for the last and a busy day takes seconds.
    const visits = await Promise.all(all.map(async (job) => {
      const row = await liveRow(once, job, now);
      const field = await visitFacts(once, { company: ctx.company, job, row, coverage: config, now, seesMoney });
      return { ...row, cancelled: job.status === "cancelled", field };
    }));
    const crews = await teams(ctx);
    const summary: Summary = summarize(visits.map((v) => ({ execution: v.field.dims.execution, openPlaces: v.openPlaces, quality: v.field.dims.quality.state, attention: v.field.attention })));
    const areas = new Map<string, { id: string; label: string; count: number }>();
    for (const visit of visits) {
      const found = areas.get(visit.field.area.id) ?? { ...visit.field.area, count: 0 };
      found.count += 1;
      areas.set(found.id, found);
    }
    return {
      asOf: now,
      timezone: ctx.company.timezone,
      visits,
      summary,
      filters: {
        areas: [...areas.values()].sort((a, b) => a.label.localeCompare(b.label)),
        teams: crews.map((c) => ({ id: c.id, name: c.name, cleanerIds: c.cleanerIds })),
        serviceTypes: [...new Set(visits.map((v) => v.serviceType))].sort(),
      },
      coverage: coverageLayer(ctx.company),
      dispatchPaused: ctx.company.pausedAgents.includes("dispatch"),
      qualityPaused: ctx.company.pausedAgents.includes("quality"),
      truncated: all.length === 200,
      total: all.length === 200 ? await countBetween(ctx, args.from, args.to) : { total: all.length, atLeast: false },
    };
  },
});

/**
 * One visit's drawer: Visit, Progress, Quality and Activity. The way in (access instructions, what the customer
 * sent) and the time records are for Owners and Managers; pay amounts are the Owner's, as everywhere.
 */
export const visit = companyQuery({
  args: { jobId: v.id("jobs"), asOf: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    const now = Date.now();
    const manager = isManager(ctx.role);
    const row = await liveRow(ctx, job, now);
    const field = await visitFacts(ctx, { company: ctx.company, job, row, coverage: coverageConfig(businessSettingsOf(ctx.company)), now, seesMoney: manager });
    const property = await ctx.db.get(job.propertyId);
    const customer = await ctx.db.get(job.customerId);

    const items = await jobChecklist(ctx, job);
    const evidence = await jobEvidence(ctx, job);
    const at = signingTime(args.asOf);
    const names = new Map<string, string>();
    for (const member of row.crew) names.set(member.cleanerId, member.name);
    const photos = [];
    for (const e of evidence) photos.push({ id: e._id, kind: e.kind, url: (await signedPhotoUrl(e._id, at)) ?? (await fileUrl(ctx, e.storageId)), by: names.get(e.cleanerId) ?? "A cleaner", itemId: e.checklistItemId ?? null, areaKey: e.areaKey ?? null, uploadedAt: e.uploadedAt });
    const areas = await jobAreas(ctx, job);
    const ofArea = (key: string, kind: "before" | "after") => evidence.filter((e) => e.kind === kind && e.areaKey === key).length;
    const reports = await ctx.db
      .query("jobReports")
      .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
      .take(100);

    const time = [];
    // Time records' own events (check-in, breaks, corrections) for the drawer's activity, for those who see time.
    const timeSubjects: string[] = [];
    if (manager) {
      const entries = await ctx.db
        .query("timeEntries")
        .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
        .take(200);
      // The visit's own pending corrections, however many wait on other visits.
      const corrections = await ctx.db
        .query("timeCorrections")
        .withIndex("by_company_job_status", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id).eq("status", "pending"))
        .take(200);
      timeSubjects.push(...entries.map((e) => e._id));
      for (const member of row.crew) {
        // Every correction on the visit, decided or not, for the activity.
        const all = await ctx.db
          .query("timeCorrections")
          .withIndex("by_company_assignment", (q) => q.eq("companyId", ctx.companyId).eq("assignmentId", member.assignmentId))
          .take(20);
        timeSubjects.push(...all.map((c) => c._id));
      }
      for (const member of row.crew) {
        const mine = entries.filter((e) => e.assignmentId === member.assignmentId).sort((a, b) => a.startedAt - b.startedAt);
        time.push({
          assignmentId: member.assignmentId,
          name: member.name,
          entries: mine.map((e) => ({ id: e._id, kind: e.kind, startedAt: e.startedAt, endedAt: e.endedAt ?? null, flag: e.flag ?? null, startVia: e.startVia, endVia: e.endVia ?? null, hasStartPosition: e.startPosition !== undefined, hasEndPosition: e.endPosition !== undefined })),
          ...summarizeTime(mine),
          corrections: corrections.filter((c) => c.assignmentId === member.assignmentId).map((c) => ({ id: c._id, kind: c.kind, entryId: c.entryId ?? null, requested: c.requested, reason: c.reason, requestedAt: c.requestedAt })),
        });
      }
    }

    // Quality: the latest review's own words, open requests and cases. Nothing is recomputed here.
    const reviews = await ctx.db
      .query("qualityReviews")
      .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
      .take(20);
    const latest = reviews.sort((a, b) => b.round - a.round || b.createdAt - a.createdAt)[0] ?? null;
    const requests = await ctx.db
      .query("qualityRequests")
      .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
      .take(50);
    const cases = await ctx.db
      .query("qualityCases")
      .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
      .take(20);

    // Activity: the visit's own events and its assignments', newest first, in words from the records.
    const subjects: string[] = [job._id, ...row.crew.map((c) => c.assignmentId), ...row.ended.map((c) => c.assignmentId), ...reviews.map((r) => r._id)].slice(0, 20);
    subjects.push(...timeSubjects.slice(-20));
    const events: Doc<"events">[] = [];
    for (const id of subjects) {
      events.push(
        ...(await ctx.db
          .query("events")
          .withIndex("by_company_subject_at", (q) => q.eq("companyId", ctx.companyId).eq("subjectId", id))
          .order("desc")
          .take(40)),
      );
    }
    events.sort((a, b) => b.at - a.at);
    const activity = await describeEvents(ctx, ctx.company, events.slice(0, 80), now);

    // What is waiting on a person about this visit and its crew: tasks to decide, and texts that wait for approval.
    const about: (Id<"jobs"> | Id<"assignments">)[] = [job._id, ...row.crew.map((c) => c.assignmentId)];
    const waiting: { taskId: Id<"tasks">; title: string; question: string | null; dueAt: number; owner: string }[] = [];
    for (const id of about) {
      const tasks = await ctx.db
        .query("tasks")
        .withIndex("by_company_about", (q) => q.eq("companyId", ctx.companyId).eq("about.id", id))
        .order("desc")
        .take(30);
      for (const task of tasks) if (task.status === "needs_decision" && (task.agent === "dispatch" || task.handoffTo === "customer_care")) waiting.push({ taskId: task._id, title: task.title, question: task.openQuestion ?? null, dueAt: task.dueAt, owner: task.handoffTo ?? task.agent });
    }
    const review = new Map<string, { approvalId: Id<"approvals">; words: string; decideBy: number }>();
    for (const member of row.crew) {
      const assignment = (await ctx.db.get(member.assignmentId))!;
      for (const prompt of Object.values(assignment.prompts ?? {})) {
        const approval = prompt?.approvalId ? await ctx.db.get(prompt.approvalId) : null;
        if (approval?.status === "pending") review.set(member.assignmentId, { approvalId: approval._id, words: approval.summary, decideBy: approval.decideBy });
      }
    }
    // Whether Dispatch's next text about this visit can go, said beside each step it is planning.
    const reminders = await authorityFor(ctx, ctx.companyId, SEND_REMINDER);
    const hold = reminders.kind === "paused" ? "Dispatch is paused, so nothing goes until it's resumed." : reminders.kind !== "level" || reminders.level === "off" ? "Dispatch isn't allowed to text cleaners about their visits, so this doesn't go." : reminders.level === "propose" ? "It waits for your approval first." : null;
    const said = await saidAbout(ctx, job, customer, ctx.role === "owner");
    const notices = await visitNotices(ctx, ctx.company, job, customer, row.crew.map((c) => ({ assignmentId: c.assignmentId, name: c.name })), said, now);

    return {
      asOf: now,
      row: { ...row, field },
      visit: {
        customer: customer?.name ?? null,
        address: property ? { ...property.address, label: property.label ?? null } : null,
        mapSource: field.point?.source ?? null,
        instructions: manager ? (job.instructions ?? null) : null,
        accessInstructions: manager ? (property?.accessInstructions ?? null) : null,
        customerAccess: manager && job.customerAccess ? { text: job.customerAccess.text, at: job.customerAccess.at } : null,
        parking: property?.parking ?? null,
        /** The extras booked for this visit and how often it comes round, by name. Never a price. */
        extras: await bookedExtras(ctx, job),
        repeats: await visitRepeats(ctx, job),
      },
      progress: {
        checklist: items.map((i) => ({ id: i._id, section: i.section ?? null, areaKey: i.areaKey ?? null, label: i.label, state: i.state, skipReason: i.skipReason ?? null, requiresPhoto: i.requiresPhoto, by: i.byCleanerId ? (names.get(i.byCleanerId) ?? "A cleaner") : null, at: i.at ?? null })),
        checklistVersion: job.checklistTemplate ? { templateId: job.checklistTemplate.templateId, version: job.checklistTemplate.version } : null,
        /** The office changed this visit's checklist after it was issued, so it is no longer the saved version. */
        customized: job.checklistCustomized ? { at: job.checklistCustomized.at, by: (await ctx.db.get(job.checklistCustomized.by))?.name ?? null } : null,
        /** The clock the visit runs on, as the crew's own page says its times. */
        timezone: (await atSiteClock(ctx, ctx.company, job)).timezone,
        /** Areas with a rule of their own. An unconfirmed one stays visible here however the crew submitted. */
        areas: areas.map((area) => ({ key: area.key, name: area.name, photos: area.photos, confirm: area.confirm, before: ofArea(area.key, "before"), after: ofArea(area.key, "after"), missing: area.confirm && area.outcome && area.outcome.status !== "complete" ? null : missingPair(ofArea(area.key, "before"), ofArea(area.key, "after")), outcome: area.outcome ? { status: area.outcome.status, note: area.outcome.note ?? null, by: names.get(area.outcome.byCleanerId) ?? "A cleaner", at: area.outcome.at } : null })),
        photos,
        reports: reports.map((r) => {
          const owner = (r.owner ?? (r.category ? ISSUE_RULES[r.category].owner : undefined)) as IssueOwner | undefined;
          return { id: r._id, kind: r.kind, category: r.category ?? null, label: r.category ? ISSUE_RULES[r.category].label : r.kind === "addon_request" ? "Asked to add to the scope" : r.kind === "incomplete" ? "Left incomplete" : "Unexpected condition", text: r.text, urgency: r.urgency ?? null, canContinue: r.canContinue ?? null, owner: owner ? OWNER_WORDS[owner] : null, status: r.status, statusWords: responseWords(r.status, owner), by: names.get(r.cleanerId) ?? "A cleaner", taskId: r.taskId ?? null, afterSubmission: r.afterSubmission ?? false, at: r.createdAt, decisionNote: r.decisionNote ?? null };
        }),
        time: manager ? time : null,
      },
      quality: {
        state: field.dims.quality,
        review: latest ? { id: latest._id, round: latest.round, status: latest.status, summary: latest.summary, checked: latest.checked, found: latest.found, next: latest.next, recommendation: latest.recommendation ?? null, completeness: latest.completeness, standardAsOf: latest.standard.asOf, requirements: latest.standard.requirements.length, decided: latest.decision ? { outcome: latest.decision.outcome, at: latest.decision.at } : null, reopened: latest.reopened ? { at: latest.reopened.at, reason: latest.reopened.reason } : null, updatedAt: latest.updatedAt } : null,
        requests: requests.map((r) => ({ id: r._id, purpose: r.purpose, status: r.status, recipient: r.recipient.kind, dueAt: r.dueAt })),
        // A serious case is restricted: its title is the Owner's to read.
        cases: manager ? cases.map((c) => ({ id: c._id, title: c.serious && ctx.role !== "owner" ? "A restricted concern" : c.title, stage: c.stage, serious: c.serious !== undefined })) : [],
        paused: ctx.company.pausedAgents.includes("quality"),
      },
      activity,
      /** What each cleaner and, apart from them, the customer were sent about this visit. */
      said,
      /** What the client and crew are owed about it, who has it, and what became of each. */
      notices,
      waiting: waiting.sort((a, b) => a.dueAt - b.dueAt),
      review: [...review].map(([assignmentId, entry]) => ({ assignmentId: assignmentId as Id<"assignments">, ...entry })),
      hold,
    };
  },
});

/** "Locate": look these properties up now rather than waiting for the background sweep. */
export const locate = managerMutation({
  fullPlan: true,
  args: { propertyIds: v.array(v.id("properties")) },
  handler: async (ctx, args) => {
    const ids: Id<"properties">[] = [];
    for (const id of args.propertyIds.slice(0, 25)) {
      const property = await ctx.db.get(id);
      if (!property || property.companyId !== ctx.companyId) continue;
      // A person asking skips the wait after a miss, but never looks up an incomplete address.
      if (!needsLookup({ ...property, geoMiss: undefined }, Date.now())) continue;
      ids.push(id);
    }
    if (ids.length) await ctx.scheduler.runAfter(0, internal.fieldGeo.locate, { propertyIds: ids });
    const queued = ids.length;
    return { queued };
  },
});

/**
 * Asks Quality to review the submission again after a failed run. Keyed to the minute, so a double click
 * queues one run. A blocked review (Quality paused, the plan) is not retried here: it waits on the Owner,
 * and "Review now" lets a person review it meanwhile.
 */
export const retryReview = managerMutation({
  fullPlan: true,
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    if (job.completionReportedAt === undefined && job.status !== "completed") throw userError("The crew has not submitted this visit, so there is nothing to review yet.");
    const round = (job.completionReturns ?? 0) + 1;
    const minute = Math.floor(Date.now() / 60_000);
    const { created } = await enqueueQualityRun(ctx, { companyId: ctx.companyId, kind: "completion_submitted", key: `retry:${job._id}:${round}:${minute}`, jobId: job._id });
    if (created) await recordEvent(ctx, { companyId: ctx.companyId, type: "quality_review.retry_requested", actor: byMember(ctx), subject: { table: "jobs", id: job._id }, data: { round } });
    return { queued: created };
  },
});

/**
 * The customer's link for one visit: arrival window, status, how to prepare, a way to send access details,
 * a reschedule request, and feedback. Issued and shown to the person; nothing is sent from here.
 *
 * Its days (the company's link days, at least 3) count from the visit's scheduled end, so a link shared weeks
 * ahead still works on the day and for feedback afterwards. Never sooner than counting them from today.
 */
export const shareVisitLink = managerMutation({
  fullPlan: true,
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    if (job.status === "cancelled") throw userError("This visit was cancelled.");
    const days = Math.max(retentionSettings(ctx.company).linkDays, 3);
    const issued = await issueCareLink(ctx, { companyId: ctx.companyId, purpose: "visit", customerId: job.customerId, propertyId: job.propertyId, jobId: job._id, days, actor: byMember(ctx) });
    // From the visit's scheduled end (every visit has one); never from before its start.
    const fromVisit = Math.max(job.startsAt, job.endsAt) + days * DAY;
    if (fromVisit > issued.expiresAt) await ctx.db.patch(issued._id, { expiresAt: fromVisit });
    const link = { ...issued, expiresAt: Math.max(issued.expiresAt, fromVisit) };
    const url = await careLinkUrl(link);
    if (!url) {
      await revokeCareLink(ctx, link, "Links are not set up.", byMember(ctx));
      throw userError("Customer links are not set up on this deployment yet.");
    }
    return { url, expiresAt: link.expiresAt, linkId: link._id };
  },
});

/** The field settings: safety guidance for cleaners, customer prep, and the check-out grace period. */
export const settings = companyQuery({
  args: {},
  handler: async (ctx) => {
    const s = ctx.company.fieldOps ?? {};
    return { safetyPhone: s.safetyPhone ?? null, emergencyGuidance: s.emergencyGuidance ?? null, customerPrep: s.customerPrep ?? null, checkoutGraceHours: s.checkoutGraceHours ?? 2, defaultEmergency: DEFAULT_EMERGENCY };
  },
});

export const saveSettings = ownerMutation({
  fullPlan: true,
  args: { settings: fieldSettingsValidator },
  handler: async (ctx, args) => {
    const clean = (value: string | undefined, max: number) => value?.trim().slice(0, max) || undefined;
    const hours = args.settings.checkoutGraceHours;
    if (hours !== undefined && (!Number.isFinite(hours) || hours < 0.5 || hours > 24)) throw userError("The check-out grace period is between half an hour and 24 hours.");
    const phone = clean(args.settings.safetyPhone, 40);
    if (phone && phone.replace(/\D/g, "").length < 7) throw userError("Enter a phone number cleaners can call.");
    await ctx.db.patch(ctx.companyId, { fieldOps: { safetyPhone: phone, emergencyGuidance: clean(args.settings.emergencyGuidance, 1000), customerPrep: clean(args.settings.customerPrep, 1000), checkoutGraceHours: hours } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "settings.field_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: {} });
    return null;
  },
});
