/**
 * Selestial staff's view of every company's business email (docs/email/06-managed-email.md §13): volumes, delivery
 * health, restrictions, domain approvals and received email that couldn't be processed.
 *
 * Staff see facts, never content: no message words, no attachment, no webhook payload. Every change is recorded on
 * the company's event log with the staff member who made it and why.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { staffMutation, staffQuery } from "./lib/builders";
import { DEFAULT_DAILY_LIMIT } from "./lib/email/managed";
import { healthOf, resumeManagedWaiting } from "./lib/email/managedSend";
import { userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { notifyMembers } from "./lib/notify/route";

const MAX_LIMIT = 20_000;

/** Every company with business email on: how much it sends, how it's landing, and whether it's restricted. */
export const companies = staffQuery({
  args: {},
  capability: "outbound.suspend",
  handler: async (ctx) => {
    const rows = await ctx.db.query("emailSettings").order("desc").take(500);
    const out = [];
    for (const row of rows) {
      const company = await ctx.db.get(row.companyId);
      const senders = await ctx.db
        .query("emailSenders")
        .withIndex("by_company", (q) => q.eq("companyId", row.companyId))
        .take(10);
      const health = healthOf(row);
      out.push({
        companyId: row.companyId,
        company: company?.name ?? "Deleted company",
        addresses: senders.filter((sender) => sender.status === "active").map((sender) => sender.address),
        sentToday: row.today?.sent ?? 0,
        day: row.today?.day ?? null,
        dailyLimit: row.dailyLimit ?? DEFAULT_DAILY_LIMIT,
        health,
        restriction: row.restriction ? { kind: row.restriction.kind, reason: row.restriction.reason, at: row.restriction.at, by: row.restriction.by } : null,
        replies: row.replies,
        testSent: Boolean(row.test?.sentAt),
        testReplied: Boolean(row.test?.replyAt),
      });
    }
    // The ones that need a look first: restricted, then the worst bounce rate.
    return out.sort((a, b) => Number(Boolean(b.restriction)) - Number(Boolean(a.restriction)) || b.health.bounceRate - a.health.bounceRate);
  },
});

/** Received email that couldn't be processed or matched. Facts only: when, for which address, and why. */
export const inboundProblems = staffQuery({
  args: {},
  capability: "agents.recover",
  handler: async (ctx) => {
    const failed = await ctx.db
      .query("emailInbound")
      .withIndex("by_status_next", (q) => q.eq("status", "failed"))
      .order("desc")
      .take(100);
    const unmatched = await ctx.db
      .query("emailInbound")
      .withIndex("by_status_next", (q) => q.eq("status", "unmatched"))
      .order("desc")
      .take(50);
    const view = (row: Doc<"emailInbound">) => ({ id: row._id, status: row.status, receivedAt: row.receivedAt, attempts: row.attempts, note: row.note ?? null, to: row.to.slice(0, 3), companyId: row.companyId ?? null, canRetry: row.status === "failed" && Date.now() - row.receivedAt < 29 * 24 * 60 * 60 * 1000 });
    return { failed: failed.map(view), unmatched: unmatched.map(view) };
  },
});

/** Suspend a company's business email, or lift it. Waiting email goes again once lifted, after every check. Audited. */
export const setRestriction = staffMutation({
  args: { companyId: v.id("companies"), suspended: v.boolean(), reason: v.string() },
  capability: "outbound.suspend",
  handler: async (ctx, args) => {
    const settings = await ctx.db
      .query("emailSettings")
      .withIndex("by_company", (q) => q.eq("companyId", args.companyId))
      .unique();
    if (!settings) throw userError("This company hasn't turned on business email.");
    const reason = args.reason.trim().slice(0, 300);
    if (reason.length < 10) throw userError("Say why, in words the Owner can act on.");
    const now = Date.now();
    if (args.suspended) {
      await ctx.db.patch(settings._id, { restriction: { kind: "suspended", reason, at: now, by: ctx.staff.email }, updatedAt: now });
      await notifyMembers(ctx, { companyId: args.companyId, event: "email_attention", ref: settings._id, key: `paused:${now}`, facts: { kind: "paused" } });
    } else {
      // Lifting resets the health window so the company starts clean, and lets waiting email go.
      await ctx.db.patch(settings._id, { restriction: undefined, health: undefined, updatedAt: now });
      await resumeManagedWaiting(ctx, args.companyId);
    }
    await recordEvent(ctx, { companyId: args.companyId, type: args.suspended ? "email.suspended" : "email.resumed", actor: { kind: "system" }, subject: { table: "emailSettings", id: settings._id }, data: { staffId: ctx.staff._id, reason } });
    return null;
  },
});

/** Set a company's own daily limit (above or below Selestial's default). Audited. */
export const setDailyLimit = staffMutation({
  args: { companyId: v.id("companies"), limit: v.number(), reason: v.string() },
  capability: "outbound.suspend",
  handler: async (ctx, args) => {
    const settings = await ctx.db
      .query("emailSettings")
      .withIndex("by_company", (q) => q.eq("companyId", args.companyId))
      .unique();
    if (!settings) throw userError("This company hasn't turned on business email.");
    const limit = Math.round(args.limit);
    if (!Number.isFinite(limit) || limit < 0 || limit > MAX_LIMIT) throw userError(`Choose a limit between 0 and ${MAX_LIMIT}.`);
    const reason = args.reason.trim().slice(0, 300);
    if (reason.length < 10) throw userError("Say why.");
    await ctx.db.patch(settings._id, { dailyLimit: limit, staffLimit: limit, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: args.companyId, type: "email.limit_changed", actor: { kind: "system" }, subject: { table: "emailSettings", id: settings._id }, data: { staffId: ctx.staff._id, limit, reason } });
    if (limit > (settings.dailyLimit ?? DEFAULT_DAILY_LIMIT)) await resumeManagedWaiting(ctx, args.companyId);
    return null;
  },
});
