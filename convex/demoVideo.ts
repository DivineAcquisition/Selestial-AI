/**
 * Records unique watch progress of the public demo video and copies it onto an existing GoHighLevel
 * contact. Never creates a contact, never changes an opportunity, never removes a tag, and never
 * writes a lower progress value than the one already stored.
 *
 * The browser never talks to this file: the Next.js route (src/app/api/demo-video/progress/route.ts)
 * holds PUBLIC_FORM_SECRET and calls `record`. Delivery to GoHighLevel runs afterwards.
 */
// The presenter demo's network firewall, installed for this function file too (convex/presenterFirewall.test.ts).
import "./lib/presenter/identity";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { serverMutation } from "./lib/builders";
import { mergeIntervals, maxPercent, parseContactId, parseIntervals, progressIncreased, uniqueSeconds } from "./lib/demoVideo/intervals";
import {
  contactTags,
  hasTrackingTag,
  increasedFieldPayload,
  matchDemoVideoFields,
  numericFieldValue,
  readContactPayload,
  tagsToAdd,
  TRACKING_LOCATION_ID,
} from "./lib/demoVideo/model";
import { ghlTrackingConfig, ghlTrackingTransport, mayRecordGhlTracking } from "./lib/ghlTracking/config";
import { ghlRequest, type GhlConfig } from "./lib/prospects/ghl";
import { allow, allowShared } from "./lib/rateLimit";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const RETRY_MS = [1, 5, 15, 60, 240].map((m) => m * MINUTE);
const SETUP_FRESH_MS = 6 * 3_600_000;
const LOCK_MS = 2 * MINUTE;

export const DEMO_VIDEO_LIMITS = {
  perContactMinute: 12,
  perContactDay: 150,
  perVisitorMinute: 30,
  allPerDay: 20_000,
} as const;

const intervalValidator = v.object({ start: v.number(), end: v.number() });

export type RecordResult = { ok: true; recorded: boolean } | { ok: false; reason: "invalid" | "limited" | "unavailable" };

export const record = serverMutation({
  args: {
    cid: v.string(),
    intervals: v.array(intervalValidator),
    visitorKey: v.string(),
  },
  handler: async (ctx, args): Promise<RecordResult> => {
    const cid = parseContactId(args.cid);
    const incoming = parseIntervals(args.intervals);
    if (!cid || !incoming) return { ok: false, reason: "invalid" };
    const visitorKey = args.visitorKey.trim().slice(0, 64) || "unknown";

    // Answered, not thrown, so the counts stay.
    if (!(await allow(ctx, `demo-video:cid:${cid}`, DEMO_VIDEO_LIMITS.perContactMinute, MINUTE))) return { ok: false, reason: "limited" };
    if (!(await allow(ctx, `demo-video:cid-day:${cid}`, DEMO_VIDEO_LIMITS.perContactDay, DAY))) return { ok: false, reason: "limited" };
    if (!(await allow(ctx, `demo-video:ip:${visitorKey}`, DEMO_VIDEO_LIMITS.perVisitorMinute, MINUTE))) return { ok: false, reason: "limited" };
    if (!(await allowShared(ctx, "demo-video:all", DEMO_VIDEO_LIMITS.allPerDay, DAY))) return { ok: false, reason: "limited" };

    const now = Date.now();
    const existing = await ctx.db
      .query("demoVideoProgress")
      .withIndex("by_cid", (q) => q.eq("cid", cid))
      .first();
    const merged = mergeIntervals([...(existing?.intervals ?? []), ...incoming]);
    const seconds = uniqueSeconds(merged);
    const percent = maxPercent(seconds);
    const increased = !existing || progressIncreased(existing.secondsWatched, seconds) || percent > existing.maxPercent;

    if (!increased && existing) {
      await ctx.db.patch(existing._id, { lastWatchedAt: now, updatedAt: now });
      return { ok: true, recorded: false };
    }

    const configured = ghlTrackingConfig() !== null && mayRecordGhlTracking();
    const status = configured ? "queued" : "held";
    if (existing) {
      const progress = { intervals: merged, secondsWatched: seconds, maxPercent: percent, lastWatchedAt: now, updatedAt: now };
      // A send is on its way: `settle` sees what came in since and sends again. Two at once could leave the lower number.
      if (existing.status === "working" && (existing.lockUntil ?? 0) > now) {
        await ctx.db.patch(existing._id, progress);
        return { ok: true, recorded: true };
      }
      // Something new to send gets every try, however many sends went before it.
      await ctx.db.patch(existing._id, { ...progress, status, attempts: 0, nextAttemptAt: now, lastError: undefined });
      if (configured) await ctx.scheduler.runAfter(0, internal.demoVideo.sync, { progressId: existing._id });
    } else {
      const id = await ctx.db.insert("demoVideoProgress", {
        cid,
        intervals: merged,
        secondsWatched: seconds,
        maxPercent: percent,
        tagsApplied: [],
        status,
        attempts: 0,
        nextAttemptAt: now,
        lastWatchedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      if (configured) await ctx.scheduler.runAfter(0, internal.demoVideo.sync, { progressId: id });
    }
    return { ok: true, recorded: true };
  },
});

export const claim = internalMutation({
  args: { progressId: v.id("demoVideoProgress") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.progressId);
    if (!row) return null;
    const now = Date.now();
    if (row.lockUntil && row.lockUntil > now && row.status === "working") return null;
    const due =
      ((row.status === "queued" || row.status === "retry" || row.status === "held") && row.nextAttemptAt <= now) ||
      (row.status === "working" && (row.lockUntil ?? 0) <= now);
    if (!due) return null;
    const config = ghlTrackingConfig();
    if (!config || !mayRecordGhlTracking()) {
      await ctx.db.patch(row._id, { status: "held", lastError: "GHL_TRACKING_TOKEN or GHL_TRACKING_LOCATION_ID isn't set on this backend.", updatedAt: now });
      return null;
    }
    if (config.locationId !== TRACKING_LOCATION_ID) {
      await ctx.db.patch(row._id, { status: "needs_attention", lastError: "Demo video tracking only writes to location lD4QK8YDVqL9cLDI2xKI.", updatedAt: now });
      return null;
    }
    await ctx.db.patch(row._id, { status: "working", attempts: row.attempts + 1, lockUntil: now + LOCK_MS, updatedAt: now });
    return { claimedAt: now, secondsWatched: row.secondsWatched, maxPercent: row.maxPercent, cid: row.cid };
  },
});

export const material = internalQuery({
  args: { progressId: v.id("demoVideoProgress") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.progressId);
    if (!row) return null;
    const setup = await ctx.db.query("demoVideoSetup").first();
    return { row, setup };
  },
});

export const saveSetup = internalMutation({
  args: { fieldIds: v.record(v.string(), v.string()), missing: v.array(v.string()) },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("demoVideoSetup").first();
    const fields = { fieldIds: args.fieldIds, missing: args.missing, checkedAt: Date.now() };
    if (existing) await ctx.db.patch(existing._id, fields);
    else await ctx.db.insert("demoVideoSetup", fields);
  },
});

export const settle = internalMutation({
  args: {
    progressId: v.id("demoVideoProgress"),
    claimedAt: v.number(),
    outcome: v.union(
      v.object({ kind: v.literal("completed"), tagsApplied: v.array(v.string()) }),
      v.object({ kind: v.literal("skipped"), error: v.string() }),
      v.object({ kind: v.literal("needs_attention"), error: v.string() }),
      v.object({ kind: v.literal("retry"), error: v.string() }),
    ),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.progressId);
    if (!row || row.status !== "working") return;
    const now = Date.now();
    const outcome = args.outcome;
    // Progress that arrived while this send was in flight stays queued.
    const stale = row.updatedAt > args.claimedAt;
    if (outcome.kind === "completed") {
      await ctx.db.patch(row._id, {
        status: stale ? "queued" : "completed",
        // Tries are counted for one send, not for everything this person ever watched.
        attempts: 0,
        tagsApplied: outcome.tagsApplied,
        lastError: undefined,
        lockUntil: undefined,
        nextAttemptAt: now,
        updatedAt: now,
      });
      if (stale) await ctx.scheduler.runAfter(0, internal.demoVideo.sync, { progressId: row._id });
      return;
    }
    if (outcome.kind === "skipped") {
      await ctx.db.patch(row._id, { status: "skipped", lastError: outcome.error.slice(0, 400), lockUntil: undefined, updatedAt: now });
      return;
    }
    if (outcome.kind === "needs_attention") {
      await ctx.db.patch(row._id, { status: "needs_attention", lastError: outcome.error.slice(0, 400), lockUntil: undefined, updatedAt: now });
      return;
    }
    const delay = RETRY_MS[row.attempts - 1];
    if (delay === undefined) {
      await ctx.db.patch(row._id, { status: "failed", lastError: `Gave up after ${row.attempts} tries: ${outcome.error}`.slice(0, 400), lockUntil: undefined, updatedAt: now });
      return;
    }
    await ctx.db.patch(row._id, { status: "retry", nextAttemptAt: now + delay, lastError: outcome.error.slice(0, 400), lockUntil: undefined, updatedAt: now });
    await ctx.scheduler.runAfter(delay, internal.demoVideo.sync, { progressId: row._id });
  },
});

type Setup = { fieldIds: Record<string, string>; missing: string[] };

async function readSetup(config: GhlConfig): Promise<Setup | { error: string; retry: boolean }> {
  const fetcher = ghlTrackingTransport();
  const fields = await ghlRequest<{ customFields?: { id: string; name?: string; fieldKey?: string }[] }>(
    config,
    "GET",
    `/locations/${config.locationId}/customFields`,
    { query: { model: "contact" } },
    fetcher,
  );
  if (fields.kind !== "ok") return { error: fields.message, retry: fields.kind !== "unauthorized" };
  const matched = matchDemoVideoFields(fields.data.customFields ?? []);
  return { fieldIds: matched.ids as Record<string, string>, missing: matched.missing };
}

export const sync = internalAction({
  args: { progressId: v.id("demoVideoProgress") },
  handler: async (ctx, args): Promise<string> => {
    const claimed = await ctx.runMutation(internal.demoVideo.claim, { progressId: args.progressId });
    if (!claimed) return "not_due";
    const settle = (outcome: { kind: "completed"; tagsApplied: string[] } | { kind: "skipped"; error: string } | { kind: "needs_attention"; error: string } | { kind: "retry"; error: string }) =>
      ctx.runMutation(internal.demoVideo.settle, { progressId: args.progressId, claimedAt: claimed.claimedAt, outcome });

    const config = ghlTrackingConfig();
    if (!config) {
      await settle({ kind: "needs_attention", error: "GoHighLevel tracking isn't connected: set GHL_TRACKING_TOKEN and GHL_TRACKING_LOCATION_ID on the Convex backend." });
      return "not_configured";
    }
    if (config.locationId !== TRACKING_LOCATION_ID) {
      await settle({ kind: "needs_attention", error: "Demo video tracking only writes to location lD4QK8YDVqL9cLDI2xKI." });
      return "wrong_location";
    }

    const material = await ctx.runQuery(internal.demoVideo.material, { progressId: args.progressId });
    if (!material) return "missing";
    const fetcher = ghlTrackingTransport();

    const found = await ghlRequest(config, "GET", `/contacts/${claimed.cid}`, {}, fetcher);
    if (found.kind === "not_found") {
      await settle({ kind: "skipped", error: "GoHighLevel has no contact with this id." });
      return "missing_contact";
    }
    if (found.kind !== "ok") {
      await settle(found.kind === "unauthorized" ? { kind: "needs_attention", error: found.message } : { kind: "retry", error: found.message });
      return found.kind;
    }
    const contact = readContactPayload(found.data);
    if (!contact?.id || contact.id !== claimed.cid) {
      await settle({ kind: "skipped", error: "GoHighLevel returned a contact that does not match this id." });
      return "mismatch";
    }
    if (contact.locationId && contact.locationId !== TRACKING_LOCATION_ID) {
      await settle({ kind: "skipped", error: "The contact is not in the tracking location." });
      return "wrong_location";
    }
    const tags = contactTags(contact);
    if (!hasTrackingTag(tags)) {
      await settle({ kind: "skipped", error: "The contact does not have a demo booking tag or the fb-lead-form tag." });
      return "no_booking_tag";
    }

    let setup: Setup = { fieldIds: material.setup?.fieldIds ?? {}, missing: material.setup?.missing ?? [] };
    if (!material.setup || Date.now() - material.setup.checkedAt > SETUP_FRESH_MS) {
      const read = await readSetup(config);
      if ("error" in read) {
        await settle(read.retry ? { kind: "retry", error: read.error } : { kind: "needs_attention", error: read.error });
        return "setup";
      }
      setup = read;
      await ctx.runMutation(internal.demoVideo.saveSetup, read);
    }
    if (setup.missing.length) {
      console.warn(`Demo video tracking: GoHighLevel is missing contact field(s): ${setup.missing.join(", ")}. Tags will still be added.`);
    }

    const payload = increasedFieldPayload({
      seconds: claimed.secondsWatched,
      percent: claimed.maxPercent,
      ids: setup.fieldIds,
      existingSeconds: numericFieldValue(contact.customFields, setup.fieldIds.seconds),
      existingPercent: numericFieldValue(contact.customFields, setup.fieldIds.percent),
    });
    if (payload.length) {
      const updated = await ghlRequest(config, "PUT", `/contacts/${claimed.cid}`, { body: { customFields: payload } }, fetcher);
      if (updated.kind !== "ok") {
        await settle(updated.kind === "unauthorized" ? { kind: "needs_attention", error: updated.message } : { kind: "retry", error: updated.message });
        return updated.kind;
      }
    }

    const add = tagsToAdd(claimed.maxPercent, tags);
    if (add.length) {
      const tagged = await ghlRequest(config, "POST", `/contacts/${claimed.cid}/tags`, { body: { tags: add } }, fetcher);
      if (tagged.kind !== "ok") {
        await settle(tagged.kind === "unauthorized" ? { kind: "needs_attention", error: tagged.message } : { kind: "retry", error: tagged.message });
        return tagged.kind;
      }
    }

    const applied = [...new Set([...tags.filter((tag) => tag.startsWith("demo-video-")), ...add, ...material.row.tagsApplied])];
    await settle({ kind: "completed", tagsApplied: applied });
    return "completed";
  },
});

/** Held, retrying and interrupted sends. Nothing is written to GoHighLevel while the credentials are unset. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!ghlTrackingConfig() || !mayRecordGhlTracking()) return 0;
    const now = Date.now();
    const due = [
      ...(await ctx.db.query("demoVideoProgress").withIndex("by_status_next", (q) => q.eq("status", "held")).take(20)),
      ...(await ctx.db.query("demoVideoProgress").withIndex("by_status_next", (q) => q.eq("status", "queued").lte("nextAttemptAt", now)).take(20)),
      ...(await ctx.db.query("demoVideoProgress").withIndex("by_status_next", (q) => q.eq("status", "retry").lte("nextAttemptAt", now)).take(20)),
      ...(await ctx.db.query("demoVideoProgress").withIndex("by_status_next", (q) => q.eq("status", "working")).take(20)),
    ];
    let started = 0;
    for (const row of due) {
      if (row.status === "working" && (row.lockUntil ?? 0) > now) continue;
      if (row.status === "held") await ctx.db.patch(row._id, { status: "queued", nextAttemptAt: now, lastError: undefined, updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.demoVideo.sync, { progressId: row._id });
      started += 1;
    }
    return started;
  },
});
