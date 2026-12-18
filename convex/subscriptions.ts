/**
 * Plan availability (docs/billing/12-subscription-architecture-ledger.md).
 *
 *   pricing      public: which plans the pricing page shows and how (checkout or waitlist), and only the prices a
 *                prospective customer may see. Expand's internal price and Enterprise never leave the server here.
 *   releases     staff: every plan's release state and its history.
 *   setRelease   staff with billing.adjust: change who may buy a plan, with a reason, audited. Essentials' first public
 *                release starts the team limits and records the companies exempt from them.
 *
 * A release state decides who may buy a plan. It never releases an agent (lib/billing/catalog.ts agentReleased).
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";

import { billingState } from "./lib/billing/access";
import { APPROVED_INCLUDED_CREDITS, HOLIDAY_OFFER, OPERATE_TRIAL, PLANS } from "./lib/billing/catalog";
import { holidayOfferOn, operateTrialOn } from "./lib/billing/trial";
import { ownerQuery, publicQuery, staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { capabilitiesOf } from "./lib/support/catalog";
import { grantLaunchExemptions, limitStateOf, usageOf } from "./lib/subscriptions/limits";
import { PLAN_NAMES } from "./lib/subscriptions/names";
import { CORE_PLANS, isCorePlan, LIMITED_RESOURCES, OBJECTIVES, PLAN_LIMITS, priceVisible, RESOURCE_WORDS, RELEASABLE_PLANS, RELEASE_DEFAULTS, RELEASE_STATE_WORDS, shownPublicly, waitlistOnly, type ReleasablePlanId, type ReleaseState } from "./lib/subscriptions/plans";
import { releaseRow, releaseStateOf, releaseStates } from "./lib/subscriptions/release";
import { releasablePlanValidator, releaseStateValidator } from "./lib/subscriptions/schema";

export type PublicPlan = {
  id: ReleasablePlanId;
  /** Whether the page shows the plan at all. */
  shown: boolean;
  /** "checkout": its call to action starts a purchase. "waitlist": it opens the plan's waitlist. */
  cta: "checkout" | "waitlist" | "none";
  /** The monthly price, only where a prospective customer may see it. */
  monthlyCents: number | null;
  monthlyCredits: number | null;
};

export type PublicPricing = {
  plans: PublicPlan[];
  billingConnected: boolean;
  /** The card-required Operate trial a new company can start now, in days (14, or 7 during the holiday offer), or null when off. */
  operateTrialDays: number | null;
};

/** What the public pricing page may show. Read by the web server (src/lib/pricing/load.ts) every few minutes. */
export const pricing = publicQuery({
  args: {},
  handler: async (ctx): Promise<PublicPricing> => {
    const states = await releaseStates(ctx);
    const plans = RELEASABLE_PLANS.map((id): PublicPlan => {
      const state = states[id];
      const shown = shownPublicly(state);
      const visible = shown && priceVisible(id, state);
      return {
        id,
        shown,
        cta: !shown ? "none" : id === "enterprise" || waitlistOnly(state) ? "waitlist" : "checkout",
        monthlyCents: visible && id !== "enterprise" ? PLANS[id].monthlyCents : null,
        monthlyCredits: id === "enterprise" ? null : APPROVED_INCLUDED_CREDITS[id],
      };
    });
    const now = Date.now();
    return { plans, billingConnected: billingState().connected, operateTrialDays: operateTrialOn() ? (holidayOfferOn(now) ? HOLIDAY_OFFER.trialDays : OPERATE_TRIAL.days) : null };
  },
});

/** Staff › Subscriptions › Releases: each plan's state, where it came from, and its recent history. */
export const releases = staffQuery({
  args: {},
  handler: async (ctx) => {
    const out = [];
    for (const plan of RELEASABLE_PLANS) {
      const row = await releaseRow(ctx, plan);
      const history = await ctx.db
        .query("planReleaseEvents")
        .withIndex("by_plan_at", (q) => q.eq("plan", plan))
        .order("desc")
        .take(20);
      const names = new Map<string, string>();
      for (const event of history) {
        if (names.has(event.by)) continue;
        const staff = await ctx.db.get(event.by);
        names.set(event.by, staff?.name ?? "A staff member");
      }
      out.push({
        plan,
        state: row?.state ?? RELEASE_DEFAULTS[plan],
        isDefault: row === null,
        firstPublicAt: row?.firstPublicAt ?? null,
        words: RELEASE_STATE_WORDS[row?.state ?? RELEASE_DEFAULTS[plan]],
        history: history.map((event) => ({ from: event.from, to: event.to, at: event.at, by: names.get(event.by) ?? "A staff member", reason: event.reason, exemptionsGranted: event.exemptionsGranted ?? null })),
      });
    }
    return { plans: out, core: [...CORE_PLANS] };
  },
});

/** The states each plan may be put in. Enterprise is never sold online, so it is never "public" or "invitation only". */
const ALLOWED: Record<ReleasablePlanId, readonly ReleaseState[]> = {
  essentials: ["draft", "internal_testing", "waitlist", "invitation_only", "public", "retired"],
  operate: ["internal_testing", "public", "retired"],
  expand: ["draft", "internal_testing", "waitlist", "invitation_only", "public", "retired"],
  enterprise: ["draft", "waitlist", "retired"],
};

const releaseArgs = {
  plan: releasablePlanValidator,
  state: releaseStateValidator,
  reason: v.string(),
  /**
   * Expand to invitation only or public: the Owner reviewed Expand's economics first (the Owner's brief, section 13:
   * "Present the findings to me before any future commercial release of Expand"). Staff confirm that here.
   */
  expandEconomicsReviewed: v.optional(v.boolean()),
  /** Essentials to public: its Autumn plan exists and a checkout was verified. Staff confirm that here. */
  checkoutVerified: v.optional(v.boolean()),
};

type ReleaseArgs = { plan: ReleasablePlanId; state: ReleaseState; reason: string; expandEconomicsReviewed?: boolean; checkoutVerified?: boolean };

/** One release change, the same rules and audit wherever it is made from. `by` is the staff member it is recorded against. */
async function applyRelease(ctx: MutationCtx, by: Id<"staff">, args: ReleaseArgs) {
  const reason = args.reason.trim();
  if (reason.length < 10 || reason.length > 500) throw userError("Say why, in 10 to 500 characters. The reason is kept with the change.");
  if (!ALLOWED[args.plan].includes(args.state)) throw userError(`${args.plan === "enterprise" ? "Enterprise" : PLANS[args.plan].name} can't be put in that state.`);
  if (args.plan === "expand" && (args.state === "public" || args.state === "invitation_only") && args.expandEconomicsReviewed !== true) throw userError("Expand opens only after the Owner has reviewed its economics. Confirm that before releasing it.");
  if ((args.plan === "essentials" || args.plan === "expand") && args.state === "public" && args.checkoutVerified !== true) throw userError("Confirm that the plan exists in Autumn and a checkout was verified before making it public.");
  const row = await releaseRow(ctx, args.plan);
  const from = row?.state ?? RELEASE_DEFAULTS[args.plan];
  if (from === args.state) return { changed: false, exemptionsGranted: null };
  const now = Date.now();
  // Essentials' first public release is its launch: the team limits start, and companies already on Operate or
  // Expand are recorded as exempt in the same transaction, so no company is ever limited without its record.
  const launching = args.plan === "essentials" && args.state === "public" && row?.firstPublicAt === undefined;
  const exemptionsGranted = launching ? await grantLaunchExemptions(ctx, now) : null;
  const firstPublicAt = row?.firstPublicAt ?? (args.state === "public" ? now : undefined);
  if (row) await ctx.db.patch(row._id, { state: args.state, changedAt: now, changedBy: by, reason, ...(firstPublicAt !== undefined ? { firstPublicAt } : {}) });
  else await ctx.db.insert("planReleases", { plan: args.plan, state: args.state, changedAt: now, changedBy: by, reason, ...(firstPublicAt !== undefined ? { firstPublicAt } : {}) });
  await ctx.db.insert("planReleaseEvents", { plan: args.plan, from, to: args.state, at: now, by, reason, ...(exemptionsGranted !== null ? { exemptionsGranted } : {}) });
  return { changed: true, exemptionsGranted };
}

export const setRelease = staffMutation({
  args: releaseArgs,
  capability: "billing.adjust",
  handler: async (ctx, args) => applyRelease(ctx, ctx.staff._id, args),
});

/**
 * The same change from an operator's terminal, for whoever holds the production deploy key:
 *
 *   npx convex run --prod subscriptions:setReleaseAsOperator '{"plan":"essentials","state":"public","reason":"…","checkoutVerified":true,"staffEmail":"…"}'
 *
 * Internal, so no browser or signed-in person can call it. It is recorded against the named staff member, who must be
 * active and hold billing.adjust, exactly as if they had made it in Staff › Subscriptions › Releases.
 */
/**
 * Launch's first public release, run once by the production deploy (scripts/build.mjs) on the Owner's instruction of
 * December 14, 2026: the plan is live in Autumn and Stripe and its checkout was verified (docs/billing/09-catalog-process.md).
 * It does nothing once Launch has ever been public, so a later withdrawal by staff is never undone by a deploy. Recorded
 * against the earliest-added active staff member holding billing.adjust, or else the earliest active admin.
 */
export const launchEssentialsOnce = internalMutation({
  args: {},
  handler: async (ctx) => {
    const row = await releaseRow(ctx, "essentials");
    if (row?.firstPublicAt !== undefined) return { changed: false, exemptionsGranted: null, note: "Launch has already been public." };
    const active = (await ctx.db.query("staff").take(500)).filter((item) => item.status === "active").sort((a, b) => a.addedAt - b.addedAt);
    const by = active.find((item) => capabilitiesOf(item).has("billing.adjust")) ?? active.find((item) => item.role === "admin");
    if (!by) throw userError("No active staff member to record Launch's release against.");
    const result = await applyRelease(ctx, by._id, {
      plan: "essentials",
      state: "public",
      reason: "Launch live in Autumn and Stripe, checkout verified December 14, 2026; released at deploy on the Owner's instruction.",
      checkoutVerified: true,
    });
    return { ...result, note: `Recorded against ${by.email}.` };
  },
});

export const setReleaseAsOperator = internalMutation({
  args: { ...releaseArgs, staffEmail: v.string() },
  handler: async (ctx, { staffEmail, ...args }) => {
    const email = staffEmail.trim().toLowerCase();
    const staff = await ctx.db.query("staff").withIndex("by_email", (q) => q.eq("email", email)).first();
    if (!staff || staff.status !== "active") throw userError("No active staff member has that email.");
    if (!capabilitiesOf(staff).has("billing.adjust")) throw userError("That staff member can't change plan releases (billing.adjust).");
    return applyRelease(ctx, staff._id, args);
  },
});

/**
 * Plan & Usage › Plan: the company's team measured against its plan (lib/subscriptions/limits.ts, the same numbers every
 * add is checked against). `status` says whether the limits apply: "in_force", "exempt" (on Operate or Expand since
 * before Launch, kept while it stays there), or "none" (no limited plan). `next` is the plan one step up, offered only
 * while anyone can buy it; otherwise its waitlist. Never a price that isn't public.
 */
export const teamOnPlan = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const state = await limitStateOf(ctx, ctx.company);
    const plan = state.plan;
    if (!plan || !isCorePlan(plan)) return { plan, planName: plan ? PLAN_NAMES[plan] : null, status: "none" as const, rows: [], objectives: null, exemptSince: null, next: null };
    const usage = await usageOf(ctx, ctx.companyId);
    const own = state.limits ?? state.planLimits ?? PLAN_LIMITS[plan]!;
    const rows = LIMITED_RESOURCES.map((resource) => ({ resource, label: RESOURCE_WORDS[resource].many, hint: RESOURCE_WORDS[resource].hint, used: usage[resource], limit: own[resource] }));
    const objectiveLimit = state.objectives ?? OBJECTIVES.limits[plan];
    const running = (
      await ctx.db
        .query("objectives")
        .withIndex("by_company_state_updated", (q) => q.eq("companyId", ctx.companyId).eq("state", "active"))
        .take(objectiveLimit + 1)
    ).length;
    const step = plan === "essentials" ? ("operate" as const) : plan === "operate" ? ("expand" as const) : null;
    const next = step && !state.enterprise ? { plan: step, name: PLAN_NAMES[step], open: (await releaseStateOf(ctx, step)) === "public", limits: PLAN_LIMITS[step]!, objectives: OBJECTIVES.limits[step] } : null;
    return {
      plan,
      planName: state.enterprise ? "Enterprise" : PLAN_NAMES[plan],
      status: state.limits ? ("in_force" as const) : state.exemption ? ("exempt" as const) : ("not_yet" as const),
      exemptSince: state.exemption?.since ?? null,
      rows,
      objectives: { running, limit: objectiveLimit },
      next,
    };
  },
});

