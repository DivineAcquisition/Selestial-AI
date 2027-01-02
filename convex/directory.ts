/**
 * Filling the shared directory (docs/prospector/08-five-views.md). Internal only: a browser reads it through Discover and
 * Opportunities, where the switches, the plan and the company's own area are checked.
 *
 *  - Places come from a person running scripts/directory/load.mjs, which reads Overture's public release files and calls the
 *    functions here with the deployment's key. It asks which areas are wanted, and loads those and nothing else.
 *  - Notices come from the daily job, which reads SAM.gov once for everyone. It does nothing until the switch, the key and the
 *    check of the feed are all in place.
 *
 * A refresh never leaves an area empty: new rows are written over the old ones by the source's id, the area is marked
 * loaded, and only then are the rows the new release no longer has removed.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { steadyCtx } from "./agents/runtime/steady";
import { areasToLoad, boxOf, searchSquareOf } from "./lib/directory/cells";
import { NOTICE_STATES, readSam, type Notice } from "./lib/directory/samGov";
import { workspaceState } from "./lib/prospector/access";
import { businessSettingsOf, coverageConfig } from "./lib/prospector/area";
import { isOn, isStopped, onForSomeone } from "./lib/prospector/release";
import { literals } from "./lib/statuses";

const MAX_PLACES = 200;
const SWEEP = 200;

const placeValidator = v.object({
  sourceId: v.string(),
  name: v.string(),
  nameKey: v.string(),
  sortKey: v.string(),
  segment: v.string(),
  category: v.string(),
  line1: v.optional(v.string()),
  city: v.optional(v.string()),
  region: v.string(),
  postalCode: v.optional(v.string()),
  lat: v.number(),
  lng: v.number(),
  cell: v.string(),
  area: v.string(),
  website: v.optional(v.string()),
  domain: v.optional(v.string()),
  phone: v.optional(v.string()),
  confidence: v.number(),
  datasets: v.array(v.string()),
  licenses: v.array(v.string()),
  sourceUpdatedAt: v.optional(v.number()),
});

// ── Places ────────────────────────────────────────────────────────────────────────────────────────────

/** The parts of the map companies with the directory on work in, a page of companies at a time. No company is named. */
export const wanted = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("companies").paginate({ numItems: 50, cursor: args.cursor });
    const keys = new Set<string>();
    for (const company of page.page) {
      if (company.suspendedAt || company.closingAt || !isOn("directory", company._id) || !workspaceState(company).ok) continue;
      for (const key of areasToLoad(coverageConfig(businessSettingsOf(company)))) keys.add(key);
    }
    const areas = [];
    for (const key of keys) {
      const row = await ctx.db.query("directoryAreas").withIndex("by_key", (q) => q.eq("key", key)).unique();
      areas.push({ key, box: boxOf(key), release: row?.release ?? null });
    }
    return { areas, cursor: page.isDone ? null : page.continueCursor };
  },
});

export const startLoad = internalMutation({
  args: { release: v.string() },
  handler: async (ctx, args) => ctx.db.insert("directoryLoads", { source: "overture", release: args.release.slice(0, 40), state: "running", received: 0, kept: 0, removed: 0, rejected: {}, startedAt: Date.now() }),
});

export const putPlaces = internalMutation({
  args: { loadId: v.id("directoryLoads"), places: v.array(placeValidator) },
  handler: async (ctx, args) => {
    const load = await ctx.db.get(args.loadId);
    if (!load || load.state !== "running") throw new Error("This load isn't running.");
    if (args.places.length > MAX_PLACES) throw new Error(`At most ${MAX_PLACES} places at a time.`);
    const now = Date.now();
    for (const place of args.places) {
      const row = await ctx.db.query("directoryPlaces").withIndex("by_source", (q) => q.eq("source", "overture").eq("sourceId", place.sourceId)).unique();
      const fields = { source: "overture" as const, release: load.release, collectedAt: now, ...place, square: searchSquareOf(place.lat, place.lng) };
      // Replaced, not patched: what the source no longer says is gone.
      if (row) await ctx.db.replace(row._id, fields);
      else await ctx.db.insert("directoryPlaces", fields);
    }
    return args.places.length;
  },
});

/** An area's rows are all written: it is readable, and what the new release dropped goes. */
export const finishArea = internalMutation({
  args: { loadId: v.id("directoryLoads"), key: v.string(), counts: v.record(v.string(), v.number()), regions: v.array(v.string()) },
  handler: async (ctx, args) => {
    const load = await ctx.db.get(args.loadId);
    if (!load || load.state !== "running") throw new Error("This load isn't running.");
    const row = await ctx.db.query("directoryAreas").withIndex("by_key", (q) => q.eq("key", args.key)).unique();
    const fields = { key: args.key, source: "overture" as const, release: load.release, state: "loaded" as const, counts: args.counts, regions: args.regions.slice(0, 8), loadedAt: Date.now() };
    if (row) await ctx.db.replace(row._id, fields);
    else await ctx.db.insert("directoryAreas", fields);
    if (args.key.startsWith("a:")) await ctx.scheduler.runAfter(0, internal.directory.sweepArea, { loadId: load._id, key: args.key });
    return null;
  },
});

/** Removes what an area had from an earlier release, a piece at a time. */
export const sweepArea = internalMutation({
  args: { loadId: v.id("directoryLoads"), key: v.string() },
  handler: async (ctx, args) => {
    const load = await ctx.db.get(args.loadId);
    const area = await ctx.db.query("directoryAreas").withIndex("by_key", (q) => q.eq("key", args.key)).unique();
    // A newer load took the area over: it does its own sweep.
    if (!load || !area || area.release !== load.release) return null;
    const older = await ctx.db.query("directoryPlaces").withIndex("by_area_release", (q) => q.eq("area", args.key).lt("release", load.release)).take(SWEEP);
    const newer = older.length < SWEEP ? await ctx.db.query("directoryPlaces").withIndex("by_area_release", (q) => q.eq("area", args.key).gt("release", load.release)).take(SWEEP - older.length) : [];
    for (const row of [...older, ...newer]) await ctx.db.delete(row._id);
    const gone = older.length + newer.length;
    if (gone) await ctx.db.patch(load._id, { removed: load.removed + gone });
    if (gone === SWEEP) await ctx.scheduler.runAfter(0, internal.directory.sweepArea, args);
    return null;
  },
});

export const finishLoad = internalMutation({
  args: { loadId: v.id("directoryLoads"), received: v.number(), kept: v.number(), rejected: v.record(v.string(), v.number()), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const load = await ctx.db.get(args.loadId);
    if (!load || load.state !== "running") return null;
    await ctx.db.patch(load._id, { state: args.problem ? "failed" : "done", received: args.received, kept: args.kept, rejected: args.rejected, ...(args.problem ? { problem: args.problem.slice(0, 300) } : {}), finishedAt: Date.now() });
    return null;
  },
});

// ── Notices ───────────────────────────────────────────────────────────────────────────────────────────

const noticeValidator = v.object({
  noticeId: v.string(),
  key: v.string(),
  solicitation: v.optional(v.string()),
  title: v.string(),
  issuer: v.string(),
  state: literals(NOTICE_STATES),
  typeWords: v.string(),
  naics: v.optional(v.string()),
  psc: v.optional(v.string()),
  setAside: v.optional(v.string()),
  postedAt: v.optional(v.number()),
  deadlineAt: v.optional(v.number()),
  deadlineText: v.optional(v.string()),
  city: v.optional(v.string()),
  region: v.optional(v.string()),
  postalCode: v.optional(v.string()),
  url: v.string(),
});

const STATE_CHANGE: Record<Notice["state"], string> = { open: "It is taking bids.", planned: "It is announced, not yet taking bids.", review: "Its deadline isn't stated in full.", closed: "It closed.", cancelled: "It was cancelled.", awarded: "It was awarded." };

/** What a bidder needs to know changed between two readings of one request, in words. Nothing: an empty list. */
function changesIn(before: Doc<"publicNotices">, after: Notice): string[] {
  const out: string[] = [];
  if (before.state !== after.state) out.push(STATE_CHANGE[after.state]);
  if (before.deadlineText !== after.deadlineText) out.push(after.deadlineText ? `The deadline is now ${after.deadlineText}.` : "Its deadline was taken off.");
  if (before.title !== after.title) out.push("Its title changed.");
  if (before.setAside !== after.setAside) out.push(after.setAside ? `Who may bid is now: ${after.setAside}.` : "Who may bid changed.");
  if (before.postalCode !== after.postalCode || before.city !== after.city) out.push("Where the work is changed.");
  return out;
}

export const saveNotices = internalMutation({
  args: { notices: v.array(noticeValidator), at: v.number() },
  handler: async (ctx, args) => {
    for (const notice of args.notices.slice(0, 100)) {
      const row = await ctx.db.query("publicNotices").withIndex("by_key", (q) => q.eq("key", notice.key)).unique();
      if (!row) {
        await ctx.db.insert("publicNotices", { source: "sam_gov", ...notice, revision: 1, changes: [], firstSeenAt: args.at, checkedAt: args.at });
        continue;
      }
      // An answer that arrives late never undoes a newer one.
      if (row.checkedAt > args.at) continue;
      const changed = changesIn(row, notice);
      await ctx.db.replace(row._id, { source: "sam_gov", ...notice, revision: row.revision + (changed.length ? 1 : 0), changes: [...row.changes, ...changed.map((words) => ({ at: args.at, words }))].slice(-20), firstSeenAt: row.firstSeenAt, checkedAt: args.at });
    }
    return null;
  },
});

/** Requests the whole feed no longer has: taken down by the agency, so nobody is told to bid on them. */
export const retireNotices = internalMutation({
  args: { before: v.number() },
  handler: async (ctx, args) => {
    let gone = 0;
    for (const state of ["open", "planned", "review"] as const) {
      const rows = await ctx.db.query("publicNotices").withIndex("by_state_checked", (q) => q.eq("state", state).lt("checkedAt", args.before)).take(100);
      for (const row of rows) await ctx.db.patch(row._id, { state: "closed", revision: row.revision + 1, changes: [...row.changes, { at: args.before, words: "SAM.gov no longer lists it." }].slice(-20), checkedAt: args.before });
      gone += rows.length;
      if (rows.length === 100) await ctx.scheduler.runAfter(0, internal.directory.retireNotices, args);
    }
    return gone;
  },
});

async function noteLoad(ctx: MutationCtx, input: { at: number; received: number; kept: number; problem?: string }) {
  await ctx.db.insert("directoryLoads", { source: "sam_gov", release: new Date(input.at).toISOString().slice(0, 10), state: input.problem ? "failed" : "done", received: input.received, kept: input.kept, removed: 0, rejected: {}, ...(input.problem ? { problem: input.problem.slice(0, 300) } : {}), startedAt: input.at, finishedAt: Date.now() });
}
export const noteNotices = internalMutation({
  args: { at: v.number(), received: v.number(), kept: v.number(), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await noteLoad(ctx, args);
    return null;
  },
});

/** Once a day, for everyone at once. A failure keeps what was there, says why, and takes nothing down. */
export const refreshNotices = internalAction({
  args: {},
  handler: async (raw): Promise<{ ran: boolean; kept: number }> => {
    const ctx = steadyCtx(raw);
    if (!onForSomeone("bids") || isStopped("bids", null)) return { ran: false, kept: 0 };
    const at = Date.now();
    const answer = await readSam(at);
    if (answer.kind === "failure") {
      await ctx.runMutation(internal.directory.noteNotices, { at, received: 0, kept: 0, problem: answer.words });
      return { ran: true, kept: 0 };
    }
    for (let i = 0; i < answer.notices.length; i += 100) await ctx.runMutation(internal.directory.saveNotices, { notices: answer.notices.slice(i, i + 100), at });
    if (answer.whole) await ctx.runMutation(internal.directory.retireNotices, { before: at });
    await ctx.runMutation(internal.directory.noteNotices, { at, received: answer.received, kept: answer.notices.length });
    return { ran: true, kept: answer.notices.length };
  },
});
