/**
 * Findings from the records kept from Jobber (lib/jobber/findings.ts holds the rules).
 *
 * `refresh` works every finding out again from the records: new conditions become open findings, conditions
 * that no longer hold are resolved by themselves, and a finding a person dismissed stays dismissed. It runs
 * after each import and, at most once a minute, after Jobber reports changes. It writes findings only: it
 * contacts no one, prepares no message and changes nothing in Jobber.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { companyQuery, managerMutation } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { findingsFor } from "./lib/jobber/findings";
import { agentsOf, JOBBER_AGENTS } from "./lib/jobber/schema";

/** Changes from Jobber arrive in bursts; findings are worked out again at most this often. */
export const REFRESH_EVERY = 60_000;

async function jobberConnection(ctx: { db: QueryCtx["db"] }, companyId: Id<"companies">) {
  return ctx.db
    .query("connectorConnections")
    .withIndex("by_company_system", (q) => q.eq("companyId", companyId).eq("system", "jobber"))
    .order("desc")
    .first();
}

/** Queues a refresh unless one is already queued within the last minute (called when Jobber's records change). */
export async function queueRefresh(ctx: MutationCtx, connection: Doc<"connectorConnections">) {
  if (!connection.sync) return;
  const now = Date.now();
  if ((connection.sync.findingsQueuedAt ?? 0) > now - REFRESH_EVERY) return;
  await ctx.db.patch(connection._id, { sync: { ...connection.sync, findingsQueuedAt: now } });
  await ctx.scheduler.runAfter(REFRESH_EVERY / 2, internal.jobberFindings.refresh, { companyId: connection.companyId });
}

export const refresh = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    const connection = await jobberConnection(ctx, args.companyId);
    if (!company) return null;
    const now = Date.now();
    // Not syncing (never started, disconnected, or records removed): open findings can't be kept current, so they close.
    const syncing = connection && connection.status === "connected" && connection.sync && !connection.recordChoice;
    const drafts = syncing ? await findingsFor({ db: ctx.db, companyId: args.companyId }, agentsOf(connection.jobberSetup), company.timezone, now) : [];
    const wanted = new Map(drafts.map((d) => [d.key, d]));
    const open = await ctx.db
      .query("jobberFindings")
      .withIndex("by_company_status", (q) => q.eq("companyId", args.companyId).eq("status", "open"))
      .take(1000);
    for (const row of open) {
      const draft = wanted.get(row.key);
      if (!draft) await ctx.db.patch(row._id, { status: "resolved", resolvedAt: now, updatedAt: now });
    }
    let opened = 0;
    for (const draft of drafts) {
      const existing = await ctx.db
        .query("jobberFindings")
        .withIndex("by_company_key", (q) => q.eq("companyId", args.companyId).eq("key", draft.key))
        .first();
      if (existing?.status === "dismissed") continue;
      const fields = { ...draft, status: "open" as const, updatedAt: now, resolvedAt: undefined };
      if (existing) await ctx.db.patch(existing._id, { ...fields, detectedAt: existing.status === "resolved" ? now : existing.detectedAt });
      else {
        await ctx.db.insert("jobberFindings", { companyId: args.companyId, ...fields, detectedAt: now });
        opened += 1;
      }
    }
    if (connection?.sync) await ctx.db.patch(connection._id, { sync: { ...connection.sync, findingsQueuedAt: undefined } });
    return { open: drafts.length, opened };
  },
});

/** Open findings, newest first, grouped by agent on the screen. Everyone in the company may read them. */
export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("jobberFindings")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "open"))
      .order("desc")
      .take(300);
    const resolved = await ctx.db
      .query("jobberFindings")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "resolved"))
      .order("desc")
      .take(100);
    const connection = await jobberConnection(ctx, ctx.companyId);
    const findings = await Promise.all(
      rows.map(async (row) => ({
        id: row._id,
        kind: row.kind,
        agent: row.agent ?? null,
        headline: row.headline,
        why: row.why,
        evidence: row.evidence,
        missing: row.missing,
        records: row.records,
        customer: row.customerId ? ((await ctx.db.get(row.customerId))?.name ?? null) : null,
        next: row.next,
        needs: row.needs,
        detectedAt: row.detectedAt,
      })),
    );
    return {
      findings,
      agents: agentsOf(connection?.jobberSetup),
      byAgent: Object.fromEntries(JOBBER_AGENTS.map((agent) => [agent, findings.filter((f) => f.agent === agent).length])),
      resolvedRecently: resolved.filter((r) => (r.resolvedAt ?? 0) > Date.now() - 7 * 86_400_000).length,
      canDismiss: ctx.role === "owner" || ctx.role === "manager",
    };
  },
});

/** A person says a finding doesn't need anything. It stays dismissed even if the records still show it. */
export const dismiss = managerMutation({
  args: { findingId: v.id("jobberFindings") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.findingId);
    if (!row || row.companyId !== ctx.companyId) throw userError("That finding wasn't found.");
    if (row.status !== "open") return null;
    await ctx.db.patch(row._id, { status: "dismissed", dismissedAt: Date.now(), dismissedBy: ctx.member._id, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "jobber.finding_dismissed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { kind: row.kind } });
    return null;
  },
});
