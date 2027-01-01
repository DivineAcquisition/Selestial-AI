/**
 * Prospector's strategy, as the Owner confirms it and a manager adjusts it: shared by Prospector's Playbook
 * (convex/prospector.ts) and Chat (lib/chat/prospectorTools.ts), so both clean, preview and apply a change the same way.
 * A change that only narrows or keeps applies at once. One that widens targeting, spending or sending is a preview
 * until the Owner confirms exactly that.
 */
import { v, type ObjectType } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { applyPolicy, policyOf } from "../controls/policy";
import { userError } from "../errors";
import { byMember, recordEvent } from "../events";
import { rank } from "../permissionCatalog";
import { agentState, requireWorkspace } from "./access";
import { enqueueRun, wakeBlocked } from "./runs";
import { cleanCustom, cleanLimits, cleanTargets, COMMERCIAL_CATEGORIES, settingsOf, strategyHash, strategySentence, widenings, type Scope } from "./settings";
import { customSegmentValidator, MODE_WORDS, modeValidator, roleValidator } from "./spec";
import type { Who } from "./workspace";

type Ctx = QueryCtx | MutationCtx;

/**
 * The actions whose level the Owner's confirmation sets (decision 7): Act and notify me in either mode, since the
 * Owner's check is the first-email review. Research, contact finding and the handoff start as the catalog says.
 */
export const OUTREACH_ACTIONS = ["prospector.send_outreach", "prospector.send_follow_up", "prospector.reply_and_qualify"] as const;

const limitsValidator = v.object({
  monthlyCreditCap: v.number(),
  firstBatch: v.number(),
  dailyNew: v.number(),
  dailyNewAfterRamp: v.number(),
  followUps: v.number(),
  followUpDays: v.array(v.number()),
  coolDownDays: v.number(),
  sendStartHour: v.number(),
  sendEndHour: v.number(),
});

export const strategyArgs = {
  mode: modeValidator,
  targets: v.array(v.string()),
  customSegments: v.array(customSegmentValidator),
  roles: v.array(roleValidator),
  serviceIds: v.array(v.id("services")),
  claims: v.array(v.string()),
  excludedPostalCodes: v.array(v.string()),
  minEmployees: v.optional(v.number()),
  maxEmployees: v.optional(v.number()),
  limits: limitsValidator,
  senderName: v.string(),
  postalAddress: v.string(),
  /** `apollo` is accepted from a screen loaded before Apollo was removed, and ignored. */
  sources: v.object({ hunter: v.boolean(), apollo: v.optional(v.boolean()), dataAxle: v.boolean() }),
};

const line = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max);
const zip = (value: string) => value.replace(/[^0-9]/g, "").slice(0, 5);

export async function serviceNames(ctx: Ctx, companyId: Id<"companies">, ids: readonly Id<"services">[]): Promise<string[]> {
  const out: string[] = [];
  for (const id of ids.slice(0, 20)) {
    const row = await ctx.db.get(id);
    if (row && row.companyId === companyId) out.push(row.name);
  }
  return out;
}

/**
 * The parts of a strategy a person typed, cleaned: only this company's active commercial services (Prospector
 * approaches businesses, so a residential service is never offered), only confirmed claims.
 */
export async function cleanStrategy(ctx: Ctx, company: Doc<"companies">, args: ObjectType<typeof strategyArgs>) {
  const customSegments = cleanCustom(args.customSegments);
  const targets = cleanTargets(args.targets, customSegments);
  const limits = cleanLimits(args.limits);
  const services: Id<"services">[] = [];
  for (const id of [...new Set(args.serviceIds)].slice(0, 20)) {
    const row = await ctx.db.get(id);
    if (row && row.companyId === company._id && row.status === "active" && (COMMERCIAL_CATEGORIES as readonly string[]).includes(row.category)) services.push(id);
  }
  const marketing = await ctx.db
    .query("marketingSetups")
    .withIndex("by_company", (q) => q.eq("companyId", company._id))
    .first();
  const confirmed = new Set((marketing?.claims ?? []).map((claim) => claim.id));
  const claims = [...new Set(args.claims)].filter((id) => confirmed.has(id));
  const excludedPostalCodes = [...new Set(args.excludedPostalCodes.map(zip).filter((z) => z.length === 5))].slice(0, 500);
  const min = args.minEmployees !== undefined && args.minEmployees > 0 ? Math.floor(args.minEmployees) : undefined;
  const max = args.maxEmployees !== undefined && args.maxEmployees > 0 ? Math.floor(args.maxEmployees) : undefined;
  if (min !== undefined && max !== undefined && max < min) throw userError("The largest account size must be at least the smallest.");
  return {
    mode: args.mode,
    targets,
    customSegments,
    roles: [...new Set(args.roles)].slice(0, 6),
    serviceIds: services,
    claims,
    excludedPostalCodes,
    ...(min !== undefined ? { minEmployees: min } : {}),
    ...(max !== undefined ? { maxEmployees: max } : {}),
    limits,
    senderName: line(args.senderName, 80),
    postalAddress: line(args.postalAddress, 200),
    sources: { hunter: args.sources.hunter, apollo: false, dataAxle: args.sources.dataAxle },
  };
}

export type StrategyArgs = ObjectType<typeof strategyArgs>;

/** What a change would be, written nowhere: the cleaned strategy and what it widens, if anything. */
export async function previewStrategy(ctx: Ctx, company: Doc<"companies">, args: StrategyArgs) {
  const row = await settingsOf(ctx, company._id);
  if (!row || row.status !== "active") throw userError("Confirm Prospector's onboarding first.");
  const clean = await cleanStrategy(ctx, company, args);
  if (!clean.targets.length) throw userError("Keep at least one kind of business to approach, or pause Prospector instead.");
  if (!clean.senderName || clean.postalAddress.length < 10) throw userError("Every prospecting email must carry your business name and a postal address.");
  const before: Scope = { mode: row.mode, targets: row.targets, limits: row.limits, excludedPostalCodes: row.excludedPostalCodes, serviceIds: row.serviceIds, claims: row.claims, minEmployees: row.minEmployees, maxEmployees: row.maxEmployees };
  const after: Scope = { mode: clean.mode, targets: clean.targets, limits: clean.limits, excludedPostalCodes: clean.excludedPostalCodes, serviceIds: clean.serviceIds, claims: clean.claims, minEmployees: clean.minEmployees, maxEmployees: clean.maxEmployees };
  // Sources are compared for widening (turning one on is the Owner's choice) but kept out of the confirmed hash.
  return { row, clean, after, wider: widenings({ ...before, sources: row.sources }, { ...after, sources: clean.sources }, clean.customSegments) };
}

/** The saved strategy as Prospector's Playbook would send it back: the starting point for a change made in Chat. */
export function strategyOf(row: Doc<"prospectorSettings">): StrategyArgs {
  return {
    mode: row.mode,
    targets: row.targets,
    customSegments: row.customSegments,
    roles: row.roles,
    serviceIds: row.serviceIds,
    claims: row.claims,
    excludedPostalCodes: row.excludedPostalCodes,
    ...(row.minEmployees !== undefined ? { minEmployees: row.minEmployees } : {}),
    ...(row.maxEmployees !== undefined ? { maxEmployees: row.maxEmployees } : {}),
    limits: row.limits,
    senderName: row.senderName ?? "",
    postalAddress: row.postalAddress ?? "",
    sources: row.sources,
  };
}

/** "Find more": one more bounded research batch, at most one a day per person's request. */
export async function findMoreAs(ctx: MutationCtx & Who, requested: number | undefined) {
  requireWorkspace(ctx.company);
  const row = await settingsOf(ctx, ctx.companyId);
  const state = agentState(ctx.company, row);
  if (!state.ok) throw userError(state.reason, "not_allowed");
  const limit = Math.max(5, Math.min(row!.limits.firstBatch, Math.floor(requested ?? row!.limits.firstBatch)));
  const day = new Date().toISOString().slice(0, 10);
  const { runId, created } = await enqueueRun(ctx, { companyId: ctx.companyId, kind: "research_batch", key: `batch:${day}:${ctx.member._id}`, startedBy: { kind: "member", memberId: ctx.member._id }, limit });
  if (created) await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.batch_requested", actor: byMember(ctx), subject: { table: "prospectorRuns", id: runId }, data: { limit } });
  return { runId, created, limit };
}

/**
 * Changes the strategy. A change that only narrows or keeps applies at once, by an Owner or a manager. A change
 * that widens targeting, spending or sending is answered with a preview of what it widens, and applies only when
 * the Owner sends it again with `confirmWidening`.
 */
export async function adjustStrategyAs(ctx: MutationCtx & Who, args: StrategyArgs, confirmWidening: boolean) {
  requireWorkspace(ctx.company);
  const { row, clean, after, wider } = await previewStrategy(ctx, ctx.company, args);
  if (wider.length && ctx.role !== "owner") throw userError(`Only the Owner can widen Prospector's strategy: ${wider.join(" ")}`, "not_allowed");
  if (wider.length && !confirmWidening) return { applied: false as const, preview: wider };
  const now = Date.now();
  await ctx.db.patch(row._id, { ...clean, minEmployees: clean.minEmployees, maxEmployees: clean.maxEmployees, updatedAt: now });
  // A new mode, changed by the Owner, sets the permission to write the way onboarding does (Act and notify me in either
  // mode; the first-email review is the human check). A manager's change never touches the levels the Owner chose in
  // Agent Controls, and switching to Focused never raises a level the Owner lowered (an action turned Off stays Off).
  if (clean.mode !== row.mode && ctx.role === "owner") {
    const level = "execute_and_report" as const;
    const policy = await policyOf(ctx, ctx.company);
    const permissions = OUTREACH_ACTIONS.map((key) => {
      const current = policy.permissions.find((p) => p.action === key)!;
      const next = clean.mode === "focused" && rank(current.level) < rank(level) ? current.level : level;
      return { ...current, level: next, until: undefined };
    });
    await applyPolicy(ctx, ctx.company, { kind: "permission", summary: `Prospector switched to ${MODE_WORDS[clean.mode].label}`, permissions, by: ctx.member._id, actor: byMember(ctx) });
  }
  if (wider.length) {
    const summary = strategySentence({ targets: clean.targets, customSegments: clean.customSegments, mode: clean.mode, serviceNames: await serviceNames(ctx, ctx.companyId, clean.serviceIds) });
    await ctx.db.patch(row._id, { confirmation: { summary, outreachLevel: "execute_and_report", monthlyCreditCap: clean.limits.monthlyCreditCap, strategyHash: strategyHash(after) }, confirmedAt: now, confirmedBy: ctx.member._id });
  }
  await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.strategy_changed", actor: byMember(ctx), subject: { table: "prospectorSettings", id: row._id }, data: { widened: wider.length > 0, changes: wider.join(" ").slice(0, 500) || "narrowed or kept" } });
  // A higher limit or a new source may unblock waiting work.
  await wakeBlocked(ctx, ctx.companyId);
  return { applied: true as const, preview: wider };
}
