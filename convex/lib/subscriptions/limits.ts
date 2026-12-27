/**
 * Team limits (lib/subscriptions/plans.ts PLAN_LIMITS): counting, the exemption for companies that were on Operate or
 * Expand before Essentials launched, and the check every way of adding a cleaner or an office user goes through.
 *
 * The Owner's decisions (December 12 and 13, 2026):
 *   - the limits apply to subscriptions that start after Essentials launches (its first public release);
 *   - a company on Operate (early-user price included) or Expand at that moment is exempt, recorded here with a
 *     timestamp and a source, never inferred from a price or a plan name;
 *   - the exemption lasts while the company stays on Operate or higher, and ends when it moves to anything lower;
 *   - over a limit, the Owner chooses who stays active; nobody and nothing is deleted.
 *
 * Before Essentials launches nothing here limits anyone.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { verifiedPlan } from "../billing/access";
import type { PlanId } from "../billing/catalog";
import { userError } from "../errors";
import { PLAN_NAMES } from "./names";
import { isCorePlan, LIMITED_RESOURCES, numberWord, OBJECTIVES, PLAN_LIMITS, releasedAgentCount, RESOURCE_WORDS, type LimitedResource } from "./plans";
import { releaseRow, releaseStateOf } from "./release";
import { activeContract } from "../billing/enterprise";

type Ctx = QueryCtx | MutationCtx;

/** Plans whose companies keep an exemption: Operate (any price) and Expand. */
const EXEMPT_PLANS: readonly PlanId[] = ["operate", "expand"];

/** When the limits started: Essentials' first public release. Null: not launched, so nothing is limited. */
export async function limitsSince(ctx: Ctx): Promise<number | null> {
  return (await releaseRow(ctx, "essentials"))?.firstPublicAt ?? null;
}

/** The company's exemption in force, if any. */
export async function exemptionOf(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"planLimitExemptions"> | null> {
  const rows = await ctx.db
    .query("planLimitExemptions")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(20);
  return rows.find((row) => row.endedAt === undefined) ?? null;
}

export type LimitState = {
  plan: PlanId | null;
  /** The plan's limits, or null when none apply to this company (no limited plan, not launched, or exempt). */
  limits: Record<LimitedResource, number> | null;
  /** The plan's own limits, whatever applies, for screens that explain them. */
  planLimits: Record<LimitedResource, number> | null;
  exemption: { since: number; source: string } | null;
  inForceSince: number | null;
  /** Running objectives allowed, where limited (an Enterprise contract sets its own). */
  objectives?: number;
  /** An Enterprise contract decides the limits (lib/billing/enterprise.ts). */
  enterprise?: boolean;
};

export async function limitStateOf(ctx: Ctx, company: Doc<"companies">, plan: PlanId | null = verifiedPlan(company)): Promise<LimitState> {
  // An active Enterprise contract sets the limits from the day it starts, never below Expand's: no launch date or
  // exemption applies to it. Only while the company's verified plan is the contract's (it reads as Expand).
  if (plan === "expand" && plan === verifiedPlan(company)) {
    const contract = await activeContract(ctx, company._id);
    if (contract) {
      const limits = { office_users: contract.limits.office_users, active_cleaners: contract.limits.active_cleaners, locations: contract.limits.locations };
      return { plan, planLimits: limits, limits, exemption: null, inForceSince: contract.activatedAt ?? contract.startsAt, objectives: contract.limits.objectives, enterprise: true };
    }
  }
  const planLimits = plan ? PLAN_LIMITS[plan] : null;
  const inForceSince = await limitsSince(ctx);
  const exemption = await exemptionOf(ctx, company._id);
  const exempt = exemption !== null && plan !== null && EXEMPT_PLANS.includes(plan);
  return { plan, planLimits, limits: planLimits && inForceSince !== null && !exempt ? planLimits : null, exemption: exempt ? { since: exemption!.since, source: exemption!.source } : null, inForceSince };
}

/** Members held for the plan limit don't count, and Selestial support access never does. */
async function heldIds(ctx: Ctx, companyId: Id<"companies">, resource: "office_users" | "active_cleaners"): Promise<Set<string>> {
  const rows = await ctx.db
    .query("planHolds")
    .withIndex("by_company_resource", (q) => q.eq("companyId", companyId).eq("resource", resource).eq("releasedAt", undefined))
    .take(500);
  return new Set(rows.map((row) => (row.memberId ?? row.cleanerId) as string));
}

/** What the company uses now, as the limits count it. */
export async function usageOf(ctx: Ctx, companyId: Id<"companies">): Promise<Record<LimitedResource, number>> {
  const now = Date.now();
  const members = await ctx.db
    .query("members")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(1000);
  const heldMembers = await heldIds(ctx, companyId, "office_users");
  let office = 0;
  for (const member of members) {
    if (heldMembers.has(member._id)) continue;
    if (member.status === "active") office += 1;
    else if (member.status === "invited") {
      // An open invitation holds a seat until it is accepted, revoked or expires.
      const invitation = await ctx.db
        .query("invitations")
        .withIndex("by_company_member", (q) => q.eq("companyId", companyId).eq("memberId", member._id))
        .order("desc")
        .first();
      if (invitation && invitation.status === "pending" && invitation.expiresAt > now) office += 1;
    }
  }
  let cleaners = 0;
  for (const status of ["onboarding", "ready"] as const) {
    cleaners += (
      await ctx.db
        .query("cleaners")
        .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
        .take(2000)
    ).length;
  }
  // A company with no branches of its own is one operating location (convex/branches.ts).
  const branches = await ctx.db
    .query("branches")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(100);
  return { office_users: office, active_cleaners: cleaners, locations: Math.max(1, branches.filter((row) => row.status === "active").length) };
}

/** The words for reaching a limit, with the next plan up where one is on sale. Never a price that isn't public. */
export function limitWords(plan: PlanId, resource: LimitedResource, limit: number, next: { name: string; limit: number; extraAgents: number } | null): string {
  const words = RESOURCE_WORDS[resource];
  const reached = `You’ve reached your current allowance of ${numberWord(limit)} ${limit === 1 ? words.one : words.many} on ${PLAN_NAMES[plan]}.`;
  if (!next) return `${reached} Selestial’s team can help with a larger setup: join the waitlist from Plan & Usage.`;
  return `${reached} ${next.name} supports up to ${next.limit}${next.extraAgents ? `, alongside ${numberWord(next.extraAgents)} additional AI agents` : ""}. You can upgrade in Plan & Usage.`;
}

export type Room = { ok: true } | { ok: false; resource: LimitedResource; limit: number; used: number; plan: PlanId; words: string; enterprise?: true };

/** The plan one step up, for the words at a limit. */
const NEXT_PLAN: Partial<Record<PlanId, "operate" | "expand">> = { essentials: "operate", operate: "expand" };

/**
 * The next plan up, offered only while anyone can buy it (its release state is public); otherwise the words point to the
 * waitlist and Selestial's team. Never a price.
 */
async function upgradeHint(ctx: Ctx, plan: PlanId, resource: LimitedResource): Promise<{ name: string; limit: number; extraAgents: number } | null> {
  const next = NEXT_PLAN[plan];
  const limit = next ? PLAN_LIMITS[next]?.[resource] : undefined;
  if (!next || limit === undefined || (await releaseStateOf(ctx, next)) !== "public") return null;
  return { name: PLAN_NAMES[next], limit, extraAgents: Math.max(0, releasedAgentCount(next) - releasedAgentCount(plan)) };
}

/**
 * Whether the company can add `adding` more of a resource now. Before Essentials launches, for an exempt company, or on
 * a plan with no limits (Recruiter), there is always room.
 */
export async function roomFor(ctx: Ctx, company: Doc<"companies">, resource: LimitedResource, adding = 1): Promise<Room> {
  const state = await limitStateOf(ctx, company);
  if (!state.limits || !state.plan) return { ok: true };
  const used = (await usageOf(ctx, company._id))[resource];
  const limit = state.limits[resource];
  if (used + adding <= limit) return { ok: true };
  if (state.enterprise) {
    const words = RESOURCE_WORDS[resource];
    return { ok: false, resource, limit, used, plan: state.plan, enterprise: true, words: `You’ve reached your Enterprise contract’s allowance of ${limit} ${limit === 1 ? words.one : words.many}. Write to Selestial to change your contract.` };
  }
  return { ok: false, resource, limit, used, plan: state.plan, words: limitWords(state.plan, resource, limit, await upgradeHint(ctx, state.plan, resource)) };
}

/** Throws the limit words when there is no room. Call it before writing anything. */
export async function assertRoom(ctx: Ctx, company: Doc<"companies">, resource: LimitedResource, adding = 1): Promise<void> {
  const room = await roomFor(ctx, company, resource, adding);
  if (room.ok) return;
  // An Enterprise contract changes by writing to Selestial, not by upgrading: its words alone, no upgrade prompt.
  const words = RESOURCE_WORDS[resource];
  throw userError(room.words, "plan", room.enterprise ? undefined : { what: words.many, used: room.used, limit: room.limit, plan: PLAN_NAMES[room.plan] });
}

/**
 * Concurrent objectives (plans.ts OBJECTIVES.limits): Essentials 3, Operate 10, Expand 30. Only objectives running now
 * count ("active"); drafts, paused and closed objectives don't, so pausing or stopping one always makes room. The same
 * in-force rule as the team limits: from Essentials' launch, for companies without the launch exemption, and never on
 * Recruiter. Read inside the starting mutation, so two starts racing for the last place can't both succeed: Convex
 * retries the later one, which then sees the first.
 */
export async function objectiveRoom(ctx: Ctx, company: Doc<"companies">, adding = 1): Promise<{ ok: true } | { ok: false; used: number; limit: number; words: string }> {
  const state = await limitStateOf(ctx, company);
  if (!state.limits || !state.plan || !isCorePlan(state.plan)) return { ok: true };
  const limit = state.objectives ?? OBJECTIVES.limits[state.plan];
  const used = (
    await ctx.db
      .query("objectives")
      .withIndex("by_company_state_updated", (q) => q.eq("companyId", company._id).eq("state", "active"))
      .take(limit + adding + 1)
  ).length;
  if (used + adding <= limit) return { ok: true };
  const next = state.enterprise ? undefined : NEXT_PLAN[state.plan];
  const open = next ? (await releaseStateOf(ctx, next)) === "public" : false;
  const words = `You have ${used} of ${limit} objectives running on ${state.enterprise ? "your Enterprise contract" : PLAN_NAMES[state.plan]}. Pause or stop one to start another${open && next ? `, or move to ${PLAN_NAMES[next]} for up to ${OBJECTIVES.limits[next]}` : ""}.`;
  return { ok: false, used, limit, words };
}

/** Throws the objective-limit words when no more can run. */
export async function assertObjectiveRoom(ctx: Ctx, company: Doc<"companies">): Promise<void> {
  const room = await objectiveRoom(ctx, company);
  if (room.ok) return;
  const state = await limitStateOf(ctx, company);
  throw userError(room.words, "plan", state.enterprise || !state.plan ? undefined : { what: "objectives running", used: room.used, limit: room.limit, plan: PLAN_NAMES[state.plan] });
}

/** The cleaner statuses that count as active (RESOURCE_WORDS.active_cleaners). */
export const ACTIVE_CLEANER_STATUSES: readonly Doc<"cleaners">["status"][] = ["onboarding", "ready"];

/** Whether moving a cleaner between these statuses adds one active cleaner (paused, suspended or ended back to active). */
export function addsActiveCleaner(from: Doc<"cleaners">["status"], to: Doc<"cleaners">["status"]): boolean {
  return !ACTIVE_CLEANER_STATUSES.includes(from) && ACTIVE_CLEANER_STATUSES.includes(to);
}

/** Where a company is over a plan's limits, for a plan it is moving to (or on). */
export async function overLimits(ctx: Ctx, companyId: Id<"companies">, plan: PlanId): Promise<{ resource: LimitedResource; used: number; limit: number }[]> {
  const limits = PLAN_LIMITS[plan];
  if (!limits) return [];
  const usage = await usageOf(ctx, companyId);
  return LIMITED_RESOURCES.filter((resource) => usage[resource] > limits[resource]).map((resource) => ({ resource, used: usage[resource], limit: limits[resource] }));
}

// ── The exemption ────────────────────────────────────────────────────────────────────────────────

/**
 * At Essentials' first public release: every company whose verified plan is Operate or Expand is recorded as exempt.
 * Runs inside the release mutation. Idempotent: a company already exempt keeps its first record.
 */
export async function grantLaunchExemptions(ctx: MutationCtx, now: number): Promise<number> {
  let granted = 0;
  // Neither companies nor billing accounts are indexed by plan, so every company is read, in one pass inside this one
  // transaction: the exemption is granted at the launch moment, for exactly the companies on Operate or Expand then.
  // Streamed, not paginated: Convex allows one paginated call per function, so a second page would throw. A company
  // count past the transaction's read limits fails the release as a whole, and nothing is half-granted.
  for await (const company of ctx.db.query("companies")) {
    const plan = verifiedPlan(company);
    if (!plan || !EXEMPT_PLANS.includes(plan) || company.deletedAt !== undefined) continue;
    if (await exemptionOf(ctx, company._id)) continue;
    const account = await ctx.db
      .query("billingAccounts")
      .withIndex("by_company_env", (q) => q.eq("companyId", company._id))
      .first();
    await ctx.db.insert("planLimitExemptions", { companyId: company._id, since: now, source: "pre_essentials_launch", plan, ...(account?.autumnPlanId ? { autumnPlanId: account.autumnPlanId } : {}) });
    granted += 1;
  }
  return granted;
}

/**
 * Billing sync stored a plan for the company. An exemption ends, for good, when the company is no longer on Operate or
 * higher: a move to Essentials or Recruiter, or no plan at all (the Owner's answer of December 13, 2026).
 */
export async function onPlanStored(ctx: MutationCtx, companyId: Id<"companies">, plan: PlanId | null, now = Date.now()): Promise<void> {
  if (plan !== null && EXEMPT_PLANS.includes(plan)) return;
  const exemption = await exemptionOf(ctx, companyId);
  if (!exemption) return;
  await ctx.db.patch(exemption._id, { endedAt: now, endedReason: plan ? `Moved to ${PLAN_NAMES[plan]}.` : "The plan ended." });
}
