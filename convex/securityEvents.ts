/**
 * Security events (convex/lib/security/catalog.ts; docs/operations/10-security-events.md).
 *
 *  - `note`: where a signal happens outside a mutation (a webhook, an action), it is filed through here.
 *  - `overview`: the staff Security view. Staff admins only: it spans every company.
 *  - `purge`: deletes events older than SECURITY_RETENTION_DAYS, every day.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { staffQuery } from "./lib/builders";
import { CATEGORY_LABELS, SECURITY_CATEGORIES, SECURITY_RETENTION_DAYS, SECURITY_SIGNALS, type SecurityCategory, type SecuritySignal } from "./lib/security/catalog";
import { noteSecuritySignal } from "./lib/security/record";
import { securityCategoryValidator } from "./lib/security/schema";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** The most rows the overview reads for its counts. Past this it says "at least". */
const COUNT_LIMIT = 5000;
const LIST_LIMIT = 100;
const PURGE_BATCH = 500;

const isSignal = (value: string): value is SecuritySignal => Object.prototype.hasOwnProperty.call(SECURITY_SIGNALS, value);

export const note = internalMutation({
  args: {
    signal: v.string(),
    companyId: v.optional(v.id("companies")),
    actor: v.optional(v.object({ kind: v.string(), id: v.optional(v.string()) })),
    subject: v.optional(v.object({ table: v.string(), id: v.string() })),
    account: v.optional(v.string()),
    detail: v.optional(v.string()),
    countBy: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!isSignal(args.signal)) return null;
    await noteSecuritySignal(ctx, { ...args, signal: args.signal });
    return null;
  },
});

type Row = {
  id: Id<"securityEvents">;
  type: string;
  category: SecurityCategory;
  categoryLabel: string;
  severity: Doc<"securityEvents">["severity"];
  company: { id: Id<"companies">; name: string } | null;
  actor: Doc<"securityEvents">["actor"] | null;
  subject: Doc<"securityEvents">["subject"] | null;
  account: string | null;
  detail: string | null;
  count: number;
  firstAt: number;
  at: number;
};

export const overview = staffQuery({
  args: { category: v.optional(securityCategoryValidator), severity: v.optional(v.union(v.literal("notice"), v.literal("warning"))) },
  handler: async (ctx, args) => {
    // It spans every company and names who changed what: staff admins only. Anyone else is told so by the page.
    if (ctx.staff.role !== "admin") return null;
    const now = Date.now();
    const week = await ctx.db
      .query("securityEvents")
      .withIndex("by_at", (q) => q.gt("at", now - 7 * DAY))
      .order("desc")
      .take(COUNT_LIMIT);
    const counts = SECURITY_CATEGORIES.map((category) => {
      const rows = week.filter((row) => row.category === category);
      const sum = (list: typeof rows) => list.reduce((total, row) => total + row.count, 0);
      return {
        category,
        label: CATEGORY_LABELS[category],
        day: sum(rows.filter((row) => row.at > now - DAY)),
        week: sum(rows),
        warnings: sum(rows.filter((row) => row.severity === "warning")),
      };
    });
    const rank = { info: 0, notice: 1, warning: 2 } as const;
    const picked = (
      args.category
        ? await ctx.db
            .query("securityEvents")
            .withIndex("by_category_at", (q) => q.eq("category", args.category!))
            .order("desc")
            .take(args.severity ? LIST_LIMIT * 5 : LIST_LIMIT)
        : week.length >= COUNT_LIMIT || args.severity
          ? week
          : await ctx.db.query("securityEvents").withIndex("by_at").order("desc").take(LIST_LIMIT)
    )
      .filter((row) => !args.severity || rank[row.severity] >= rank[args.severity])
      .slice(0, LIST_LIMIT);
    const names = new Map<Id<"companies">, string>();
    for (const row of picked) {
      if (!row.companyId || names.has(row.companyId)) continue;
      const company = await ctx.db.get(row.companyId);
      names.set(row.companyId, company?.name ?? "A deleted company");
    }
    const rows: Row[] = picked.map((row) => ({
      id: row._id,
      type: row.type,
      category: row.category,
      categoryLabel: CATEGORY_LABELS[row.category],
      severity: row.severity,
      company: row.companyId ? { id: row.companyId, name: names.get(row.companyId)! } : null,
      actor: row.actor ?? null,
      subject: row.subject ?? null,
      account: row.account ?? null,
      detail: row.detail ?? null,
      count: row.count,
      firstAt: row.firstAt,
      at: row.at,
    }));
    return { counts, countsComplete: week.length < COUNT_LIMIT, rows, retentionDays: SECURITY_RETENTION_DAYS };
  },
});

export const purge = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const old = await ctx.db
      .query("securityEvents")
      .withIndex("by_at", (q) => q.lt("at", Date.now() - SECURITY_RETENTION_DAYS * DAY))
      .take(PURGE_BATCH);
    for (const row of old) await ctx.db.delete(row._id);
    if (old.length === PURGE_BATCH) await ctx.scheduler.runAfter(0, internal.securityEvents.purge, {});
    return old.length;
  },
});
