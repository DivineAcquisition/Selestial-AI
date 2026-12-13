/**
 * Who may buy each plan (lib/subscriptions/plans.ts RELEASE_STATES), read from the audited control staff set, or the
 * code default where staff never set one. Every new subscription is checked here on the server, whichever screen,
 * link, chat or script asked for it (convex/billing.ts startPlanChange). Keeping a plan a company already has is never
 * decided here.
 *
 * A plan's release state never releases an agent: agentReleased() (lib/billing/catalog.ts) is a separate control.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { isInternalCompany } from "../../intelligence/internal";
import { userError } from "../errors";
import { PLAN_NAMES } from "./names";
import { mayStart, RELEASABLE_PLANS, RELEASE_DEFAULTS, RELEASE_STATE_WORDS, type ReleasablePlanId, type ReleaseState } from "./plans";

type Ctx = QueryCtx | MutationCtx;

export async function releaseRow(ctx: Ctx, plan: ReleasablePlanId): Promise<Doc<"planReleases"> | null> {
  return ctx.db
    .query("planReleases")
    .withIndex("by_plan", (q) => q.eq("plan", plan))
    .unique();
}

export async function releaseStateOf(ctx: Ctx, plan: ReleasablePlanId): Promise<ReleaseState> {
  return (await releaseRow(ctx, plan))?.state ?? RELEASE_DEFAULTS[plan];
}

/** Every releasable plan's state, for screens that show several plans at once. */
export async function releaseStates(ctx: Ctx): Promise<Record<ReleasablePlanId, ReleaseState>> {
  const out = { ...RELEASE_DEFAULTS };
  for (const plan of RELEASABLE_PLANS) out[plan] = await releaseStateOf(ctx, plan);
  return out;
}

/** Whether a company holds an open invitation from the plan's waitlist. */
export async function invitedTo(ctx: Ctx, companyId: Id<"companies">, plan: "expand" | "enterprise"): Promise<boolean> {
  const rows = await ctx.db
    .query("waitlistEntries")
    .withIndex("by_company_plan", (q) => q.eq("companyId", companyId).eq("plan", plan))
    .take(5);
  return rows.some((row) => row.invitation.state === "invited" && row.invitation.companyId === companyId);
}

/**
 * Whether this company may START a subscription to the plan now. Internal testing opens only to Selestial's own and
 * internal test companies, both marked only by staff: excluded from counts (companies.excludeFromCounts) or marked
 * internal (intelligence/internal.ts).
 */
export async function maySubscribe(ctx: Ctx, company: Pick<Doc<"companies">, "_id" | "excludeFromCounts">, plan: ReleasablePlanId): Promise<{ ok: true; state: ReleaseState } | { ok: false; state: ReleaseState; words: string }> {
  const state = await releaseStateOf(ctx, plan);
  const invited = plan === "expand" || plan === "enterprise" ? await invitedTo(ctx, company._id, plan) : false;
  const testCompany = company.excludeFromCounts === true || (state === "internal_testing" && (await isInternalCompany(ctx, company._id)));
  if (mayStart(plan, state, { testCompany, invited })) return { ok: true, state };
  return { ok: false, state, words: refusalWords(plan, state) };
}

/** What a company is told when it can't start the plan, in plain words, never a price that isn't public. */
export function refusalWords(plan: ReleasablePlanId, state: ReleaseState): string {
  const name = plan === "enterprise" ? "Enterprise" : PLAN_NAMES[plan];
  if (plan === "enterprise") return "Enterprise is arranged with Selestial's team rather than bought online. Join the Enterprise waitlist and we'll be in touch.";
  if (state === "waitlist") return `${name} isn't open to new companies yet. Join the ${name} waitlist from Plan & Usage and we'll let you know when it opens.`;
  if (state === "invitation_only") return `${name} is open by invitation only right now. Join the ${name} waitlist and Selestial's team will be in touch.`;
  if (state === "retired") return `${name} is no longer offered to new companies.`;
  return `${name} isn't available to new companies yet.`;
}

/** Throws the refusal for a plan this company may not start. */
export async function assertMaySubscribe(ctx: Ctx, company: Pick<Doc<"companies">, "_id" | "excludeFromCounts">, plan: ReleasablePlanId): Promise<ReleaseState> {
  const verdict = await maySubscribe(ctx, company, plan);
  if (!verdict.ok) throw userError(verdict.words, "plan");
  return verdict.state;
}

/** The plans the public sees, in each plan's state, for the pricing page and other public screens. */
export function describeState(state: ReleaseState): { label: string; describe: string } {
  return RELEASE_STATE_WORDS[state];
}
