/**
 * My Work: a cleaner signed in, working on their own assignments in one company (docs/field/00-architecture.md).
 *
 * Every function here goes through `cleanerQuery` / `cleanerMutation` (lib/builders.ts): the sign-in must hold a
 * live binding to a cleaner in the named company, and every record reached must be that cleaner's own. A binding
 * is not a membership. It carries no role, and nothing here returns another cleaner's pay or time, a customer's
 * contact details, or anything from the office's screens.
 *
 * What a visit shows and does is the same code the task link uses (lib/field/visit.ts), so a check made for one
 * is made for the other.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { AREA_OUTCOMES } from "./lib/checklist/areas";
import { shiftWords } from "./lib/commercial/facilities";
import { cleanerMutation, cleanerQuery, signedInMutation, signedInQuery, type CleanerAccess } from "./lib/builders";
import { answerOffer } from "./lib/dispatch/assignmentState";
import { requiredCrew } from "./lib/dispatch/crew";
import { cannotAttend, checkIn, confirmAttendance, etaWords, recordDeparture, reportDelay, submitCompletion } from "./lib/dispatch/live";
import { money } from "./lib/dispatch/pay";
import { areaWords, roleWords } from "./lib/dispatch/sms";
import { whenWords } from "./lib/dispatch/workflow";
import { notFound, userError } from "./lib/errors";
import { recordEvent, type Actor } from "./lib/events";
import { accountsFor, connectAccount } from "./lib/field/accounts";
import { ISSUE_CATEGORIES, ISSUE_URGENCIES } from "./lib/field/schema";
import { assignmentEntries, summarize } from "./lib/field/time";
import {
  attachPhoto,
  backOnSite,
  confirmArea,
  firstName,
  photoUploadUrl,
  removePhoto,
  reportIssue,
  setChecklistItem,
  visitBreak,
  visitCheckOut,
  visitDetail,
  visitRecords,
  visitState,
  visitTimeCorrection,
  type VisitCaller,
} from "./lib/field/visit";
import { suggestInstruction } from "./lib/knowledge/improve";
import { recordVisitGuidance, visitGuidance } from "./lib/knowledge/use";
import { allow } from "./lib/rateLimit";
import { placeLines } from "./lib/properties/requirements";
import { literals } from "./lib/statuses";
import { addLocalDays, startOfLocalDay } from "./lib/time";
import { cleanerStatement } from "./lib/finance/statement";
import { requireMobileApp } from "./lib/mobile/switch";
import { journeyOf } from "./lib/cleaners/guided";
import { JOURNEY_WORDS, STEP_STATE_WORDS } from "./lib/cleaners/steps";

const DAY = 24 * 60 * 60 * 1000;
const ALL_PHOTO_KINDS = ["before", "after", "item", "issue"] as const;
const photoKind = v.union(v.literal("before"), v.literal("after"), v.literal("item"), v.literal("issue"));
const checklistState = v.union(v.literal("pending"), v.literal("done"), v.literal("skipped"));
const positionArgs = { lat: v.optional(v.number()), lng: v.optional(v.number()), accuracyM: v.optional(v.number()) };

const actorOf = (ctx: CleanerAccess): Actor => ({ kind: "cleaner_account", cleanerId: ctx.cleaner._id, accountId: ctx.account._id });

/** The caller for one of the signed-in cleaner's own assignments. Anyone else's is "Not found." */
async function mine(ctx: QueryCtx & CleanerAccess, assignmentId: Id<"assignments">): Promise<VisitCaller & { records: Awaited<ReturnType<typeof visitRecords>> }> {
  const records = await visitRecords(ctx, { companyId: ctx.companyId, assignmentId, cleanerId: ctx.cleaner._id });
  return { company: ctx.company, companyId: ctx.companyId, assignmentId, cleanerId: ctx.cleaner._id, actor: actorOf(ctx), records };
}

// ── Signing in ────────────────────────────────────────────────────────────────────────────────────

/** The companies this sign-in can open My Work in. Empty until the cleaner connects from their portal link. */
export const companies = signedInQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await accountsFor(ctx, ctx);
    return rows.map((row) => ({ companyId: row.company._id, company: row.company.name, cleanerFirstName: firstName(row.cleaner.name), ended: row.cleaner.status === "ended" }));
  },
});

/** Connects this sign-in to the cleaner whose portal link it is, once they have proved it is them. */
export const connect = signedInMutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const result = await connectAccount(ctx, ctx, args.token);
    return { companyId: result.companyId, already: result.already };
  },
});

// ── Home ──────────────────────────────────────────────────────────────────────────────────────────

type Row = { assignment: Doc<"assignments">; job: Doc<"jobs"> };

async function ownRows(ctx: QueryCtx & CleanerAccess, status: "offered" | "accepted", from: number, to: number): Promise<Row[]> {
  const rows = await ctx.db
    .query("assignments")
    .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", ctx.cleaner._id).eq("status", status).gte("jobStartsAt", from - DAY).lt("jobStartsAt", to + DAY))
    .take(300);
  const unknown = await ctx.db
    .query("assignments")
    .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", ctx.cleaner._id).eq("status", status).eq("jobStartsAt", undefined))
    .take(100);
  const out: Row[] = [];
  for (const assignment of [...rows, ...unknown]) {
    const job = await ctx.db.get(assignment.jobId);
    if (!job || job.companyId !== ctx.companyId || job.startsAt < from || job.startsAt >= to) continue;
    out.push({ assignment, job });
  }
  return out.sort((a, b) => a.job.startsAt - b.job.startsAt);
}

/**
 * Everything on the cleaner's plate: offers to answer, today's visits, what is still unfinished, evidence the
 * office or Quality asked for, upcoming and recent work, and their own time with any corrections.
 */
export const home = cleanerQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    const tz = ctx.company.timezone;
    const now = Date.now();
    const today = startOfLocalDay(args.asOf, tz);
    const tomorrow = addLocalDays(today, 1, tz);
    const base = { company: ctx.company.name, cleanerFirstName: firstName(ctx.cleaner.name), ended: ctx.cleaner.status === "ended", asOf: now, timezone: tz };

    const offered = (await ownRows(ctx, "offered", today - DAY, addLocalDays(today, 30, tz))).filter((row) => row.job.status !== "cancelled" && row.assignment.respondBy > now);
    const offers = [];
    for (const { assignment, job } of offered.slice(0, 20)) {
      const crew = requiredCrew(job);
      offers.push({
        assignmentId: assignment._id,
        backup: assignment.offerKind === "backup",
        serviceType: job.serviceType,
        ...(await shiftWords(ctx, ctx.company, job)),
        place: placeLines(job.placeDetails),
        // The area only. The street and the way in come after acceptance, as on an offer link.
        area: areaWords(await ctx.db.get(job.propertyId)),
        role: roleWords(assignment.role, crew),
        estimatedPay: money(assignment.payCents),
        respondBy: assignment.respondBy,
        respondByWords: whenWords(assignment.respondBy, tz),
      });
    }

    const accepted = await ownRows(ctx, "accepted", today - 30 * DAY, addLocalDays(today, 21, tz));
    const card = async ({ assignment, job }: Row) => {
      const property = await ctx.db.get(job.propertyId);
      const customer = await ctx.db.get(job.customerId);
      return {
        assignmentId: assignment._id,
        serviceType: job.serviceType,
        startsAt: job.startsAt,
        when: (await shiftWords(ctx, ctx.company, job)).when,
        customerFirstName: customer ? firstName(customer.name) : null,
        street: property ? property.address.line1 : null,
        city: property ? property.address.city : null,
        state: visitState(assignment, job),
        checkedIn: assignment.checkIn !== undefined,
        submitted: assignment.completion !== undefined,
        incomplete: assignment.completion?.incomplete ?? false,
        returned: !assignment.completion && job.completionReturn ? job.completionReturn.note : null,
      };
    };
    const live = accepted.filter((row) => row.job.status !== "cancelled");
    const todayRows = live.filter((row) => row.job.startsAt >= today && row.job.startsAt < tomorrow);
    const upcomingRows = live.filter((row) => row.job.startsAt >= tomorrow);
    // Started and not submitted, or sent back for correction, from any day.
    const unfinishedRows = live.filter((row) => row.job.startsAt < today && row.job.status !== "completed" && (!row.assignment.completion || row.job.completionReturn));
    const pastRows = live.filter((row) => row.job.startsAt < today && !unfinishedRows.includes(row)).reverse();

    // Requests for evidence or a statement addressed to this cleaner, still open.
    const requests = [];
    const sent = await ctx.db
      .query("qualityRequests")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "sent"))
      .take(200);
    for (const row of sent) {
      if (row.recipient.kind !== "cleaner" || row.recipient.cleanerId !== ctx.cleaner._id) continue;
      const assignment = accepted.find((item) => item.job._id === row.jobId)?.assignment ?? null;
      const job = await ctx.db.get(row.jobId);
      requests.push({
        id: row._id,
        purpose: row.purpose,
        assignmentId: assignment?._id ?? null,
        when: job ? (await shiftWords(ctx, ctx.company, job)).when : null,
        asks: [...row.evidence.map((item) => item.label), ...row.questions.map((item) => item.text)].slice(0, 6),
        dueAt: row.dueAt,
        dueWords: whenWords(row.dueAt, tz),
      });
    }

    // Their own time on recent visits, with any corrections and how they were decided.
    const entries = await ctx.db
      .query("timeEntries")
      .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", ctx.cleaner._id).gte("startedAt", today - 14 * DAY))
      .take(300);
    const byAssignment = new Map<string, typeof entries>();
    for (const row of entries) byAssignment.set(row.assignmentId, [...(byAssignment.get(row.assignmentId) ?? []), row]);
    const corrections = await ctx.db
      .query("timeCorrections")
      .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", ctx.cleaner._id).gte("requestedAt", today - 30 * DAY))
      .take(100);
    const time = [];
    for (const [assignmentId, rows] of byAssignment) {
      const job = await ctx.db.get(rows[0].jobId);
      const total = summarize(rows);
      time.push({
        assignmentId: assignmentId as Id<"assignments">,
        when: job ? (await shiftWords(ctx, ctx.company, job)).when : null,
        startsAt: job?.startsAt ?? rows[0].startedAt,
        netMinutes: total.netMinutes,
        breakMinutes: total.breakMinutes,
        open: total.openWork,
        flagged: rows.some((row) => row.flag === "checkout_missing"),
        corrections: corrections.filter((row) => row.assignmentId === assignmentId).map((row) => ({ id: row._id, status: row.status, reason: row.reason, note: row.decision?.note ?? null, at: row.requestedAt })),
      });
    }
    time.sort((a, b) => b.startsAt - a.startsAt);

    return {
      ...base,
      offers,
      today: await Promise.all(todayRows.map(card)),
      unfinished: await Promise.all(unfinishedRows.slice(0, 20).map(card)),
      requests,
      upcoming: await Promise.all(upcomingRows.slice(0, 30).map(card)),
      past: await Promise.all(pastRows.slice(0, 20).map(card)),
      time: time.slice(0, 20),
    };
  },
});

/** One visit, as the cleaner's task link shows it. Only while they are the accepted cleaner on it. */
export const visit = cleanerQuery({
  args: { assignmentId: v.id("assignments"), asOf: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { records } = await mine(ctx, args.assignmentId);
    const { assignment, job, cleaner } = records;
    const state = visitState(assignment, job);
    const base = { company: ctx.company.name, cleanerFirstName: firstName(cleaner.name), state, asOf: Date.now() };
    if (state !== "active" && state !== "submitted") {
      // Past work: when it was and their own time, nothing about the place or the way in.
      const entries = await assignmentEntries(ctx, assignment);
      return { ...base, detail: null, past: { serviceType: job.serviceType, when: (await shiftWords(ctx, ctx.company, job)).when, time: summarize(entries) } };
    }
    const detail = await visitDetail(ctx, { company: ctx.company, assignment, job, cleaner, focused: false, asOf: args.asOf });
    return { ...base, detail: { ...detail, guidance: await visitGuidance(ctx, job) }, past: null };
  },
});

// ── Offers ────────────────────────────────────────────────────────────────────────────────────────

/** Accepting or declining an offer from My Work. Everything is checked again now, as for a link or a text. */
export const answer = cleanerMutation({
  args: { assignmentId: v.id("assignments"), accept: v.boolean() },
  handler: async (ctx, args) => {
    const assignment = await ctx.db.get(args.assignmentId);
    if (!assignment || assignment.companyId !== ctx.companyId || assignment.cleanerId !== ctx.cleaner._id) notFound();
    const result = await answerOffer(ctx, assignment, args.accept ? "accepted" : "declined", actorOf(ctx), { via: "my_work" });
    if (result.status === "refused") return { status: "refused" as const, message: result.message };
    if (result.status === "accepted") {
      const accepted = await ctx.db.get(assignment.jobId);
      if (accepted) await recordVisitGuidance(ctx, accepted);
    }
    return { status: result.status, message: null };
  },
});

// ── The visit ─────────────────────────────────────────────────────────────────────────────────────

export const checkInVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), ...positionArgs },
  handler: async (ctx, { assignmentId, ...position }) => {
    const me = await mine(ctx, assignmentId);
    return checkIn(ctx, me.assignmentId, position, me.actor);
  },
});

export const checkOutVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), ...positionArgs },
  handler: async (ctx, { assignmentId, ...position }) => visitCheckOut(ctx, await mine(ctx, assignmentId), position),
});

export const backOnSiteVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), ...positionArgs },
  handler: async (ctx, { assignmentId, ...position }) => backOnSite(ctx, await mine(ctx, assignmentId), position),
});

export const setBreak = cleanerMutation({
  args: { assignmentId: v.id("assignments"), on: v.boolean() },
  handler: async (ctx, args) => visitBreak(ctx, await mine(ctx, args.assignmentId), args.on),
});

export const confirmAttendanceVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments") },
  handler: async (ctx, args) => {
    const me = await mine(ctx, args.assignmentId);
    return confirmAttendance(ctx, me.assignmentId, me.actor, "my_work");
  },
});

export const onMyWayVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), etaMinutes: v.optional(v.number()) },
  handler: async (ctx, { assignmentId, ...rest }) => {
    const me = await mine(ctx, assignmentId);
    const result = await recordDeparture(ctx, me.assignmentId, rest, me.actor, "my_work");
    return { status: result.status, etaWords: result.etaAt === null ? null : await etaWords(ctx, ctx.company, me.assignmentId, result.etaAt), pastWindow: result.pastWindow };
  },
});

export const reportDelayVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), etaMinutes: v.number(), reason: v.optional(v.string()) },
  handler: async (ctx, { assignmentId, ...rest }) => {
    const me = await mine(ctx, assignmentId);
    const result = await reportDelay(ctx, me.assignmentId, rest, me.actor);
    return { etaAt: result.etaAt, etaWords: await etaWords(ctx, ctx.company, me.assignmentId, result.etaAt) };
  },
});

export const cannotAttendVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), reason: v.string() },
  handler: async (ctx, args) => {
    const me = await mine(ctx, args.assignmentId);
    return cannotAttend(ctx, me.assignmentId, args.reason, me.actor);
  },
});

export const setChecklistItemVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), itemId: v.id("checklistItems"), state: checklistState, skipReason: v.optional(v.string()), expected: v.optional(checklistState), revision: v.optional(v.number()) },
  handler: async (ctx, { assignmentId, ...rest }) => setChecklistItem(ctx, await mine(ctx, assignmentId), rest),
});

export const confirmAreaVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), areaKey: v.string(), status: literals(AREA_OUTCOMES), note: v.optional(v.string()), revision: v.optional(v.number()) },
  handler: async (ctx, { assignmentId, ...rest }) => confirmArea(ctx, await mine(ctx, assignmentId), rest),
});

export const photoUploadUrlVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), kind: v.optional(photoKind) },
  handler: async (ctx, args) => photoUploadUrl(ctx, await mine(ctx, args.assignmentId), args.kind),
});

export const attachPhotoVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), storageId: v.id("_storage"), kind: photoKind, clientKey: v.string(), itemId: v.optional(v.id("checklistItems")), areaKey: v.optional(v.string()) },
  handler: async (ctx, { assignmentId, ...rest }) => attachPhoto(ctx, await mine(ctx, assignmentId), rest),
});

export const removePhotoVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), evidenceId: v.id("evidence") },
  handler: async (ctx, args) => removePhoto(ctx, await mine(ctx, args.assignmentId), { evidenceId: args.evidenceId }, [...ALL_PHOTO_KINDS]),
});

export const reportIssueVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), category: literals(ISSUE_CATEGORIES), text: v.string(), urgency: v.optional(literals(ISSUE_URGENCIES)), canContinue: v.optional(v.boolean()) },
  handler: async (ctx, { assignmentId, ...rest }) => reportIssue(ctx, await mine(ctx, assignmentId), rest),
});

/** "Suggest an instruction" from My Work: the same suggestion as from a job link, waiting for an Owner or Manager. */
export const suggestInstructionVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), text: v.string() },
  handler: async (ctx, args) => {
    const me = await mine(ctx, args.assignmentId);
    if (!(await allow(ctx, `knowledge.suggest:${me.cleanerId}`, 10, 24 * 60 * 60 * 1000))) throw userError("You've sent a lot of suggestions today. Try again tomorrow.");
    return suggestInstruction(ctx, { job: me.records.job, cleaner: me.records.cleaner, text: args.text, actor: me.actor });
  },
});

export const submitVisit = cleanerMutation({
  args: { assignmentId: v.id("assignments"), incomplete: v.boolean(), note: v.optional(v.string()) },
  handler: async (ctx, { assignmentId, ...rest }) => {
    const me = await mine(ctx, assignmentId);
    return submitCompletion(ctx, me.assignmentId, rest, me.actor);
  },
});

export const requestTimeCorrection = cleanerMutation({
  args: { assignmentId: v.id("assignments"), entryId: v.optional(v.id("timeEntries")), kind: v.union(v.literal("work"), v.literal("break")), startedAt: v.optional(v.number()), endedAt: v.optional(v.number()), reason: v.string() },
  handler: async (ctx, { assignmentId, ...rest }) => visitTimeCorrection(ctx, await mine(ctx, assignmentId), rest),
});

/** A cleaner takes back a correction the office has not decided yet. */
export const withdrawTimeCorrection = cleanerMutation({
  args: { correctionId: v.id("timeCorrections") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.correctionId);
    if (!row || row.companyId !== ctx.companyId || row.cleanerId !== ctx.cleaner._id) notFound();
    if (row.status !== "pending") throw userError("The office already answered this correction.");
    await ctx.db.patch(row._id, { status: "withdrawn" });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "time.correction_withdrawn", actor: actorOf(ctx), subject: { table: "timeCorrections", id: row._id }, data: { jobId: row.jobId, assignmentId: row.assignmentId } });
    return null;
  },
});

// ── Earnings and profile (the mobile app's Earnings and Profile tabs; closed unless MOBILE_APP=on) ─

const STATEMENT_WINDOW_DAYS = 90;

/**
 * The signed-in cleaner's own earnings: the same statement their private statement link shows (one calculation,
 * lib/finance/statement.ts), plus estimates the office stated on their own upcoming accepted visits. An estimate is
 * not earned and completing a visit is not being paid: "paid" comes only from Team Pay's payment records. Nothing
 * here is another cleaner's, and the binding gives no office permission.
 *
 * What was approved and paid is for contractors, as on their portal (convex/portal.ts earnings): an employee's pay goes
 * through payroll and a subcontractor's cleaner is paid by that company, so what is recorded here isn't what reaches them.
 */
export const earnings = cleanerQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    requireMobileApp();
    const now = Date.now();
    const sub = ctx.cleaner.subcontractorId ? await ctx.db.get(ctx.cleaner.subcontractorId) : null;
    const paidThrough = ctx.cleaner.subcontractorId ? (sub?.name ?? "your company") : ctx.cleaner.engagement !== "contractor" ? "payroll" : null;
    const statement = paidThrough ? null : await cleanerStatement(ctx, ctx.company, ctx.cleaner, now - STATEMENT_WINDOW_DAYS * DAY, now);
    const upcoming = await ownRows(ctx, "accepted", startOfLocalDay(args.asOf, ctx.company.timezone), addLocalDays(startOfLocalDay(args.asOf, ctx.company.timezone), 21, ctx.company.timezone));
    const estimates = await Promise.all(
      upcoming
        .filter((row) => row.job.status === "scheduled" && !row.assignment.completion)
        .slice(0, 30)
        .map(async ({ assignment, job }) => ({ assignmentId: assignment._id, when: (await shiftWords(ctx, ctx.company, job)).when, serviceType: job.serviceType, estimatedCents: assignment.payCents ?? null, estimatedPay: money(assignment.payCents) })),
    );
    return {
      statement,
      /** Who pays them, when it isn't this company through Team Pay: payroll, or their own company by name. */
      paidThrough,
      currency: "USD" as const,
      timezone: ctx.company.timezone,
      windowDays: STATEMENT_WINDOW_DAYS,
      estimates,
      estimatedCents: estimates.reduce((sum, row) => sum + (row.estimatedCents ?? 0), 0),
      ended: ctx.cleaner.status === "ended",
    };
  },
});

/**
 * The signed-in cleaner's own profile: contact details on file, their onboarding journey as the portal shows it
 * (steps, what is waiting on whom, what the office asked to change), and where each step is finished. Steps with
 * signatures, tax or pay details are finished on the web, signed in, never inside the app (the app opens My Work in
 * the browser). Opening a step completes nothing.
 */
export const profile = cleanerQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    requireMobileApp();
    const cleaner = ctx.cleaner;
    const base = {
      company: ctx.company.name,
      timezone: ctx.company.timezone,
      name: cleaner.name,
      email: cleaner.email ?? null,
      phone: cleaner.phone ?? null,
      engagement: cleaner.engagement,
      status: cleaner.status,
      ended: cleaner.status === "ended",
      connectedAt: ctx.account.linkedAt,
      safetyPhone: ctx.company.fieldOps?.safetyPhone ?? null,
    };
    if (cleaner.status === "ended") return { ...base, journey: null };
    const { journey } = await journeyOf(ctx, ctx.company, cleaner, args.asOf);
    return {
      ...base,
      journey: {
        state: journey.state,
        title: JOURNEY_WORDS[journey.state].title,
        body: JOURNEY_WORDS[journey.state].body,
        finished: journey.finished,
        total: journey.total,
        next: journey.next,
        steps: journey.steps.map((step) => ({ id: step.id, type: step.type, number: step.number, title: step.title, state: step.state, stateWords: STEP_STATE_WORDS[step.state], blocksWork: step.blocksWork, locked: step.locked, changes: step.changes, open: step.open })),
      },
    };
  },
});
