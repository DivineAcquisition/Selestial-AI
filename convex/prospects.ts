/**
 * Selestial's own prospects: everything that writes them from the outside (docs/sales/acquisition.md).
 *
 *   iClosed    convex/iclosedSync.ts reads calls and contacts with the server-side API key (webhook hints and the
 *              reconciliation sweep) and hands the verified records to `iclosedSynced` / `iclosedContactSeen`.
 *   GHL        the calendar's shared-secret webhook (convex/demoBookings.ts ghlReceived) calls `ghlAppointment`.
 *   Billing    convex/acquisition.ts recordPaid calls `onFirstPayment` for a company's first paid invoice.
 *   Sweeps     booking-incomplete grace, the GHL outbox retry, and Selestial-sent follow-up messages.
 */
// The presenter demo's network firewall, installed for this function file too (convex/presenterFirewall.test.ts).
import "./lib/presenter/identity";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import type { GhlEvent } from "./lib/demo/ghl";
import { answerLabel, type QuestionId } from "./lib/prospects/scoring";
import { messagesLive, sendVerdict, WORKFLOW_DEFAULTS } from "./lib/prospects/followUp";
import { journeysSending } from "./lib/growth/records";
import type { IclosedCall, IclosedContact } from "./lib/prospects/iclosed";
import { activity, applyAnswers, applyAppointments, applyTouch, findProspect, markPaid, noteHealth, queueSync, transition, upsertProspect, touchFromUtm, type AppointmentInput } from "./lib/prospects/records";

const MINUTE = 60_000;

/** Minutes after capture with no appointment before a contact counts as Booking Incomplete. */
export function bookingGraceMs(): number {
  const minutes = Number(process.env.ACQUISITION_BOOKING_GRACE_MINUTES ?? "60");
  return (Number.isFinite(minutes) && minutes >= 5 && minutes <= 7 * 24 * 60 ? minutes : 60) * MINUTE;
}

// ── The provider inbox (de-duplication) ───────────────────────────────────────────────────────────

/** Records a delivery once. "duplicate" when the same delivery was already seen. */
export const inboxSeen = internalMutation({
  args: { key: v.string(), provider: v.union(v.literal("iclosed"), v.literal("ghl")), kind: v.string() },
  handler: async (ctx, args): Promise<"new" | "duplicate"> => {
    const existing = await ctx.db
      .query("acquisitionInbox")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .first();
    await noteHealth(ctx, args.provider, { ok: true }, { webhook: true });
    if (existing && existing.status !== "failed") return "duplicate";
    if (existing) {
      await ctx.db.patch(existing._id, { status: "received", detail: undefined, receivedAt: Date.now() });
      return "new";
    }
    await ctx.db.insert("acquisitionInbox", { key: args.key.slice(0, 240), provider: args.provider, kind: args.kind.slice(0, 60), status: "received", receivedAt: Date.now() });
    return "new";
  },
});

export const inboxSettled = internalMutation({
  args: { key: v.string(), status: v.union(v.literal("processed"), v.literal("ignored"), v.literal("failed")), detail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("acquisitionInbox")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .first();
    if (row) await ctx.db.patch(row._id, { status: args.status, ...(args.detail ? { detail: args.detail.slice(0, 300) } : {}), processedAt: Date.now() });
  },
});

export const healthNoted = internalMutation({
  args: { provider: v.union(v.literal("iclosed"), v.literal("ghl")), error: v.optional(v.string()), reconcile: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await noteHealth(ctx, args.provider, args.error ? { ok: false, error: args.error } : { ok: true }, { reconcile: args.reconcile });
  },
});

// ── iClosed (records read back from the API, never from a webhook body) ────────────────────────────

const callValidator = v.object({
  callId: v.string(),
  contactId: v.union(v.string(), v.null()),
  inviteeEmail: v.union(v.string(), v.null()),
  inviteeName: v.union(v.string(), v.null()),
  startAt: v.union(v.number(), v.null()),
  endAt: v.union(v.number(), v.null()),
  timeZone: v.union(v.string(), v.null()),
  hostName: v.union(v.string(), v.null()),
  hostEmail: v.union(v.string(), v.null()),
  cancelled: v.boolean(),
  cancelReason: v.union(v.string(), v.null()),
  rescheduled: v.boolean(),
  outcome: v.union(v.string(), v.null()),
  noSaleReason: v.union(v.string(), v.null()),
  objection: v.union(v.string(), v.null()),
  answers: v.any(),
  utm: v.record(v.string(), v.string()),
  createdAt: v.union(v.number(), v.null()),
  updatedAt: v.union(v.number(), v.null()),
});
const contactValidator = v.object({ contactId: v.string(), email: v.union(v.string(), v.null()), name: v.union(v.string(), v.null()), phone: v.union(v.string(), v.null()), timeZone: v.union(v.string(), v.null()), status: v.union(v.string(), v.null()), updatedAt: v.union(v.number(), v.null()) });

/**
 * The verified calls for one person, as iClosed's API returned them. `inviteeUuid` comes from the hint that led here
 * and is attached only to the call that hint described (the latest one).
 */
export const iclosedSynced = internalMutation({
  args: { calls: v.array(callValidator), inviteeUuid: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<{ prospectId: Id<"prospects"> | null }> => {
    const calls = args.calls as IclosedCall[];
    if (!calls.length) return { prospectId: null };
    const first = calls.find((call) => call.inviteeEmail) ?? calls[0];
    const { prospect } = await upsertProspect(ctx, { email: first.inviteeEmail, name: first.inviteeName, iclosedContactId: first.contactId, timeZone: first.timeZone }, { kind: "provider", provider: "iclosed" });
    const latest = [...calls].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
    const inputs: AppointmentInput[] = calls.map((call) => ({
      providerAppointmentId: call.callId,
      status: call.cancelled ? "cancelled" : "scheduled",
      startAt: call.startAt,
      endAt: call.endAt,
      timeZone: call.timeZone,
      hostName: call.hostName,
      hostEmail: call.hostEmail,
      cancelReason: call.cancelReason,
      rescheduled: call.rescheduled,
      outcome: call.outcome,
      noSaleReason: call.noSaleReason,
      providerUpdatedAt: call.updatedAt,
      inviteeUuid: call === latest ? (args.inviteeUuid ?? null) : null,
      bookedAt: call.createdAt,
    }));
    for (const call of [...calls].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))) {
      await applyAnswers(ctx, prospect._id, call.answers);
      await applyTouch(ctx, prospect._id, touchFromUtm(call.utm, call.createdAt ?? Date.now()));
      if (call.objection) {
        const current = await ctx.db.get(prospect._id);
        if (current && !current.objections) await ctx.db.patch(prospect._id, { objections: call.objection });
      }
    }
    // Meta "Schedule" for a confirmed booking is the pre-call page's own (main's /demo/confirmed): none is sent here.
    await applyAppointments(ctx, prospect._id, "iclosed", inputs, "iclosed_api");
    return { prospectId: prospect._id };
  },
});

/** A contact iClosed knows (it started the form) without a call yet: a New Inquiry. */
export const iclosedContactSeen = internalMutation({
  args: { contact: contactValidator },
  handler: async (ctx, args) => {
    const contact = args.contact as IclosedContact;
    if (!contact.email) return null;
    const { prospect, created } = await upsertProspect(ctx, { email: contact.email, name: contact.name, phone: contact.phone, timeZone: contact.timeZone, iclosedContactId: contact.contactId }, { kind: "provider", provider: "iclosed" });
    if (created) await queueSync(ctx, prospect._id);
    return prospect._id;
  },
});

// ── GoHighLevel calendar (shared-secret webhook, after the switch) ─────────────────────────────────

/** Called from demoBookings.ghlReceived after the secret was checked. Never creates a prospect without an identity. */
export async function ghlAppointment(ctx: MutationCtx, event: GhlEvent) {
  const contactId = event.uid.replace(/^ghl_/, "");
  if (!event.attendeeEmail && !(await findProspect(ctx, { ghlContactId: contactId }))) return;
  const { prospect } = await upsertProspect(ctx, { email: event.attendeeEmail, name: event.attendeeName, ghlContactId: contactId, timeZone: event.timeZone }, { kind: "provider", provider: "ghl" });
  // The GHL calendar may ask the same three questions: main's fit reader (convex/lib/demo/fit.ts) already matched them.
  if (event.fit) {
    const answers = Object.fromEntries(Object.entries(event.fit.answers).map(([id, value]) => [id, value ? { raw: answerLabel(id as QuestionId, { raw: value, value }) ?? value, value } : null]));
    await applyAnswers(ctx, prospect._id, answers);
  }
  if (!event.appointmentId) return;
  await applyAppointments(
    ctx,
    prospect._id,
    "ghl",
    [{ providerAppointmentId: event.appointmentId, status: event.status === "cancelled" ? "cancelled" : "scheduled", startAt: event.startTime, endAt: event.endTime, timeZone: event.timeZone, hostName: null, hostEmail: null, cancelReason: null, rescheduled: false, outcome: null, noSaleReason: null, providerUpdatedAt: null, inviteeUuid: null, bookedAt: null }],
    "ghl_webhook",
  );
}

// ── Billing ───────────────────────────────────────────────────────────────────────────────────────

/**
 * A company's first paid plan invoice (convex/acquisition.ts recordPaid). The prospect is the one already
 * associated with the company, or the one whose email is exactly the Owner's verified sign-in email and who had a
 * calendar-confirmed appointment. Anything less certain is left as a suggestion for staff to confirm.
 */
export async function onFirstPayment(ctx: MutationCtx, companyId: Id<"companies">, at: number) {
  const associated = await ctx.db
    .query("prospects")
    .withIndex("by_account", (q) => q.eq("accountCompanyId", companyId))
    .first();
  if (associated) {
    await markPaid(ctx, associated._id, companyId, at);
    return;
  }
  const journey = await ctx.db
    .query("acquisitionJourneys")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
  const owner = journey?.ownerMemberId ? await ctx.db.get(journey.ownerMemberId) : null;
  const email = owner && owner.companyId === companyId ? owner.email.toLowerCase() : null;
  if (!email) return;
  const prospect = await findProspect(ctx, { email });
  if (!prospect || prospect.accountCompanyId) return;
  const appointment = await ctx.db
    .query("prospectAppointments")
    .withIndex("by_prospect", (q) => q.eq("prospectId", prospect._id))
    .first();
  if (!appointment) {
    await ctx.db.patch(prospect._id, { suggestedCompanyId: companyId, updatedAt: Date.now() });
    await activity(ctx, prospect._id, "suggested_account", "A new paying account has the same email. Confirm the association to mark it won.");
    return;
  }
  await ctx.db.patch(prospect._id, { accountCompanyId: companyId, associationMethod: "verified_email", associatedAt: Date.now(), suggestedCompanyId: undefined, updatedAt: Date.now() });
  await activity(ctx, prospect._id, "associated", "Associated with the Selestial account whose Owner signed in with this verified email");
  await markPaid(ctx, prospect._id, companyId, at);
}

/** Autumn's record shows the company's plan ended: kept as subscription status, never as a pipeline move. */
export async function onPlanEnded(ctx: MutationCtx, companyId: Id<"companies">) {
  const prospect = await ctx.db
    .query("prospects")
    .withIndex("by_account", (q) => q.eq("accountCompanyId", companyId))
    .first();
  if (!prospect) return;
  await ctx.db.patch(prospect._id, { subscriptionStatus: "ended", updatedAt: Date.now() });
  await activity(ctx, prospect._id, "subscription", "Billing shows the subscription ended");
  await queueSync(ctx, prospect._id);
}

// ── Sweeps ────────────────────────────────────────────────────────────────────────────────────────

/** New Inquiry with no appointment after the grace period → Booking Incomplete. */
export const bookingIncompleteSweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - bookingGraceMs();
    const rows = await ctx.db
      .query("prospects")
      .withIndex("by_stage", (q) => q.eq("stage", "new_inquiry"))
      .take(200);
    let moved = 0;
    for (const row of rows) {
      if (row.capturedAt > cutoff || row.currentAppointmentId) continue;
      if (await transition(ctx, row._id, { kind: "booking_incomplete" })) moved += 1;
    }
    return moved;
  },
});

/** Picks up GHL sync jobs that are due again (retries, interrupted sends). */
export const syncSweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let scheduled = 0;
    for (const state of ["queued", "working"] as const) {
      const rows = await ctx.db
        .query("acquisitionSyncJobs")
        .withIndex("by_state_next", (q) => q.eq("state", state).lte("nextAttemptAt", now))
        .take(50);
      for (const row of rows) {
        if (state === "working" && row.updatedAt > now - 10 * MINUTE) continue;
        await ctx.scheduler.runAfter(scheduled * 500, internal.prospectSync.run, { jobId: row._id });
        scheduled += 1;
      }
    }
    return scheduled;
  },
});

/** What a due Selestial-sent message needs, checked at the moment of sending. */
export const messageMaterial = internalQuery({
  args: { id: v.id("prospectMessages") },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.id);
    if (!message || message.state !== "scheduled") return null;
    const prospect = await ctx.db.get(message.prospectId);
    const workflow = await ctx.db
      .query("acquisitionWorkflows")
      .withIndex("by_key", (q) => q.eq("key", message.workflow))
      .first();
    if (!prospect) return null;
    const current = prospect.currentAppointmentId ? await ctx.db.get(prospect.currentAppointmentId) : null;
    // Growth journeys (convex/growthJourneys.ts) replace these legacy workflows once they are really sending: the
    // paid welcome by a live "paid" journey, anything else by any live journey, in both cases with automation live.
    const superseded = await journeysSending(ctx, message.workflow === "paid_onboarding" ? "paid" : undefined);
    return { message, prospect, workflow, current, superseded };
  },
});

export const messageSettled = internalMutation({
  args: { id: v.id("prospectMessages"), state: v.union(v.literal("sent"), v.literal("dry_run"), v.literal("skipped"), v.literal("failed"), v.literal("scheduled")), reason: v.optional(v.string()), dueAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row || row.state !== "scheduled") return;
    await ctx.db.patch(row._id, { state: args.state, ...(args.reason ? { reason: args.reason } : {}), ...(args.dueAt ? { dueAt: args.dueAt } : {}), ...(args.state !== "scheduled" ? { settledAt: Date.now() } : {}) });
    if (args.state !== "scheduled") await activity(ctx, row.prospectId, "message", `${WORKFLOW_DEFAULTS.find((w) => w.key === row.workflow)?.name ?? row.workflow}: ${args.state.replace("_", " ")}${args.reason ? ` (${args.reason})` : ""}`);
  },
});

export const dueMessages = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("prospectMessages")
      .withIndex("by_state_due", (q) => q.eq("state", "scheduled").lte("dueAt", Date.now()))
      .take(25);
    return rows.map((row) => row._id);
  },
});

/**
 * Sends due Selestial-owned messages. With ACQUISITION_MESSAGES_LIVE unset (the default) every message is settled as
 * a dry run: the checks run, nobody is contacted.
 */
export const messageSweep = internalAction({
  args: {},
  handler: async (ctx): Promise<number> => {
    const ids: Id<"prospectMessages">[] = await ctx.runQuery(internal.prospects.dueMessages, {});
    for (const id of ids) {
      const m = await ctx.runQuery(internal.prospects.messageMaterial, { id });
      if (!m) continue;
      if (m.superseded) {
        await ctx.runMutation(internal.prospects.messageSettled, { id, state: "skipped", reason: "Replaced by Growth journeys" });
        continue;
      }
      const fallback = WORKFLOW_DEFAULTS.find((w) => w.key === m.message.workflow)!;
      const verdict = sendVerdict({
        workflow: { key: m.message.workflow, enabled: m.workflow?.enabled ?? false, channel: m.workflow?.channel ?? fallback.channel, stages: fallback.stages },
        prospect: { stage: m.prospect.stage, consent: m.prospect.consent, unsubscribedAt: m.prospect.unsubscribedAt ?? null, timeZone: m.prospect.timeZone ?? null },
        ...(m.message.appointmentId ? { appointment: { planned: m.message.appointmentId, current: m.current?._id ?? null, plannedStart: m.message.plannedStart ?? null, currentStart: m.current?.startAt ?? null } } : {}),
        now: Date.now(),
      });
      if (verdict.kind === "skip") await ctx.runMutation(internal.prospects.messageSettled, { id, state: "skipped", reason: verdict.why });
      else if (verdict.kind === "wait") await ctx.runMutation(internal.prospects.messageSettled, { id, state: "scheduled", dueAt: verdict.until });
      else if (!messagesLive()) await ctx.runMutation(internal.prospects.messageSettled, { id, state: "dry_run", reason: "ACQUISITION_MESSAGES_LIVE is not 1: nothing was sent" });
      else await ctx.runMutation(internal.prospects.messageSettled, { id, state: "failed", reason: "No Selestial sender is connected for prospect messages yet" });
    }
    return ids.length;
  },
});

export type ProspectDoc = Doc<"prospects">;
