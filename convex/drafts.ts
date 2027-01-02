/**
 * Server drafts (docs/reliability/00-tracker.md, Batch 07; the owner's decision of December 12, 2026).
 *
 * A form's unsaved edits are kept per person, company and record. The browser keeps a short local copy for offline
 * gaps. When a save fails or meets a newer version, the edits are also written here, so a cleared browser or
 * another device still has them. A draft is never applied over a newer version by itself: the person sees both
 * and chooses. Drafts expire after 14 days.
 *
 * Only the person who wrote a draft can read or clear it. A draft holds a form's own fields only, never credentials,
 * payment details or file contents, and its size is capped.
 */
import { v } from "convex/values";

import { internalMutation } from "./_generated/server";
import { companyMutation, companyQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { allow } from "./lib/rateLimit";

const DAY = 24 * 60 * 60 * 1000;
export const DRAFT_DAYS = 14;
export const MAX_DRAFT_BYTES = 32 * 1024;

/** The forms that keep server drafts. A new form is added here, so the table never holds anything else. */
const scope = v.literal("setup");
const recordKey = (value: string) => {
  const key = value.trim();
  if (!key || key.length > 120) throw userError("That draft isn't for a record Selestial knows.", "invalid");
  return key;
};

export const mine = companyQuery({
  args: { scope, recordKey: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("drafts")
      .withIndex("by_member_record", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id).eq("scope", args.scope).eq("recordKey", args.recordKey))
      .first();
    if (!row || row.expiresAt <= Date.now()) return null;
    let patch: unknown;
    try {
      patch = JSON.parse(row.patch);
    } catch {
      return null;
    }
    return { base: row.base, patch, savedAt: row.savedAt };
  },
});

export const save = companyMutation({
  anyArea: true,
  args: { scope, recordKey: v.string(), base: v.number(), patch: v.string() },
  handler: async (ctx, args) => {
    const key = recordKey(args.recordKey);
    if (args.patch.length > MAX_DRAFT_BYTES) throw userError("These changes are too large to keep as a draft. Save them, or copy what you need.", "invalid");
    let parsed: unknown;
    try {
      parsed = JSON.parse(args.patch);
    } catch {
      throw userError("That draft couldn't be read.", "invalid");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw userError("That draft couldn't be read.", "invalid");
    if (!(await allow(ctx, `drafts.save:${ctx.member._id}`, 30, 60_000))) throw userError("Drafts are being kept very often. Try again in a minute.", "limit");
    const now = Date.now();
    const existing = await ctx.db
      .query("drafts")
      .withIndex("by_member_record", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id).eq("scope", args.scope).eq("recordKey", key))
      .first();
    const fields = { base: args.base, patch: args.patch, savedAt: now, expiresAt: now + DRAFT_DAYS * DAY };
    if (existing) await ctx.db.patch(existing._id, fields);
    else await ctx.db.insert("drafts", { companyId: ctx.companyId, memberId: ctx.member._id, scope: args.scope, recordKey: key, ...fields });
    return { savedAt: now };
  },
});

export const clear = companyMutation({
  anyArea: true,
  args: { scope, recordKey: v.string() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("drafts")
      .withIndex("by_member_record", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id).eq("scope", args.scope).eq("recordKey", args.recordKey))
      .take(10);
    for (const row of rows) await ctx.db.delete(row._id);
    return { cleared: rows.length };
  },
});

/** Daily: drafts past their 14 days are deleted. */
export const purge = internalMutation({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("drafts")
      .withIndex("by_expires", (q) => q.lt("expiresAt", Date.now()))
      .take(500);
    for (const row of rows) await ctx.db.delete(row._id);
    return { deleted: rows.length };
  },
});
