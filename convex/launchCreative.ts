/**
 * The marketing drafts' records (docs/setup/launch.md). Drawing itself is convex/launchCreativeRender.ts; this gives it
 * what to draw, keeps the finished file, and finds a job that stopped. A file is kept only from the job that is current:
 * one that comes back late, after a retry or an edit, is deleted.
 *
 * Public:  drafts, edit, redo, updateStyle · staff: saveStyle, styles · Internal: context, beat, done, failed, sweep
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { entitledBuilders, staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { fileUrl } from "./lib/files/intake";
import { claimProblems, isVideo, SLOTS, type Concept, type Slot } from "./lib/launch/creative/concepts";
import { drawImage } from "./lib/launch/creative/draw";
import { drawFilm, styleProblems, type FilmStyle } from "./lib/launch/creative/film";
import { brandOf, currentStyle, queueSlot, slotRow } from "./lib/launch/publish/creative";

const { companyQuery, managerMutation } = entitledBuilders({ feature: "creative_studio" });
const MINUTE = 60_000;
export const MAX_DRAWS = 3;
/** Longer than any drawing takes: a job silent for this long has stopped. */
export const SILENT_MS = 12 * MINUTE;

export const drafts = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("launchCreatives").withIndex("by_company_slot", (q) => q.eq("companyId", ctx.companyId)).take(20);
    const style = await currentStyle(ctx);
    const out = [];
    for (const slot of SLOTS) {
      const row = rows.find((item) => item.slot === slot);
      if (!row) continue;
      const asset = row.assetId ? await ctx.db.get(row.assetId) : null;
      const concept = row.concept as Concept;
      out.push({
        id: row._id, slot, video: isVideo(slot), name: concept.name, line: concept.line, hook: concept.hook, support: concept.support, cta: concept.cta, destination: concept.destination, status: row.status, problem: row.problem ?? null,
        url: asset && asset.archivedAt === undefined ? await fileUrl(ctx, asset.storageId) : null, assetId: row.assetId ?? null, file: row.file ?? null, edited: row.edited === true,
        styleVersion: row.styleVersion, newerStyle: isVideo(slot) && style.version !== row.styleVersion ? style.label : null,
      });
    }
    return out;
  },
});

/** Changes the words on one draft and draws it again. Refused before drawing when the words don't fit or claim something. */
export const edit = managerMutation({
  args: { slot: v.string(), hook: v.string(), support: v.string(), cta: v.string() },
  handler: async (ctx, args) => {
    const row = await slotRow(ctx, ctx.companyId, args.slot);
    if (!row) throw userError("That draft doesn't exist yet.");
    const before = row.concept as Concept;
    const clean = (value: string, max: number, what: string) => {
      const text = value.replace(/\s+/g, " ").trim();
      if (text.length < 2 || text.length > max) throw userError(`${what} is 2 to ${max} characters.`);
      return text;
    };
    const concept: Concept = { ...before, hook: clean(args.hook, 70, "The headline"), support: clean(args.support, 140, "The line under it"), cta: clean(args.cta, 28, "The button") };
    // A video's headline is its first scene's caption, and its button is the last one's.
    concept.scenes = before.scenes.map((scene, i) => (i === 0 ? { ...scene, caption: concept.hook } : scene.art === "end" ? { ...scene, caption: concept.cta } : scene));
    const claims = claimProblems(concept, (await brandOf(ctx, ctx.company)).company);
    if (claims.length) throw userError(`Leave out "${claims[0].slice(0, 60)}": prices, discounts, guarantees and ratings need your own approved offer in Marketing.`);
    const brand = await brandOf(ctx, ctx.company);
    const style = isVideo(args.slot as Slot) ? await currentStyle(ctx) : null;
    const problems = (style ? drawFilm(concept, { ...brand, logo: null }, style) : drawImage(concept, { ...brand, logo: null })).problems;
    if (problems.length) throw userError("Those words don't fit on this design. Try something shorter.");
    await queueSlot(ctx, ctx.companyId, { slot: args.slot as Slot, concept, brand, style, edited: true });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "launch_creative.edited", actor: byMember(ctx), subject: { table: "launchCreatives", id: row._id }, data: { slot: args.slot } });
    return null;
  },
});

/** Draws one again with the current brand and, for a video, the current style. Nothing is charged. */
export const redo = managerMutation({
  args: { slot: v.string() },
  handler: async (ctx, args) => {
    const row = await slotRow(ctx, ctx.companyId, args.slot);
    if (!row) throw userError("That draft doesn't exist yet.");
    if (row.status === "queued" || row.status === "drawing") return null;
    const video = isVideo(args.slot as Slot);
    await queueSlot(ctx, ctx.companyId, { slot: args.slot as Slot, concept: row.concept as Concept, brand: await brandOf(ctx, ctx.company), style: video ? await currentStyle(ctx) : null, edited: row.edited, force: true });
    await ctx.scheduler.runAfter(0, internal.launch.wake, { companyId: ctx.companyId, key: `creative:${args.slot}` });
    return null;
  },
});

/** Makes both videos again in the newer reference style. The earlier files stay in Creative Studio until archived there. */
export const updateStyle = managerMutation({
  args: {},
  handler: async (ctx) => {
    const style = await currentStyle(ctx);
    let queued = 0;
    for (const slot of ["video-1", "video-2"] as const) {
      const row = await slotRow(ctx, ctx.companyId, slot);
      if (!row || row.styleVersion === style.version) continue;
      const result = await queueSlot(ctx, ctx.companyId, { slot, concept: row.concept as Concept, brand: await brandOf(ctx, ctx.company), style, edited: row.edited });
      if (result.queued) queued += 1;
    }
    return { queued };
  },
});

// ── The job ─────────────────────────────────────────────────────────────────────────────

const current = (row: Doc<"launchCreatives"> | null, ticket: string): row is Doc<"launchCreatives"> => row !== null && row.ticket === ticket && (row.status === "queued" || row.status === "drawing");

/** What to draw. Null when this job isn't the current one any more. */
export const context = internalMutation({
  args: { creativeId: v.id("launchCreatives"), ticket: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.creativeId);
    if (!current(row, args.ticket)) return null;
    const company = await ctx.db.get(row.companyId);
    if (!company || company.closingAt || company.deletedAt) return null;
    await ctx.db.patch(row._id, { status: "drawing", attempts: row.attempts + 1, heartbeatAt: Date.now(), updatedAt: Date.now() });
    return { slot: row.slot, concept: row.concept as Concept, brand: await brandOf(ctx, company), style: await currentStyle(ctx) };
  },
});

export const beat = internalMutation({
  args: { creativeId: v.id("launchCreatives"), ticket: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.creativeId);
    if (!current(row, args.ticket)) return false;
    await ctx.db.patch(row._id, { heartbeatAt: Date.now() });
    return true;
  },
});

export const done = internalMutation({
  args: { creativeId: v.id("launchCreatives"), ticket: v.string(), storageId: v.id("_storage"), contentType: v.string(), file: v.object({ width: v.number(), height: v.number(), seconds: v.optional(v.number()), frames: v.optional(v.number()), bytes: v.number() }) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.creativeId);
    if (!current(row, args.ticket)) {
      await ctx.storage.delete(args.storageId);
      return false;
    }
    const concept = row.concept as Concept;
    const now = Date.now();
    const before = row.assetId ? await ctx.db.get(row.assetId) : null;
    const assetId = await ctx.db.insert("mediaAssets", { companyId: row.companyId, kind: isVideo(row.slot as Slot) ? "video" : "image", origin: "composed", storageId: args.storageId, contentType: args.contentType, size: args.file.bytes, label: concept.name.slice(0, 120), layout: JSON.stringify({ made: "launch", slot: row.slot, concept, style: row.styleVersion }), createdAt: now });
    // The one it replaces is put away, not deleted, unless someone already chose it for something.
    if (before && before.archivedAt === undefined && !before.selectedFor?.length && before.adApproval?.state !== "approved") await ctx.db.patch(before._id, { archivedAt: now });
    await ctx.db.patch(row._id, { status: "ready", assetId, file: args.file, problem: undefined, heartbeatAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.launch.wake, { companyId: row.companyId, key: `creative:${row.slot}` });
    return true;
  },
});

export const failed = internalMutation({
  args: { creativeId: v.id("launchCreatives"), ticket: v.string(), words: v.string(), retry: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.creativeId);
    if (!current(row, args.ticket)) return;
    const now = Date.now();
    if (args.retry && row.attempts < MAX_DRAWS) {
      await ctx.db.patch(row._id, { status: "queued", heartbeatAt: now, updatedAt: now });
      await ctx.scheduler.runAfter(row.attempts * MINUTE, internal.launchCreativeRender.draw, { creativeId: row._id, ticket: row.ticket });
      return;
    }
    await ctx.db.patch(row._id, { status: "failed", problem: args.words.slice(0, 300), heartbeatAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.launch.wake, { companyId: row.companyId, key: `creative:${row.slot}` });
  },
});

/** A drawing whose machine went away: started again, up to its tries. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    let restarted = 0;
    for (const status of ["drawing", "queued"] as const) {
      const rows = await ctx.db.query("launchCreatives").withIndex("by_status_heartbeat", (q) => q.eq("status", status).lt("heartbeatAt", Date.now() - SILENT_MS)).take(50);
      for (const row of rows) {
        restarted += 1;
        if (row.attempts >= MAX_DRAWS) {
          await ctx.db.patch(row._id, { status: "failed", problem: "Drawing stopped several times. Try it again.", updatedAt: Date.now() });
          await ctx.scheduler.runAfter(0, internal.launch.wake, { companyId: row.companyId, key: `creative:${row.slot}` });
        } else {
          await ctx.db.patch(row._id, { status: "queued", heartbeatAt: Date.now(), updatedAt: Date.now() });
          await ctx.scheduler.runAfter(0, internal.launchCreativeRender.draw, { creativeId: row._id, ticket: row.ticket });
        }
      }
    }
    return { restarted };
  },
});

// ── Reference styles, kept by Selestial's operators ──────────────────────────────────────

export const styles = staffQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query("creativeStyles").withIndex("by_version").order("desc").take(50)).map((row) => ({ id: row._id, version: row.version, label: row.label, style: row.style as FilmStyle, reference: row.reference, active: row.active, addedBy: row.addedBy, createdAt: row.createdAt })),
});

/**
 * Keeps the timing read from a reference video as a new style version (scripts/launch/inspect-reference.mjs writes it).
 * Videos already made keep their own style until the company asks for the new one.
 */
export const saveStyle = staffMutation({
  adminOnly: true,
  args: { label: v.string(), style: v.object({ fps: v.number(), seconds: v.array(v.number()), transition: v.union(v.literal("wipe"), v.literal("slide"), v.literal("cut")), transitionSeconds: v.number(), enterSeconds: v.number(), staggerSeconds: v.number() }), reference: v.object({ sha256: v.string(), seconds: v.number(), shots: v.number(), note: v.optional(v.string()) }), active: v.boolean() },
  handler: async (ctx, args) => {
    const label = args.label.trim().slice(0, 80);
    if (!label) throw userError("Name the style.");
    if (!/^[0-9a-f]{64}$/.test(args.reference.sha256)) throw userError("Inspect the reference file first: a style needs the file it was read from.");
    const last = await ctx.db.query("creativeStyles").withIndex("by_version").order("desc").first();
    const version = (last?.version ?? 0) + 1;
    const problems = styleProblems({ version, label, ...args.style });
    if (problems.length) throw userError(problems[0]);
    if (args.active) for (const row of await ctx.db.query("creativeStyles").withIndex("by_version").take(200)) if (row.active) await ctx.db.patch(row._id, { active: false });
    await ctx.db.insert("creativeStyles", { version, label, style: args.style, reference: args.reference, active: args.active, addedBy: ctx.staff.email, createdAt: Date.now() });
    return { version };
  },
});
