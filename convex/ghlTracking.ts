/**
 * Funnel tracking from Selestial product activity into the GoHighLevel location that holds the
 * "Selestial Trial" pipeline (docs/marketing/ghl-funnel-tracking.md).
 *
 * Nothing here is on the customer's path. A row is written in the same transaction as the business
 * fact; the send runs afterwards. A GoHighLevel outage never fails signup, checkout, a payment or a
 * booking. The retired prospect CRM sync (convex/prospectSync.ts) is a different location and a
 * different pipeline, and this file never writes there.
 *
 * Events, only when they are real in this codebase:
 *   signup          a company created by its Owner, email verified (companies.create / confirmRegistration)
 *   trial_started   Autumn shows a card-required trial actually running
 *   demo_booked     a calendar webhook accepted the booking
 *   customer        the company's first verified non-zero plan payment
 *   lost            Autumn shows the plan has ended
 *   demo_cancelled  the calendar webhook cancelled the booking
 *   demo_no_show    staff recorded that the attendee did not come
 *
 * Meta StartTrial, Subscribe and Purchase stay on Selestial's own Conversions API
 * (convex/metaConversions.ts). This integration does not send Meta events.
 */
// The presenter demo's network firewall, installed for this function file too (convex/presenterFirewall.test.ts).
import "./lib/presenter/identity";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { journeyOf } from "./lib/acquisition/journey";
import type { Touch } from "./lib/attribution/model";
import { chainTo, currentOf } from "./lib/demo/chain";
import { ghlTrackingConfig, ghlTrackingTransport, mayRecordGhlTracking } from "./lib/ghlTracking/config";
import {
  EVENT_TAGS,
  existingFieldValues,
  matchTrackingFields,
  matchTrialPipeline,
  nextStage,
  normalTrackingEmail,
  opportunityStatus,
  PIPELINE_NAME,
  stageKeyOf,
  trackingFieldPayload,
  type StageKey,
} from "./lib/ghlTracking/model";
import type { GhlTrackingEvent } from "./lib/ghlTracking/schema";
import { ghlRequest, splitName, type GhlConfig } from "./lib/prospects/ghl";

const RETRY_MS = [1, 5, 15, 60, 240].map((m) => m * 60_000);
const SETUP_FRESH_MS = 6 * 3_600_000;

type QueueInput = {
  eventKey: string;
  event: GhlTrackingEvent;
  email: string;
  name?: string | null;
  companyName?: string | null;
  companyId?: Id<"companies">;
  demoBookingId?: Id<"demoBookings">;
  first?: Touch;
  last?: Touch;
  occurredAt: number;
};

/** Writes one outbox row. A repeat of the same event key changes nothing. */
export async function queueGhlTracking(ctx: MutationCtx, input: QueueInput): Promise<boolean> {
  if (!mayRecordGhlTracking()) return false;
  const email = normalTrackingEmail(input.email);
  if (!email) return false;
  const seen = await ctx.db
    .query("ghlTrackingJobs")
    .withIndex("by_event_key", (q) => q.eq("eventKey", input.eventKey))
    .first();
  if (seen) return false;
  const now = Date.now();
  const configured = ghlTrackingConfig() !== null;
  const id = await ctx.db.insert("ghlTrackingJobs", {
    eventKey: input.eventKey.slice(0, 120),
    event: input.event,
    email,
    ...(input.name?.trim() ? { name: input.name.trim().slice(0, 160) } : {}),
    ...(input.companyName?.trim() ? { companyName: input.companyName.trim().slice(0, 160) } : {}),
    ...(input.companyId ? { companyId: input.companyId } : {}),
    ...(input.demoBookingId ? { demoBookingId: input.demoBookingId } : {}),
    ...(input.first ? { first: input.first } : {}),
    ...(input.last ? { last: input.last } : {}),
    occurredAt: input.occurredAt,
    status: configured ? "queued" : "held",
    attempts: 0,
    nextAttemptAt: now,
    createdAt: now,
    updatedAt: now,
  });
  if (configured) await ctx.scheduler.runAfter(0, internal.ghlTracking.run, { jobId: id });
  return true;
}

async function ownerOf(ctx: MutationCtx, companyId: Id<"companies">): Promise<Doc<"members"> | null> {
  const journey = await journeyOf(ctx, companyId);
  if (journey?.ownerMemberId) {
    const member = await ctx.db.get(journey.ownerMemberId);
    if (member) return member;
  }
  const members = await ctx.db
    .query("members")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(20);
  return members.find((row) => row.role === "owner" && row.status === "active") ?? members[0] ?? null;
}

/** A verified Owner created a company. */
export async function queueGhlSignup(ctx: MutationCtx, companyId: Id<"companies">, occurredAt: number): Promise<void> {
  const company = await ctx.db.get(companyId);
  const owner = await ownerOf(ctx, companyId);
  if (!company || !owner) return;
  const journey = await journeyOf(ctx, companyId);
  await queueGhlTracking(ctx, {
    eventKey: `signup_${companyId}`,
    event: "signup",
    email: owner.email,
    name: owner.name,
    companyName: company.name,
    companyId,
    first: journey?.first,
    last: journey?.last,
    occurredAt,
  });
}

/** Autumn showed a card-required trial running. */
export async function queueGhlTrial(ctx: MutationCtx, companyId: Id<"companies">, occurredAt: number): Promise<void> {
  const company = await ctx.db.get(companyId);
  const owner = await ownerOf(ctx, companyId);
  if (!company || !owner) return;
  const journey = await journeyOf(ctx, companyId);
  await queueGhlTracking(ctx, {
    eventKey: `trial_${companyId}`,
    event: "trial_started",
    email: owner.email,
    name: owner.name,
    companyName: company.name,
    companyId,
    first: journey?.first,
    last: journey?.last,
    occurredAt,
  });
}

/** The company's first verified plan payment. */
export async function queueGhlCustomer(ctx: MutationCtx, companyId: Id<"companies">, occurredAt: number): Promise<void> {
  const company = await ctx.db.get(companyId);
  const owner = await ownerOf(ctx, companyId);
  if (!company || !owner) return;
  const journey = await journeyOf(ctx, companyId);
  await queueGhlTracking(ctx, {
    eventKey: `customer_${companyId}`,
    event: "customer",
    email: owner.email,
    name: owner.name,
    companyName: company.name,
    companyId,
    first: journey?.first,
    last: journey?.last,
    occurredAt,
  });
}

/** Autumn showed the plan has ended. */
export async function queueGhlLost(ctx: MutationCtx, companyId: Id<"companies">, occurredAt: number, ref: string): Promise<void> {
  const company = await ctx.db.get(companyId);
  const owner = await ownerOf(ctx, companyId);
  if (!company || !owner) return;
  const journey = await journeyOf(ctx, companyId);
  await queueGhlTracking(ctx, {
    eventKey: `lost_${companyId}_${ref}`.slice(0, 120),
    event: "lost",
    email: owner.email,
    name: owner.name,
    companyName: company.name,
    companyId,
    first: journey?.first,
    last: journey?.last,
    occurredAt,
  });
}

/**
 * A demo booking the calendar confirmed, cancelled, or whose attendee no-show staff recorded.
 * Attribution comes from the booking's own campaign visits. A booking with no email is left alone.
 */
export async function queueGhlFromBooking(ctx: MutationCtx, row: Doc<"demoBookings">, kind: "booked" | "cancelled" | "no_show"): Promise<void> {
  const current = await currentOf(ctx, row);
  const chain = await chainTo(ctx, current);
  const root = chain[0] ?? current;
  const email = current.attendeeEmail ?? root.attendeeEmail;
  if (!email) return;
  const touches = current.touches ?? root.touches;
  const first = touches?.first;
  const last = touches?.last ?? touches?.first;
  if (kind === "booked") {
    if (current.status !== "accepted" || current.verifiedAt === undefined) return;
    await queueGhlTracking(ctx, {
      eventKey: `demo_booked_${root.uid}`,
      event: "demo_booked",
      email,
      name: current.attendeeName ?? root.attendeeName,
      companyId: current.companyId ?? root.companyId,
      demoBookingId: current._id,
      first,
      last,
      occurredAt: current.verifiedAt ?? Date.now(),
    });
    return;
  }
  if (kind === "cancelled") {
    if (current.status !== "cancelled") return;
    await queueGhlTracking(ctx, {
      eventKey: `demo_cancelled_${current.uid}`,
      event: "demo_cancelled",
      email,
      name: current.attendeeName,
      companyId: current.companyId,
      demoBookingId: current._id,
      first,
      last,
      occurredAt: current.updatedAt,
    });
    return;
  }
  if (current.attended !== false || current.absence !== "attendee") return;
  await queueGhlTracking(ctx, {
    eventKey: `demo_no_show_${current._id}`,
    event: "demo_no_show",
    email,
    name: current.attendeeName,
    companyId: current.companyId,
    demoBookingId: current._id,
    first,
    last,
    occurredAt: current.attendedAt ?? Date.now(),
  });
}

export const claim = internalMutation({
  args: { jobId: v.id("ghlTrackingJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) return null;
    const now = Date.now();
    const due = ((job.status === "queued" || job.status === "retry" || job.status === "held") && job.nextAttemptAt <= now) || (job.status === "working" && job.updatedAt < now - 10 * 60_000);
    if (!due) return null;
    if (!ghlTrackingConfig()) {
      await ctx.db.patch(job._id, { status: "held", lastError: "GHL_TRACKING_TOKEN or GHL_TRACKING_LOCATION_ID isn't set on this backend.", updatedAt: now });
      return null;
    }
    await ctx.db.patch(job._id, { status: "working", attempts: job.attempts + 1, updatedAt: now });
    return { claimedAt: now };
  },
});

export const material = internalQuery({
  args: { jobId: v.id("ghlTrackingJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) return null;
    const link = await ctx.db
      .query("ghlTrackingLinks")
      .withIndex("by_email", (q) => q.eq("email", job.email))
      .first();
    const setup = await ctx.db.query("ghlTrackingSetup").first();
    return { job, link, setup };
  },
});

export const saveSetup = internalMutation({
  args: { pipelineId: v.union(v.string(), v.null()), stageIds: v.record(v.string(), v.string()), fieldIds: v.record(v.string(), v.string()), missing: v.array(v.string()) },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("ghlTrackingSetup").first();
    const fields = { pipelineId: args.pipelineId ?? undefined, stageIds: args.stageIds, fieldIds: args.fieldIds, missing: args.missing, checkedAt: Date.now() };
    if (existing) await ctx.db.patch(existing._id, fields);
    else await ctx.db.insert("ghlTrackingSetup", fields);
  },
});

export const settle = internalMutation({
  args: {
    jobId: v.id("ghlTrackingJobs"),
    claimedAt: v.number(),
    outcome: v.union(
      v.object({ kind: v.literal("completed"), ghlContactId: v.optional(v.string()), ghlOpportunityId: v.optional(v.string()), stage: v.optional(v.string()) }),
      v.object({ kind: v.literal("needs_attention"), error: v.string() }),
      v.object({ kind: v.literal("retry"), error: v.string() }),
    ),
  },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.status !== "working") return;
    const now = Date.now();
    const outcome = args.outcome;
    if (outcome.kind === "completed") {
      await ctx.db.patch(job._id, { status: "completed", ghlContactId: outcome.ghlContactId, ghlOpportunityId: outcome.ghlOpportunityId, lastError: undefined, updatedAt: now });
      const link = await ctx.db
        .query("ghlTrackingLinks")
        .withIndex("by_email", (q) => q.eq("email", job.email))
        .first();
      const fields = {
        email: job.email,
        ...(outcome.ghlContactId ? { ghlContactId: outcome.ghlContactId } : {}),
        ...(outcome.ghlOpportunityId ? { ghlOpportunityId: outcome.ghlOpportunityId } : {}),
        ...(outcome.stage ? { stage: outcome.stage } : {}),
        updatedAt: now,
      };
      if (link) await ctx.db.patch(link._id, fields);
      else await ctx.db.insert("ghlTrackingLinks", fields);
      return;
    }
    if (outcome.kind === "needs_attention") {
      await ctx.db.patch(job._id, { status: "needs_attention", lastError: outcome.error.slice(0, 400), updatedAt: now });
      return;
    }
    const delay = RETRY_MS[job.attempts - 1];
    if (delay === undefined) {
      await ctx.db.patch(job._id, { status: "failed", lastError: `Gave up after ${job.attempts} tries: ${outcome.error}`.slice(0, 400), updatedAt: now });
      return;
    }
    await ctx.db.patch(job._id, { status: "retry", nextAttemptAt: now + delay, lastError: outcome.error.slice(0, 400), updatedAt: now });
    await ctx.scheduler.runAfter(delay, internal.ghlTracking.run, { jobId: job._id });
  },
});

type Setup = { pipelineId: string | null; stageIds: Record<string, string>; fieldIds: Record<string, string>; missing: string[] };

async function readSetup(config: GhlConfig): Promise<Setup | { error: string }> {
  const fetcher = ghlTrackingTransport();
  const pipelines = await ghlRequest<{ pipelines?: { id: string; name: string; stages?: { id: string; name: string }[] }[] }>(config, "GET", "/opportunities/pipelines", { query: { locationId: config.locationId } }, fetcher);
  if (pipelines.kind !== "ok") return { error: pipelines.message };
  const pipeline = matchTrialPipeline(pipelines.data.pipelines ?? []);
  const fields = await ghlRequest<{ customFields?: { id: string; name?: string; fieldKey?: string }[] }>(config, "GET", `/locations/${config.locationId}/customFields`, { query: { model: "contact" } }, fetcher);
  if (fields.kind !== "ok") return { error: fields.message };
  const matched = matchTrackingFields(fields.data.customFields ?? []);
  return {
    pipelineId: pipeline.pipelineId,
    stageIds: pipeline.stageIds as Record<string, string>,
    fieldIds: matched.ids as Record<string, string>,
    missing: [...pipeline.missing, ...matched.missing.map((key) => `custom field "${key}"`)],
  };
}

type ContactRead = { id?: string; customFields?: { id?: string; value?: unknown; fieldValue?: unknown; field_value?: unknown }[] };

export const run = internalAction({
  args: { jobId: v.id("ghlTrackingJobs") },
  handler: async (ctx, args): Promise<string> => {
    const claimed = await ctx.runMutation(internal.ghlTracking.claim, { jobId: args.jobId });
    if (!claimed) return "not_due";
    const settle = (outcome: { kind: "completed"; ghlContactId?: string; ghlOpportunityId?: string; stage?: string } | { kind: "needs_attention"; error: string } | { kind: "retry"; error: string }) =>
      ctx.runMutation(internal.ghlTracking.settle, { jobId: args.jobId, claimedAt: claimed.claimedAt, outcome });
    const config = ghlTrackingConfig();
    if (!config) {
      await settle({ kind: "needs_attention", error: "GoHighLevel tracking isn't connected: set GHL_TRACKING_TOKEN and GHL_TRACKING_LOCATION_ID on the Convex backend." });
      return "not_configured";
    }
    const material = await ctx.runQuery(internal.ghlTracking.material, { jobId: args.jobId });
    if (!material) return "missing";
    const fetcher = ghlTrackingTransport();
    let setup: Setup = {
      pipelineId: material.setup?.pipelineId ?? null,
      stageIds: material.setup?.stageIds ?? {},
      fieldIds: material.setup?.fieldIds ?? {},
      missing: material.setup?.missing ?? [],
    };
    if (!material.setup || Date.now() - material.setup.checkedAt > SETUP_FRESH_MS || !setup.pipelineId) {
      const read = await readSetup(config);
      if ("error" in read) {
        await settle({ kind: "retry", error: read.error });
        return "retry";
      }
      setup = read;
      await ctx.runMutation(internal.ghlTracking.saveSetup, read);
    }
    if (!setup.pipelineId || setup.missing.some((row) => row.startsWith("pipeline") || row.startsWith("stage"))) {
      await settle({ kind: "needs_attention", error: `The "${PIPELINE_NAME}" pipeline isn't ready: ${setup.missing.slice(0, 6).join(", ") || "pipeline not found"}.` });
      return "pipeline_missing";
    }

    const job = material.job;
    const found = await ghlRequest<{ contact?: ContactRead | null }>(config, "GET", "/contacts/search/duplicate", { query: { locationId: config.locationId, email: job.email } }, fetcher);
    if (found.kind !== "ok" && found.kind !== "not_found") {
      await settle(found.kind === "unauthorized" ? { kind: "needs_attention", error: found.message } : { kind: "retry", error: found.message });
      return found.kind;
    }
    const existingContact = found.kind === "ok" ? found.data.contact : null;
    const existingValues = existingFieldValues(existingContact?.customFields);
    const customFields = trackingFieldPayload({
      event: job.event,
      occurredAt: job.occurredAt,
      first: job.first,
      last: job.last,
      ids: setup.fieldIds,
      existing: existingValues,
    });
    const upsert = await ghlRequest<{ contact?: { id?: string } }>(config, "POST", "/contacts/upsert", {
      body: {
        locationId: config.locationId,
        email: job.email,
        ...splitName(job.name),
        ...(job.name ? { name: job.name } : {}),
        ...(job.companyName ? { companyName: job.companyName } : {}),
        source: "Selestial SaaS",
        ...(customFields.length ? { customFields } : {}),
      },
    }, fetcher);
    if (upsert.kind !== "ok") {
      await settle(upsert.kind === "unauthorized" ? { kind: "needs_attention", error: upsert.message } : { kind: "retry", error: upsert.message });
      return upsert.kind;
    }
    const contactId = upsert.data.contact?.id ?? existingContact?.id ?? material.link?.ghlContactId;
    if (!contactId) {
      await settle({ kind: "retry", error: "GoHighLevel didn't return a contact id." });
      return "retry";
    }
    const tags = EVENT_TAGS[job.event];
    const tagged = await ghlRequest(config, "POST", `/contacts/${contactId}/tags`, { body: { tags: [...tags] } }, fetcher);
    if (tagged.kind !== "ok") {
      await settle(tagged.kind === "unauthorized" ? { kind: "needs_attention", error: tagged.message } : { kind: "retry", error: tagged.message });
      return tagged.kind;
    }

    const currentStage = (material.link?.stage as StageKey | undefined) ?? null;
    let opportunityId = material.link?.ghlOpportunityId;
    let stageIdOnOpp: string | undefined;
    if (!opportunityId) {
      const search = await ghlRequest<{ opportunities?: { id: string; pipelineStageId?: string }[] }>(config, "GET", "/opportunities/search", { query: { location_id: config.locationId, pipeline_id: setup.pipelineId, contact_id: contactId } }, fetcher);
      if (search.kind !== "ok") {
        await settle({ kind: "retry", error: search.message });
        return "retry";
      }
      opportunityId = search.data.opportunities?.[0]?.id;
      stageIdOnOpp = search.data.opportunities?.[0]?.pipelineStageId;
    }
    const knownStage = currentStage ?? stageKeyOf(stageIdOnOpp, setup.stageIds as Partial<Record<StageKey, string>>);
    const stage = nextStage(knownStage, job.event);
    if (!stage) {
      await settle({ kind: "completed", ghlContactId: contactId, ghlOpportunityId: opportunityId, stage: knownStage ?? undefined });
      return "completed";
    }
    const pipelineStageId = setup.stageIds[stage];
    if (!pipelineStageId) {
      await settle({ kind: "needs_attention", error: `Contact synced. Stage "${stage}" is missing on "${PIPELINE_NAME}".` });
      return "stage_missing";
    }
    const body = {
      pipelineId: setup.pipelineId,
      pipelineStageId,
      status: opportunityStatus(stage),
      name: `${job.companyName ?? job.name ?? job.email} — Selestial`,
      contactId,
    };
    const opp = opportunityId
      ? await ghlRequest<{ opportunity?: { id?: string } }>(config, "PUT", `/opportunities/${opportunityId}`, { body: { pipelineId: body.pipelineId, pipelineStageId: body.pipelineStageId, status: body.status, name: body.name } }, fetcher)
      : await ghlRequest<{ opportunity?: { id?: string } }>(config, "POST", "/opportunities/", { body: { ...body, locationId: config.locationId } }, fetcher);
    if (opp.kind !== "ok") {
      await settle(opp.kind === "unauthorized" ? { kind: "needs_attention", error: opp.message } : { kind: "retry", error: opp.message });
      return opp.kind;
    }
    await settle({ kind: "completed", ghlContactId: contactId, ghlOpportunityId: opportunityId ?? opp.data.opportunity?.id, stage });
    return "completed";
  },
});

/** Held, retrying and interrupted jobs. Nothing is sent while the credentials are unset. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!ghlTrackingConfig()) return 0;
    const now = Date.now();
    const due = [
      ...(await ctx.db.query("ghlTrackingJobs").withIndex("by_status_next", (q) => q.eq("status", "held")).take(20)),
      ...(await ctx.db.query("ghlTrackingJobs").withIndex("by_status_next", (q) => q.eq("status", "queued").lte("nextAttemptAt", now)).take(20)),
      ...(await ctx.db.query("ghlTrackingJobs").withIndex("by_status_next", (q) => q.eq("status", "retry").lte("nextAttemptAt", now)).take(20)),
      ...(await ctx.db.query("ghlTrackingJobs").withIndex("by_status_next", (q) => q.eq("status", "working")).take(20)),
    ];
    let started = 0;
    for (const job of due) {
      if (job.status === "working" && job.updatedAt >= now - 10 * 60_000) continue;
      if (job.status === "held") await ctx.db.patch(job._id, { status: "queued", nextAttemptAt: now, lastError: undefined, updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.ghlTracking.run, { jobId: job._id });
      started += 1;
    }
    return started;
  },
});
