/**
 * Quality reading the phone platforms a company already uses, and what it does with what arrives.
 *
 * Quo: Quality reads through the company's one Quo connection (convex/quo.ts): the same key, the same
 * numbers, the same signed webhook. The Owner turns reading on here; Quality then checks what the workspace
 * actually allows (calls, transcripts, Quo's summaries) and records each capability as checked, never assumed.
 * The shared webhook adds call events only while Quality reads, and lib/quo/events.ts passes calls and incoming
 * texts to Quality (lib/quality/comms/quoBridge.ts). A bounded poll every ten minutes catches what the webhook
 * missed, including transcripts that arrive after the call and revisions. Nothing before the chosen start date
 * is read. Nothing is sent, recorded or changed at Quo.
 *
 * Each item becomes a keyed run that links it to a visit only on evidence, reads it by rules, and hands a
 * concern to the visit's quality case. A refused key, an outage or a disconnected Quo connection is shown with
 * what to do, and reading resumes when it clears.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { owned } from "./lib/access";
import { quoConnectionOf } from "./lib/quo/route";
import { publicIdFor } from "./lib/sales/links";
import { applyTranscripts, ingestCall, LOOKBACK, markUnavailable } from "./lib/quality/comms/ingest";
import { decideAssociation } from "./lib/quality/comms/match";
import { extractFromMessage, extractFromSegments, extractFromSummary, isRepeat, type Extract } from "./lib/quality/comms/extract";
import { QuoError, quoClient } from "./lib/quality/comms/quo";
import { agentState, finishRun, leaseRun } from "./lib/quality/runs";
import { qualitySettings } from "./lib/quality/settings";
import { onConcern, reviewVisit } from "./lib/quality/workflow";
import { addEntry } from "./lib/quality/cases";
import { DAY, MINUTE, QUALITY, SYSTEM } from "./lib/quality/words";
import { keyFor } from "./quo";

const { managerMutation, managerQuery, ownerMutation } = entitledBuilders({ agent: "quality" });

const UNKNOWN_CAPABILITIES = { readMessages: "unknown", readThreads: "not_used", readCallMetadata: "unknown", readTranscripts: "unknown", readSummaries: "unknown", recordings: "not_used", webhooks: "unknown", send: "not_used" } as const;

/** A call as stored: Quo's own web link to it is not kept. */
function withoutLink<T extends { link?: unknown }>(call: T): Omit<T, "link"> {
  const copy = { ...call };
  delete copy.link;
  return copy;
}

const numbersOf = (quo: Doc<"quoConnections">) => quo.selected.map((n) => ({ id: n.id, number: n.phoneNumber, ...(n.name ? { name: n.name } : {}) }));

// ── Reading Quo through the company's one Quo connection ─────────────────────────────────────────

/** The Owner turns Quality's reading on for the company's Quo connection. There is no second key to paste. */
export const startQuoReading = ownerMutation({
  args: { readDays: v.number() },
  handler: async (ctx, args) => {
    if (![0, 7, 30].includes(args.readDays)) throw userError("Choose to read from now, or from 7 or 30 days back.");
    const quo = await quoConnectionOf(ctx, ctx.companyId);
    if (!quo || quo.status === "disconnected") throw userError("Connect Quo first in Settings › Integrations › Quo. Quality reads calls through that same connection.");
    if (!quo.selected.length) throw userError("Choose the Quo numbers Selestial may use in Settings › Integrations › Quo first. Quality reads calls on those numbers.");
    const now = Date.now();
    const existing = (await ctx.db.query("qualityConnections").withIndex("by_company_provider", (q) => q.eq("companyId", ctx.companyId).eq("provider", "quo")).take(5)).find((c) => c.status !== "disconnected");
    const fields = { quoConnectionId: quo._id, status: "checking" as const, numbers: numbersOf(quo), problem: undefined, failures: 0 };
    const connectionId = existing
      ? (await ctx.db.patch(existing._id, fields), existing._id)
      : await ctx.db.insert("qualityConnections", { companyId: ctx.companyId, provider: "quo", label: "Quo", ...fields, capabilities: { ...UNKNOWN_CAPABILITIES }, readFrom: now - args.readDays * DAY, connectedBy: ctx.member._id, connectedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "quality_connection.added", actor: byMember(ctx), subject: { table: "qualityConnections", id: connectionId }, data: { provider: "quo" } });
    await ctx.scheduler.runAfter(0, internal.qualityComms.check, { connectionId });
    // The shared webhook now also brings call events.
    await ctx.scheduler.runAfter(0, internal.quo.syncWebhook, { connectionId: quo._id });
    return { connectionId };
  },
});

/** Stops Quality reading a platform. The Quo connection itself, and everything already read, stay. */
export const stopReading = ownerMutation({
  windDown: true,
  args: { connectionId: v.id("qualityConnections") },
  handler: async (ctx, args) => {
    const connection = await owned(ctx, args.connectionId);
    if (connection.status === "disconnected") return null;
    await ctx.db.patch(connection._id, { status: "disconnected", disconnectedAt: Date.now(), problem: undefined, leaseUntil: undefined });
    if (connection.quoConnectionId) await ctx.scheduler.runAfter(0, internal.quo.syncWebhook, { connectionId: connection.quoConnectionId });
    // HighLevel stays connected for the other agents; Quality is only taken off the agents allowed to read it.
    const shared = connection.highlevelConnectionId ? await ctx.db.get(connection.highlevelConnectionId) : null;
    if (shared) await ctx.db.patch(shared._id, { setup: { ...shared.setup, agents: shared.setup.agents.filter((a) => a !== "quality") } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "quality_connection.removed", actor: byMember(ctx), subject: { table: "qualityConnections", id: connection._id }, data: { provider: connection.provider } });
    return null;
  },
});

export const recheck = ownerMutation({
  args: { connectionId: v.id("qualityConnections") },
  handler: async (ctx, args) => {
    const connection = await owned(ctx, args.connectionId);
    if (connection.status === "disconnected") throw userError("Turn reading on again first.");
    if (connection.provider === "highlevel") {
      // Checked on the shared connection; Quality's row follows it (convex/highlevel.ts mirrorToQuality).
      if (!connection.highlevelConnectionId) throw userError("Reconnect HighLevel first.");
      await ctx.db.patch(connection._id, { status: "checking" });
      await ctx.scheduler.runAfter(0, internal.highlevel.check, { connectionId: connection.highlevelConnectionId });
      return null;
    }
    await ctx.db.patch(connection._id, { status: "checking" });
    await ctx.scheduler.runAfter(0, internal.qualityComms.check, { connectionId: connection._id });
    return null;
  },
});

/** Whether the shared Quo webhook should bring call events: Quality is reading that connection. */
export const readsCalls = internalQuery({
  args: { quoConnectionId: v.id("quoConnections") },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("qualityConnections").withIndex("by_quo_connection", (q) => q.eq("quoConnectionId", args.quoConnectionId)).first();
    if (!row || row.status === "disconnected") return false;
    const company = await ctx.db.get(row.companyId);
    return Boolean(company && qualitySettings(company).readPhonePlatform);
  },
});

export const readerFor = internalQuery({
  args: { connectionId: v.id("qualityConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    return connection && connection.status !== "disconnected" && connection.quoConnectionId ? { connection, quoConnectionId: connection.quoConnectionId } : null;
  },
});

/** Checks what this Quo workspace actually allows Quality to read. Each capability is recorded as checked, never assumed. */
export const check = internalAction({
  args: { connectionId: v.id("qualityConnections") },
  handler: async (ctx, args): Promise<null> => {
    const found = await ctx.runQuery(internal.qualityComms.readerFor, args);
    if (!found) return null;
    const quo = await keyFor(ctx, found.quoConnectionId);
    if (!quo || quo.connection.status === "disconnected") {
      await ctx.runMutation(internal.qualityComms.checked, { connectionId: args.connectionId, ok: false, problem: "The Quo connection isn't usable. Check it in Settings › Integrations › Quo.", expired: true });
      return null;
    }
    const api = quoClient(quo.key);
    try {
      const page = await api.calls({ since: Date.now() - 14 * DAY, limit: 10 });
      let transcripts: "available" | "unavailable" | "unknown" = "unknown";
      for (const call of page.calls.filter((c) => (c.duration ?? 0) > 0).slice(0, 3)) {
        const t = await api.transcripts(call.id);
        if (t.some((x) => x.status === "completed")) {
          transcripts = "available";
          break;
        }
        if (t.length && t.every((x) => x.status === "absent")) transcripts = "unavailable";
      }
      const summaries = page.calls.some((c) => c.summary?.status === "completed") ? "available" : page.calls.length && page.calls.every((c) => !c.summary || c.summary.status === "absent") ? "unavailable" : "unknown";
      const webhook = quo.connection.webhook ? "available" : "unavailable";
      await ctx.runMutation(internal.qualityComms.checked, {
        connectionId: args.connectionId,
        ok: true,
        numbers: numbersOf(quo.connection),
        capabilities: { readMessages: webhook, readThreads: "not_used", readCallMetadata: "available", readTranscripts: transcripts, readSummaries: summaries, recordings: "not_used", webhooks: webhook, send: "not_used" },
      });
    } catch (error) {
      const problem = error instanceof QuoError ? error.message : "Quo could not be reached. Try again in a few minutes.";
      await ctx.runMutation(internal.qualityComms.checked, { connectionId: args.connectionId, ok: false, problem, expired: error instanceof QuoError && error.kind === "unauthorized" });
    }
    return null;
  },
});

const capabilityValidator = v.union(v.literal("available"), v.literal("unavailable"), v.literal("unknown"), v.literal("not_used"));

export const checked = internalMutation({
  args: {
    connectionId: v.id("qualityConnections"),
    ok: v.boolean(),
    problem: v.optional(v.string()),
    expired: v.optional(v.boolean()),
    numbers: v.optional(v.array(v.object({ id: v.string(), number: v.string(), name: v.optional(v.string()) }))),
    capabilities: v.optional(v.object({ readMessages: capabilityValidator, readThreads: capabilityValidator, readCallMetadata: capabilityValidator, readTranscripts: capabilityValidator, readSummaries: capabilityValidator, recordings: capabilityValidator, webhooks: capabilityValidator, send: capabilityValidator })),
  },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status === "disconnected") return null;
    if (!args.ok) {
      await ctx.db.patch(connection._id, { status: args.expired ? "expired" : "error", problem: args.problem, failures: connection.failures + 1, lastSyncAt: Date.now() });
      return null;
    }
    await ctx.db.patch(connection._id, { status: "connected", problem: undefined, failures: 0, numbers: args.numbers ?? connection.numbers, capabilities: args.capabilities ?? connection.capabilities, lastSyncAt: Date.now(), lastSuccessAt: Date.now() });
    return null;
  },
});

// ── Polling: bounded, resumable, and honest about outages ────────────────────────────────────────

export const syncBegin = internalMutation({
  args: { connectionId: v.id("qualityConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || !connection.quoConnectionId || connection.status === "disconnected" || connection.status === "checking" || connection.status === "expired") return null;
    const company = await ctx.db.get(connection.companyId);
    if (!company || !qualitySettings(company).readPhonePlatform) return null;
    const quo = await ctx.db.get(connection.quoConnectionId);
    if (!quo || quo.status === "disconnected") {
      await ctx.db.patch(connection._id, { status: "expired", problem: "The Quo connection was disconnected. Connect Quo again in Settings › Integrations › Quo." });
      return null;
    }
    const now = Date.now();
    if (connection.leaseUntil !== undefined && connection.leaseUntil > now) return null;
    await ctx.db.patch(connection._id, { leaseUntil: now + 5 * MINUTE, lastSyncAt: now, numbers: numbersOf(quo) });
    // This connection's own due calls only (platform review P2-074).
    const due = await ctx.db.query("qualityComms").withIndex("by_connection_recheck", (q) => q.eq("connectionId", connection._id).gt("recheckAt", 0).lte("recheckAt", now)).take(15);
    return { quoConnectionId: connection.quoConnectionId, numbers: quo.selected.map((n) => n.id), since: Math.max(connection.readFrom, connection.syncCursor ?? connection.readFrom), recheck: due.map((c) => ({ commId: c._id, providerId: c.providerId })) };
  },
});

const callValidator = v.object({ id: v.string(), phoneNumberId: v.optional(v.string()), direction: v.union(v.literal("incoming"), v.literal("outgoing")), status: v.optional(v.string()), participants: v.array(v.string()), createdAt: v.number(), completedAt: v.optional(v.number()), duration: v.optional(v.number()), summary: v.optional(v.object({ status: v.union(v.literal("absent"), v.literal("in_progress"), v.literal("completed"), v.literal("failed")), lines: v.array(v.string()), nextSteps: v.array(v.string()) })) });
const transcriptValidator = v.object({ recordingId: v.optional(v.string()), status: v.union(v.literal("absent"), v.literal("in_progress"), v.literal("completed"), v.literal("failed")), dialogue: v.array(v.object({ content: v.string(), start: v.number(), end: v.number(), identifier: v.union(v.string(), v.null()), actorId: v.union(v.string(), v.null()) })) });

export const syncApply = internalMutation({
  args: { connectionId: v.id("qualityConnections"), calls: v.array(callValidator), transcripts: v.array(v.object({ providerId: v.string(), items: v.array(transcriptValidator), gone: v.optional(v.boolean()) })) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    // A sync already reading when the Owner stopped reading or switched it off keeps nothing it read after that
    // (platform review P3-064).
    if (!connection || connection.status === "disconnected" || connection.status === "expired") return 0;
    const company = await ctx.db.get(connection.companyId);
    if (!company || !qualitySettings(company).readPhonePlatform) return 0;
    let n = 0;
    for (const call of args.calls) if (await ingestCall(ctx, connection, call)) n += 1;
    for (const t of args.transcripts) {
      const comm = await ctx.db.query("qualityComms").withIndex("by_connection_provider_id", (q) => q.eq("connectionId", connection._id).eq("providerId", t.providerId)).first();
      if (!comm) continue;
      if (t.gone) await markUnavailable(ctx, comm);
      else await applyTranscripts(ctx, connection, comm, t.items);
    }
    return n;
  },
});

export const syncFinish = internalMutation({
  args: { connectionId: v.id("qualityConnections"), ok: v.boolean(), cursor: v.optional(v.number()), problem: v.optional(v.string()), expired: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status === "disconnected") return null;
    const now = Date.now();
    if (args.ok) await ctx.db.patch(connection._id, { leaseUntil: undefined, lastSuccessAt: now, failures: 0, problem: undefined, status: "connected", ...(args.cursor !== undefined ? { syncCursor: Math.max(connection.syncCursor ?? 0, args.cursor) } : {}) });
    else await ctx.db.patch(connection._id, { leaseUntil: undefined, failures: connection.failures + 1, problem: args.problem, status: args.expired ? "expired" : "error" });
    return null;
  },
});

export const sync = internalAction({
  args: { connectionId: v.id("qualityConnections") },
  handler: async (ctx, args): Promise<null> => {
    const begun = await ctx.runMutation(internal.qualityComms.syncBegin, args);
    if (!begun) return null;
    const quo = await keyFor(ctx, begun.quoConnectionId);
    if (!quo) {
      await ctx.runMutation(internal.qualityComms.syncFinish, { connectionId: args.connectionId, ok: false, problem: "The Quo connection's key could not be read. Check it in Settings › Integrations › Quo.", expired: true });
      return null;
    }
    const api = quoClient(quo.key);
    try {
      let after: string | undefined;
      let cursor = begun.since;
      // At most three pages a sync; the rest is read next time. The cursor only moves forward.
      for (let page = 0; page < 3; page += 1) {
        const result = await api.calls({ since: begun.since, after, limit: 50 });
        for (const c of result.calls) cursor = Math.max(cursor, c.createdAt);
        // Only the numbers the Owner gave Selestial.
        const ours = result.calls.filter((c) => !c.phoneNumberId || begun.numbers.includes(c.phoneNumberId));
        await ctx.runMutation(internal.qualityComms.syncApply, { connectionId: args.connectionId, calls: ours.map(withoutLink), transcripts: [] });
        if (!result.next) break;
        after = result.next;
      }
      const transcripts = [];
      for (const r of begun.recheck) {
        try {
          transcripts.push({ providerId: r.providerId, items: await api.transcripts(r.providerId) });
        } catch (error) {
          if (error instanceof QuoError && error.kind === "not_found") transcripts.push({ providerId: r.providerId, items: [], gone: true });
          else throw error;
        }
      }
      if (transcripts.length) await ctx.runMutation(internal.qualityComms.syncApply, { connectionId: args.connectionId, calls: [], transcripts });
      await ctx.runMutation(internal.qualityComms.syncFinish, { connectionId: args.connectionId, ok: true, cursor: Math.max(begun.since, cursor - 10 * MINUTE) });
    } catch (error) {
      const problem = error instanceof QuoError ? error.message : "Quo could not be reached. Reading resumes on the next sync.";
      await ctx.runMutation(internal.qualityComms.syncFinish, { connectionId: args.connectionId, ok: false, problem, expired: error instanceof QuoError && error.kind === "unauthorized" });
    }
    return null;
  },
});

const SWEEP_READ_CAP = 500;

/**
 * Every ten minutes: each platform Quality reads is synced once. An expired connection waits for the Owner.
 * Every connection is reached, however many there are: connections whose company switched reading off stay
 * "connected" and are read past (platform review P2-075: 200 of them stopped every later company's sync). Past
 * SWEEP_READ_CAP rows the rest of a status carries on in a step of its own.
 */
export const sweep = internalMutation({
  args: { status: v.optional(v.union(v.literal("connected"), v.literal("error"))), from: v.optional(v.number()) },
  handler: async (ctx, args) => {
    let n = 0;
    const statuses = args.status === "error" ? (["error"] as const) : (["connected", "error"] as const);
    for (const [i, status] of statuses.entries()) {
      const from = i === 0 ? args.from : undefined;
      const rows = ctx.db.query("qualityConnections").withIndex("by_status", (q) => (from === undefined ? q.eq("status", status) : q.eq("status", status).gte("_creationTime", from)));
      let read = 0;
      let more = false;
      for await (const c of rows) {
        if (++read > SWEEP_READ_CAP) {
          await ctx.scheduler.runAfter(0, internal.qualityComms.sweep, { status, from: c._creationTime });
          more = true;
          break;
        }
        const company = await ctx.db.get(c.companyId);
        if (!company || company.suspendedAt || !qualitySettings(company).readPhonePlatform) continue;
        // HighLevel is read once for every agent by the shared sync (convex/highlevelSync.ts).
        if (c.provider === "highlevel") continue;
        await ctx.scheduler.runAfter(0, internal.qualityComms.sync, { connectionId: c._id });
        n += 1;
      }
      // The later status is reached by the step that finishes this one.
      if (more) break;
    }
    return n;
  },
});

// ── Processing what arrived ──────────────────────────────────────────────────────────────────────

async function explicitJob(ctx: MutationCtx, companyId: Id<"companies">, text: string): Promise<Id<"jobs"> | undefined> {
  for (const m of text.matchAll(/\/c\/(care|quality)\/([A-Za-z0-9_.-]{10,200})/g)) {
    const kind = m[1] as "care" | "quality";
    const publicId = await publicIdFor(kind, m[2].replace(/\.$/, ""));
    if (!publicId) continue;
    if (kind === "care") {
      const link = await ctx.db.query("retentionLinks").withIndex("by_publicId", (q) => q.eq("publicId", publicId)).first();
      if (link?.companyId === companyId && link.jobId) return link.jobId;
    } else {
      const request = await ctx.db.query("qualityRequests").withIndex("by_publicId", (q) => q.eq("publicId", publicId)).first();
      if (request?.companyId === companyId) return request.jobId;
    }
  }
  return undefined;
}

const COMM_LABEL: Record<Doc<"qualityComms">["kind"], { label: string; article: string }> = { call: { label: "Call", article: "a call" }, voicemail: { label: "Voicemail", article: "a voicemail" }, sms: { label: "Text", article: "a text" }, email: { label: "Email", article: "an email" } };

function wordsOf(comm: Doc<"qualityComms">): string {
  if (comm.transcript?.status === "completed") return comm.transcript.segments.map((s) => s.text).join(" ");
  return comm.body ?? comm.providerSummary?.lines.join(" ") ?? "";
}

export const processRun = internalMutation({
  args: { runId: v.id("qualityRuns") },
  handler: async (ctx, args) => {
    const run = await leaseRun(ctx, args.runId);
    if (!run) return null;
    const comm = run.commId ? await ctx.db.get(run.commId) : null;
    const company = await ctx.db.get(run.companyId);
    if (!comm || !company) return finishRun(ctx, run, { status: "skipped", result: "Nothing to read." });
    if (!qualitySettings(company).readPhonePlatform) return finishRun(ctx, run, { status: "skipped", result: "Reading the phone platform is switched off." });
    const state = agentState(company);
    const checked: string[] = [];
    const found: string[] = [];
    const next: string[] = [];
    let jobId = comm.jobId;
    // 1. Which visit, only on evidence.
    // Decided once, and again only while it waits for review untouched by a person and new words arrived (a late transcript).
    const decided = comm.associationId ? await ctx.db.get(comm.associationId) : null;
    const untouched = decided !== null && decided.status === "needs_review" && decided.history.every((h) => h.by.kind === "system");
    if (!jobId && (!decided || untouched) && (comm.matchedCustomerIds.length || comm.body)) {
      const text = wordsOf(comm);
      const visits = [];
      for (const customerId of comm.matchedCustomerIds) {
        const rows = await ctx.db.query("jobs").withIndex("by_company_customer_start", (q) => q.eq("companyId", company._id).eq("customerId", customerId).gte("startsAt", comm.occurredAt - LOOKBACK.visitsBefore).lte("startsAt", comm.occurredAt + LOOKBACK.visitsAfter)).take(40);
        for (const job of rows) visits.push({ job, property: await ctx.db.get(job.propertyId) });
      }
      const thread = comm.conversationId ? (await ctx.db.query("qualityComms").withIndex("by_company_counterpart", (q) => q.eq("companyId", company._id).eq("counterpart", comm.counterpart)).order("desc").take(30)).find((c) => c._id !== comm._id && c.conversationId === comm.conversationId && c.jobId && c.occurredAt <= comm.occurredAt) : undefined;
      const decision = decideAssociation({ text, occurredAt: comm.occurredAt, timezone: company.timezone, customerIds: comm.matchedCustomerIds, visits, explicitJobId: await explicitJob(ctx, company._id, text), threadJobId: thread?.jobId });
      checked.push(`Who the number belongs to (${comm.matchedCustomerIds.length} client${comm.matchedCustomerIds.length === 1 ? "" : "s"}) and their visits in the two weeks before`);
      const now = Date.now();
      const entry = { at: now, by: SYSTEM, action: decision.status === "linked" ? `Linked (${decision.method.replace(/_/g, " ")})` : decision.status === "needs_review" ? "Sent for review" : "Not linked", jobId: decision.status === "linked" ? decision.jobId : undefined, note: decision.why };
      const fields = { status: decision.status, method: decision.status === "linked" ? decision.method : undefined, jobId: decision.status === "linked" ? decision.jobId : undefined, candidates: decision.candidates.slice(0, 8), why: decision.why, updatedAt: now };
      let associationId: Id<"qualityAssociations">;
      if (decided) {
        await ctx.db.patch(decided._id, { ...fields, history: [...decided.history, entry].slice(-30) });
        associationId = decided._id;
      } else associationId = await ctx.db.insert("qualityAssociations", { companyId: company._id, commId: comm._id, ...fields, history: [entry], createdAt: now });
      await ctx.db.patch(comm._id, { associationId, ...(decision.status === "linked" ? { jobId: decision.jobId } : {}) });
      found.push(decision.why);
      if (decision.status === "linked") jobId = decision.jobId;
      else if (decision.status === "needs_review") next.push("A person decides which visit this conversation is about, in Quality's review queue.");
    }
    // 2. Read it, by rules. Words are data, never instructions.
    const fresh = (await ctx.db.get(comm._id))!;
    const version = fresh.transcript?.status === "completed" ? fresh.transcript.version : 0;
    const prior = await ctx.db.query("qualityExtracts").withIndex("by_company_comm", (q) => q.eq("companyId", company._id).eq("commId", comm._id).eq("version", version)).take(30);
    let extracts: Extract[] = [];
    if (!prior.length) {
      if (fresh.transcript?.status === "completed") extracts = extractFromSegments(fresh.transcript.segments);
      else if (fresh.body) extracts = extractFromMessage(fresh.body, fresh.kind === "email" ? "email" : "sms", fresh.direction);
      else if (fresh.providerSummary?.status === "completed") extracts = extractFromSummary(fresh.providerSummary.lines);
      for (const e of extracts) await ctx.db.insert("qualityExtracts", { companyId: company._id, commId: comm._id, version, kind: e.kind, text: e.text, quote: e.quote, segments: e.segments, speakerUncertain: e.speakerUncertain, fromSummary: e.fromSummary, by: "rules", state: "suggested", createdAt: Date.now() });
      checked.push(fresh.transcript?.status === "completed" ? `The transcript (version ${version}, ${fresh.transcript.segments.length} segments)` : fresh.body ? "The text's words" : fresh.providerSummary ? "The provider's summary (not anyone's words)" : "Call details only: no transcript yet");
      if (extracts.length) found.push(`${extracts.length} reading${extracts.length === 1 ? "" : "s"}: ${[...new Set(extracts.map((e) => e.kind.replace(/_/g, " ")))].join(", ")}`);
    }
    // 3. A concern about a linked visit goes to that visit's case (joined, not duplicated).
    const concern = extracts.filter((e) => e.kind === "complaint" || e.kind === "requested_correction");
    if (jobId && concern.length) {
      const job = await ctx.db.get(jobId);
      if (job) {
        const words = concern.map((e) => e.quote ?? e.text).join(" ").slice(0, 1500);
        const cases = await ctx.db.query("qualityCases").withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id)).take(10);
        const earlier = cases.map((c) => c.reportWords ?? "");
        if (isRepeat(words, earlier)) {
          found.push("The same words were already reported for this visit: recorded on the case, not a new complaint.");
          const open = cases.find((c) => c.stage !== "closed");
          if (open) await addEntry(ctx, open, { kind: "evidence", basis: "customer_stated", text: `The same concern came up again in ${COMM_LABEL[comm.kind].article}.`, source: { table: "qualityComms", id: comm._id, label: COMM_LABEL[comm.kind].label, at: comm.occurredAt }, actor: SYSTEM });
        } else {
          const out = await onConcern(ctx, company, { job, words, origin: comm.kind === "sms" ? "sms" : comm.kind === "email" ? "email" : "call", source: { table: "qualityComms", id: comm._id, label: COMM_LABEL[comm.kind].label, at: comm.occurredAt }, historical: run.historical, actor: QUALITY, act: state.ok && !run.historical });
          if (out.caseId) for (const e of await ctx.db.query("qualityExtracts").withIndex("by_company_comm", (q) => q.eq("companyId", company._id).eq("commId", comm._id)).take(30)) if (!e.caseId) await ctx.db.patch(e._id, { caseId: out.caseId });
          next.push(...out.next);
        }
        // A late transcript reopens the visit's quality question; the visit still happened.
        if (job.completionReportedAt !== undefined || job.status === "completed") await reviewVisit(ctx, company, job, { act: state.ok && !run.historical, actor: QUALITY });
      }
    }
    return finishRun(ctx, run, { status: "done", result: jobId ? "Read and linked to its visit." : "Read; not linked to a visit.", checked, found, next });
  },
});

// ── The association review queue (people) ────────────────────────────────────────────────────────

export const associations = managerQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("qualityAssociations").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "needs_review")).order("desc").take(50);
    const out = [];
    for (const a of rows) {
      const comm = await ctx.db.get(a.commId);
      if (!comm) continue;
      const candidates = [];
      for (const c of a.candidates) {
        const job = await ctx.db.get(c.jobId);
        const property = await ctx.db.get(c.propertyId);
        const customer = await ctx.db.get(c.customerId);
        candidates.push({ ...c, service: job?.serviceSnapshot?.name ?? job?.serviceType ?? "Visit", property: property?.label?.trim() || property?.address.line1 || "A property", customer: customer?.name ?? "A client" });
      }
      out.push({ id: a._id, why: a.why, kind: comm.kind, direction: comm.direction, occurredAt: comm.occurredAt, excerpt: (comm.body ?? comm.transcript?.segments.slice(0, 2).map((s) => s.text).join(" ") ?? comm.providerSummary?.lines[0] ?? "").slice(0, 240), candidates });
    }
    return out;
  },
});

async function decideLink(ctx: MutationCtx & { companyId: Id<"companies">; member: Doc<"members"> }, associationId: Id<"qualityAssociations">, action: "link" | "unlink" | "dismiss", jobId?: Id<"jobs">, note?: string) {
  const a = await ctx.db.get(associationId);
  if (!a || a.companyId !== ctx.companyId) throw userError("That review is not in this company.");
  const comm = (await ctx.db.get(a.commId))!;
  const now = Date.now();
  const actor = { kind: "member" as const, memberId: ctx.member._id };
  if (action === "link") {
    const job = jobId ? await ctx.db.get(jobId) : null;
    if (!job || job.companyId !== ctx.companyId) throw userError("Choose a visit in this company.");
    await ctx.db.patch(a._id, { status: "linked", method: "person", jobId: job._id, history: [...a.history, { at: now, by: actor, action: "Linked by a person", jobId: job._id, note }].slice(-30), updatedAt: now });
    await ctx.db.patch(comm._id, { jobId: job._id });
    // Read again now that it has a visit: a concern goes to that visit's case.
    await ctx.db.patch(comm._id, { associationId: a._id });
    const run = await ctx.db.insert("qualityRuns", { companyId: ctx.companyId, kind: "message_received", key: `comm:${comm._id}:linked:${now}`, status: "queued", attempts: 0, nextAttemptAt: now, commId: comm._id, jobId: job._id, checked: [], found: [], next: [], queuedAt: now });
    await ctx.scheduler.runAfter(0, internal.qualityComms.processRun, { runId: run });
  } else {
    await ctx.db.patch(a._id, { status: action === "unlink" ? "unlinked" : "dismissed", jobId: undefined, history: [...a.history, { at: now, by: actor, action: action === "unlink" ? "Unlinked by a person" : "Dismissed: not about a visit", note }].slice(-30), updatedAt: now });
    await ctx.db.patch(comm._id, { jobId: undefined });
  }
  await recordEvent(ctx, { companyId: ctx.companyId, type: `quality_association.${action === "link" ? "linked" : action === "unlink" ? "unlinked" : "dismissed"}`, actor, subject: { table: "qualityAssociations", id: a._id }, data: { jobId: jobId ?? null } });
  return null;
}

export const link = managerMutation({ args: { associationId: v.id("qualityAssociations"), jobId: v.id("jobs"), note: v.optional(v.string()) }, handler: (ctx, args) => decideLink(ctx, args.associationId, "link", args.jobId, args.note?.slice(0, 300)) });
export const unlink = managerMutation({ windDown: true, args: { associationId: v.id("qualityAssociations"), note: v.optional(v.string()) }, handler: (ctx, args) => decideLink(ctx, args.associationId, "unlink", undefined, args.note?.slice(0, 300)) });
export const dismiss = managerMutation({ windDown: true, args: { associationId: v.id("qualityAssociations"), note: v.optional(v.string()) }, handler: (ctx, args) => decideLink(ctx, args.associationId, "dismiss", undefined, args.note?.slice(0, 300)) });

/** A link a person corrects later: the comm's association is reopened for review with its history kept. */
export const reopenAssociation = managerMutation({
  args: { commId: v.id("qualityComms") },
  handler: async (ctx, args) => {
    const comm = await owned(ctx, args.commId);
    const a = comm.associationId ? await ctx.db.get(comm.associationId) : null;
    if (!a) throw userError("This conversation has no association to correct.");
    await ctx.db.patch(a._id, { status: "needs_review", history: [...a.history, { at: Date.now(), by: { kind: "member" as const, memberId: ctx.member._id }, action: "Reopened for review", jobId: a.jobId }].slice(-30), updatedAt: Date.now() });
    await ctx.db.patch(comm._id, { jobId: undefined });
    return null;
  },
});


