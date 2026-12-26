/**
 * Staff console: outside assistants (MCP) for one company (docs/mcp/00-architecture.md). Staff open a company to
 * assistants, or close it again, with a reason that is kept. They see counts and times only: never a token, what an
 * assistant asked about, or what it was told.
 */
import { v } from "convex/values";

import { staffMutation, staffQuery } from "./lib/builders";
import { notFound } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { companyRefusal, connectionState, REFUSALS, type RefusalReason } from "./lib/mcp/access";
import { text } from "./lib/text";

const DAY = 24 * 60 * 60_000;
const READ = 1_000;

export const status = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const now = Date.now();
    const tokens = await ctx.db
      .query("mcpTokens")
      .withIndex("by_company_created", (q) => q.eq("companyId", company._id))
      .order("desc")
      .take(200);
    const connections = await ctx.db
      .query("mcpConnections")
      .withIndex("by_company_created", (q) => q.eq("companyId", company._id))
      .order("desc")
      .take(200);
    const calls = await ctx.db
      .query("mcpCalls")
      .withIndex("by_company_at", (q) => q.eq("companyId", company._id).gte("at", now - 7 * DAY))
      .order("desc")
      .take(READ + 1);
    const refusals = new Map<string, number>();
    for (const call of calls.slice(0, READ)) if (call.status !== "ok") refusals.set(call.reason ?? "other", (refusals.get(call.reason ?? "other") ?? 0) + 1);
    const by = company.assistants?.changedBy ? await ctx.db.get(company.assistants.changedBy) : null;
    const blocked = companyRefusal(company);
    return {
      /** The endpoint's own switch, for everyone (MCP_SERVER). */
      serverOn: process.env.MCP_SERVER?.trim().toLowerCase() === "on",
      open: company.assistants?.open ?? false,
      changedAt: company.assistants?.changedAt ?? null,
      by: by?.name ?? null,
      note: company.assistants?.note ?? null,
      stoppedByOwnerAt: company.assistants?.stoppedAt ?? null,
      blocked: blocked ? REFUSALS[blocked].owner : null,
      activeAccess: tokens.filter((row) => row.revokedAt === undefined && row.expiresAt > now).length + connections.filter((row) => connectionState(row, now) === "active").length,
      managersAllowed: company.assistants?.managers === true,
      lastSuccessAt: [...tokens, ...connections].reduce<number | null>((latest, row) => (row.lastUsedAt !== undefined && (latest === null || row.lastUsedAt > latest) ? row.lastUsedAt : latest), null),
      week: { allowed: calls.slice(0, READ).filter((call) => call.status === "ok").length, refusals: [...refusals].map(([reason, count]) => ({ words: reason in REFUSALS ? REFUSALS[reason as RefusalReason].owner : "Couldn't be carried out", count })), more: calls.length > READ },
    };
  },
});

/** Opens or closes assistants for one company. Closing refuses every assistant's next call; access isn't revoked. */
export const setOpen = staffMutation({
  adminOnly: true,
  args: { companyId: v.id("companies"), open: v.boolean(), note: v.string() },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const note = text(args.note, "The reason", 300);
    await ctx.db.patch(company._id, { assistants: { ...company.assistants, open: args.open, changedAt: Date.now(), changedBy: ctx.staff._id, note } });
    await recordEvent(ctx, { companyId: company._id, type: args.open ? "mcp.opened" : "mcp.closed", actor: { kind: "system" }, subject: { table: "companies", id: company._id }, data: { by: ctx.staff._id } });
    return null;
  },
});
