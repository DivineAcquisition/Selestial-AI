/**
 * Standing authority in Agent Controls (agent autonomy brief, workstream 2): the Owner lets one agent do one internal
 * thing without asking, within a scope, until a date, and can see, pause or revoke it at any time. The rules are in
 * lib/controls/grants.ts; the gate applies them on every call, including scheduled retries and resumed work, so a
 * revoke or pause stops anything queued at its next step.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { managerQuery, ownerMutation } from "./lib/builders";
import { GRANTABLE_APP_TOOLS, grantable, live, STATE_WORDS } from "./lib/controls/grants";
import { userError, notFound } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { actionDef } from "./lib/permissionCatalog";
import { agentValidator } from "./lib/statuses";

const DAY = 24 * 60 * 60_000;
/** A grant lasts at most this long; renewing is a new decision. */
const MAX_DAYS = 90;
const MAX_PER_DAY = 50;

const levelValidator = v.union(v.literal("execute_and_report"), v.literal("execute"));
const hoursValidator = v.object({ startMinute: v.number(), endMinute: v.number() });

function words(grant: Doc<"standingGrants">): string {
  const def = actionDef(grant.action);
  const what = grant.appTool ? (GRANTABLE_APP_TOOLS[grant.appTool]?.words ?? grant.appTool) : (def?.label ?? grant.action);
  return `${what}, up to ${grant.perDay} a day${grant.total !== undefined ? ` (${grant.total} in all)` : ""}, ${grant.level === "execute" ? "without asking" : "without asking, and you're notified each time"}`;
}

function view(grant: Doc<"standingGrants">, now: number) {
  return {
    id: grant._id,
    agent: grant.agent,
    action: grant.action,
    appTool: grant.appTool ?? null,
    objectiveId: grant.objectiveId ?? null,
    level: grant.level,
    perDay: grant.perDay,
    total: grant.total ?? null,
    used: grant.used,
    hours: grant.hours ?? null,
    expiresAt: grant.expiresAt,
    pausedUntil: grant.pausedUntil ?? null,
    revokedAt: grant.revokedAt ?? null,
    note: grant.note,
    words: words(grant),
    state: STATE_WORDS(grant, now),
    createdAt: grant.createdAt,
  };
}

/** Every grant, newest first, with its state now. Owners and Managers see them; only the Owner changes them. */
export const list = managerQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("standingGrants")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(100);
    const out = [];
    for (const row of rows) out.push({ ...view(row, now), inForce: await live(ctx, row, ctx.company, now) });
    return out;
  },
});

/**
 * "What would this allow?" before saving: what it covers and what it never covers, and from the records how often this
 * exact work waited for a person in the last 30 days (each of those would have run without asking).
 */
export const preview = managerQuery({
  args: { agent: agentValidator, action: v.string(), appTool: v.optional(v.string()), perDay: v.number() },
  handler: async (ctx, args) => {
    const ok = grantable(args.action, args.appTool);
    const def = actionDef(args.action);
    if (!ok.ok || !def || def.agent !== args.agent) return { ok: false as const, why: ok.ok ? "That action isn't this agent's." : ok.why };
    const since = Date.now() - 30 * DAY;
    const steps = await ctx.db
      .query("agentRunSteps")
      .withIndex("by_company_agent_at", (q) => q.eq("companyId", ctx.companyId).eq("agent", args.agent).gte("at", since))
      .take(2000);
    const waited = steps.filter((s) => s.action === args.action && s.decision === "proposed" && (!args.appTool || (typeof s.input === "string" ? s.input.includes(`"tool":"${args.appTool}"`) : false)));
    return {
      ok: true as const,
      allowed: [args.appTool ? (GRANTABLE_APP_TOOLS[args.appTool]?.words ?? args.appTool) : def.label, `At most ${args.perDay} a day, and never the same work about the same record twice.`],
      excluded: [
        "Anything that moves money, sends to someone not on the record, or passes a limit: those still wait for a person.",
        "Work started from a customer's, applicant's or website's words: that still waits for a person.",
        "Any other action, and anything the agent's plan, pause or the objective doesn't allow.",
      ],
      waitedLast30Days: waited.length,
      wouldRunLast30Days: Math.min(waited.length, args.perDay * 30),
    };
  },
});

export const create = ownerMutation({
  args: {
    agent: agentValidator,
    action: v.string(),
    appTool: v.optional(v.string()),
    objectiveId: v.optional(v.id("objectives")),
    level: levelValidator,
    perDay: v.number(),
    total: v.optional(v.number()),
    hours: v.optional(hoursValidator),
    days: v.number(),
    note: v.string(),
  },
  handler: async (ctx, args) => {
    const def = actionDef(args.action);
    if (!def || def.agent !== args.agent) throw userError("That action isn't this agent's.");
    const ok = grantable(args.action, args.appTool);
    if (!ok.ok) throw userError(ok.why);
    if (!Number.isInteger(args.perDay) || args.perDay < 1 || args.perDay > MAX_PER_DAY) throw userError(`Choose between 1 and ${MAX_PER_DAY} a day.`);
    if (args.total !== undefined && (!Number.isInteger(args.total) || args.total < 1)) throw userError("The total must be a whole number, at least 1.");
    if (!(args.days >= 1 && args.days <= MAX_DAYS)) throw userError(`A standing permission lasts 1 to ${MAX_DAYS} days.`);
    if (args.hours && !(args.hours.startMinute >= 0 && args.hours.startMinute < 1440 && args.hours.endMinute >= 0 && args.hours.endMinute <= 1440 && args.hours.startMinute !== args.hours.endMinute)) throw userError("Those hours don't make sense.");
    if (args.objectiveId) {
      const objective = await ctx.db.get(args.objectiveId);
      if (!objective || objective.companyId !== ctx.companyId) notFound();
    }
    const note = args.note.trim().slice(0, 300);
    if (!note) throw userError("Say in a few words what this is for.");
    const now = Date.now();
    const grantId = await ctx.db.insert("standingGrants", {
      companyId: ctx.companyId,
      agent: args.agent,
      action: args.action,
      ...(args.appTool ? { appTool: args.appTool } : {}),
      ...(args.objectiveId ? { objectiveId: args.objectiveId } : {}),
      level: args.level,
      perDay: args.perDay,
      ...(args.total !== undefined ? { total: args.total } : {}),
      used: 0,
      ...(args.hours ? { hours: args.hours } : {}),
      expiresAt: now + args.days * DAY,
      note,
      createdBy: ctx.member._id,
      createdAt: now,
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "controls.grant_created", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "companies", id: ctx.companyId }, data: { grantId: grantId,  agent: args.agent, action: args.action, appTool: args.appTool ?? null, level: args.level, perDay: args.perDay } });
    return grantId;
  },
});

async function ownGrant(ctx: Parameters<Parameters<typeof ownerMutation>[0]["handler"]>[0], id: Doc<"standingGrants">["_id"]) {
  const grant = await ctx.db.get(id);
  if (!grant || grant.companyId !== ctx.companyId) notFound();
  return grant;
}

/** Stops it at once, for good. Work already queued under it waits for a person at its next step. */
export const revoke = ownerMutation({
  windDown: true,
  args: { grantId: v.id("standingGrants") },
  handler: async (ctx, args) => {
    const grant = await ownGrant(ctx, args.grantId);
    if (grant.revokedAt !== undefined) return null;
    const now = Date.now();
    await ctx.db.patch(grant._id, { revokedAt: now, revokedBy: ctx.member._id, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "controls.grant_revoked", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "companies", id: ctx.companyId }, data: { grantId: grant._id,  action: grant.action } });
    return null;
  },
});

/** Pauses it until a time (or lifts the pause with `until` omitted). */
export const pause = ownerMutation({
  windDown: true,
  args: { grantId: v.id("standingGrants"), until: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const grant = await ownGrant(ctx, args.grantId);
    const now = Date.now();
    if (args.until !== undefined && args.until <= now) throw userError("Choose a time in the future.");
    await ctx.db.patch(grant._id, { pausedUntil: args.until, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.until ? "controls.grant_paused" : "controls.grant_resumed", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "companies", id: ctx.companyId }, data: { grantId: grant._id,  action: grant.action } });
    return null;
  },
});
