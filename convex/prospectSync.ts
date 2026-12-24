/**
 * The GoHighLevel outbox for Selestial's own prospects (convex/lib/prospects/ghl.ts has the API facts).
 *
 *   One live job per prospect. A job reads the prospect as it is when it runs, so many changes become one sync.
 *   Contact: upserted by email (GHL matches its own duplicates), with only non-empty custom field values.
 *   Opportunity: one per prospect, created once (after searching for an existing one on the contact) and updated
 *   in place on every later change, so reschedules and repeated webhooks never create another.
 *   States: queued → working → completed, or needs_attention (configuration missing: nothing to retry until fixed),
 *   or failed after the retries. Staff see every state in Acquisition › Integration issues.
 */
// The presenter demo's network firewall, installed for this function file too (convex/presenterFirewall.test.ts).
import "./lib/presenter/identity";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { answerLabel, CATEGORY_WORDS } from "./lib/prospects/scoring";
import { customFieldPayload, GHL_CUSTOM_FIELDS, ghlConfig, ghlRequest, matchFields, matchPipeline, splitName, type GhlConfig, type GhlFieldKey } from "./lib/prospects/ghl";
import { touchLabel } from "./lib/attribution/model";
import { growthSettings } from "./lib/growth/records";
import { ensureSettings, noteHealth, settingsOf } from "./lib/prospects/records";
import type { StageKey } from "./lib/prospects/pipeline";

const RETRY_MS = [1, 5, 15, 60, 240].map((m) => m * 60_000);
const SETUP_FRESH_MS = 6 * 3_600_000;

export const claim = internalMutation({
  args: { jobId: v.id("acquisitionSyncJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) return null;
    const now = Date.now();
    const due = (job.state === "queued" && job.nextAttemptAt <= now) || (job.state === "working" && job.updatedAt < now - 10 * 60_000);
    if (!due) return null;
    // Queued before GoHighLevel was retired: closed unsent, as retiring it by hand does (convex/growthSettings.ts).
    if ((await growthSettings(ctx)).ghl === "retired") {
      await ctx.db.patch(job._id, { state: "completed", lastError: "GoHighLevel retired for Selestial's own acquisition", completedAt: now, updatedAt: now });
      return null;
    }
    await ctx.db.patch(job._id, { state: "working", attempts: job.attempts + 1, updatedAt: now });
    await ctx.db.patch(job.prospectId, { syncState: "working" });
    return { claimedAt: now };
  },
});

export const material = internalQuery({
  args: { jobId: v.id("acquisitionSyncJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) return null;
    const prospect = await ctx.db.get(job.prospectId);
    if (!prospect) return null;
    const appointment = prospect.currentAppointmentId ? await ctx.db.get(prospect.currentAppointmentId) : null;
    const owner = prospect.ownerStaffId ? await ctx.db.get(prospect.ownerStaffId) : null;
    const company = prospect.accountCompanyId ? await ctx.db.get(prospect.accountCompanyId) : null;
    const settings = await settingsOf(ctx);
    return { job, prospect, appointment, ownerName: owner?.name ?? owner?.email ?? null, companyName: company?.name ?? null, settings };
  },
});

export const saveSetup = internalMutation({
  args: { pipelineId: v.union(v.string(), v.null()), stageIds: v.record(v.string(), v.string()), fieldIds: v.record(v.string(), v.string()), missing: v.array(v.string()) },
  handler: async (ctx, args) => {
    const settings = await ensureSettings(ctx);
    await ctx.db.patch(settings._id, { ghlPipelineId: args.pipelineId ?? undefined, ghlStageIds: args.stageIds, ghlFieldIds: args.fieldIds, ghlMissing: args.missing, ghlCheckedAt: Date.now(), updatedAt: Date.now() });
  },
});

export const settle = internalMutation({
  args: {
    jobId: v.id("acquisitionSyncJobs"),
    claimedAt: v.number(),
    outcome: v.union(v.object({ kind: v.literal("completed"), ghlContactId: v.optional(v.string()), ghlOpportunityId: v.optional(v.string()) }), v.object({ kind: v.literal("needs_attention"), error: v.string() }), v.object({ kind: v.literal("retry"), error: v.string() })),
  },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.state !== "working") return;
    const now = Date.now();
    const o = args.outcome;
    if (o.kind === "completed") {
      const prospect = await ctx.db.get(job.prospectId);
      await ctx.db.patch(job.prospectId, { ...(o.ghlContactId && !prospect?.ghlContactId ? { ghlContactId: o.ghlContactId } : {}), ...(o.ghlOpportunityId && !prospect?.ghlOpportunityId ? { ghlOpportunityId: o.ghlOpportunityId } : {}), lastSyncedAt: now, syncState: "completed", syncError: undefined });
      // A change made while this job was working gets its own run.
      if (job.requestedAt > args.claimedAt) {
        await ctx.db.patch(job._id, { state: "queued", nextAttemptAt: now, attempts: 0, lastError: undefined, updatedAt: now });
        await ctx.scheduler.runAfter(0, internal.prospectSync.run, { jobId: job._id });
      } else await ctx.db.patch(job._id, { state: "completed", completedAt: now, lastError: undefined, updatedAt: now });
      await noteHealth(ctx, "ghl", { ok: true });
      return;
    }
    if (o.kind === "needs_attention") {
      await ctx.db.patch(job._id, { state: "needs_attention", lastError: o.error.slice(0, 400), updatedAt: now });
      await ctx.db.patch(job.prospectId, { syncState: "needs_attention", syncError: o.error.slice(0, 400) });
      await noteHealth(ctx, "ghl", { ok: false, error: o.error });
      return;
    }
    const delay = RETRY_MS[job.attempts - 1];
    if (delay === undefined) {
      await ctx.db.patch(job._id, { state: "failed", lastError: `Gave up after ${job.attempts} tries: ${o.error}`.slice(0, 400), updatedAt: now });
      await ctx.db.patch(job.prospectId, { syncState: "failed", syncError: o.error.slice(0, 400) });
    } else {
      await ctx.db.patch(job._id, { state: "queued", nextAttemptAt: now + delay, lastError: o.error.slice(0, 400), updatedAt: now });
      await ctx.scheduler.runAfter(delay, internal.prospectSync.run, { jobId: job._id });
    }
    await noteHealth(ctx, "ghl", { ok: false, error: o.error });
  },
});

type Setup = { pipelineId: string | null; stageIds: Record<string, string>; fieldIds: Record<string, string>; missing: string[] };

/** Reads the account's pipeline, stages and custom fields, and (only when asked) creates the missing fields. */
export async function readSetup(config: GhlConfig, create: boolean): Promise<Setup | { error: string }> {
  const pipelines = await ghlRequest<{ pipelines?: { id: string; name: string; stages?: { id: string; name: string }[] }[] }>(config, "GET", "/opportunities/pipelines", { query: { locationId: config.locationId } });
  if (pipelines.kind !== "ok") return { error: pipelines.message };
  const pipeline = matchPipeline(pipelines.data.pipelines ?? []);
  const fields = await ghlRequest<{ customFields?: { id: string; name?: string; fieldKey?: string }[] }>(config, "GET", `/locations/${config.locationId}/customFields`, { query: { model: "contact" } });
  if (fields.kind !== "ok") return { error: fields.message };
  let matched = matchFields(fields.data.customFields ?? []);
  if (create && matched.missing.length) {
    for (const key of matched.missing) {
      const def = GHL_CUSTOM_FIELDS.find((f) => f.key === key)!;
      const made = await ghlRequest<{ customField?: { id: string; name?: string; fieldKey?: string } }>(config, "POST", `/locations/${config.locationId}/customFields`, { body: { name: def.name, dataType: "TEXT", model: "contact" } });
      if (made.kind !== "ok") return { error: `Creating "${def.name}": ${made.message}` };
    }
    const again = await ghlRequest<{ customFields?: { id: string; name?: string; fieldKey?: string }[] }>(config, "GET", `/locations/${config.locationId}/customFields`, { query: { model: "contact" } });
    if (again.kind !== "ok") return { error: again.message };
    matched = matchFields(again.data.customFields ?? []);
  }
  return { pipelineId: pipeline.pipelineId, stageIds: pipeline.stageIds as Record<string, string>, fieldIds: matched.ids as Record<string, string>, missing: [...pipeline.missing, ...matched.missing.map((key) => `custom field "${GHL_CUSTOM_FIELDS.find((f) => f.key === key)!.name}"`)] };
}

export const refreshSetup = internalAction({
  args: { create: v.boolean() },
  handler: async (ctx, args): Promise<string> => {
    const config = ghlConfig();
    if (!config) {
      await ctx.runMutation(internal.prospects.healthNoted, { provider: "ghl", error: "GHL_PRIVATE_INTEGRATION_TOKEN or GHL_LOCATION_ID isn't set on this backend." });
      return "not_configured";
    }
    const setup = await readSetup(config, args.create);
    if ("error" in setup) {
      await ctx.runMutation(internal.prospects.healthNoted, { provider: "ghl", error: setup.error });
      return "error";
    }
    await ctx.runMutation(internal.prospectSync.saveSetup, setup);
    await ctx.runMutation(internal.prospects.healthNoted, { provider: "ghl" });
    return setup.missing.length ? "missing" : "ok";
  },
});

const when = (at: number | undefined | null, zone?: string | null) => {
  if (!at) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: zone ?? "UTC", timeZoneName: "short" }).format(new Date(at));
  } catch {
    return new Date(at).toISOString();
  }
};

/** The custom field values for a prospect. Empty values are dropped later, never sent as blanks. */
export function fieldValues(p: Doc<"prospects">, appointment: Doc<"prospectAppointments"> | null, ownerName: string | null, companyName: string | null): Partial<Record<GhlFieldKey, string | number | null>> {
  const q = p.qualification;
  return {
    operational_constraint: answerLabel("time_drain", q?.answers.time_drain),
    cleaner_count: answerLabel("team_size", q?.answers.team_size),
    current_platform: answerLabel("current_system", q?.answers.current_system),
    qualification_status: q?.status ?? null,
    qualification_score: q?.score ?? null,
    qualification_category: q?.category ? CATEGORY_WORDS[q.category] : null,
    scoring_version: q?.version ?? null,
    hiring_focused: q ? (q.flags.hiringFocused ? "Yes" : "No") : null,
    large_team: q ? (q.flags.largeTeam ? "Yes" : "No") : null,
    recommended_agents: p.recommendedAgents?.join(", ") ?? null,
    scheduling_provider: appointment?.provider ?? p.schedulingProvider ?? null,
    provider_contact_id: appointment?.provider === "ghl" ? (p.ghlContactId ?? null) : (p.iclosedContactId ?? null),
    appointment_id: appointment?.providerAppointmentId ?? null,
    appointment_time: when(appointment?.startAt, appointment?.timeZone),
    appointment_status: p.schedulingStatus === "none" ? null : p.schedulingStatus,
    appointment_host: appointment?.hostName ?? null,
    booked_at: when(appointment?.bookedAt),
    first_touch: touchLabel(p.first),
    last_touch: touchLabel(p.last),
    landing_page: p.landingPage ?? p.first?.landing ?? null,
    utm_campaign: p.last?.campaign ?? p.first?.campaign ?? null,
    utm_adset: p.last?.term ?? p.first?.term ?? null,
    utm_ad: p.last?.content ?? p.first?.content ?? null,
    call_outcome: p.callOutcome ?? null,
    objections: p.objections ?? null,
    next_action: p.nextAction ?? null,
    next_action_owner: ownerName,
    next_action_due: when(p.nextActionDueAt),
    checkout_reference: p.checkoutRef ?? null,
    subscription_status: p.subscriptionStatus ?? null,
    selestial_account: companyName,
    last_sync: new Date().toISOString(),
  };
}

const GHL_STATUS: Record<Doc<"prospects">["opportunityStatus"], "open" | "won" | "lost"> = { open: "open", won: "won", lost: "lost" };

export const run = internalAction({
  args: { jobId: v.id("acquisitionSyncJobs") },
  handler: async (ctx, args): Promise<string> => {
    const claimed = await ctx.runMutation(internal.prospectSync.claim, { jobId: args.jobId });
    if (!claimed) return "not_due";
    const settle = (outcome: { kind: "completed"; ghlContactId?: string; ghlOpportunityId?: string } | { kind: "needs_attention"; error: string } | { kind: "retry"; error: string }) => ctx.runMutation(internal.prospectSync.settle, { jobId: args.jobId, claimedAt: claimed.claimedAt, outcome });
    const config = ghlConfig();
    if (!config) {
      await settle({ kind: "needs_attention", error: "GoHighLevel isn't connected: set GHL_PRIVATE_INTEGRATION_TOKEN and GHL_LOCATION_ID on the Convex backend." });
      return "not_configured";
    }
    const m = await ctx.runQuery(internal.prospectSync.material, { jobId: args.jobId });
    if (!m) return "missing";
    let setup: Setup = { pipelineId: m.settings?.ghlPipelineId ?? null, stageIds: m.settings?.ghlStageIds ?? {}, fieldIds: m.settings?.ghlFieldIds ?? {}, missing: m.settings?.ghlMissing ?? [] };
    if (!m.settings?.ghlCheckedAt || Date.now() - m.settings.ghlCheckedAt > SETUP_FRESH_MS || !setup.pipelineId) {
      const read = await readSetup(config, false);
      if ("error" in read) {
        await settle({ kind: "retry", error: read.error });
        return "retry";
      }
      setup = read;
      await ctx.runMutation(internal.prospectSync.saveSetup, read);
    }
    const p = m.prospect;
    if (!p.email && !p.phone && !p.ghlContactId) {
      await settle({ kind: "needs_attention", error: "This prospect has no email or phone, so GoHighLevel can't match a contact." });
      return "no_identity";
    }
    const contact = await ghlRequest<{ contact?: { id?: string } }>(config, "POST", "/contacts/upsert", {
      body: {
        locationId: config.locationId,
        ...(p.email ? { email: p.email } : {}),
        ...(p.phone ? { phone: p.phone } : {}),
        ...splitName(p.name),
        ...(p.name ? { name: p.name } : {}),
        ...(p.company ? { companyName: p.company } : {}),
        ...(p.website ? { website: p.website } : {}),
        ...(p.timeZone ? { timezone: p.timeZone } : {}),
        source: "Selestial acquisition",
        tags: ["selestial-acquisition", ...(p.stage === "customer_paid" ? ["selestial-customer"] : [])],
        // An opt-out is applied at once, whatever the stage.
        ...(p.unsubscribedAt !== undefined ? { dnd: true } : {}),
        customFields: customFieldPayload(fieldValues(p, m.appointment, m.ownerName, m.companyName), setup.fieldIds as Partial<Record<GhlFieldKey, string>>),
      },
    });
    if (contact.kind !== "ok") {
      if (contact.kind === "unauthorized") await settle({ kind: "needs_attention", error: contact.message });
      else await settle({ kind: "retry", error: contact.message });
      return contact.kind;
    }
    const contactId = contact.data.contact?.id ?? p.ghlContactId;
    if (!contactId) {
      await settle({ kind: "retry", error: "GoHighLevel didn't return a contact id." });
      return "retry";
    }
    const stageId = setup.stageIds[p.stage as StageKey];
    if (!setup.pipelineId || !stageId) {
      await settle({ kind: "needs_attention", error: `Contact synced. The opportunity is waiting on GHL setup: ${setup.missing.slice(0, 4).join(", ") || "pipeline stages not found"}.` });
      return "pipeline_missing";
    }
    const body = { pipelineId: setup.pipelineId, pipelineStageId: stageId, status: GHL_STATUS[p.opportunityStatus], name: `${p.company ?? p.name ?? p.email ?? "Prospect"} — Selestial`, contactId };
    let opportunityId: string | undefined = p.ghlOpportunityId;
    if (!opportunityId) {
      const found = await ghlRequest<{ opportunities?: { id: string }[] }>(config, "GET", "/opportunities/search", { query: { location_id: config.locationId, pipeline_id: setup.pipelineId, contact_id: contactId } });
      if (found.kind !== "ok") {
        await settle({ kind: "retry", error: found.message });
        return "retry";
      }
      opportunityId = found.data.opportunities?.[0]?.id;
    }
    const opp = opportunityId
      ? await ghlRequest<{ opportunity?: { id?: string } }>(config, "PUT", `/opportunities/${opportunityId}`, { body: { pipelineId: body.pipelineId, pipelineStageId: body.pipelineStageId, status: body.status, name: body.name } })
      : await ghlRequest<{ opportunity?: { id?: string } }>(config, "POST", "/opportunities/", { body: { ...body, locationId: config.locationId } });
    if (opp.kind !== "ok") {
      await settle(opp.kind === "unauthorized" ? { kind: "needs_attention", error: opp.message } : { kind: "retry", error: opp.message });
      return opp.kind;
    }
    await settle({ kind: "completed", ghlContactId: contactId, ghlOpportunityId: opportunityId ?? opp.data.opportunity?.id });
    return "completed";
  },
});

export type SyncJobId = Id<"acquisitionSyncJobs">;
