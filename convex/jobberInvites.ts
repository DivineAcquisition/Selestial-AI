/**
 * Inviting companies to keep Jobber in sync (docs/integrations/jobber/phase-5.md). Run by someone with access
 * to the deployment; no browser, member or support session can call these:
 *
 *   npx convex run --prod jobberInvites:list
 *   npx convex run --prod jobberInvites:invite '{"companyId":"<id>","note":"Design partner"}'
 *   npx convex run --prod jobberInvites:invite '{"companyId":"<id>","testing":true,"note":"Our Jobber testing account"}'
 *   npx convex run --prod jobberInvites:revoke '{"companyId":"<id>"}'
 *
 * At most 5 paying invitations (Jobber's Draft-app limit). Mark `testing` only for a company that connects a
 * Jobber developer testing account: those don't count, and marking a paying account as testing would risk
 * Jobber blocking the app for everyone.
 */
import { v } from "convex/values";

import { internalMutation, internalQuery } from "./_generated/server";
import { recordEvent } from "./lib/events";
import { inviteOf, PAYING_LIMIT } from "./lib/jobber/invites";

export const list = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("jobberInvites").take(200);
    const out = [];
    for (const row of rows) {
      const company = await ctx.db.get(row.companyId);
      const connection = await ctx.db
        .query("connectorConnections")
        .withIndex("by_company_system", (q) => q.eq("companyId", row.companyId).eq("system", "jobber"))
        .order("desc")
        .first();
      out.push({ companyId: row.companyId, company: company?.name ?? null, testing: row.testing, note: row.note ?? null, invitedAt: row.invitedAt, jobber: connection ? { status: connection.status, account: connection.account ?? null } : null });
    }
    const paying = rows.filter((r) => !r.testing).length;
    return { paying, limit: PAYING_LIMIT, left: Math.max(0, PAYING_LIMIT - paying), invites: out };
  },
});

export const invite = internalMutation({
  args: { companyId: v.id("companies"), testing: v.optional(v.boolean()), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) throw new Error("No such company.");
    const testing = args.testing ?? false;
    const existing = await inviteOf(ctx, args.companyId);
    if (!testing && (!existing || existing.testing)) {
      const paying = (await ctx.db.query("jobberInvites").take(200)).filter((r) => !r.testing).length;
      if (paying >= PAYING_LIMIT) throw new Error(`Already ${paying} paying invitations. Jobber blocks a Draft app connected to more than ${PAYING_LIMIT} paying accounts, so revoke one first.`);
    }
    const note = args.note?.trim().slice(0, 200) || undefined;
    if (existing) await ctx.db.patch(existing._id, { testing, note: note ?? existing.note });
    else await ctx.db.insert("jobberInvites", { companyId: args.companyId, testing, note, invitedAt: Date.now() });
    await recordEvent(ctx, { companyId: args.companyId, type: "jobber.invited", actor: { kind: "system" }, subject: { table: "companies", id: args.companyId }, data: { testing } });
    return null;
  },
});

/** Ends an invitation. Refused while the company is connected: its Owner disconnects first, choosing what happens to the records. */
export const revoke = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const existing = await inviteOf(ctx, args.companyId);
    if (!existing) return null;
    const connections = await ctx.db
      .query("connectorConnections")
      .withIndex("by_company_system", (q) => q.eq("companyId", args.companyId).eq("system", "jobber"))
      .take(20);
    if (connections.some((c) => c.status !== "disconnected")) throw new Error("This company is still connected to Jobber. Its Owner disconnects in Settings › Jobber first, choosing whether to keep the records.");
    await ctx.db.delete(existing._id);
    await recordEvent(ctx, { companyId: args.companyId, type: "jobber.invite_revoked", actor: { kind: "system" }, subject: { table: "companies", id: args.companyId }, data: {} });
    return null;
  },
});
