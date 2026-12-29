/**
 * HQ › Sales: Selestial's own customer acquisition and growth workspace (docs/growth/00-architecture.md).
 *
 * Every function checks a Growth capability on the server (convex/lib/support/catalog.ts): growth.read to see,
 * growth.edit to change, growth.export to export, merge and associate accounts. Nothing here reads or writes a
 * company's customers, messages or balances; a paid customer's account is read only for activation summaries.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { touchLabel } from "./lib/attribution/model";
import { staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { CONSENT_SOURCES, SOURCE_CHANNELS, profileValidator } from "./lib/growth/schema";
import { matchReasons } from "./lib/growth/importer";
import { duplicatesOf } from "./lib/growth/identity";
import { normalEmail, normalPhone } from "./lib/growth/policy";
import { recommend } from "./lib/growth/recommend";
import { addressOf, audit, consentFollowsAddress, conversationOf, exitEnrollments, growthEvent, growthSettings, openTask, pauseEnrollments, setConsent } from "./lib/growth/records";
import { checkSend, queueMessage } from "./lib/growth/outbound";
import { triage, PROFILE_FIELDS, type Profile } from "./lib/growth/triage";
import { LOST_REASON_WORDS, STAGES, stageOf, salesSequencesAllowed } from "./lib/prospects/pipeline";
import { activity, findProspect, transition, upsertProspect } from "./lib/prospects/records";
import { CATEGORY_WORDS } from "./lib/prospects/scoring";
import { literals } from "./lib/statuses";
import { capabilitiesOf } from "./lib/support/catalog";

const DAY = 86_400_000;
const OPEN_STAGES = new Set(["new_inquiry", "booking_incomplete", "call_booked", "call_rescheduled", "call_cancelled", "no_show_rebook", "decision_pending", "follow_up_scheduled", "checkout_sent"]);

export const SOURCE_WORDS: Record<(typeof SOURCE_CHANNELS)[number], string> = {
  meta: "Meta ads",
  loom: "Loom outreach",
  facebook_group: "Facebook group",
  referral: "Referral",
  direct_outreach: "Direct outreach",
  website: "Website",
  booking: "Booking",
  import: "Import",
  other: "Other",
};

function daysAgo(ms: number): string {
  const days = Math.max(0, Math.round(ms / DAY));
  return days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

export function displayName(p: Pick<Doc<"prospects">, "company" | "name" | "email" | "phone">): string {
  return p.company ?? p.name ?? p.email ?? p.phone ?? "Unnamed prospect";
}

async function staffName(ctx: QueryCtx, id: Id<"staff"> | undefined) {
  if (!id) return null;
  const row = await ctx.db.get(id);
  return row ? row.name || row.email : null;
}

function sourceOf(p: Doc<"prospects">): string | null {
  if (p.firstSource) return `${SOURCE_WORDS[p.firstSource.channel]}${p.firstSource.detail ? ` · ${p.firstSource.detail}` : ""}`;
  const touch = touchLabel(p.first);
  if (touch) return touch;
  if (p.iclosedContactId) return "Booking (iClosed)";
  if (p.ghlContactId) return "Booking (GoHighLevel)";
  return null;
}

/** A row in lists and on the board. */
export async function row(ctx: QueryCtx, p: Doc<"prospects">) {
  const appt = p.currentAppointmentId ? await ctx.db.get(p.currentAppointmentId) : null;
  const conv = await conversationOf(ctx, p._id);
  return {
    id: p._id,
    title: displayName(p),
    name: p.name ?? null,
    company: p.company ?? null,
    email: p.email ?? null,
    phone: p.phone ?? null,
    stage: p.stage,
    stageName: stageOf(p.stage).name.replace(/^\d+\.\s*/, ""),
    scheduling: p.schedulingStatus,
    implementation: p.implementation ?? "none",
    appointmentAt: appt && appt.status === "scheduled" ? (appt.startAt ?? null) : null,
    appointmentZone: appt?.timeZone ?? p.timeZone ?? null,
    source: sourceOf(p),
    tags: p.tags ?? [],
    owner: await staffName(ctx, p.ownerStaffId),
    score: p.qualification?.status === "complete" ? p.qualification.score : null,
    tier: p.qualification?.category ? CATEGORY_WORDS[p.qualification.category] : null,
    triage: p.triage ? { fit: p.triage.fit.level, need: p.triage.need.level, complexity: p.triage.complexity.level, readiness: p.triage.readiness.level, missing: p.triage.missing.length } : null,
    consent: p.consent,
    unread: conv?.unread ?? 0,
    lastMessageAt: conv?.lastMessageAt ?? null,
    nextActionDueAt: p.nextActionDueAt ?? null,
    nextAction: p.nextAction ?? null,
    paused: p.automationPausedAt !== undefined,
    takeover: Boolean(conv?.takeover),
    accountCompanyId: p.accountCompanyId ?? null,
    updatedAt: p.updatedAt,
  };
}

// ── Overview: what needs attention today ─────────────────────────────────────────────────────────

export const overview = staffQuery({
  capability: "growth.read",
  args: { dayStart: v.number(), dayEnd: v.number() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const items: { kind: string; title: string; detail: string; prospectId: Id<"prospects">; at: number | null; tone: "danger" | "warning" | "brand" | "neutral"; href: string }[] = [];
    const seen = new Set<string>();
    const push = async (kind: string, prospectId: Id<"prospects">, detail: string, at: number | null, tone: "danger" | "warning" | "brand" | "neutral", href?: string) => {
      const key = `${kind}:${prospectId}`;
      if (seen.has(key)) return;
      seen.add(key);
      const p = await ctx.db.get(prospectId);
      if (!p || p.mergedInto) return;
      items.push({ kind, title: displayName(p), detail, prospectId, at, tone, href: href ?? `/sales/contacts/${prospectId}` });
    };

    const replies = await ctx.db
      .query("growthConversations")
      .withIndex("by_needs_reply", (q) => q.eq("needsReply", true))
      .order("desc")
      .take(50);
    for (const c of replies) await push("reply", c.prospectId, c.preview ? `“${c.preview}”` : "Replied", c.lastInboundAt ?? c.lastMessageAt, "danger", `/sales/inbox?thread=${c._id}`);

    const calls = await ctx.db
      .query("prospectAppointments")
      .withIndex("by_start", (q) => q.gte("startAt", args.dayStart).lte("startAt", args.dayEnd))
      .take(100);
    for (const a of calls) {
      if (a.status !== "scheduled") continue;
      const p = await ctx.db.get(a.prospectId);
      if (p?.currentAppointmentId !== a._id) continue;
      await push(a.startAt! < now ? "call_unrecorded" : "call", a.prospectId, a.startAt! < now ? "Call time passed: record whether it happened" : "Call today", a.startAt ?? null, a.startAt! < now ? "warning" : "brand");
    }

    const tasks = await ctx.db
      .query("prospectTasks")
      .withIndex("by_status_due", (q) => q.eq("status", "open").lte("dueAt", args.dayEnd))
      .take(100);
    for (const t of tasks) await push(t.origin === "ai_escalation" ? "escalation" : "task", t.prospectId, t.title, t.dueAt, t.origin === "ai_escalation" ? "danger" : t.dueAt < now ? "warning" : "neutral");

    const checkout = await ctx.db
      .query("prospects")
      .withIndex("by_stage", (q) => q.eq("stage", "checkout_sent"))
      .take(50);
    for (const p of checkout) await push("checkout", p._id, `Checkout shared ${daysAgo(now - p.stageChangedAt)}, not paid yet`, p.stageChangedAt, "brand");

    const blocked = await ctx.db
      .query("prospects")
      .withIndex("by_implementation", (q) => q.eq("implementation", "blocked"))
      .take(50);
    for (const p of blocked) await push("blocked", p._id, "Blocked in setup or migration", p.updatedAt, "warning");

    const paid = await ctx.db
      .query("prospects")
      .withIndex("by_stage", (q) => q.eq("stage", "customer_paid"))
      .order("desc")
      .take(100);
    for (const p of paid) {
      if (!p.accountCompanyId || !p.paidAt || now - p.paidAt < 7 * DAY) continue;
      const useful = await ctx.db
        .query("growthEvents")
        .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
        .filter((q) => q.eq(q.field("kind"), "useful_output"))
        .first();
      if (!useful) await push("no_value", p._id, `Paid ${daysAgo(now - p.paidAt)}, no useful result recorded`, p.paidAt, "warning");
    }

    // Open opportunities with nothing planned: no open task, no next-action date, no booked call, no running journey.
    const recent = await ctx.db.query("prospects").withIndex("by_updated").order("desc").take(300);
    let noNextStep = 0;
    for (const p of recent) {
      if (!OPEN_STAGES.has(p.stage) || p.mergedInto || p.nextActionDueAt || p.stage === "call_booked" || p.stage === "call_rescheduled") continue;
      const task = await ctx.db
        .query("prospectTasks")
        .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
        .filter((q) => q.eq(q.field("status"), "open"))
        .first();
      if (task) continue;
      const running = await ctx.db
        .query("growthEnrollments")
        .withIndex("by_prospect", (q) => q.eq("prospectId", p._id).eq("state", "active"))
        .first();
      if (running) continue;
      noNextStep += 1;
      if (noNextStep <= 25) await push("no_next_step", p._id, `${stageOf(p.stage).name.replace(/^\d+\.\s*/, "")} · nothing planned`, p.updatedAt, "neutral");
    }

    const failedRuns = [];
    for (const state of ["failed", "uncertain", "escalated"] as const) {
      const runs = await ctx.db
        .query("growthStepRuns")
        .withIndex("by_state", (q) => q.eq("state", state).gte("updatedAt", now - 14 * DAY))
        .order("desc")
        .take(25);
      failedRuns.push(...runs);
    }
    for (const r of failedRuns) await push(`automation_${r.state}`, r.prospectId, r.state === "uncertain" ? "A journey message may or may not have gone (provider didn't answer)" : r.state === "escalated" ? "A journey step needs a person" : `A journey step failed: ${r.detail ?? ""}`, r.updatedAt, r.state === "failed" ? "danger" : "warning");
    for (const status of ["failed", "unconfirmed"] as const) {
      const rows = await ctx.db
        .query("growthMessages")
        .withIndex("by_status_due", (q) => q.eq("status", status))
        .order("desc")
        .take(25);
      for (const m of rows) if (m.createdAt > now - 14 * DAY) await push(`message_${status}`, m.prospectId, status === "failed" ? `A ${m.channel === "sms" ? "text" : "email"} failed: ${m.problem ?? ""}` : `Not known whether a ${m.channel === "sms" ? "text" : "email"} went`, m.createdAt, status === "failed" ? "danger" : "warning", `/sales/inbox?thread=${m.conversationId}`);
    }
    const paused = await ctx.db
      .query("growthEnrollments")
      .withIndex("by_due", (q) => q.eq("state", "paused"))
      .order("desc")
      .take(25);
    for (const e of paused) await push("automation_paused", e.prospectId, `Journey paused: ${e.exitReason ?? "paused"}`, e.updatedAt, "neutral");

    const order: Record<string, number> = { reply: 0, escalation: 1, call_unrecorded: 2, call: 3, message_failed: 4, automation_failed: 4, message_unconfirmed: 5, automation_uncertain: 5, automation_escalated: 5, task: 6, checkout: 7, blocked: 8, no_value: 9, automation_paused: 10, no_next_step: 11 };
    items.sort((a, b) => (order[a.kind] ?? 20) - (order[b.kind] ?? 20) || (a.at ?? 0) - (b.at ?? 0));
    const settings = await growthSettings(ctx);
    return { items, counts: { noNextStep, noNextStepScanned: recent.length }, automation: settings.automation, stopped: settings.stopped ? { at: settings.stopped.at, reason: settings.stopped.reason } : null, now, canFinance: capabilitiesOf(ctx.staff).has("growth.finance") };
  },
});

/** A compact conversion summary from Selestial's own records, for the last 30 days. */
export const summary = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const since = now - 30 * DAY;
    const captured = await ctx.db
      .query("prospects")
      .withIndex("by_captured", (q) => q.gte("capturedAt", since))
      .take(2001);
    const appts = await ctx.db
      .query("prospectAppointments")
      .withIndex("by_start", (q) => q.gte("startAt", since).lte("startAt", now))
      .take(2001);
    const paidEvents = await ctx.db
      .query("growthEvents")
      .withIndex("by_kind", (q) => q.eq("kind", "payment_verified").gte("at", since))
      .take(1001);
    const held = appts.filter((a) => a.status === "completed").length;
    const noShow = appts.filter((a) => a.status === "no_show").length;
    const unrecorded = appts.filter((a) => a.status === "scheduled").length;
    return {
      captured: { count: Math.min(captured.length, 2000), capped: captured.length > 2000 },
      held,
      noShow,
      unrecorded,
      paid: { count: Math.min(paidEvents.length, 1000), capped: paidEvents.length > 1000 },
      callToPaid: held ? Math.min(paidEvents.length, 1000) / held : null,
      since,
    };
  },
});

// ── Contacts ─────────────────────────────────────────────────────────────────────────────────────

const VIEWS = ["all", "open", "triage", "no_next_step", "mine", "customers", "needs_reply", "paused"] as const;

export const contacts = staffQuery({
  capability: "growth.read",
  args: { view: literals(VIEWS), paginationOpts: paginationOptsValidator, stage: v.optional(v.string()), source: v.optional(v.string()), tag: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const base = args.view === "customers" ? ctx.db.query("prospects").withIndex("by_stage", (q) => q.eq("stage", "customer_paid")).order("desc") : args.stage ? ctx.db.query("prospects").withIndex("by_stage", (q) => q.eq("stage", args.stage as Doc<"prospects">["stage"])).order("desc") : ctx.db.query("prospects").withIndex("by_updated").order("desc");
    const page = await base
      .filter((q) => {
        let cond = q.eq(q.field("mergedInto"), undefined);
        if (args.view === "mine") cond = q.and(cond, q.eq(q.field("ownerStaffId"), ctx.staff._id));
        if (args.view === "paused") cond = q.and(cond, q.neq(q.field("automationPausedAt"), undefined));
        if (args.view === "open" || args.view === "triage" || args.view === "no_next_step") cond = q.and(cond, q.neq(q.field("stage"), "customer_paid"), q.neq(q.field("stage"), "closed_lost"));
        if (args.view === "no_next_step") cond = q.and(cond, q.eq(q.field("nextActionDueAt"), undefined));
        if (args.source) cond = q.and(cond, q.eq(q.field("firstSource.channel"), args.source));
        return cond;
      })
      .paginate(args.paginationOpts);
    const rows = [];
    for (const p of page.page) {
      if (args.tag && !(p.tags ?? []).includes(args.tag)) continue;
      const r = await row(ctx, p);
      if (args.view === "triage" && r.triage && r.triage.missing === 0) continue;
      if (args.view === "needs_reply" && r.unread === 0) continue;
      rows.push(r);
    }
    return { ...page, page: rows };
  },
});

/** Search by name, company, email or phone. Reads the most recently updated records and says how many it read. */
export const search = staffQuery({
  capability: "growth.read",
  args: { text: v.string() },
  handler: async (ctx, args) => {
    const text = args.text.trim().toLowerCase();
    if (text.length < 2) return { rows: [], scanned: 0, complete: true };
    const phone = normalPhone(text);
    const exact = normalEmail(text) ? await findProspect(ctx, { email: text }) : phone ? await ctx.db.query("prospects").withIndex("by_phone_key", (q) => q.eq("phoneKey", phone)).first() : null;
    const scanned = await ctx.db.query("prospects").withIndex("by_updated").order("desc").take(2001);
    const hits = scanned.filter((p) => !p.mergedInto && [p.name, p.company, p.email, p.phone, ...(p.tags ?? [])].some((value) => value?.toLowerCase().includes(text)));
    if (exact && !hits.some((p) => p._id === exact._id)) hits.unshift(exact);
    const rows = [];
    for (const p of hits.slice(0, 25)) rows.push(await row(ctx, p));
    return { rows, scanned: Math.min(scanned.length, 2000), complete: scanned.length <= 2000 };
  },
});

export const pipeline = staffQuery({
  capability: "growth.read",
  args: { view: v.union(v.literal("sales"), v.literal("implementation")) },
  handler: async (ctx, args) => {
    const columns = [];
    if (args.view === "sales") {
      for (const stage of STAGES) {
        if (stage.key === "closed_lost" || stage.key === "nurture_later") continue;
        const rows = await ctx.db
          .query("prospects")
          .withIndex("by_stage", (q) => q.eq("stage", stage.key))
          .order("desc")
          .take(41);
        const cards = [];
        for (const p of rows.slice(0, 40)) if (!p.mergedInto) cards.push(await row(ctx, p));
        columns.push({ key: stage.key, name: stage.name.replace(/^\d+\.\s*/, ""), hint: stage.nextAction, cards, more: rows.length > 40, droppable: stage.key !== "customer_paid" });
      }
      const closed = [];
      for (const stage of ["nurture_later", "closed_lost"] as const) {
        const rows = await ctx.db
          .query("prospects")
          .withIndex("by_stage", (q) => q.eq("stage", stage))
          .take(500);
        closed.push({ key: stage, name: stageOf(stage).name.replace(/^\d+\.\s*/, ""), count: rows.length, capped: rows.length === 500 });
      }
      return { columns, closed };
    }
    const IMPL: { key: Doc<"prospects">["implementation"] & string; name: string; hint: string }[] = [
      { key: "scoping", name: "Scoping", hint: "Draft the setup and migration plan" },
      { key: "scope_review", name: "Scope review", hint: "Staff review before it's presented" },
      { key: "scope_agreed", name: "Scope agreed", hint: "Share the approved checkout" },
      { key: "onboarding", name: "Onboarding", hint: "Paid: the owner reviews their intake" },
      { key: "migrating", name: "Migrating", hint: "Importing and verifying their records" },
      { key: "activating", name: "Activating", hint: "Agents starting on the owner's focus" },
      { key: "active", name: "Active", hint: "A useful result is on record" },
      { key: "blocked", name: "Blocked", hint: "Needs a person to unblock" },
    ];
    for (const col of IMPL) {
      const rows = await ctx.db
        .query("prospects")
        .withIndex("by_implementation", (q) => q.eq("implementation", col.key))
        .order("desc")
        .take(41);
      const cards = [];
      for (const p of rows.slice(0, 40)) if (!p.mergedInto) cards.push(await row(ctx, p));
      columns.push({ key: col.key, name: col.name, hint: col.hint, cards, more: rows.length > 40, droppable: false });
    }
    return { columns, closed: [] };
  },
});

// ── One contact's workspace ──────────────────────────────────────────────────────────────────────

export const workspace = staffQuery({
  capability: "growth.read",
  args: { prospectId: v.id("prospects") },
  handler: async (ctx, args) => {
    const p = await ctx.db.get(args.prospectId);
    if (!p) return null;
    const now = Date.now();
    const caps = capabilitiesOf(ctx.staff);
    const conv = await conversationOf(ctx, p._id);
    const contacts = await ctx.db
      .query("growthContacts")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .take(20);
    const appointments = await ctx.db
      .query("prospectAppointments")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(20);
    const activities = await ctx.db
      .query("prospectActivities")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(80);
    const notes = await ctx.db
      .query("prospectNotes")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(40);
    const messages = await ctx.db
      .query("growthMessages")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(60);
    const tasks = await ctx.db
      .query("prospectTasks")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .take(60);
    const events = await ctx.db
      .query("growthEvents")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(60);
    const consentEvents = await ctx.db
      .query("growthConsentEvents")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(20);
    const scope = await ctx.db
      .query("growthScopes")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .first();
    const brief = await ctx.db
      .query("prospectBriefs")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .first();
    const enrollments = [];
    for (const state of ["active", "paused", "completed", "exited", "failed"] as const) {
      const rows = await ctx.db
        .query("growthEnrollments")
        .withIndex("by_prospect", (q) => q.eq("prospectId", p._id).eq("state", state))
        .take(10);
      for (const e of rows) {
        const journey = await ctx.db.get(e.journeyId);
        const version = journey ? await ctx.db.query("growthJourneyVersions").withIndex("by_journey", (q) => q.eq("journeyId", journey._id).eq("version", e.version)).first() : null;
        const runs = await ctx.db
          .query("growthStepRuns")
          .withIndex("by_enrollment", (q) => q.eq("enrollmentId", e._id))
          .take(25);
        enrollments.push({ id: e._id, journey: journey?.name ?? "Deleted journey", journeyId: e.journeyId, mode: e.mode, state: e.state, version: e.version, nextRunAt: e.nextRunAt ?? null, reason: e.exitReason ?? null, nextStep: version?.steps[e.stepIndex]?.title ?? null, runs: runs.map((r) => ({ id: r._id, step: version?.steps.find((s) => s.id === r.stepId)?.title ?? r.stepId, state: r.state, detail: r.detail ?? null, preview: r.preview ?? null, at: r.updatedAt, checks: r.checks })) });
      }
    }
    const aiRuns = await ctx.db
      .query("growthAiRuns")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(5);

    const current = p.currentAppointmentId ? appointments.find((a) => a._id === p.currentAppointmentId) ?? null : null;
    const openTasks = tasks.filter((t) => t.status === "open").sort((a, b) => a.dueAt - b.dueAt);
    const unread = conv && conv.needsReply ? messages.find((m) => m.direction === "inbound") : undefined;
    const settings = await growthSettings(ctx);
    const useful = events.find((e) => e.kind === "useful_output");
    const recommendation = recommend({
      now,
      stage: p.stage,
      prospectId: p._id,
      unreadInbound: unread ? { id: unread._id, at: unread.createdAt } : null,
      upcomingCall: current && current.status === "scheduled" && (current.startAt ?? 0) > now ? { id: current._id, startAt: current.startAt! } : null,
      pastUnrecordedCall: current && current.status === "scheduled" && current.startAt !== undefined && current.startAt < now - 30 * 60_000 ? { id: current._id, startAt: current.startAt } : null,
      hasBrief: brief !== null && brief.requestedAt > now - 7 * DAY,
      openTask: openTasks[0] ? { id: openTasks[0]._id, dueAt: openTasks[0].dueAt, title: openTasks[0].title } : null,
      nextActionDueAt: p.nextActionDueAt ?? null,
      checkoutSentAt: p.stage === "checkout_sent" ? p.stageChangedAt : null,
      scope: scope ? { id: scope._id, state: scope.state } : null,
      missingTriage: p.triage?.missing ?? PROFILE_FIELDS.map((f) => f.label),
      bookingLinkSet: Boolean(settings.bookingUrl),
      paidWithoutResult: p.stage === "customer_paid" && p.accountCompanyId && p.paidAt && !useful && now - p.paidAt > 3 * DAY ? { companyId: p.accountCompanyId, days: Math.round((now - p.paidAt) / DAY) } : null,
    });

    const timeline = [
      ...activities.map((a) => ({ key: `a-${a._id}`, at: a.at, kind: a.kind, title: a.words, body: null as string | null, by: a.actor.kind === "provider" ? a.actor.provider : a.actor.kind, ref: null as null | { table: string; id: string } })),
      ...notes.map((n) => ({ key: `n-${n._id}`, at: n.at, kind: "note", title: "Note", body: n.body, by: "staff", ref: null })),
      ...messages.filter((m) => m.status !== "dry_run").map((m) => ({ key: `m-${m._id}`, at: m.createdAt, kind: `message_${m.direction}`, title: `${m.direction === "inbound" ? "Received" : m.direction === "note" ? "Internal note" : "Sent"} ${m.channel === "internal" ? "" : m.channel === "sms" ? "text" : "email"}${m.direction === "outbound" ? ` · ${m.status}` : ""}`, body: m.body.slice(0, 600), by: m.author.kind, ref: { table: "growthMessages", id: m._id as string } })),
      ...events.filter((e) => e.phase === "outcome" || e.kind === "useful_output" || e.kind === "agent_activated" || e.kind.startsWith("migration")).map((e) => ({ key: `e-${e._id}`, at: e.at, kind: `milestone`, title: e.words, body: null, by: "system", ref: e.ref })),
    ].sort((a, b) => b.at - a.at);

    const staff = (await ctx.db.query("staff").take(100)).filter((s) => s.status === "active" && capabilitiesOf(s).has("growth.read")).map((s) => ({ id: s._id, name: s.name || s.email }));
    const account = p.accountCompanyId ? await ctx.db.get(p.accountCompanyId) : null;
    const knowledgeLinks = (await ctx.db.query("growthKnowledge").withIndex("by_kind", (q) => q.eq("kind", "link")).take(50)).filter((k) => k.approved && !k.archived && k.url);
    return {
      id: p._id,
      title: displayName(p),
      merged: p.mergedInto ?? null,
      contact: { name: p.name ?? null, email: p.email ?? null, phone: p.phone ?? null, company: p.company ?? null, website: p.website ?? null, timeZone: p.timeZone ?? null },
      stakeholders: contacts.map((c) => ({ id: c._id, name: c.name ?? null, email: c.email ?? null, phone: c.phone ?? null, role: c.role ?? null, decisionMaker: c.decisionMaker ?? false, consent: c.consent })),
      stage: p.stage,
      stageName: stageOf(p.stage).name.replace(/^\d+\.\s*/, ""),
      status: p.opportunityStatus,
      scheduling: p.schedulingStatus,
      implementation: p.implementation ?? "none",
      lost: p.lostReason ? { reason: LOST_REASON_WORDS[p.lostReason], note: p.lostNote ?? null } : null,
      source: { first: p.firstSource ? { ...p.firstSource, words: SOURCE_WORDS[p.firstSource.channel] } : null, last: p.lastSource ? { ...p.lastSource, words: SOURCE_WORDS[p.lastSource.channel] } : null, firstTouch: touchLabel(p.first), lastTouch: touchLabel(p.last), label: sourceOf(p) },
      tags: p.tags ?? [],
      profile: p.profile ?? {},
      triage: p.triage ?? null,
      qualification: p.qualification ? { status: p.qualification.status, score: p.qualification.score, tier: p.qualification.category ? CATEGORY_WORDS[p.qualification.category] : null, version: p.qualification.version } : null,
      consent: p.consent,
      consentEvents: await Promise.all(consentEvents.map(async (c) => ({ id: c._id, channel: c.channel, state: c.state, source: c.source, note: c.note ?? null, at: c.at, by: await staffName(ctx, c.staffId) }))),
      automation: { paused: p.automationPausedAt !== undefined, reason: p.automationPausedReason ?? null, takeover: conv?.takeover ? { by: await staffName(ctx, conv.takeover.staffId), at: conv.takeover.at, mine: conv.takeover.staffId === ctx.staff._id } : null, globalMode: settings.automation, stopped: Boolean(settings.stopped) },
      conversationId: conv?._id ?? null,
      owner: { id: p.ownerStaffId ?? null, name: await staffName(ctx, p.ownerStaffId) },
      nextAction: { what: p.nextAction ?? null, dueAt: p.nextActionDueAt ?? null },
      commercial: { callOutcome: p.callOutcome ?? null, objections: p.objections ?? null, checkoutRef: p.checkoutRef ?? null, subscription: p.subscriptionStatus ?? null, paidAt: p.paidAt ?? null },
      appointments: appointments.map((a) => ({ id: a._id, provider: a.provider, status: a.status, startAt: a.startAt ?? null, timeZone: a.timeZone ?? null, host: a.hostName ?? null, current: a._id === p.currentAppointmentId, attendanceSource: a.attendanceSource ?? null })),
      tasks: await Promise.all(tasks.sort((a, b) => (a.status === b.status ? a.dueAt - b.dueAt : a.status === "open" ? -1 : 1)).map(async (t) => ({ id: t._id, title: t.title, dueAt: t.dueAt, status: t.status, origin: t.origin ?? "staff", detail: t.detail ?? null, assignee: await staffName(ctx, t.assigneeStaffId) }))),
      recentMessages: messages.slice(0, 8).map((m) => ({ id: m._id, direction: m.direction, channel: m.channel, status: m.status, body: m.body.slice(0, 280), at: m.createdAt, author: m.author.kind })),
      pending: messages.filter((m) => m.status === "queued").map((m) => ({ id: m._id, channel: m.channel, body: m.body.slice(0, 200), dueAt: m.dueAt ?? m.createdAt, author: m.author.kind })),
      enrollments,
      aiRuns: aiRuns.map((r) => ({ id: r._id, trigger: r.trigger, state: r.state, decision: r.decision ?? null, summary: r.summary ?? null, escalation: r.escalation ?? null, rules: r.rules, references: r.references, model: r.model ?? null, costMicros: r.costMicros ?? null, at: r.createdAt })),
      scope: scope ? { id: scope._id, state: scope.state, version: scope.version, updatedAt: scope.updatedAt } : null,
      brief: brief ? { state: brief.state, facts: brief.facts, priority: brief.priority ?? null, workflows: brief.workflows ?? [], openQuestions: brief.openQuestions ?? [], setup: brief.setup ?? [], error: brief.error ?? null, generatedAt: brief.generatedAt ?? null } : null,
      recommendation,
      timeline: timeline.slice(0, 120),
      account: account ? { id: account._id, name: account.name, method: p.associationMethod ?? null } : null,
      suggestedAccount: p.suggestedCompanyId && !p.accountCompanyId ? { id: p.suggestedCompanyId, name: (await ctx.db.get(p.suggestedCompanyId))?.name ?? "Unknown company" } : null,
      approvedLinks: knowledgeLinks.map((k) => ({ id: k._id, title: k.title, url: k.url! })),
      bookingUrl: settings.bookingUrl ?? null,
      staff,
      stages: STAGES.filter((s) => s.key !== "customer_paid").map((s) => ({ key: s.key, name: s.name.replace(/^\d+\.\s*/, "") })),
      can: { edit: caps.has("growth.edit"), send: caps.has("growth.send"), export: caps.has("growth.export"), publish: caps.has("growth.publish") },
      salesAllowed: salesSequencesAllowed(p.stage),
      now,
    };
  },
});

// ── Capture and edit ─────────────────────────────────────────────────────────────────────────────

const clip = (text: string | undefined, max = 200) => (text === undefined ? undefined : text.trim().slice(0, max) || undefined);

async function prospectOr404(ctx: { db: QueryCtx["db"] }, id: Id<"prospects">) {
  const p = await ctx.db.get(id);
  if (!p) throw userError("That contact no longer exists.");
  if (p.mergedInto) throw userError("This record was merged into another. Open the surviving record.");
  return p;
}

export const create = staffMutation({
  capability: "growth.edit",
  args: {
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    company: v.optional(v.string()),
    website: v.optional(v.string()),
    timeZone: v.optional(v.string()),
    source: literals(SOURCE_CHANNELS),
    sourceDetail: v.optional(v.string()),
    campaignId: v.optional(v.id("growthCampaigns")),
    referrer: v.optional(v.string()),
    note: v.optional(v.string()),
    consent: v.optional(v.object({ sms: v.boolean(), email: v.boolean(), source: literals(CONSENT_SOURCES), evidence: v.string() })),
  },
  handler: async (ctx, args): Promise<{ prospectId: Id<"prospects">; duplicate: boolean }> => {
    const email = args.email?.trim() ? normalEmail(args.email) : null;
    const phone = args.phone?.trim() ? normalPhone(args.phone) : null;
    if (args.email?.trim() && !email) throw userError("That email address doesn't look right.");
    if (args.phone?.trim() && !phone) throw userError("That phone number doesn't look right.");
    if (!email && !phone) throw userError("Add an email or a phone number.");
    if (!args.name?.trim() && !args.company?.trim()) throw userError("Add a name or a company.");
    // The same person captured twice is the same opportunity.
    const dupes = await duplicatesOf(ctx, email, phone);
    if (dupes.length) {
      if (args.note?.trim()) await ctx.db.insert("prospectNotes", { prospectId: dupes[0]._id, staffId: ctx.staff._id, body: args.note.trim().slice(0, 4000), at: Date.now() });
      await activity(ctx, dupes[0]._id, "recaptured", `Captured again by hand (${SOURCE_WORDS[args.source]}): no second record was made`, { kind: "staff", staffId: ctx.staff._id });
      await ctx.db.patch(dupes[0]._id, { lastSource: { channel: args.source, at: Date.now(), ...(args.sourceDetail ? { detail: clip(args.sourceDetail) } : {}), ...(args.campaignId ? { campaignId: args.campaignId } : {}) }, updatedAt: Date.now() });
      return { prospectId: dupes[0]._id, duplicate: true };
    }
    const { prospect } = await upsertProspect(ctx, { email, phone: phone ?? undefined, name: args.name, company: args.company, website: args.website, timeZone: args.timeZone }, { kind: "staff", staffId: ctx.staff._id });
    const source = { channel: args.source, at: Date.now(), ...(args.sourceDetail ? { detail: clip(args.sourceDetail) } : {}), ...(args.campaignId ? { campaignId: args.campaignId } : {}), ...(args.referrer ? { referrer: clip(args.referrer) } : {}) };
    await ctx.db.patch(prospect._id, { firstSource: source, lastSource: source, ownerStaffId: ctx.staff._id, triage: triage({}, null, Date.now()) });
    if (args.note?.trim()) await ctx.db.insert("prospectNotes", { prospectId: prospect._id, staffId: ctx.staff._id, body: args.note.trim().slice(0, 4000), at: Date.now() });
    if (args.consent && (args.consent.sms || args.consent.email)) {
      if (args.consent.evidence.trim().length < 5) throw userError("Say where the consent came from.");
      for (const channel of ["sms", "email"] as const) if (args.consent[channel]) await setConsent(ctx, prospect._id, channel, "granted", { source: args.consent.source, staffId: ctx.staff._id, note: args.consent.evidence });
    }
    return { prospectId: prospect._id, duplicate: false };
  },
});

export const updateContact = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), name: v.optional(v.string()), email: v.optional(v.string()), phone: v.optional(v.string()), company: v.optional(v.string()), website: v.optional(v.string()), timeZone: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    const patch: Partial<Doc<"prospects">> = {};
    if (args.name !== undefined) patch.name = clip(args.name);
    if (args.company !== undefined) patch.company = clip(args.company);
    if (args.website !== undefined) patch.website = clip(args.website);
    if (args.timeZone !== undefined) {
      try {
        if (args.timeZone) new Intl.DateTimeFormat("en-US", { timeZone: args.timeZone });
      } catch {
        throw userError("That time zone isn't recognised.");
      }
      patch.timeZone = clip(args.timeZone);
    }
    if (args.email !== undefined) {
      const email = args.email.trim() ? normalEmail(args.email) : null;
      if (args.email.trim() && !email) throw userError("That email address doesn't look right.");
      if (email && email !== p.email && (await duplicatesOf(ctx, email, null)).some((d) => d._id !== p._id)) throw userError("Another record has this email. Merge the two instead.");
      patch.email = email ?? undefined;
    }
    if (args.phone !== undefined) {
      const phone = args.phone.trim() ? normalPhone(args.phone) : null;
      if (args.phone.trim() && !phone) throw userError("That phone number doesn't look right.");
      patch.phone = phone ?? undefined;
      patch.phoneKey = phone ?? undefined;
    }
    await ctx.db.patch(p._id, { ...patch, updatedAt: Date.now() });
    await consentFollowsAddress(ctx, p, ctx.staff._id);
    await activity(ctx, p._id, "contact", "Contact details updated", { kind: "staff", staffId: ctx.staff._id });
    return null;
  },
});

export const updateProfile = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), profile: profileValidator },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    const raw = args.profile;
    const list = (items: string[] | undefined) => (items ? items.map((i) => i.trim().slice(0, 80)).filter(Boolean).slice(0, 20) : undefined);
    const profile: Profile = {
      ...(raw.currentSoftware?.trim() ? { currentSoftware: raw.currentSoftware.trim().slice(0, 120) } : {}),
      ...(raw.teamSize !== undefined && Number.isFinite(raw.teamSize) && raw.teamSize >= 0 ? { teamSize: Math.round(raw.teamSize) } : {}),
      ...(list(raw.services)?.length ? { services: list(raw.services) } : {}),
      ...(raw.bottleneck?.trim() ? { bottleneck: raw.bottleneck.trim().slice(0, 300) } : {}),
      ...(raw.decisionMaker ? { decisionMaker: raw.decisionMaker } : {}),
      ...(raw.timeline ? { timeline: raw.timeline } : {}),
      ...(list(raw.integrations)?.length ? { integrations: list(raw.integrations) } : {}),
      ...(raw.migrationNeeds?.trim() ? { migrationNeeds: raw.migrationNeeds.trim().slice(0, 600) } : {}),
      ...(list(raw.priorities)?.length ? { priorities: list(raw.priorities) } : {}),
    };
    const q = p.qualification;
    const next = triage(profile, q ? { category: q.category, timeDrain: q.answers.time_drain?.value ?? null } : null, Date.now());
    await ctx.db.patch(p._id, { profile, triage: next, updatedAt: Date.now() });
    await activity(ctx, p._id, "triage", `Triage updated (${next.missing.length} unknown)`, { kind: "staff", staffId: ctx.staff._id });
    await growthEvent(ctx, { key: `qualification_updated:${p._id}:${Date.now()}`, kind: "qualification_updated", phase: "preparation", prospectId: p._id, ref: { table: "prospects", id: p._id }, words: "Qualification updated" });
    return null;
  },
});

export const setTags = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), tags: v.array(v.string()) },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    const tags = [...new Set(args.tags.map((t) => t.trim().toLowerCase().replace(/\s+/g, "-").slice(0, 32)).filter(Boolean))].slice(0, 15);
    await ctx.db.patch(args.prospectId, { tags, updatedAt: Date.now() });
    return null;
  },
});

export const setLastSource = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), channel: literals(SOURCE_CHANNELS), detail: v.optional(v.string()), campaignId: v.optional(v.id("growthCampaigns")) },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    const source = { channel: args.channel, at: Date.now(), ...(args.detail ? { detail: clip(args.detail) } : {}), ...(args.campaignId ? { campaignId: args.campaignId } : {}) };
    // First touch is kept as it was first recorded; only an empty one is filled.
    await ctx.db.patch(p._id, { lastSource: source, ...(p.firstSource ? {} : { firstSource: source }), updatedAt: Date.now() });
    await activity(ctx, p._id, "source", `Latest source: ${SOURCE_WORDS[args.channel]}`, { kind: "staff", staffId: ctx.staff._id });
    return null;
  },
});

export const setOwner = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), ownerStaffId: v.union(v.id("staff"), v.null()) },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    if (args.ownerStaffId) {
      const owner = await ctx.db.get(args.ownerStaffId);
      if (!owner || owner.status !== "active" || !capabilitiesOf(owner).has("growth.read")) throw userError("That person can't work Growth records.");
    }
    await ctx.db.patch(args.prospectId, { ownerStaffId: args.ownerStaffId ?? undefined, updatedAt: Date.now() });
    const conv = await conversationOf(ctx, args.prospectId);
    if (conv) await ctx.db.patch(conv._id, { ownerStaffId: args.ownerStaffId ?? undefined });
    return null;
  },
});

export const addStakeholder = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), name: v.optional(v.string()), email: v.optional(v.string()), phone: v.optional(v.string()), role: v.optional(v.string()), decisionMaker: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    const email = args.email?.trim() ? normalEmail(args.email) : null;
    const phone = args.phone?.trim() ? normalPhone(args.phone) : null;
    if (args.email?.trim() && !email) throw userError("That email address doesn't look right.");
    if (args.phone?.trim() && !phone) throw userError("That phone number doesn't look right.");
    if (!args.name?.trim() && !email && !phone) throw userError("Add a name, email or phone.");
    const elsewhere = (await duplicatesOf(ctx, email, phone)).filter((d) => d._id !== args.prospectId);
    if (elsewhere.length) throw userError(`This person is already on ${displayName(elsewhere[0])}. Open that record, or merge the two.`);
    const now = Date.now();
    await ctx.db.insert("growthContacts", { prospectId: args.prospectId, ...(args.name?.trim() ? { name: args.name.trim().slice(0, 120) } : {}), ...(email ? { email } : {}), ...(phone ? { phone } : {}), ...(args.role?.trim() ? { role: args.role.trim().slice(0, 80) } : {}), decisionMaker: args.decisionMaker ?? false, consent: { email: "unknown", sms: "unknown" }, createdBy: ctx.staff._id, createdAt: now, updatedAt: now });
    await activity(ctx, args.prospectId, "stakeholder", `Added ${args.name?.trim() || email || phone} as a contact${args.role ? ` (${args.role})` : ""}`, { kind: "staff", staffId: ctx.staff._id });
    return null;
  },
});

export const removeStakeholder = staffMutation({
  capability: "growth.edit",
  args: { contactId: v.id("growthContacts") },
  handler: async (ctx, args) => {
    const c = await ctx.db.get(args.contactId);
    if (!c) return null;
    await ctx.db.delete(c._id);
    await activity(ctx, c.prospectId, "stakeholder", `Removed ${c.name ?? c.email ?? c.phone ?? "a contact"}`, { kind: "staff", staffId: ctx.staff._id });
    return null;
  },
});

/** A consent change with its evidence. Granting needs a stated source; revoking is always allowed and stops what was planned. */
export const recordConsent = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), contactId: v.optional(v.id("growthContacts")), channel: v.union(v.literal("sms"), v.literal("email")), state: v.union(v.literal("granted"), v.literal("revoked")), source: literals(CONSENT_SOURCES), note: v.string() },
  handler: async (ctx, args) => {
    await prospectOr404(ctx, args.prospectId);
    if (args.state === "granted") {
      if (args.note.trim().length < 5) throw userError("Say where and how they agreed.");
      if (args.source === "import_claim" || args.source === "reply_stop" || args.source === "provider_block" || args.source === "bounce") throw userError("Choose how they agreed.");
    }
    await setConsent(ctx, args.prospectId, args.channel, args.state, { source: args.source, staffId: ctx.staff._id, note: args.note, ...(args.contactId ? { contactId: args.contactId } : {}) });
    await audit(ctx, ctx.staff._id, "consent", `${args.channel} ${args.state} (${args.source})`, args.prospectId);
    return null;
  },
});

/** Manual calls: the founder dials from their own phone and logs the outcome here. */
export const logCall = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), outcome: v.union(v.literal("connected"), v.literal("no_answer"), v.literal("voicemail"), v.literal("wrong_number"), v.literal("call_back")), notes: v.optional(v.string()), nextStep: v.optional(v.string()), dueAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    const words = { connected: "Spoke with them", no_answer: "No answer", voicemail: "Left a voicemail", wrong_number: "Wrong number", call_back: "Asked to call back" }[args.outcome];
    await activity(ctx, p._id, "call", `Call: ${words}${args.notes?.trim() ? ` — ${args.notes.trim().slice(0, 300)}` : ""}`, { kind: "staff", staffId: ctx.staff._id });
    if (args.notes?.trim()) await ctx.db.insert("prospectNotes", { prospectId: p._id, staffId: ctx.staff._id, body: `Call (${words}): ${args.notes.trim().slice(0, 3900)}`, at: Date.now() });
    if (args.outcome === "connected") await growthEvent(ctx, { key: `engaged:call:${p._id}:${Date.now()}`, kind: "conversation_engaged", phase: "execution", prospectId: p._id, ref: { table: "prospects", id: p._id }, words: "Spoke on the phone" });
    if (args.nextStep?.trim()) {
      const due = args.dueAt ?? Date.now() + DAY;
      await ctx.db.patch(p._id, { nextAction: args.nextStep.trim().slice(0, 300), nextActionDueAt: due, ...(p.ownerStaffId ? {} : { ownerStaffId: ctx.staff._id }), updatedAt: Date.now() });
      await openTask(ctx, p._id, args.nextStep.trim(), "staff", { dueAt: due, assignee: p.ownerStaffId ?? ctx.staff._id, createdBy: ctx.staff._id });
    } else await ctx.db.patch(p._id, { updatedAt: Date.now() });
    return null;
  },
});

export const setNextStep = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), what: v.string(), dueAt: v.number(), ownerStaffId: v.optional(v.id("staff")) },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    const what = args.what.trim().slice(0, 300);
    if (!what) throw userError("Say what the next step is.");
    const owner = args.ownerStaffId ?? p.ownerStaffId ?? ctx.staff._id;
    await ctx.db.patch(p._id, { nextAction: what, nextActionDueAt: args.dueAt, ownerStaffId: owner, updatedAt: Date.now() });
    await openTask(ctx, p._id, what, "staff", { dueAt: args.dueAt, assignee: owner, createdBy: ctx.staff._id });
    await activity(ctx, p._id, "next_step", `Next step: ${what}`, { kind: "staff", staffId: ctx.staff._id });
    return null;
  },
});

export const pauseAutomation = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), paused: v.boolean(), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    if (args.paused) {
      await ctx.db.patch(p._id, { automationPausedAt: Date.now(), automationPausedReason: args.reason?.trim().slice(0, 200) || "Paused by staff", updatedAt: Date.now() });
      await pauseEnrollments(ctx, p._id, "Automation paused for this contact");
    } else {
      await ctx.db.patch(p._id, { automationPausedAt: undefined, automationPausedReason: undefined, updatedAt: Date.now() });
    }
    await activity(ctx, p._id, "automation", args.paused ? "Automation paused" : "Automation resumed (paused journeys stay paused until resumed one by one)", { kind: "staff", staffId: ctx.staff._id });
    await audit(ctx, ctx.staff._id, args.paused ? "automation_paused" : "automation_resumed", displayName(p), p._id);
    return null;
  },
});

/** Ordinary stage changes from the board. Payment is never set by hand; billing alone verifies it. */
export const moveStage = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), stage: v.string() },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    if (args.stage === "customer_paid") throw userError("Only a payment verified by billing makes a customer. Share the approved checkout instead.");
    if (p.stage === "customer_paid") throw userError("This is a paying customer; the stage is kept.");
    if (!STAGES.some((s) => s.key === args.stage)) throw userError("Choose a stage.");
    await transition(ctx, p._id, { kind: "manual", stage: args.stage as Doc<"prospects">["stage"] }, { kind: "staff", staffId: ctx.staff._id });
    await audit(ctx, ctx.staff._id, "stage_override", `${p.stage} → ${args.stage}`, p._id);
    return null;
  },
});

// ── Duplicates, merges and exports ───────────────────────────────────────────────────────────────

export const duplicates = staffQuery({
  capability: "growth.read",
  args: { prospectId: v.id("prospects") },
  handler: async (ctx, args) => {
    const p = await ctx.db.get(args.prospectId);
    if (!p) return [];
    const email = normalEmail(p.email);
    const phone = p.phoneKey ?? normalPhone(p.phone);
    const out = [];
    for (const d of await duplicatesOf(ctx, email, phone)) {
      if (d._id === p._id) continue;
      out.push({ ...(await row(ctx, d)), reasons: matchReasons({ email, phone }, { id: d._id, email: d.email ?? null, phoneKey: d.phoneKey ?? null, company: d.company ?? null }) });
    }
    return out;
  },
});

/**
 * Merges `mergedId` into `survivorId`. History moves to the survivor; empty fields are filled; consent keeps the most
 * restrictive answer; the merged row is kept (mergedInto) and never messaged. Audited with what was merged.
 */
export const merge = staffMutation({
  capability: "growth.export",
  args: { survivorId: v.id("prospects"), mergedId: v.id("prospects"), reason: v.string() },
  handler: async (ctx, args) => {
    if (args.survivorId === args.mergedId) throw userError("Choose two different records.");
    const survivor = await prospectOr404(ctx, args.survivorId);
    const merged = await prospectOr404(ctx, args.mergedId);
    if (args.reason.trim().length < 5) throw userError("Say why these are the same.");
    if (survivor.accountCompanyId && merged.accountCompanyId && survivor.accountCompanyId !== merged.accountCompanyId) throw userError("These are associated with two different Selestial accounts. They can't be merged.");
    if (merged.stage === "customer_paid" && survivor.stage !== "customer_paid") throw userError("Keep the paying record: merge the other one into it.");
    const now = Date.now();
    const fill: Partial<Doc<"prospects">> = {};
    for (const key of ["name", "email", "phone", "phoneKey", "company", "website", "timeZone", "iclosedContactId", "ghlContactId", "ghlOpportunityId", "first", "firstSource", "profile", "landingPage", "accountCompanyId", "associationMethod", "associatedAt"] as const) {
      if (survivor[key] === undefined && merged[key] !== undefined) (fill as Record<string, unknown>)[key] = merged[key];
    }
    // An opt-out on either record holds for both. A yes counts only for the address it was given for: one given for the
    // other record's number says nothing about this one's.
    const consentFor = (channel: "email" | "sms") => {
      const [ours, theirs] = [survivor.consent[channel], merged.consent[channel]];
      if (ours === "revoked" || theirs === "revoked") return "revoked" as const;
      const [mine, other] = [addressOf(survivor, channel), addressOf(merged, channel)];
      return (ours === "granted" && mine !== null) || (theirs === "granted" && other !== null && (mine === null || mine === other)) ? ("granted" as const) : ("unknown" as const);
    };
    // A different email or number on the merged record becomes a stakeholder, so nobody's address is lost.
    const [otherEmail, otherPhone] = [merged.email && survivor.email && merged.email !== survivor.email ? merged.email : null, merged.phoneKey && survivor.phoneKey && merged.phoneKey !== survivor.phoneKey ? merged.phoneKey : null];
    if (otherEmail || otherPhone) await ctx.db.insert("growthContacts", { prospectId: survivor._id, ...(merged.name ? { name: merged.name } : {}), ...(otherEmail ? { email: otherEmail } : {}), ...(otherPhone ? { phone: otherPhone } : {}), role: "Merged contact", consent: merged.consent, createdBy: ctx.staff._id, createdAt: now, updatedAt: now });
    await ctx.db.patch(survivor._id, {
      ...fill,
      // Someone asked for automation to stop on one of them: it stays stopped.
      ...(survivor.automationPausedAt === undefined && merged.automationPausedAt !== undefined ? { automationPausedAt: merged.automationPausedAt, automationPausedReason: merged.automationPausedReason } : {}),
      tags: [...new Set([...(survivor.tags ?? []), ...(merged.tags ?? [])])],
      consent: { email: consentFor("email"), sms: consentFor("sms") },
      updatedAt: now,
    });
    // Free the unique provider ids on the merged row.
    await ctx.db.patch(merged._id, { mergedInto: survivor._id, iclosedContactId: undefined, ghlContactId: undefined, accountCompanyId: undefined, email: undefined, phoneKey: undefined, updatedAt: now });
    // History moves to the survivor, table by table (each has a by_prospect index).
    const move = async (rows: { _id: Id<"prospectAppointments" | "prospectActivities" | "prospectNotes" | "prospectTasks" | "growthContacts" | "growthConsentEvents" | "growthMessages" | "growthScopes" | "growthEvents"> }[]) => {
      for (const r of rows) await ctx.db.patch(r._id, { prospectId: survivor._id } as never);
    };
    await move(await ctx.db.query("prospectAppointments").withIndex("by_prospect", (q) => q.eq("prospectId", merged._id)).take(500));
    await move(await ctx.db.query("prospectActivities").withIndex("by_prospect", (q) => q.eq("prospectId", merged._id)).take(500));
    await move(await ctx.db.query("prospectNotes").withIndex("by_prospect", (q) => q.eq("prospectId", merged._id)).take(500));
    await move(await ctx.db.query("prospectTasks").withIndex("by_prospect", (q) => q.eq("prospectId", merged._id)).take(500));
    await move(await ctx.db.query("growthContacts").withIndex("by_prospect", (q) => q.eq("prospectId", merged._id)).take(500));
    await move(await ctx.db.query("growthConsentEvents").withIndex("by_prospect", (q) => q.eq("prospectId", merged._id)).take(500));
    await move(await ctx.db.query("growthMessages").withIndex("by_prospect", (q) => q.eq("prospectId", merged._id)).take(500));
    await move(await ctx.db.query("growthScopes").withIndex("by_prospect", (q) => q.eq("prospectId", merged._id)).take(500));
    await move(await ctx.db.query("growthEvents").withIndex("by_prospect", (q) => q.eq("prospectId", merged._id)).take(500));
    const fromConv = await conversationOf(ctx, merged._id);
    if (fromConv) {
      const into = (await conversationOf(ctx, survivor._id)) ?? null;
      if (into) {
        const msgs = await ctx.db.query("growthMessages").withIndex("by_conversation", (q) => q.eq("conversationId", fromConv._id)).take(500);
        for (const m of msgs) await ctx.db.patch(m._id, { conversationId: into._id });
        await ctx.db.patch(into._id, { unread: into.unread + fromConv.unread, needsReply: into.needsReply || fromConv.needsReply, lastMessageAt: Math.max(into.lastMessageAt, fromConv.lastMessageAt), ...(into.takeover || !fromConv.takeover ? {} : { takeover: fromConv.takeover }) });
        // Kept, empty and closed: emails already sent carry its reply address, and an answer to one (an unsubscribe too)
        // is filed on the surviving record (lib/growth/inbound.ts).
        await ctx.db.patch(fromConv._id, { unread: 0, needsReply: false, status: "closed", preview: undefined, takeover: undefined, ownerStaffId: undefined });
      } else await ctx.db.patch(fromConv._id, { prospectId: survivor._id });
    }
    await exitEnrollments(ctx, merged._id, "Merged into another record");
    if (survivor.automationPausedAt === undefined && merged.automationPausedAt !== undefined) await pauseEnrollments(ctx, survivor._id, "Automation was paused on the record merged into this one");
    await activity(ctx, survivor._id, "merged", `Merged ${displayName(merged)} into this record: ${args.reason.trim().slice(0, 200)}`, { kind: "staff", staffId: ctx.staff._id });
    await audit(ctx, ctx.staff._id, "merge", `Merged ${merged._id} (${displayName(merged)}, ${merged.email ?? merged.phone ?? "no address"}, stage ${merged.stage}) into ${survivor._id}: ${args.reason.trim().slice(0, 200)}`, survivor._id);
    return null;
  },
});

/** A CSV of contacts, for staff with the export capability. Each export is audited. Capped, and says so. */
export const exportCsv = staffMutation({
  capability: "growth.export",
  args: { view: literals(VIEWS) },
  handler: async (ctx, args) => {
    const CAP = 5000;
    const rows = await ctx.db.query("prospects").withIndex("by_updated").order("desc").take(CAP + 1);
    const kept = rows.slice(0, CAP).filter((p) => !p.mergedInto && (args.view !== "customers" || p.stage === "customer_paid") && (args.view !== "open" || OPEN_STAGES.has(p.stage)) && (args.view !== "mine" || p.ownerStaffId === ctx.staff._id));
    const esc = (value: unknown) => {
      const text = value === undefined || value === null ? "" : String(value);
      // A cell a spreadsheet would run as a formula is written as text.
      const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const header = ["Name", "Company", "Email", "Phone", "Stage", "Source", "Tags", "Email consent", "Text consent", "Captured"];
    const lines = [header.join(",")];
    for (const p of kept) lines.push([p.name, p.company, p.email, p.phone, stageOf(p.stage).name, sourceOf(p), (p.tags ?? []).join(" "), p.consent.email, p.consent.sms, new Date(p.capturedAt).toISOString()].map(esc).join(","));
    await audit(ctx, ctx.staff._id, "export", `Exported ${kept.length} contacts (${args.view})${rows.length > CAP ? `; capped at ${CAP}` : ""}`);
    return { csv: lines.join("\n"), count: kept.length, truncated: rows.length > CAP };
  },
});

export const auditLog = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("growthAudit").withIndex("by_at").order("desc").take(100);
    return Promise.all(rows.map(async (r) => ({ id: r._id, kind: r.kind, detail: r.detail, at: r.at, by: await staffName(ctx, r.staffId), prospectId: r.prospectId ?? null })));
  },
});

// ── Sending the approved links ───────────────────────────────────────────────────────────────────

/** Sends the booking link from Growth settings, by text or email, as the signed-in person. */
export const sendBookingLink = staffMutation({
  capability: "growth.send",
  args: { prospectId: v.id("prospects"), channel: v.union(v.literal("sms"), v.literal("email")) },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    const settings = await growthSettings(ctx);
    if (!settings.bookingUrl) throw userError("Set the booking link in Sales settings first.");
    const first = p.name?.trim().split(/\s+/)[0];
    const body = args.channel === "sms" ? `Hi${first ? ` ${first}` : ""}, it's ${settings.senderName}. Here's the link to book a time to look at Selestial together: ${settings.bookingUrl}` : `Hi${first ? ` ${first}` : ""},\n\nHere's the link to book a time to walk through Selestial together: ${settings.bookingUrl}\n\n${settings.signature}`;
    const verdict = await checkSend(ctx, p, args.channel, { automated: false });
    if (verdict.kind === "block") throw userError(verdict.why);
    await queueMessage(ctx, { prospectId: p._id, channel: args.channel, body, subject: args.channel === "email" ? "Book a time with Selestial" : undefined, author: { kind: "staff", staffId: ctx.staff._id } });
    await activity(ctx, p._id, "booking_link", `Booking link sent by ${args.channel === "sms" ? "text" : "email"}`, { kind: "staff", staffId: ctx.staff._id });
    return null;
  },
});

/**
 * Shares an approved checkout link (an approved knowledge link). The checkout's reference is recorded so billing can
 * match the purchase; the stage moves to Checkout Sent. Payment itself is only ever verified by billing.
 */
export const shareCheckout = staffMutation({
  capability: "growth.send",
  args: { prospectId: v.id("prospects"), linkId: v.id("growthKnowledge"), channel: v.union(v.literal("sms"), v.literal("email")), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const p = await prospectOr404(ctx, args.prospectId);
    if (p.stage === "customer_paid") throw userError("They're already a paying customer.");
    const link = await ctx.db.get(args.linkId);
    if (!link || link.kind !== "link" || !link.approved || link.archived || !link.url) throw userError("Choose an approved checkout link.");
    const scope = await ctx.db
      .query("growthScopes")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .first();
    if (scope && scope.state !== "agreed" && scope.state !== "superseded") throw userError("The Setup & Migration Plan is still being reviewed. Agree it before sharing checkout.");
    const settings = await growthSettings(ctx);
    const first = p.name?.trim().split(/\s+/)[0];
    const note = args.note?.trim() ? `${args.note.trim().slice(0, 400)}\n\n` : "";
    const body = args.channel === "sms" ? `${note}Hi${first ? ` ${first}` : ""}, here's your Selestial checkout: ${link.url}` : `Hi${first ? ` ${first}` : ""},\n\n${note}Here's your Selestial checkout: ${link.url}\n\n${link.body}\n\n${settings.signature}`;
    const verdict = await checkSend(ctx, p, args.channel, { automated: false });
    if (verdict.kind === "block") throw userError(verdict.why);
    await queueMessage(ctx, { prospectId: p._id, channel: args.channel, body, subject: args.channel === "email" ? "Your Selestial checkout" : undefined, author: { kind: "staff", staffId: ctx.staff._id } });
    await ctx.db.patch(p._id, { checkoutRef: link.url, updatedAt: Date.now() });
    await transition(ctx, p._id, { kind: "checkout_sent" }, { kind: "staff", staffId: ctx.staff._id });
    await growthEvent(ctx, { key: `checkout_shared:${p._id}:${Date.now()}`, kind: "checkout_shared", phase: "execution", prospectId: p._id, ref: { table: "growthKnowledge", id: link._id }, words: `Approved checkout shared: ${link.title}` });
    return null;
  },
});
