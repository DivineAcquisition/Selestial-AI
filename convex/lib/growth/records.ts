/**
 * Shared Growth record helpers (docs/growth/00-architecture.md). Every Growth write that touches consent,
 * suppression, conversations, events, tasks, audit or journey triggers goes through here, so the rules can't drift.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { StageKey } from "../prospects/pipeline";
import { CUSTOMER_TRIGGERS, type TriggerKind } from "./journeys";
import { DEFAULT_SETTINGS, normalEmail, normalPhone } from "./policy";

type Ctx = QueryCtx | MutationCtx;
export type GrowthSettings = Omit<Doc<"growthSettings">, "_id" | "_creationTime"> & { _id?: Id<"growthSettings"> };

export async function growthSettings(ctx: Ctx): Promise<GrowthSettings> {
  const row = await ctx.db
    .query("growthSettings")
    .withIndex("by_key", (q) => q.eq("key", "main"))
    .first();
  return row ?? { key: "main", ...DEFAULT_SETTINGS, updatedAt: 0 };
}

/**
 * Whether Growth journeys are really sending: automation is live and a published journey is live (for one trigger,
 * or any). The legacy Selestial-sent messages (convex/prospects.ts) stand aside only then, so a journey left in dry
 * run, or automation held to a dry run, never silently stops them.
 */
export async function journeysSending(ctx: Ctx, trigger?: TriggerKind): Promise<boolean> {
  const settings = await growthSettings(ctx);
  if (settings.automation !== "live") return false;
  const journeys = trigger
    ? await ctx.db
        .query("growthJourneys")
        .withIndex("by_trigger", (q) => q.eq("trigger.kind", trigger))
        .take(20)
    : await ctx.db.query("growthJourneys").take(50);
  return journeys.some((j) => j.publishedVersion !== undefined && j.mode === "live");
}

export async function ensureGrowthSettings(ctx: MutationCtx): Promise<Doc<"growthSettings">> {
  const row = await ctx.db
    .query("growthSettings")
    .withIndex("by_key", (q) => q.eq("key", "main"))
    .first();
  if (row) return row;
  const id = await ctx.db.insert("growthSettings", { key: "main", ...DEFAULT_SETTINGS, updatedAt: Date.now() });
  return (await ctx.db.get(id))!;
}

export async function audit(ctx: MutationCtx, staffId: Id<"staff">, kind: string, detail: string, prospectId?: Id<"prospects">) {
  await ctx.db.insert("growthAudit", { kind, staffId, detail: detail.slice(0, 500), at: Date.now(), ...(prospectId ? { prospectId } : {}) });
}

/** Records a lifecycle event once per key. Returns false when it was already recorded. */
export async function growthEvent(ctx: MutationCtx, event: { key: string; kind: string; phase: "preparation" | "execution" | "outcome"; prospectId?: Id<"prospects">; companyId?: Id<"companies">; ref: { table: string; id: string }; words: string; at?: number }): Promise<boolean> {
  const seen = await ctx.db
    .query("growthEvents")
    .withIndex("by_key", (q) => q.eq("key", event.key))
    .first();
  if (seen) return false;
  await ctx.db.insert("growthEvents", { key: event.key.slice(0, 200), kind: event.kind, phase: event.phase, ref: event.ref, words: event.words.slice(0, 300), at: event.at ?? Date.now(), ...(event.prospectId ? { prospectId: event.prospectId } : {}), ...(event.companyId ? { companyId: event.companyId } : {}) });
  return true;
}

export async function conversationOf(ctx: Ctx, prospectId: Id<"prospects">): Promise<Doc<"growthConversations"> | null> {
  return ctx.db
    .query("growthConversations")
    .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
    .first();
}

export async function ensureConversation(ctx: MutationCtx, prospectId: Id<"prospects">): Promise<Doc<"growthConversations">> {
  const existing = await conversationOf(ctx, prospectId);
  if (existing) return existing;
  const prospect = await ctx.db.get(prospectId);
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const replyKey = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const now = Date.now();
  const id = await ctx.db.insert("growthConversations", { prospectId, unread: 0, lastMessageAt: now, status: "open", replyKey, needsReply: false, createdAt: now, ...(prospect?.ownerStaffId ? { ownerStaffId: prospect.ownerStaffId } : {}) });
  return (await ctx.db.get(id))!;
}

export async function isSuppressed(ctx: Ctx, address: string | null, channel: "sms" | "email"): Promise<boolean> {
  if (!address) return false;
  const row = await ctx.db
    .query("growthSuppressions")
    .withIndex("by_address", (q) => q.eq("address", address).eq("channel", channel))
    .first();
  return row !== null;
}

export async function suppress(ctx: MutationCtx, address: string, channel: "sms" | "email", reason: string, prospectId?: Id<"prospects">) {
  if (await isSuppressed(ctx, address, channel)) return;
  await ctx.db.insert("growthSuppressions", { address, channel, reason: reason.slice(0, 200), at: Date.now(), ...(prospectId ? { prospectId } : {}) });
}

export function addressOf(prospect: Pick<Doc<"prospects">, "email" | "phone">, channel: "sms" | "email"): string | null {
  return channel === "email" ? normalEmail(prospect.email) : normalPhone(prospect.phone);
}

async function cancelMessage(ctx: MutationCtx, row: Doc<"growthMessages">, reason: string) {
  await ctx.db.patch(row._id, { status: "cancelled", problem: reason.slice(0, 200) });
  if (row.stepRunId) await ctx.db.patch(row.stepRunId, { state: "skipped", detail: reason.slice(0, 200), updatedAt: Date.now() });
}

/**
 * Cancels queued Growth messages for a prospect (all channels, or one) and pauses or exits enrollments, so nothing
 * planned before the change can still go. `journeys` narrows it to messages written by the steps of those journeys.
 */
export async function cancelQueued(ctx: MutationCtx, prospectId: Id<"prospects">, reason: string, channel?: "sms" | "email", opts: { automatedOnly?: boolean; journeys?: (journey: Doc<"growthJourneys">) => boolean } = {}) {
  const rows = await ctx.db
    .query("growthMessages")
    .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
    .order("desc")
    .take(200);
  for (const row of rows) {
    if (row.status !== "queued") continue;
    if (channel && row.channel !== channel) continue;
    if (opts.automatedOnly && row.author.kind === "staff") continue;
    if (opts.journeys) {
      const run = row.stepRunId ? await ctx.db.get(row.stepRunId) : null;
      const journey = run ? await ctx.db.get(run.journeyId) : null;
      if (!journey || !opts.journeys(journey)) continue;
    }
    await cancelMessage(ctx, row, reason);
  }
}

/**
 * Cancels what one journey's steps queued, for every prospect: the journey was turned off or to a dry run, and "live
 * needs both" the journey and Growth. Bounded; convex/growthInbox.ts claim reads the journey's mode again at send
 * time, so a message past the bound is held there.
 */
export async function cancelJourneyQueued(ctx: MutationCtx, journeyId: Id<"growthJourneys">, reason: string): Promise<number> {
  const queued = await ctx.db
    .query("growthMessages")
    .withIndex("by_status_due", (q) => q.eq("status", "queued"))
    .take(1000);
  let cancelled = 0;
  for (const row of queued) {
    if (!row.stepRunId) continue;
    const run = await ctx.db.get(row.stepRunId);
    if (run?.journeyId !== journeyId) continue;
    await cancelMessage(ctx, row, reason);
    cancelled += 1;
  }
  return cancelled;
}

/** Consent changes always carry evidence. A revocation suppresses the address and stops what was planned on that channel. */
export async function setConsent(ctx: MutationCtx, prospectId: Id<"prospects">, channel: "sms" | "email", state: "granted" | "revoked" | "unknown", evidence: { source: Doc<"growthConsentEvents">["source"]; staffId?: Id<"staff">; note?: string; messageId?: Id<"growthMessages">; contactId?: Id<"growthContacts"> }) {
  const prospect = await ctx.db.get(prospectId);
  if (!prospect) return;
  const now = Date.now();
  await ctx.db.insert("growthConsentEvents", { prospectId, channel, state, source: evidence.source, at: now, ...(evidence.staffId ? { staffId: evidence.staffId } : {}), ...(evidence.note ? { note: evidence.note.slice(0, 300) } : {}), ...(evidence.messageId ? { messageId: evidence.messageId } : {}), ...(evidence.contactId ? { contactId: evidence.contactId } : {}) });
  if (evidence.contactId) {
    const contact = await ctx.db.get(evidence.contactId);
    if (contact) await ctx.db.patch(contact._id, { consent: { ...contact.consent, [channel]: state }, updatedAt: now });
    const address = contact ? (channel === "email" ? normalEmail(contact.email) : normalPhone(contact.phone)) : null;
    if (state === "revoked" && address) await suppress(ctx, address, channel, `Opted out (${evidence.source})`, prospectId);
    return;
  }
  await ctx.db.patch(prospectId, { consent: { ...prospect.consent, [channel]: state }, updatedAt: now });
  await ctx.db.insert("prospectActivities", { prospectId, at: now, kind: "consent", words: `${channel === "sms" ? "Text" : "Email"} consent ${state === "granted" ? "granted" : state === "revoked" ? "revoked" : "cleared"} (${evidence.source.replace(/_/g, " ")})`, actor: evidence.staffId ? { kind: "staff", staffId: evidence.staffId } : { kind: "system" } });
  if (state === "revoked") {
    const address = addressOf(prospect, channel);
    if (address) await suppress(ctx, address, channel, `Opted out (${evidence.source})`, prospectId);
    await cancelQueued(ctx, prospectId, `${channel === "sms" ? "Text" : "Email"} opt-out`, channel);
  }
}

/**
 * A yes was given for one number or email. When the record's changes, it isn't a yes for the new one: consent goes back
 * to "unknown" until they agree again. An opt-out stays, whatever the address. `before` is the record as it was.
 */
export async function consentFollowsAddress(ctx: MutationCtx, before: Doc<"prospects">, staffId?: Id<"staff">): Promise<void> {
  for (const channel of ["sms", "email"] as const) {
    const now = await ctx.db.get(before._id);
    if (!now || now.consent[channel] !== "granted" || before.consent[channel] !== "granted" || addressOf(before, channel) === null || addressOf(now, channel) === addressOf(before, channel)) continue;
    await setConsent(ctx, before._id, channel, "unknown", { source: "staff", ...(staffId ? { staffId } : {}), note: `The ${channel === "sms" ? "number" : "email address"} on the record changed, and consent was for the old one` });
  }
}

export async function openTask(ctx: MutationCtx, prospectId: Id<"prospects">, title: string, origin: "ai_escalation" | "reply" | "journey" | "system" | "staff", extra: { detail?: string; messageId?: Id<"growthMessages">; dueAt?: number; assignee?: Id<"staff">; createdBy?: Id<"staff"> } = {}) {
  const prospect = await ctx.db.get(prospectId);
  const assignee = extra.assignee ?? prospect?.ownerStaffId;
  return ctx.db.insert("prospectTasks", {
    prospectId,
    title: title.slice(0, 200),
    dueAt: extra.dueAt ?? Date.now(),
    status: "open",
    origin,
    createdAt: Date.now(),
    ...(assignee ? { assigneeStaffId: assignee } : {}),
    ...(extra.createdBy ? { createdBy: extra.createdBy } : {}),
    ...(extra.detail ? { detail: extra.detail.slice(0, 1000) } : {}),
    ...(extra.messageId ? { messageId: extra.messageId } : {}),
  });
}

/** Pauses (or resumes) every active enrollment for a prospect. Customer journeys are paused too: a person decides. */
export async function pauseEnrollments(ctx: MutationCtx, prospectId: Id<"prospects">, reason: string) {
  const rows = await ctx.db
    .query("growthEnrollments")
    .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId).eq("state", "active"))
    .take(50);
  for (const row of rows) await ctx.db.patch(row._id, { state: "paused", exitReason: reason.slice(0, 200), lease: undefined, updatedAt: Date.now() });
}

export async function exitEnrollments(ctx: MutationCtx, prospectId: Id<"prospects">, reason: string, which: (journey: Doc<"growthJourneys">) => boolean = () => true) {
  for (const state of ["active", "paused"] as const) {
    const rows = await ctx.db
      .query("growthEnrollments")
      .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId).eq("state", state))
      .take(50);
    for (const row of rows) {
      const journey = await ctx.db.get(row.journeyId);
      if (journey && !which(journey)) continue;
      await ctx.db.patch(row._id, { state: "exited", exitReason: reason.slice(0, 200), lease: undefined, updatedAt: Date.now() });
    }
  }
}

/** Enrolls a prospect in every journey this trigger starts, in the journey's published mode. One per occurrence. */
export async function triggerJourneys(ctx: MutationCtx, prospectId: Id<"prospects">, trigger: TriggerKind, occurrence: string) {
  const prospect = await ctx.db.get(prospectId);
  if (!prospect || prospect.mergedInto) return;
  const settings = await growthSettings(ctx);
  if (settings.automation === "off") return;
  const journeys = await ctx.db
    .query("growthJourneys")
    .withIndex("by_trigger", (q) => q.eq("trigger.kind", trigger))
    .take(20);
  const now = Date.now();
  for (const journey of journeys) {
    if (journey.mode === "off" || journey.publishedVersion === undefined) continue;
    const version = await ctx.db
      .query("growthJourneyVersions")
      .withIndex("by_journey", (q) => q.eq("journeyId", journey._id).eq("version", journey.publishedVersion!))
      .first();
    if (!version || !version.steps.length) continue;
    // The global setting can hold everything to a dry run; it can never make a dry-run journey live.
    const mode = journey.mode === "live" && settings.automation === "live" ? "live" : "dry_run";
    const existing = await ctx.db
      .query("growthEnrollments")
      .withIndex("by_occurrence", (q) => q.eq("journeyId", journey._id).eq("prospectId", prospectId).eq("mode", mode).eq("occurrence", occurrence))
      .first();
    if (existing) continue;
    await ctx.db.insert("growthEnrollments", { journeyId: journey._id, version: version.version, prospectId, mode, occurrence, state: "active", stepIndex: 0, nextRunAt: now + version.steps[0].delayMinutes * 60_000, anchorAt: now, enrolledAt: now, updatedAt: now });
  }
}

/** Which journey trigger a stage change is, if any. */
export function triggerOfStage(stage: StageKey): TriggerKind | null {
  switch (stage) {
    case "call_booked":
    case "call_rescheduled":
      return "booked";
    case "call_cancelled":
      return "cancelled";
    case "no_show_rebook":
      return "no_show";
    case "decision_pending":
      return "call_completed";
    case "checkout_sent":
      return "checkout_sent";
    case "customer_paid":
      return "paid";
    default:
      return null;
  }
}

/**
 * Called by lib/prospects/records.ts transition() after a stage change: records the lifecycle event, stops sales
 * journeys that no longer apply, and starts the journeys the new stage triggers.
 */
export async function onStageChanged(ctx: MutationCtx, prospectId: Id<"prospects">, from: StageKey, to: StageKey, at: number, opts: { journeys: boolean } = { journeys: true }) {
  if (to === "customer_paid" || to === "closed_lost") {
    await exitEnrollments(ctx, prospectId, to === "customer_paid" ? "Payment verified: sales journeys stop" : "Opportunity closed", (journey) => !CUSTOMER_TRIGGERS.has(journey.trigger.kind));
    await cancelQueued(ctx, prospectId, to === "customer_paid" ? "Payment verified: sales messages stop" : "Opportunity closed", undefined, { automatedOnly: true });
  }
  if ((from === "call_booked" || from === "call_rescheduled") && to !== "call_booked" && to !== "call_rescheduled") {
    // The call this preparation was for is no longer on the calendar: its journeys stop, and what they queued goes too.
    await exitEnrollments(ctx, prospectId, "The booked call changed", (journey) => journey.trigger.kind === "booked");
    await cancelQueued(ctx, prospectId, "The booked call changed: its preparation is out of date", undefined, { automatedOnly: true, journeys: (journey) => journey.trigger.kind === "booked" });
  }
  if (to === "call_booked" || to === "call_rescheduled") {
    // Booking ends recovery and inquiry sequences.
    await exitEnrollments(ctx, prospectId, "A call was booked", (journey) => journey.trigger.kind === "captured" || journey.trigger.kind === "cancelled" || journey.trigger.kind === "no_show");
    await cancelQueued(ctx, prospectId, "A call was booked: older follow-ups are out of date", undefined, { automatedOnly: true });
  }
  const kind = to === "customer_paid" ? "payment_verified" : to === "checkout_sent" ? "checkout_initiated" : to === "call_booked" ? "call_booked" : to === "call_cancelled" ? "call_cancelled" : to === "no_show_rebook" ? "call_missed" : to === "decision_pending" ? "call_attended" : to === "closed_lost" ? "closed_lost" : null;
  if (kind) await growthEvent(ctx, { key: `${kind}:${prospectId}:${at}`, kind, phase: kind === "payment_verified" || kind === "closed_lost" ? "outcome" : "execution", prospectId, ref: { table: "prospects", id: prospectId }, words: `Stage: ${to.replace(/_/g, " ")}`, at });
  if (!opts.journeys) return;
  const trigger = triggerOfStage(to);
  if (trigger) await triggerJourneys(ctx, prospectId, trigger, `${trigger}:${at}`);
  await ctx.scheduler.runAfter(0, internal.growthJourneys.kick, {});
}

/** A new prospect was captured (any source). */
export async function onCaptured(ctx: MutationCtx, prospectId: Id<"prospects">, opts: { journeys: boolean } = { journeys: true }) {
  const at = Date.now();
  await growthEvent(ctx, { key: `captured:${prospectId}`, kind: "prospect_captured", phase: "execution", prospectId, ref: { table: "prospects", id: prospectId }, words: "Prospect captured", at });
  if (!opts.journeys) return;
  await triggerJourneys(ctx, prospectId, "captured", "captured");
  await ctx.scheduler.runAfter(0, internal.growthJourneys.kick, {});
}
