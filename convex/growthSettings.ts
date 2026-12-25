/**
 * HQ › Sales › Settings: sender identity, sending rules, AI authority, approved knowledge, the emergency stop and
 * the GoHighLevel cutover (docs/growth/00-architecture.md). Every change is audited. Provider credentials are never
 * stored or returned here: the sender address and number come from deployment settings (lib/growth/senders.ts).
 */
import { v } from "convex/values";

import { staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { promotionalAddressProblem } from "./lib/growth/address";
import { audit, ensureGrowthSettings, growthSettings } from "./lib/growth/records";
import { senderStatus } from "./lib/growth/senders";
import { capabilitiesOf } from "./lib/support/catalog";

/** The few facts every Growth page shows in its frame: the automation mode and whether the emergency stop is on. */
export const status = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const settings = await growthSettings(ctx);
    const caps = capabilitiesOf(ctx.staff);
    return {
      automation: settings.automation,
      highLevel: settings.ghl !== "retired",
      stopped: settings.stopped ? { at: settings.stopped.at, reason: settings.stopped.reason } : null,
      can: { stop: caps.has("growth.edit"), resume: caps.has("growth.publish"), finance: caps.has("growth.finance"), settings: caps.has("growth.read") },
    };
  },
});

export const get = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const settings = await growthSettings(ctx);
    const caps = capabilitiesOf(ctx.staff);
    const knowledge = [];
    for (const kind of ["fact", "offer", "answer", "link"] as const) {
      const rows = await ctx.db
        .query("growthKnowledge")
        .withIndex("by_kind", (q) => q.eq("kind", kind))
        .order("desc")
        .take(100);
      for (const k of rows) if (!k.archived) knowledge.push({ id: k._id, kind: k.kind, title: k.title, body: k.body, url: k.url ?? null, approved: k.approved, version: k.version, updatedAt: k.updatedAt });
    }
    const queuedSync = await ctx.db
      .query("acquisitionSyncJobs")
      .withIndex("by_state_next", (q) => q.eq("state", "queued"))
      .take(201);
    const legacyScheduled = await ctx.db
      .query("prospectMessages")
      .withIndex("by_state_due", (q) => q.eq("state", "scheduled"))
      .take(201);
    const stoppedBy = settings.stopped ? await ctx.db.get(settings.stopped.by) : null;
    return {
      senderName: settings.senderName,
      signature: settings.signature,
      tone: settings.tone,
      defaultTimeZone: settings.defaultTimeZone,
      window: settings.window,
      limits: settings.limits,
      channels: settings.channels,
      automation: settings.automation,
      highLevel: settings.ghl !== "retired",
      stopped: settings.stopped ? { at: settings.stopped.at, reason: settings.stopped.reason, by: stoppedBy ? stoppedBy.name || stoppedBy.email : null } : null,
      aiReplies: settings.aiReplies,
      escalation: settings.escalation,
      bookingUrl: settings.bookingUrl ?? null,
      ghl: { mode: settings.ghl, retiredAt: settings.ghlRetiredAt ?? null, queuedSync: Math.min(queuedSync.length, 200), legacyScheduled: Math.min(legacyScheduled.length, 200) },
      senders: senderStatus(settings.senderName),
      knowledge,
      can: { publish: caps.has("growth.publish"), senders: caps.has("growth.senders"), edit: caps.has("growth.edit") },
    };
  },
});

const HTTPS = /^https:\/\/[^\s]+$/;

export const saveSender = staffMutation({
  capability: "growth.senders",
  args: { senderName: v.string(), signature: v.string() },
  handler: async (ctx, args) => {
    const name = args.senderName.trim().slice(0, 60);
    if (!name) throw userError("Name the sender.");
    const row = await ensureGrowthSettings(ctx);
    await ctx.db.patch(row._id, { senderName: name, signature: args.signature.trim().slice(0, 300), updatedBy: ctx.staff._id, updatedAt: Date.now() });
    await audit(ctx, ctx.staff._id, "sender_changed", `Sender name “${row.senderName}” → “${name}”`);
    return null;
  },
});

export const saveRules = staffMutation({
  capability: "growth.publish",
  args: {
    tone: v.string(),
    defaultTimeZone: v.string(),
    window: v.object({ startHour: v.number(), endHour: v.number(), days: v.array(v.number()) }),
    limits: v.object({ maxAutomatedPerContact: v.number(), minSpacingMinutes: v.number(), dailyAutomatedCap: v.number(), dailyAiBudgetCents: v.number() }),
    channels: v.object({ sms: v.boolean(), email: v.boolean() }),
    aiReplies: v.boolean(),
    escalation: v.object({ pricing: v.boolean(), contract: v.boolean(), unsupported: v.boolean(), migration: v.boolean(), dates: v.boolean(), complaints: v.boolean() }),
    bookingUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: args.defaultTimeZone });
    } catch {
      throw userError("That time zone isn't recognised.");
    }
    const { startHour, endHour, days } = args.window;
    if (!(startHour >= 0 && endHour <= 24 && startHour < endHour)) throw userError("Sending hours must start before they end.");
    if (!days.length || days.some((d) => d < 0 || d > 6)) throw userError("Choose at least one sending day.");
    const l = args.limits;
    if (l.maxAutomatedPerContact < 1 || l.maxAutomatedPerContact > 30) throw userError("Automated messages per contact must be between 1 and 30.");
    if (l.minSpacingMinutes < 30) throw userError("Keep at least 30 minutes between automated messages.");
    if (l.dailyAutomatedCap < 1 || l.dailyAutomatedCap > 2000) throw userError("The daily cap must be between 1 and 2,000.");
    if (l.dailyAiBudgetCents < 0 || l.dailyAiBudgetCents > 100_000) throw userError("The daily AI budget must be between $0 and $1,000.");
    const booking = args.bookingUrl?.trim();
    if (booking && !HTTPS.test(booking)) throw userError("The booking link must start with https://");
    const row = await ensureGrowthSettings(ctx);
    if (args.channels.email && !row.channels.email && row.automation === "live") {
      const problem = await promotionalAddressProblem(ctx);
      if (problem) throw userError(problem);
    }
    await ctx.db.patch(row._id, { tone: args.tone.trim().slice(0, 400), defaultTimeZone: args.defaultTimeZone, window: { startHour: Math.round(startHour), endHour: Math.round(endHour), days: [...new Set(days.map(Math.round))].sort() }, limits: l, channels: args.channels, aiReplies: args.aiReplies, escalation: args.escalation, bookingUrl: booking || undefined, updatedBy: ctx.staff._id, updatedAt: Date.now() });
    await audit(ctx, ctx.staff._id, "rules_changed", `Window ${startHour}–${endHour}, ${l.maxAutomatedPerContact}/contact, cap ${l.dailyAutomatedCap}/day, AI ${args.aiReplies ? "on" : "off"}, booking ${booking ? "set" : "unset"}`);
    return null;
  },
});

/** off → dry_run → live. Live is an explicit admin action; journeys must also be live to send. */
export const setAutomation = staffMutation({
  capability: "growth.publish",
  args: { mode: v.union(v.literal("off"), v.literal("dry_run"), v.literal("live")), confirm: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ensureGrowthSettings(ctx);
    if (args.mode === "live" && args.confirm !== "SEND") throw userError("Type SEND to turn on live sending.");
    if (args.mode === "live" && row.automation !== "live" && row.channels.email) {
      const problem = await promotionalAddressProblem(ctx);
      if (problem) throw userError(problem);
    }
    await ctx.db.patch(row._id, { automation: args.mode, updatedBy: ctx.staff._id, updatedAt: Date.now() });
    await audit(ctx, ctx.staff._id, "automation_mode", `${row.automation} → ${args.mode}`);
    return null;
  },
});

/** The emergency stop: no Growth message goes, a person's included, until it is lifted. */
export const stopAll = staffMutation({
  capability: "growth.edit",
  args: { reason: v.string() },
  handler: async (ctx, args) => {
    const row = await ensureGrowthSettings(ctx);
    const reason = args.reason.trim().slice(0, 200) || "Stopped";
    await ctx.db.patch(row._id, { stopped: { by: ctx.staff._id, at: Date.now(), reason }, updatedAt: Date.now() });
    await audit(ctx, ctx.staff._id, "emergency_stop", reason);
    return null;
  },
});

export const resumeAll = staffMutation({
  capability: "growth.publish",
  args: {},
  handler: async (ctx) => {
    const row = await ensureGrowthSettings(ctx);
    if (!row.stopped) return null;
    await ctx.db.patch(row._id, { stopped: undefined, updatedAt: Date.now() });
    await audit(ctx, ctx.staff._id, "emergency_resume", `Lifted the stop from ${new Date(row.stopped.at).toISOString()}`);
    return null;
  },
});

// ── Approved knowledge ──────────────────────────────────────────────────────────────────────────

export const saveKnowledge = staffMutation({
  capability: "growth.edit",
  args: { id: v.optional(v.id("growthKnowledge")), kind: v.union(v.literal("fact"), v.literal("offer"), v.literal("answer"), v.literal("link")), title: v.string(), body: v.string(), url: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const title = args.title.trim().slice(0, 120);
    const body = args.body.trim().slice(0, 2000);
    if (!title || !body) throw userError("Add a title and the approved wording.");
    const url = args.url?.trim();
    if (args.kind === "link" && (!url || !HTTPS.test(url))) throw userError("A link needs an https:// address.");
    const now = Date.now();
    if (args.id) {
      const row = await ctx.db.get(args.id);
      if (!row) throw userError("That item no longer exists.");
      // Changing approved wording takes the approval away until it is approved again.
      await ctx.db.patch(row._id, { kind: args.kind, title, body, url: url || undefined, approved: false, approvedBy: undefined, approvedAt: undefined, version: row.version + 1, updatedBy: ctx.staff._id, updatedAt: now });
      return row._id;
    }
    return ctx.db.insert("growthKnowledge", { kind: args.kind, title, body, ...(url ? { url } : {}), approved: false, version: 1, updatedBy: ctx.staff._id, updatedAt: now });
  },
});

export const approveKnowledge = staffMutation({
  capability: "growth.publish",
  args: { id: v.id("growthKnowledge"), approved: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row) throw userError("That item no longer exists.");
    await ctx.db.patch(row._id, { approved: args.approved, ...(args.approved ? { approvedBy: ctx.staff._id, approvedAt: Date.now() } : { approvedBy: undefined, approvedAt: undefined }) });
    await audit(ctx, ctx.staff._id, args.approved ? "knowledge_approved" : "knowledge_unapproved", `${row.kind}: ${row.title} (v${row.version})`);
    return null;
  },
});

export const archiveKnowledge = staffMutation({
  capability: "growth.edit",
  args: { id: v.id("growthKnowledge") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row) return null;
    await ctx.db.patch(row._id, { archived: true, approved: false });
    await audit(ctx, ctx.staff._id, "knowledge_archived", `${row.kind}: ${row.title}`);
    return null;
  },
});

// ── GoHighLevel cutover (docs/growth/02-ghl-cutover.md) ─────────────────────────────────────────

/**
 * Retires GoHighLevel from Selestial's own acquisition: no new sync jobs, queued ones closed, legacy scheduled
 * messages settled. Historical GHL ids stay on every record. Customers' own HighLevel connections are a different
 * system (convex/highlevel*.ts) and are not touched.
 */
export const retireGhl = staffMutation({
  capability: "growth.senders",
  args: { confirm: v.string() },
  handler: async (ctx, args) => {
    if (args.confirm !== "RETIRE") throw userError("Type RETIRE to confirm.");
    const row = await ensureGrowthSettings(ctx);
    const now = Date.now();
    let closed = 0;
    for (const state of ["queued", "needs_attention"] as const) {
      const jobs = await ctx.db
        .query("acquisitionSyncJobs")
        .withIndex("by_state_next", (q) => q.eq("state", state))
        .take(500);
      for (const job of jobs) {
        await ctx.db.patch(job._id, { state: "completed", lastError: "GoHighLevel retired for Selestial's own acquisition", completedAt: now, updatedAt: now });
        closed += 1;
      }
    }
    const legacy = await ctx.db
      .query("prospectMessages")
      .withIndex("by_state_due", (q) => q.eq("state", "scheduled"))
      .take(500);
    for (const m of legacy) await ctx.db.patch(m._id, { state: "skipped", reason: "Replaced by Growth (GoHighLevel retired)", settledAt: now });
    await ctx.db.patch(row._id, { ghl: "retired", ghlRetiredAt: now, updatedBy: ctx.staff._id, updatedAt: now });
    await audit(ctx, ctx.staff._id, "ghl_retired", `Closed ${closed} sync jobs, settled ${legacy.length} legacy messages`);
    return { closed, legacy: legacy.length };
  },
});

export const restoreGhl = staffMutation({
  capability: "growth.senders",
  args: {},
  handler: async (ctx) => {
    const row = await ensureGrowthSettings(ctx);
    await ctx.db.patch(row._id, { ghl: "sync", ghlRetiredAt: undefined, updatedBy: ctx.staff._id, updatedAt: Date.now() });
    await audit(ctx, ctx.staff._id, "ghl_restored", "GoHighLevel sync turned back on");
    return null;
  },
});
