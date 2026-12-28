/**
 * How a prospect's record changes (docs/sales/acquisition.md). Every path in (iClosed reads, GHL calendar
 * deliveries, staff actions, billing) goes through these helpers, so the pipeline rules, the GHL outbox and the
 * follow-up plan can't drift apart.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { internal } from "../../_generated/api";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { cleanValue, cleanPath, type Touch } from "../attribution/model";
import { WORKFLOW_DEFAULTS, type WorkflowKey } from "./followUp";
import { decide, salesSequencesAllowed, type PipelineEvent } from "./pipeline";
import { mergeAnswers, recommendedAgents, scoreAnswers, type Answer, type QuestionId } from "./scoring";
import { normalPhone } from "../growth/policy";
import { consentFollowsAddress, growthSettings, journeysSending, onCaptured, onStageChanged } from "../growth/records";

/** The calendars a booked call can come from (lib/prospects/schema.ts). */
export type CalendarProvider = Doc<"prospectAppointments">["provider"];

export type Actor = Doc<"prospectActivities">["actor"];
/** `quiet`: the record changes, but no journey starts and nothing is sent to GoHighLevel (a reviewed correction of the past). */
export type Quiet = { quiet?: boolean };
export const SYSTEM: Actor = { kind: "system" };

export async function settingsOf(ctx: QueryCtx | MutationCtx): Promise<Doc<"acquisitionSettings"> | null> {
  return ctx.db
    .query("acquisitionSettings")
    .withIndex("by_key", (q) => q.eq("key", "main"))
    .first();
}

export async function ensureSettings(ctx: MutationCtx): Promise<Doc<"acquisitionSettings">> {
  const existing = await settingsOf(ctx);
  if (existing) return existing;
  const id = await ctx.db.insert("acquisitionSettings", { key: "main", health: { iclosed: {}, ghl: {} }, updatedAt: Date.now() });
  return (await ctx.db.get(id))!;
}

export async function noteHealth(ctx: MutationCtx, provider: CalendarProvider, outcome: { ok: true } | { ok: false; error: string }, extra: { webhook?: boolean; reconcile?: boolean } = {}) {
  const settings = await ensureSettings(ctx);
  const now = Date.now();
  const current = settings.health[provider];
  const next = {
    ...current,
    ...(outcome.ok ? { lastOkAt: now } : { lastErrorAt: now, lastError: outcome.error.slice(0, 300) }),
    ...(extra.webhook ? { lastWebhookAt: now } : {}),
    ...(extra.reconcile && provider === "iclosed" ? { lastReconcileAt: now } : {}),
  };
  await ctx.db.patch(settings._id, { health: { ...settings.health, [provider]: next }, updatedAt: now });
}

export async function activity(ctx: MutationCtx, prospectId: Id<"prospects">, kind: string, words: string, actor: Actor = SYSTEM) {
  await ctx.db.insert("prospectActivities", { prospectId, at: Date.now(), kind, words: words.slice(0, 500), actor });
}

/** One identity per person: provider ids first, then email. Never creates a second row for a known person. */
export async function findProspect(ctx: QueryCtx | MutationCtx, keys: { email?: string | null; iclosedContactId?: string | null; ghlContactId?: string | null }): Promise<Doc<"prospects"> | null> {
  if (keys.iclosedContactId) {
    const row = await ctx.db
      .query("prospects")
      .withIndex("by_iclosed_contact", (q) => q.eq("iclosedContactId", keys.iclosedContactId!))
      .first();
    if (row) return row;
  }
  if (keys.ghlContactId) {
    const row = await ctx.db
      .query("prospects")
      .withIndex("by_ghl_contact", (q) => q.eq("ghlContactId", keys.ghlContactId!))
      .first();
    if (row) return row;
  }
  // Matched as it is stored (trimmed, lower case): an address with a stray space made a second prospect for the same
  // person (platform review P4-087).
  const email = keys.email?.trim().toLowerCase();
  if (email) {
    return ctx.db
      .query("prospects")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();
  }
  return null;
}

export type Facts = { email?: string | null; name?: string | null; phone?: string | null; company?: string | null; website?: string | null; timeZone?: string | null; iclosedContactId?: string | null; ghlContactId?: string | null };

/** Only non-empty values are written: a payload missing a field never blanks what we already know. */
function filled(facts: Facts): Partial<Doc<"prospects">> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(facts)) {
    if (typeof value === "string" && value.trim()) out[key] = key === "email" ? value.trim().toLowerCase() : value.trim().slice(0, 200);
  }
  // Growth matches inbound texts by the normalized number.
  const phoneKey = normalPhone(out.phone);
  if (phoneKey) out.phoneKey = phoneKey;
  return out as Partial<Doc<"prospects">>;
}

/** Finds or creates the prospect. A new one starts at New Inquiry (or wherever its first event takes it). */
/** `journeys: false` records the capture without starting journeys (a reviewed import: cold contacts never start a sequence). */
export async function upsertProspect(ctx: MutationCtx, facts: Facts, actor: Actor = SYSTEM, opts: { journeys?: boolean } = {}): Promise<{ prospect: Doc<"prospects">; created: boolean }> {
  const now = Date.now();
  const existing = await findProspect(ctx, facts);
  const values = filled(facts);
  if (existing) {
    // Ids the record already has are never replaced by a different one from a payload.
    const patch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
      const current = (existing as Record<string, unknown>)[key];
      if (current === undefined || (current !== value && key !== "iclosedContactId" && key !== "ghlContactId" && key !== "email")) patch[key] = value;
    }
    if (Object.keys(patch).length) await ctx.db.patch(existing._id, { ...patch, updatedAt: now });
    await consentFollowsAddress(ctx, existing);
    return { prospect: (await ctx.db.get(existing._id))!, created: false };
  }
  const id = await ctx.db.insert("prospects", {
    ...values,
    stage: "new_inquiry",
    opportunityStatus: "open",
    stageChangedAt: now,
    schedulingStatus: "none",
    consent: { email: "unknown", sms: "unknown" },
    capturedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  await activity(ctx, id, "captured", "Contact captured", actor);
  await onCaptured(ctx, id, { journeys: opts.journeys !== false });
  return { prospect: (await ctx.db.get(id))!, created: true };
}

/** Applies a pipeline event. Returns whether the stage changed. */
export async function transition(ctx: MutationCtx, prospectId: Id<"prospects">, event: PipelineEvent, actor: Actor = SYSTEM, opts: Quiet = {}): Promise<boolean> {
  const prospect = await ctx.db.get(prospectId);
  if (!prospect) return false;
  const decision = decide(prospect.stage, event);
  if (!decision.changed) {
    if (decision.reason === "paid customer protected") await activity(ctx, prospectId, "protected", `Ignored a ${event.kind.replace("_", " ")} event: this prospect is a paying customer.`, actor);
    return false;
  }
  const now = Date.now();
  await ctx.db.patch(prospectId, { stage: decision.stage, opportunityStatus: decision.status, stageChangedAt: now, updatedAt: now });
  await activity(ctx, prospectId, "stage", `Stage: ${decision.stage.replace(/_/g, " ")} (${decision.reason})`, actor);
  if (!salesSequencesAllowed(decision.stage)) await cancelMessages(ctx, prospectId, decision.stage === "customer_paid" ? "purchase stops prospect sequences" : "opportunity closed");
  await onStageChanged(ctx, prospectId, prospect.stage, decision.stage, now, { journeys: !opts.quiet });
  if (!opts.quiet) await queueSync(ctx, prospectId);
  return true;
}

/** The GoHighLevel outbox: one open job per prospect. */
/** Queues a GoHighLevel sync for the prospect. False when nothing was queued: after the GHL cutover nothing is sent. */
export async function queueSync(ctx: MutationCtx, prospectId: Id<"prospects">): Promise<boolean> {
  // After the GHL cutover (HQ › Sales › Settings) nothing is sent to GoHighLevel. Its ids stay on the record.
  if ((await growthSettings(ctx)).ghl === "retired") return false;
  const now = Date.now();
  const open = await ctx.db
    .query("acquisitionSyncJobs")
    .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
    .order("desc")
    .first();
  if (open && (open.state === "queued" || open.state === "working")) {
    // A newer change while a send is in flight: the job runs again after it.
    await ctx.db.patch(open._id, { requestedAt: now, updatedAt: now });
    return true;
  }
  if (open && (open.state === "needs_attention" || open.state === "failed")) {
    // The prospect's latest job is parked (setup missing, or out of retries): reopen it rather than adding a second
    // job, so Integration issues shows one entry per prospect and clears once the retry completes.
    await ctx.db.patch(open._id, { state: "queued", attempts: 0, nextAttemptAt: now, requestedAt: now, updatedAt: now });
    await ctx.db.patch(prospectId, { syncState: "queued" });
    await ctx.scheduler.runAfter(0, internal.prospectSync.run, { jobId: open._id });
    return true;
  }
  const jobId = await ctx.db.insert("acquisitionSyncJobs", { prospectId, state: "queued", attempts: 0, nextAttemptAt: now, requestedAt: now, updatedAt: now });
  await ctx.db.patch(prospectId, { syncState: "queued" });
  await ctx.scheduler.runAfter(0, internal.prospectSync.run, { jobId });
  return true;
}

export async function cancelMessages(ctx: MutationCtx, prospectId: Id<"prospects">, reason: string, filter?: (row: Doc<"prospectMessages">) => boolean) {
  const rows = await ctx.db
    .query("prospectMessages")
    .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
    .take(200);
  const now = Date.now();
  for (const row of rows) {
    if (row.state !== "scheduled" || (filter && !filter(row))) continue;
    await ctx.db.patch(row._id, { state: "cancelled", reason, settledAt: now });
  }
}

/**
 * Plans a Selestial-sent message, once, for an enabled legacy workflow whose sender is Selestial.
 * Legacy: Growth journeys (convex/growthJourneys.ts) replaced these. Once a live Growth journey for the same trigger
 * is sending (automation live too), nothing new is planned here, so the two can never both send.
 */
export async function planMessage(ctx: MutationCtx, prospectId: Id<"prospects">, workflow: WorkflowKey, extra: { appointmentId?: Id<"prospectAppointments">; plannedStart?: number } = {}) {
  if (workflow === "paid_onboarding" && (await journeysSending(ctx, "paid"))) return;
  const row = await ctx.db
    .query("acquisitionWorkflows")
    .withIndex("by_key", (q) => q.eq("key", workflow))
    .first();
  const fallback = WORKFLOW_DEFAULTS.find((item) => item.key === workflow)!;
  const sender = row?.sender ?? fallback.sender;
  if (!row?.enabled || (sender !== "selestial_resend" && sender !== "selestial_telnyx")) return;
  const earlier = await ctx.db
    .query("prospectMessages")
    .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
    .take(200);
  if (earlier.some((m) => m.workflow === workflow && (m.state === "scheduled" || m.state === "sent" || m.state === "dry_run") && m.appointmentId === extra.appointmentId)) return;
  const now = Date.now();
  await ctx.db.insert("prospectMessages", { prospectId, workflow, ...extra, dueAt: now + row.delayMinutes * 60_000, state: "scheduled", createdAt: now });
}

export type AppointmentInput = {
  providerAppointmentId: string;
  status: "scheduled" | "cancelled";
  startAt: number | null;
  endAt: number | null;
  timeZone: string | null;
  hostName: string | null;
  hostEmail: string | null;
  cancelReason: string | null;
  rescheduled: boolean;
  outcome: string | null;
  noSaleReason: string | null;
  providerUpdatedAt: number | null;
  inviteeUuid: string | null;
  bookedAt: number | null;
};

function apptStatus(input: AppointmentInput): Doc<"prospectAppointments">["status"] {
  if (input.status === "cancelled") return "cancelled";
  if (input.noSaleReason === "NO_SHOW" || input.outcome === "NO_SHOW") return "no_show";
  if (input.noSaleReason === "CONTACT_CANCELLED" || input.noSaleReason === "ADMIN_CANCELLED") return "cancelled";
  if (input.outcome) return "completed";
  return "scheduled";
}

/** The appointment that is current: the latest-starting one that wasn't cancelled. */
export async function currentAppointment(ctx: QueryCtx | MutationCtx, prospectId: Id<"prospects">): Promise<Doc<"prospectAppointments"> | null> {
  const rows = await ctx.db
    .query("prospectAppointments")
    .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
    .take(100);
  return rows.filter((row) => row.status !== "cancelled").sort((a, b) => (b.startAt ?? b.bookedAt) - (a.startAt ?? a.bookedAt))[0] ?? null;
}

/**
 * Records a provider's verified view of the prospect's appointments, then derives the scheduling events from the
 * change in the current appointment. Repeated or older reads change nothing.
 */
export async function applyAppointments(ctx: MutationCtx, prospectId: Id<"prospects">, provider: CalendarProvider, inputs: AppointmentInput[], verifiedBy: Doc<"prospectAppointments">["verifiedBy"], opts: Quiet = {}): Promise<{ newlyBooked: Id<"prospectAppointments">[] }> {
  const now = Date.now();
  const before = await currentAppointment(ctx, prospectId);
  const beforeStart = before?.startAt;
  const newlyBooked: Id<"prospectAppointments">[] = [];
  const actor: Actor = { kind: "provider", provider };
  for (const input of inputs) {
    const existing = await ctx.db
      .query("prospectAppointments")
      .withIndex("by_provider_appt", (q) => q.eq("provider", provider).eq("providerAppointmentId", input.providerAppointmentId))
      .first();
    if (existing && existing.prospectId !== prospectId) continue;
    const status = apptStatus(input);
    if (existing) {
      // Out of order: an older provider read never overwrites a newer one.
      if (existing.providerUpdatedAt !== undefined && input.providerUpdatedAt !== null && input.providerUpdatedAt < existing.providerUpdatedAt) continue;
      // Without a provider time, a cancelled appointment stays cancelled; a host-recorded attendance stays too.
      const keepCancelled = existing.status === "cancelled" && status !== "cancelled" && (input.providerUpdatedAt === null || existing.providerUpdatedAt === undefined);
      const keepHost = existing.attendanceSource === "host" && status === "scheduled";
      const nextStatus = keepCancelled ? existing.status : keepHost ? existing.status : status;
      const patch = {
        status: nextStatus,
        ...(input.startAt !== null ? { startAt: input.startAt } : {}),
        ...(input.endAt !== null ? { endAt: input.endAt } : {}),
        ...(input.timeZone ? { timeZone: input.timeZone } : {}),
        ...(input.hostName ? { hostName: input.hostName } : {}),
        ...(input.hostEmail ? { hostEmail: input.hostEmail } : {}),
        ...(input.cancelReason ? { cancelReason: input.cancelReason } : {}),
        ...(input.outcome ? { providerOutcome: input.outcome } : {}),
        ...(input.noSaleReason ? { noSaleReason: input.noSaleReason } : {}),
        ...(input.inviteeUuid && !existing.inviteeUuid ? { inviteeUuid: input.inviteeUuid } : {}),
        ...((nextStatus === "no_show" || nextStatus === "completed") && !keepHost && existing.attendanceSource !== "host" ? { attendanceSource: "provider_outcome" as const } : {}),
        ...(nextStatus === "cancelled" && existing.status !== "cancelled" ? { cancelledAt: now } : {}),
        ...(input.rescheduled ? { rescheduled: true } : {}),
        ...(input.providerUpdatedAt !== null ? { providerUpdatedAt: input.providerUpdatedAt } : {}),
        updatedAt: now,
      };
      const moved = input.startAt !== null && existing.startAt !== undefined && existing.startAt !== input.startAt;
      await ctx.db.patch(existing._id, patch);
      if (nextStatus !== existing.status) await activity(ctx, prospectId, `appointment_${nextStatus}`, `Appointment ${nextStatus.replace("_", "-")}${input.cancelReason ? `: ${input.cancelReason}` : ""}`, actor);
      else if (moved) await activity(ctx, prospectId, "appointment_moved", "Appointment moved to a new time", actor);
      continue;
    }
    const id = await ctx.db.insert("prospectAppointments", {
      prospectId,
      provider,
      providerAppointmentId: input.providerAppointmentId,
      status,
      ...(input.inviteeUuid ? { inviteeUuid: input.inviteeUuid } : {}),
      ...(input.startAt !== null ? { startAt: input.startAt } : {}),
      ...(input.endAt !== null ? { endAt: input.endAt } : {}),
      ...(input.timeZone ? { timeZone: input.timeZone } : {}),
      ...(input.hostName ? { hostName: input.hostName } : {}),
      ...(input.hostEmail ? { hostEmail: input.hostEmail } : {}),
      ...(input.cancelReason ? { cancelReason: input.cancelReason } : {}),
      ...(input.outcome ? { providerOutcome: input.outcome, attendanceSource: "provider_outcome" as const } : {}),
      ...(input.noSaleReason ? { noSaleReason: input.noSaleReason } : {}),
      ...(input.rescheduled ? { rescheduled: true } : {}),
      ...(status === "cancelled" ? { cancelledAt: now } : {}),
      bookedAt: input.bookedAt ?? now,
      ...(input.providerUpdatedAt !== null ? { providerUpdatedAt: input.providerUpdatedAt } : {}),
      verifiedBy,
      createdAt: now,
      updatedAt: now,
    });
    await activity(ctx, prospectId, "appointment_booked", status === "cancelled" ? "Appointment seen (already cancelled)" : "Appointment confirmed by the calendar", actor);
    if (status !== "cancelled") newlyBooked.push(id);
  }
  await settleScheduling(ctx, prospectId, provider, before, beforeStart, actor, opts);
  return { newlyBooked };
}

/** Compares the current appointment before and after, and turns the difference into pipeline events. */
export async function settleScheduling(ctx: MutationCtx, prospectId: Id<"prospects">, provider: CalendarProvider, before: Doc<"prospectAppointments"> | null, beforeStart: number | undefined, actor: Actor, opts: Quiet = {}) {
  const after = await currentAppointment(ctx, prospectId);
  const prospect = (await ctx.db.get(prospectId))!;
  const now = Date.now();
  let scheduling: Doc<"prospects">["schedulingStatus"] = prospect.schedulingStatus;
  if (after && (!before || after._id !== before._id)) {
    const replaced = before !== null && (await ctx.db.get(before._id))?.status === "cancelled";
    await transition(ctx, prospectId, replaced ? { kind: "rescheduled", active: true } : { kind: "booked" }, actor, opts);
    scheduling = replaced ? "rescheduled" : "booked";
    if (before && replaced) await cancelMessages(ctx, prospectId, "appointment replaced", (m) => m.appointmentId === before._id);
  } else if (after && before && after._id === before._id && after.startAt !== beforeStart && after.status === "scheduled") {
    await transition(ctx, prospectId, { kind: "rescheduled", active: true }, actor, opts);
    scheduling = "rescheduled";
    await cancelMessages(ctx, prospectId, "appointment rescheduled", (m) => m.appointmentId === after._id && m.plannedStart !== after.startAt);
  } else if (!after && before) {
    await transition(ctx, prospectId, { kind: "cancelled", active: true, replaced: false }, actor, opts);
    scheduling = "cancelled";
    await cancelMessages(ctx, prospectId, "appointment cancelled", (m) => m.appointmentId === before._id);
  }
  if (after && before && after._id === before._id && after.status !== before.status) {
    if (after.status === "no_show") {
      await transition(ctx, prospectId, { kind: "no_show", active: true }, actor, opts);
      scheduling = "no_show";
    } else if (after.status === "completed") {
      await transition(ctx, prospectId, { kind: "completed", active: true }, actor, opts);
      scheduling = "completed";
    }
  } else if (after && (!before || after._id !== before._id) && (after.status === "completed" || after.status === "no_show")) {
    await transition(ctx, prospectId, after.status === "completed" ? { kind: "completed", active: true } : { kind: "no_show", active: true }, actor, opts);
    scheduling = after.status;
  }
  await ctx.db.patch(prospectId, { currentAppointmentId: after?._id, schedulingStatus: scheduling, schedulingProvider: after?.provider ?? prospect.schedulingProvider ?? provider, updatedAt: now });
  if (!opts.quiet) await queueSync(ctx, prospectId);
}

/** Merges answers, re-scores, and keeps the raw answers, normalized values, version and time. */
export async function applyAnswers(ctx: MutationCtx, prospectId: Id<"prospects">, incoming: Partial<Record<QuestionId, Answer | null>>) {
  const prospect = await ctx.db.get(prospectId);
  if (!prospect) return;
  if (!Object.values(incoming).some(Boolean)) return;
  const merged = mergeAnswers(prospect.qualification?.answers as Partial<Record<QuestionId, Answer>> | undefined, incoming);
  const before = JSON.stringify(prospect.qualification?.answers ?? {});
  if (before === JSON.stringify(merged)) return;
  const qualification = scoreAnswers(merged, Date.now());
  await ctx.db.patch(prospectId, { qualification, recommendedAgents: recommendedAgents(merged), updatedAt: Date.now() });
  await activity(ctx, prospectId, "qualification", qualification.status === "complete" ? "Qualification answers recorded (complete)" : `Qualification answers recorded (${qualification.missing.length} missing)`);
}

/** A campaign visit from a provider's UTM record, cleaned the same way as our own. */
export function touchFromUtm(utm: Record<string, string>, at: number): Touch | null {
  const touch: Touch = { at };
  const map: [string, keyof Touch][] = [
    ["utm_source", "source"],
    ["utm_medium", "medium"],
    ["utm_campaign", "campaign"],
    ["utm_id", "campaignId"],
    ["utm_term", "term"],
    ["utm_content", "content"],
    ["placement", "placement"],
  ];
  for (const [key, field] of map) {
    const value = cleanValue(utm[key]);
    if (value) (touch as Record<string, unknown>)[field] = value;
  }
  const landing = cleanPath(utm.landing_page);
  if (landing) touch.landing = landing;
  return touch.source || touch.campaign || touch.campaignId ? touch : null;
}

export async function applyTouch(ctx: MutationCtx, prospectId: Id<"prospects">, touch: Touch | null) {
  if (!touch) return;
  const prospect = await ctx.db.get(prospectId);
  if (!prospect) return;
  const patch: Partial<Doc<"prospects">> = {};
  if (!prospect.first) patch.first = touch;
  if (!prospect.last || touch.at > prospect.last.at) patch.last = touch;
  if (!prospect.landingPage && touch.landing) patch.landingPage = touch.landing;
  if (Object.keys(patch).length) await ctx.db.patch(prospectId, { ...patch, updatedAt: Date.now() });
}

/** Billing confirmed the account's first payment: the opportunity is won and prospect sequences stop. */
export async function markPaid(ctx: MutationCtx, prospectId: Id<"prospects">, companyId: Id<"companies">, at: number) {
  const prospect = await ctx.db.get(prospectId);
  if (!prospect) return;
  await ctx.db.patch(prospectId, { subscriptionStatus: "active", paidAt: prospect.paidAt ?? at, updatedAt: Date.now() });
  const changed = await transition(ctx, prospectId, { kind: "paid" });
  await cancelMessages(ctx, prospectId, "purchase stops prospect sequences", (m) => m.workflow !== "paid_onboarding");
  if (changed) {
    await activity(ctx, prospectId, "paid", "Billing confirmed the first payment");
    await createIntake(ctx, prospectId, companyId);
    await planMessage(ctx, prospectId, "paid_onboarding");
  }
}

/** Prefilled business context for the new customer to review. Nothing is switched on from it. */
export async function createIntake(ctx: MutationCtx, prospectId: Id<"prospects">, companyId: Id<"companies">) {
  const existing = await ctx.db
    .query("companyIntakes")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
  if (existing) return;
  const prospect = await ctx.db.get(prospectId);
  if (!prospect) return;
  const answers = prospect.qualification?.answers;
  const now = Date.now();
  // The Setup & Migration Plan agreed before purchase travels with the intake as context. It switches nothing on:
  // the Owner still reviews the intake, and the existing onboarding and migration records do the work.
  const scopes = await ctx.db
    .query("growthScopes")
    .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
    .order("desc")
    .take(10);
  const agreed = scopes.find((s) => s.state === "agreed");
  const profile = prospect.profile;
  await ctx.db.insert("companyIntakes", {
    companyId,
    prospectId,
    ...(answers?.time_drain?.value ? { constraint: answers.time_drain.value } : profile?.bottleneck ? { constraint: profile.bottleneck } : {}),
    ...(answers?.team_size?.value ? { cleaners: answers.team_size.value } : profile?.teamSize !== undefined ? { cleaners: String(profile.teamSize) } : {}),
    ...(answers?.current_system?.value ? { platform: answers.current_system.value } : profile?.currentSoftware ? { platform: profile.currentSoftware } : agreed?.currentPlatform ? { platform: agreed.currentPlatform } : {}),
    priorities: agreed?.priorityAgents.length ? agreed.priorityAgents : (prospect.recommendedAgents ?? []),
    ...(agreed ? { scopeId: agreed._id } : {}),
    state: "to_review",
    createdAt: now,
    updatedAt: now,
  });
  if (agreed) await ctx.db.patch(agreed._id, { handedOffAt: now, history: [...agreed.history, { at: now, action: "Handed to the customer's onboarding" }], updatedAt: now });
  await ctx.db.patch(prospectId, { implementation: "onboarding", updatedAt: now });
}
