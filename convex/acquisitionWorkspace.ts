/**
 * Staff › Acquisition: Selestial's own pipeline (docs/sales/acquisition.md, "Workspace"). Selestial staff only; never
 * in a tenant's navigation. Reads show what the records hold and nothing invented: no activity is fabricated, a score
 * is shown only when complete, and the performance view says when a number can't be measured.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { touchLabel } from "./lib/attribution/model";
import { staffMutation, staffQuery } from "./lib/builders";
import { notAllowed, userError } from "./lib/errors";
import { canEnable, messagesLive, SENDER_WORDS, SENDERS, WORKFLOW_DEFAULTS, WORKFLOW_KEYS, type WorkflowKey } from "./lib/prospects/followUp";
import { ghlConfig } from "./lib/prospects/ghl";
import { iclosedConfig } from "./lib/prospects/iclosed";
import { LOST_REASON_WORDS, LOST_REASONS, STAGE_KEYS, STAGES, stageOf } from "./lib/prospects/pipeline";
import { bookingHeard, recordHostOutcome } from "./lib/prospects/cal";
import { activity, cancelMessages, currentAppointment, ensureSettings, markPaid, queueSync, settingsOf, transition } from "./lib/prospects/records";
import { answerLabel, CATEGORY_WORDS, QUESTION_IDS, QUESTIONS } from "./lib/prospects/scoring";
import { literals } from "./lib/statuses";
import { growthSettings, setConsent } from "./lib/growth/records";
import { capabilitiesOf } from "./lib/support/catalog";

const DAY = 86_400_000;

function card(p: Doc<"prospects">, appointment: Doc<"prospectAppointments"> | null) {
  return {
    id: p._id,
    name: p.name ?? null,
    email: p.email ?? null,
    company: p.company ?? null,
    stage: p.stage,
    status: p.opportunityStatus,
    scheduling: p.schedulingStatus,
    qualification: p.qualification ? { status: p.qualification.status, score: p.qualification.score, category: p.qualification.category ? CATEGORY_WORDS[p.qualification.category] : null, hiring: p.qualification.flags.hiringFocused, largeTeam: p.qualification.flags.largeTeam } : null,
    appointmentAt: appointment?.startAt ?? null,
    appointmentZone: appointment?.timeZone ?? p.timeZone ?? null,
    provider: appointment?.provider ?? p.schedulingProvider ?? null,
    syncState: p.syncState ?? null,
    nextActionDueAt: p.nextActionDueAt ?? null,
    source: touchLabel(p.first),
    updatedAt: p.updatedAt,
  };
}

export const overview = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const board = [];
    for (const stage of STAGES) {
      const rows = await ctx.db
        .query("prospects")
        .withIndex("by_stage", (q) => q.eq("stage", stage.key))
        .order("desc")
        .take(51);
      const cards = [];
      for (const row of rows.slice(0, 50)) cards.push(card(row, row.currentAppointmentId ? await ctx.db.get(row.currentAppointmentId) : null));
      board.push({ key: stage.key, name: stage.name, nextAction: stage.nextAction, cards, more: rows.length > 50 });
    }
    const upcomingRows = await ctx.db
      .query("prospectAppointments")
      .withIndex("by_start", (q) => q.gte("startAt", now - 60 * 60_000).lte("startAt", now + 14 * DAY))
      .take(100);
    const upcoming = [];
    for (const appt of upcomingRows.filter((row) => row.status === "scheduled")) {
      const p = await ctx.db.get(appt.prospectId);
      if (p && p.currentAppointmentId === appt._id) upcoming.push({ ...card(p, appt), appointmentId: appt._id, host: appt.hostName ?? null });
    }
    const tasks = await ctx.db
      .query("prospectTasks")
      .withIndex("by_status_due", (q) => q.eq("status", "open").lte("dueAt", now + DAY))
      .take(100);
    const followUps = [];
    for (const task of tasks) {
      const p = await ctx.db.get(task.prospectId);
      const assignee = task.assigneeStaffId ? await ctx.db.get(task.assigneeStaffId) : null;
      if (p) followUps.push({ taskId: task._id, title: task.title, dueAt: task.dueAt, overdue: task.dueAt < now, assignee: assignee?.name ?? null, prospect: card(p, null) });
    }
    const dropOffs = [];
    for (const stage of ["booking_incomplete", "call_cancelled", "no_show_rebook"] as const) {
      const rows = await ctx.db
        .query("prospects")
        .withIndex("by_stage", (q) => q.eq("stage", stage))
        .order("desc")
        .take(30);
      for (const row of rows) dropOffs.push(card(row, null));
    }
    return { board, upcoming, followUps, dropOffs, now };
  },
});

export const issues = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const settings = await settingsOf(ctx);
    // A sync parked before GoHighLevel was retired needs nobody: it will never be sent.
    const highLevel = (await growthSettings(ctx)).ghl !== "retired";
    const jobs = [];
    for (const state of highLevel ? (["needs_attention", "failed"] as const) : []) {
      const rows = await ctx.db
        .query("acquisitionSyncJobs")
        .withIndex("by_state_next", (q) => q.eq("state", state))
        .take(50);
      for (const row of rows) {
        const p = await ctx.db.get(row.prospectId);
        jobs.push({ id: row._id, state, error: row.lastError ?? null, attempts: row.attempts, updatedAt: row.updatedAt, prospect: p ? card(p, null) : null });
      }
    }
    const inbox = (await ctx.db.query("acquisitionInbox").withIndex("by_received").order("desc").take(200)).filter((row) => row.status === "failed").slice(0, 30);
    const suggested = [];
    for (const p of (await ctx.db.query("prospects").withIndex("by_updated").order("desc").take(300)).filter((row) => row.suggestedCompanyId && !row.accountCompanyId)) {
      const company = await ctx.db.get(p.suggestedCompanyId!);
      suggested.push({ prospect: card(p, null), companyId: p.suggestedCompanyId!, companyName: company?.name ?? "Unknown company" });
    }
    return {
      /** Whether GoHighLevel is still Selestial's own CRM. The screens leave it out once it is retired. */
      highLevel,
      configured: { iclosedKey: iclosedConfig() !== null, iclosedWebhookSecret: Boolean(process.env.ICLOSED_WEBHOOK_SECRET?.trim()), ghl: ghlConfig() !== null },
      health: settings?.health ?? { iclosed: {}, ghl: {} },
      ghlMissing: highLevel ? (settings?.ghlMissing ?? null) : null,
      ghlCheckedAt: settings?.ghlCheckedAt ?? null,
      jobs,
      inbox: inbox.map((row) => ({ id: row._id, provider: row.provider, kind: row.kind, detail: row.detail ?? null, at: row.receivedAt })),
      suggested,
    };
  },
});

const median = (values: number[]) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

/** Funnel numbers from Selestial's own records. Ad spend isn't connected, so no acquisition cost is ever shown. */
export const performance = staffQuery({
  capability: "growth.read",
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const days = Math.min(Math.max(Math.round(args.days ?? 30), 1), 365);
    const now = Date.now();
    const since = now - days * DAY;
    const prospects = await ctx.db
      .query("prospects")
      .withIndex("by_captured", (q) => q.gte("capturedAt", since))
      .take(3000);
    const bySource = new Map<string, { label: string; booked: number; paid: number }>();
    let booked = 0;
    let capturedBeforeBooking = 0;
    let completedFromCaptured = 0;
    let attended = 0;
    let noShow = 0;
    let unrecorded = 0;
    let callsHeld = 0;
    let paidAfterCall = 0;
    const toPurchase: number[] = [];
    for (const p of prospects) {
      const appts = await ctx.db
        .query("prospectAppointments")
        .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
        .take(50);
      const firstBooked = appts.length ? Math.min(...appts.map((a) => a.bookedAt)) : null;
      // Booking completion is observable only for contacts captured before they booked (iClosed's partial form).
      if (firstBooked === null || firstBooked > p.capturedAt + 60_000) {
        capturedBeforeBooking += 1;
        if (firstBooked !== null) completedFromCaptured += 1;
      }
      if (firstBooked !== null) {
        booked += 1;
        const label = touchLabel(p.first) ?? "Unattributed";
        const entry = bySource.get(label) ?? { label, booked: 0, paid: 0 };
        entry.booked += 1;
        if (p.stage === "customer_paid") entry.paid += 1;
        bySource.set(label, entry);
      }
      const past = appts.filter((a) => a.startAt !== undefined && a.startAt < now && a.status !== "cancelled");
      attended += past.filter((a) => a.status === "completed").length;
      noShow += past.filter((a) => a.status === "no_show").length;
      unrecorded += past.filter((a) => a.status === "scheduled").length;
      if (past.some((a) => a.status === "completed")) {
        callsHeld += 1;
        if (p.stage === "customer_paid") paidAfterCall += 1;
      }
      if (p.paidAt && firstBooked !== null && p.paidAt >= firstBooked) toPurchase.push(p.paidAt - firstBooked);
    }
    // Subscription revenue and messaging purchases are kept apart: the second is usage, not acquisition.
    const revenue = { subscription: {} as Record<string, number>, messaging: {} as Record<string, number> };
    for (const p of prospects.filter((row) => row.accountCompanyId)) {
      const events = await ctx.db
        .query("revenueEvents")
        .withIndex("by_company", (q) => q.eq("companyId", p.accountCompanyId!))
        .take(100);
      for (const event of events) {
        const bucket = event.kind === "first_payment" || event.kind === "renewal" || event.kind === "upgrade" ? revenue.subscription : event.kind === "messaging_purchase" ? revenue.messaging : null;
        if (bucket) bucket[event.currency] = (bucket[event.currency] ?? 0) + event.valueCents;
      }
    }
    return {
      days,
      captured: prospects.length,
      booked,
      bySource: [...bySource.values()].sort((a, b) => b.booked - a.booked).slice(0, 20),
      bookingCompletion: capturedBeforeBooking ? { rate: completedFromCaptured / capturedBeforeBooking, observed: capturedBeforeBooking } : null,
      showRate: attended + noShow ? { rate: attended / (attended + noShow), attended, noShow, unrecorded } : null,
      callToPaid: callsHeld ? { rate: paidAfterCall / callsHeld, calls: callsHeld, paid: paidAfterCall } : null,
      medianBookingToPurchaseMs: median(toPurchase),
      revenue,
      acquisitionCost: null as null,
      acquisitionCostNote: "Not shown: no verified ad spend is connected to Selestial.",
    };
  },
});

async function staffName(ctx: QueryCtx, id: Id<"staff"> | undefined) {
  if (!id) return null;
  const row = await ctx.db.get(id);
  return row ? row.name || row.email : null;
}

export const detail = staffQuery({
  capability: "growth.read",
  args: { prospectId: v.id("prospects") },
  handler: async (ctx, args) => {
    const p = await ctx.db.get(args.prospectId);
    if (!p) return null;
    const appointments = await ctx.db
      .query("prospectAppointments")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(50);
    const activities = await ctx.db
      .query("prospectActivities")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(100);
    const notes = await ctx.db
      .query("prospectNotes")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(50);
    const tasks = await ctx.db
      .query("prospectTasks")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .take(50);
    const brief = await ctx.db
      .query("prospectBriefs")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .first();
    const messages = await ctx.db
      .query("prospectMessages")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(30);
    const job = await ctx.db
      .query("acquisitionSyncJobs")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .first();
    const staff = (await ctx.db.query("staff").take(100)).filter((row) => row.status === "active").map((row) => ({ id: row._id, name: row.name || row.email }));
    const q = p.qualification;
    return {
      id: p._id,
      name: p.name ?? null,
      email: p.email ?? null,
      phone: p.phone ?? null,
      company: p.company ?? null,
      website: p.website ?? null,
      timeZone: p.timeZone ?? null,
      stage: p.stage,
      stageName: stageOf(p.stage).name,
      nextStep: stageOf(p.stage).nextAction,
      status: p.opportunityStatus,
      scheduling: p.schedulingStatus,
      lostReason: p.lostReason ? LOST_REASON_WORDS[p.lostReason] : null,
      lostNote: p.lostNote ?? null,
      nurture: p.nurtureReason ? { reason: p.nurtureReason, contactAfter: p.nurtureContactAfter ?? null } : null,
      answers: QUESTION_IDS.map((id) => ({ question: QUESTIONS[id].label, answer: answerLabel(id, q?.answers[id]), recognised: q?.answers[id]?.value !== null && q?.answers[id] !== undefined })),
      qualification: q ? { status: q.status, score: q.score, category: q.category ? CATEGORY_WORDS[q.category] : null, missing: q.missing, hiring: q.flags.hiringFocused, largeTeam: q.flags.largeTeam, version: q.version, at: q.calculatedAt } : null,
      recommendedAgents: p.recommendedAgents ?? [],
      appointments: appointments.map((a) => ({ id: a._id, provider: a.provider, providerId: a.providerAppointmentId, status: a.status, startAt: a.startAt ?? null, timeZone: a.timeZone ?? null, host: a.hostName ?? null, bookedAt: a.bookedAt, current: a._id === p.currentAppointmentId, outcome: a.providerOutcome ?? null, attendanceSource: a.attendanceSource ?? null, cancelReason: a.cancelReason ?? null })),
      commercial: { callOutcome: p.callOutcome ?? null, objections: p.objections ?? null, nextAction: p.nextAction ?? null, owner: await staffName(ctx, p.ownerStaffId), ownerId: p.ownerStaffId ?? null, dueAt: p.nextActionDueAt ?? null, checkoutRef: p.checkoutRef ?? null, subscription: p.subscriptionStatus ?? null, paidAt: p.paidAt ?? null },
      account: p.accountCompanyId ? { id: p.accountCompanyId, name: (await ctx.db.get(p.accountCompanyId))?.name ?? "Deleted company", method: p.associationMethod ?? null } : null,
      suggestedAccount: p.suggestedCompanyId && !p.accountCompanyId ? { id: p.suggestedCompanyId, name: (await ctx.db.get(p.suggestedCompanyId))?.name ?? "Unknown company" } : null,
      attribution: { first: touchLabel(p.first), last: touchLabel(p.last), landing: p.landingPage ?? p.first?.landing ?? null, campaign: p.last?.campaign ?? p.first?.campaign ?? null, adSet: p.last?.term ?? p.first?.term ?? null, ad: p.last?.content ?? p.first?.content ?? null },
      consent: { email: p.consent.email, sms: p.consent.sms, unsubscribedAt: p.unsubscribedAt ?? null },
      ids: { iclosed: p.iclosedContactId ?? null, ghlContact: p.ghlContactId ?? null, ghlOpportunity: p.ghlOpportunityId ?? null },
      sync: { state: p.syncState ?? null, error: p.syncError ?? null, lastSyncedAt: p.lastSyncedAt ?? null, job: job ? { state: job.state, attempts: job.attempts, error: job.lastError ?? null } : null },
      activities: activities.map((a) => ({ id: a._id, at: a.at, kind: a.kind, words: a.words, actor: a.actor.kind === "provider" ? a.actor.provider : a.actor.kind })),
      notes: await Promise.all(notes.map(async (n) => ({ id: n._id, body: n.body, at: n.at, by: await staffName(ctx, n.staffId) }))),
      tasks: await Promise.all(tasks.map(async (t) => ({ id: t._id, title: t.title, dueAt: t.dueAt, status: t.status, assignee: await staffName(ctx, t.assigneeStaffId) }))),
      brief: brief ? { state: brief.state, facts: brief.facts, priority: brief.priority ?? null, workflows: brief.workflows ?? [], openQuestions: brief.openQuestions ?? [], setup: brief.setup ?? [], error: brief.error ?? null, generatedAt: brief.generatedAt ?? null, model: brief.model ?? null } : null,
      messages: messages.map((m) => ({ id: m._id, workflow: WORKFLOW_DEFAULTS.find((w) => w.key === m.workflow)?.name ?? m.workflow, state: m.state, dueAt: m.dueAt, reason: m.reason ?? null })),
      staff,
      lostReasons: LOST_REASONS.map((key) => ({ key, label: LOST_REASON_WORDS[key] })),
      stages: STAGES.filter((s) => s.key !== "customer_paid").map((s) => ({ key: s.key, name: s.name })),
      now: Date.now(),
    };
  },
});

// ── What staff record ─────────────────────────────────────────────────────────────────────────────

async function prospectOr404(ctx: { db: QueryCtx["db"] }, id: Id<"prospects">) {
  const p = await ctx.db.get(id);
  if (!p) throw userError("That prospect no longer exists.");
  return p;
}

/** The host records whether the call happened. The only source of a no-show besides the provider's host-entered outcome. */
export const recordAttendance = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), attended: v.boolean() },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    const before = await currentAppointment(ctx, args.prospectId);
    if (!before) throw userError("There's no current appointment to record.");
    if (before.startAt !== undefined && before.startAt > Date.now()) throw userError("The call hasn't started yet.");
    await recordHostOutcome(ctx, before, args.attended, ctx.staff._id);
    // The Setup funnel counts the same call from its booking, so the host says it once.
    await bookingHeard(ctx, before, args.attended, ctx.staff._id);
    return null;
  },
});

export const saveOutcome = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), callOutcome: v.optional(v.string()), objections: v.optional(v.string()), nextAction: v.optional(v.string()), ownerStaffId: v.optional(v.union(v.id("staff"), v.null())), nextActionDueAt: v.optional(v.union(v.number(), v.null())), company: v.optional(v.string()), website: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    const clip = (text: string | undefined, max = 1000) => (text === undefined ? undefined : text.trim().slice(0, max) || undefined);
    await ctx.db.patch(args.prospectId, {
      ...(args.callOutcome !== undefined ? { callOutcome: clip(args.callOutcome) } : {}),
      ...(args.objections !== undefined ? { objections: clip(args.objections) } : {}),
      ...(args.nextAction !== undefined ? { nextAction: clip(args.nextAction, 300) } : {}),
      ...(args.ownerStaffId !== undefined ? { ownerStaffId: args.ownerStaffId ?? undefined } : {}),
      ...(args.nextActionDueAt !== undefined ? { nextActionDueAt: args.nextActionDueAt ?? undefined } : {}),
      ...(args.company !== undefined ? { company: clip(args.company, 200) } : {}),
      ...(args.website !== undefined ? { website: clip(args.website, 200) } : {}),
      updatedAt: Date.now(),
    });
    await activity(ctx, args.prospectId, "outcome", "Call outcome and next step updated", { kind: "staff", staffId: ctx.staff._id });
    await queueSync(ctx, args.prospectId);
    return null;
  },
});

export const scheduleFollowUp = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), dueAt: v.number(), ownerStaffId: v.id("staff"), nextAction: v.string() },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    if (args.dueAt < Date.now() - DAY) throw userError("Choose a date that hasn't passed.");
    const title = args.nextAction.trim().slice(0, 200);
    if (!title) throw userError("Say what the follow-up is.");
    await ctx.db.patch(args.prospectId, { nextAction: title, ownerStaffId: args.ownerStaffId, nextActionDueAt: args.dueAt, updatedAt: Date.now() });
    await ctx.db.insert("prospectTasks", { prospectId: args.prospectId, title, dueAt: args.dueAt, assigneeStaffId: args.ownerStaffId, status: "open", createdBy: ctx.staff._id, createdAt: Date.now() });
    await transition(ctx, args.prospectId, { kind: "follow_up" }, { kind: "staff", staffId: ctx.staff._id });
    await queueSync(ctx, args.prospectId);
    return null;
  },
});

export const markCheckoutSent = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), checkoutRef: v.string() },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    const ref = args.checkoutRef.trim().slice(0, 200);
    if (!ref) throw userError("Add the checkout reference so the purchase can be matched.");
    await ctx.db.patch(args.prospectId, { checkoutRef: ref, updatedAt: Date.now() });
    await transition(ctx, args.prospectId, { kind: "checkout_sent" }, { kind: "staff", staffId: ctx.staff._id });
    return null;
  },
});

export const nurture = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), reason: v.string(), contactAfter: v.number() },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    const reason = args.reason.trim().slice(0, 300);
    if (!reason) throw userError("Record why they want to wait.");
    await ctx.db.patch(args.prospectId, { nurtureReason: reason, nurtureContactAfter: args.contactAfter, updatedAt: Date.now() });
    await transition(ctx, args.prospectId, { kind: "nurture" }, { kind: "staff", staffId: ctx.staff._id });
    return null;
  },
});

export const closeLost = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), reason: literals(LOST_REASONS), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    if (p.stage === "customer_paid") throw userError("A paying customer can't be closed as lost.");
    await ctx.db.patch(args.prospectId, { lostReason: args.reason, lostNote: args.note?.trim().slice(0, 500) || undefined, updatedAt: Date.now() });
    await transition(ctx, args.prospectId, { kind: "lost" }, { kind: "staff", staffId: ctx.staff._id });
    return null;
  },
});

export const moveStage = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), stage: literals(STAGE_KEYS) },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    if (args.stage === "customer_paid") throw userError("Only a payment confirmed by billing marks a customer paid.");
    if (p.stage === "customer_paid") throw userError("This prospect is a paying customer; the stage is kept.");
    await transition(ctx, args.prospectId, { kind: "manual", stage: args.stage }, { kind: "staff", staffId: ctx.staff._id });
    return null;
  },
});

export const addNote = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), body: v.string() },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    const body = args.body.trim().slice(0, 4000);
    if (!body) throw userError("Write the note first.");
    await ctx.db.insert("prospectNotes", { prospectId: args.prospectId, staffId: ctx.staff._id, body, at: Date.now() });
    return null;
  },
});

export const addTask = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), title: v.string(), dueAt: v.number(), assigneeStaffId: v.optional(v.id("staff")) },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    const title = args.title.trim().slice(0, 200);
    if (!title) throw userError("Name the task.");
    await ctx.db.insert("prospectTasks", { prospectId: args.prospectId, title, dueAt: args.dueAt, ...(args.assigneeStaffId ? { assigneeStaffId: args.assigneeStaffId } : {}), status: "open", createdBy: ctx.staff._id, createdAt: Date.now() });
    return null;
  },
});

export const completeTask = staffMutation({
  capability: "growth.edit",
  args: { taskId: v.id("prospectTasks") },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task || task.status === "done") return null;
    await ctx.db.patch(task._id, { status: "done", doneAt: Date.now() });
    await activity(ctx, task.prospectId, "task", `Task done: ${task.title}`, { kind: "staff", staffId: ctx.staff._id });
    return null;
  },
});

/** An opt-out applies at once, whatever the stage: planned messages stop and GHL gets DND on the next sync. */
export const recordOptOut = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), channel: v.union(v.literal("email"), v.literal("sms"), v.literal("all")) },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    const consent = { email: args.channel === "sms" ? p.consent.email : ("revoked" as const), sms: args.channel === "email" ? p.consent.sms : ("revoked" as const) };
    await ctx.db.patch(args.prospectId, { consent, ...(args.channel === "all" ? { unsubscribedAt: Date.now() } : {}), updatedAt: Date.now() });
    await cancelMessages(ctx, args.prospectId, `opted out (${args.channel})`);
    // Growth: suppress the address and stop queued Growth messages and journeys on that channel too.
    for (const channel of ["email", "sms"] as const) if (args.channel === "all" || args.channel === channel) await setConsent(ctx, args.prospectId, channel, "revoked", { source: "staff", staffId: ctx.staff._id, note: "Recorded as an opt-out by staff" });
    await activity(ctx, args.prospectId, "opt_out", `Opted out of ${args.channel === "all" ? "all messages" : args.channel}`, { kind: "staff", staffId: ctx.staff._id });
    await queueSync(ctx, args.prospectId);
    return null;
  },
});

/** Ties a prospect to the Selestial account they bought. If that account already paid, the opportunity is won. */
export const associateAccount = staffMutation({
  capability: "growth.export",
  // `accountId`, not `companyId`: this is staff acting on Selestial's own record, not a company function.
  args: { prospectId: v.id("prospects"), accountId: v.id("companies") },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    const company = await ctx.db.get(args.accountId);
    if (!company) throw userError("That account doesn't exist.");
    const taken = await ctx.db
      .query("prospects")
      .withIndex("by_account", (q) => q.eq("accountCompanyId", args.accountId))
      .first();
    if (taken && taken._id !== p._id) throw userError("That account is already associated with another prospect.");
    await ctx.db.patch(p._id, { accountCompanyId: args.accountId, associationMethod: "staff", associatedAt: Date.now(), suggestedCompanyId: undefined, updatedAt: Date.now() });
    await activity(ctx, p._id, "associated", `Associated with the account ${company.name}`, { kind: "staff", staffId: ctx.staff._id });
    const paid = await ctx.db
      .query("revenueEvents")
      .withIndex("by_company", (q) => q.eq("companyId", args.accountId))
      .filter((q) => q.eq(q.field("kind"), "first_payment"))
      .first();
    if (paid) await markPaid(ctx, p._id, args.accountId, paid.occurredAt);
    else await queueSync(ctx, p._id);
    return null;
  },
});

export const findAccounts = staffQuery({
  capability: "growth.read",
  args: { search: v.string() },
  handler: async (ctx, args) => {
    if (!capabilitiesOf(ctx.staff).has("growth.export")) notAllowed();
    const text = args.search.trim().toLowerCase();
    if (text.length < 2) return [];
    const rows = await ctx.db.query("companies").order("desc").take(500);
    return rows.filter((row) => row.name.toLowerCase().includes(text)).slice(0, 10).map((row) => ({ id: row._id, name: row.name }));
  },
});

export const retrySync = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects") },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    await queueSync(ctx, args.prospectId);
    return null;
  },
});

/**
 * Integration issues › "Retry all": every parked GHL sync (needs attention or failed) is run again, once per
 * prospect. The prospect's newest job is reopened; an older parked job for the same prospect is closed as superseded,
 * because the newest job sends the prospect's current record and covers it.
 */
export const retryProblemSyncs = staffMutation({
  capability: "growth.edit",
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const seen = new Set<Id<"prospects">>();
    let retried = 0;
    let superseded = 0;
    for (const state of ["needs_attention", "failed"] as const) {
      const rows = await ctx.db
        .query("acquisitionSyncJobs")
        .withIndex("by_state_next", (q) => q.eq("state", state))
        .take(200);
      for (const row of rows) {
        const newest = await ctx.db
          .query("acquisitionSyncJobs")
          .withIndex("by_prospect", (q) => q.eq("prospectId", row.prospectId))
          .order("desc")
          .first();
        if (newest && newest._id !== row._id) {
          await ctx.db.patch(row._id, { state: "completed", completedAt: now, lastError: "Superseded by a newer sync for this prospect.", updatedAt: now });
          superseded += 1;
          continue;
        }
        if (seen.has(row.prospectId) || !(await ctx.db.get(row.prospectId))) continue;
        seen.add(row.prospectId);
        if (await queueSync(ctx, row.prospectId)) retried += 1;
      }
    }
    return { retried, superseded };
  },
});

// ── Settings (admins change; all staff read) ──────────────────────────────────────────────────────

export const settings = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const workflows = [];
    for (const def of WORKFLOW_DEFAULTS) {
      const saved = await ctx.db
        .query("acquisitionWorkflows")
        .withIndex("by_key", (q) => q.eq("key", def.key))
        .first();
      workflows.push({
        key: def.key,
        name: def.name,
        trigger: def.trigger,
        stopWhen: def.stopWhen,
        sender: saved?.sender ?? def.sender,
        senderWords: SENDER_WORDS[saved?.sender ?? def.sender],
        channel: saved?.channel ?? def.channel,
        subject: saved?.subject ?? def.subject,
        body: saved?.body ?? def.body,
        delayMinutes: saved?.delayMinutes ?? def.delayMinutes,
        enabled: saved?.enabled ?? false,
        verified: saved?.verified ?? { sender: false, content: false, permissions: false },
      });
    }
    const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "") ?? null;
    return {
      canEdit: capabilitiesOf(ctx.staff).has("growth.publish"),
      highLevel: (await growthSettings(ctx)).ghl !== "retired",
      webhook: site ? `${site}/webhooks/iclosed?key=…` : null,
      messagesLive: messagesLive(),
      workflows,
      senders: SENDERS.map((key) => ({ key, words: SENDER_WORDS[key] })),
    };
  },
});

export const checkGhl = staffMutation({
  capability: "growth.senders",
  args: { createMissingFields: v.boolean() },
  handler: async (ctx, args) => {
    await ctx.scheduler.runAfter(0, internal.prospectSync.refreshSetup, { create: args.createMissingFields });
    return null;
  },
});

export const reconcileNow = staffMutation({
  capability: "growth.senders",
  args: {},
  handler: async (ctx) => {
    await ctx.scheduler.runAfter(0, internal.iclosedSync.reconcile, {});
    return null;
  },
});

async function workflowRow(ctx: { db: QueryCtx["db"] }, key: WorkflowKey) {
  return ctx.db
    .query("acquisitionWorkflows")
    .withIndex("by_key", (q) => q.eq("key", key))
    .first();
}

/** Editing a workflow switches it off and clears its checks: the edited version has to be verified again. */
export const saveWorkflow = staffMutation({
  capability: "growth.publish",
  args: { key: literals(WORKFLOW_KEYS), sender: literals(SENDERS), channel: v.union(v.literal("email"), v.literal("sms")), subject: v.string(), body: v.string(), delayMinutes: v.number() },
  handler: async (ctx, args) => {
    const values = { sender: args.sender, channel: args.channel, subject: args.subject.trim().slice(0, 200), body: args.body.trim().slice(0, 4000), delayMinutes: Math.min(Math.max(Math.round(args.delayMinutes), 0), 60 * 24 * 30), enabled: false, verified: { sender: false, content: false, permissions: false }, updatedBy: ctx.staff._id, updatedAt: Date.now() };
    const row = await workflowRow(ctx, args.key);
    if (row) await ctx.db.patch(row._id, values);
    else await ctx.db.insert("acquisitionWorkflows", { key: args.key, ...values });
    return null;
  },
});

async function ensureWorkflow(ctx: Parameters<typeof ensureSettings>[0], key: WorkflowKey, staffId: Id<"staff">) {
  const row = await workflowRow(ctx, key);
  if (row) return row;
  const def = WORKFLOW_DEFAULTS.find((w) => w.key === key)!;
  const id = await ctx.db.insert("acquisitionWorkflows", { key, sender: def.sender, channel: def.channel, subject: def.subject, body: def.body, delayMinutes: def.delayMinutes, enabled: false, verified: { sender: false, content: false, permissions: false }, updatedBy: staffId, updatedAt: Date.now() });
  return (await ctx.db.get(id))!;
}

export const verifyWorkflow = staffMutation({
  capability: "growth.publish",
  args: { key: literals(WORKFLOW_KEYS), check: v.union(v.literal("sender"), v.literal("content"), v.literal("permissions")), value: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ensureWorkflow(ctx, args.key, ctx.staff._id);
    const verified = { ...row.verified, [args.check]: args.value };
    // Withdrawing a check switches the workflow off.
    await ctx.db.patch(row._id, { verified, ...(args.value ? {} : { enabled: false }), updatedBy: ctx.staff._id, updatedAt: Date.now() });
    return null;
  },
});

export const setWorkflowEnabled = staffMutation({
  capability: "growth.publish",
  args: { key: literals(WORKFLOW_KEYS), enabled: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ensureWorkflow(ctx, args.key, ctx.staff._id);
    if (args.enabled) {
      const verdict = canEnable({ sender: row.sender, verified: row.verified });
      if (!verdict.ok) throw userError(verdict.why);
    }
    await ctx.db.patch(row._id, { enabled: args.enabled, updatedBy: ctx.staff._id, updatedAt: Date.now() });
    return null;
  },
});

// ── The AI call brief ─────────────────────────────────────────────────────────────────────────────

export const requestBrief = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects") },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    const open = await ctx.db
      .query("prospectBriefs")
      .withIndex("by_prospect", (q) => q.eq("prospectId", args.prospectId))
      .order("desc")
      .first();
    if (open && (open.state === "queued" || open.state === "working") && open.requestedAt > Date.now() - 5 * 60_000) return null;
    const id = await ctx.db.insert("prospectBriefs", { prospectId: args.prospectId, state: "queued", facts: [], requestedBy: ctx.staff._id, requestedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.prospectBrief.generate, { briefId: id });
    return null;
  },
});
