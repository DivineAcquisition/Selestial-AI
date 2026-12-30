/**
 * Selestial Partners: partner identity, referral attribution, the commission ledger and payouts.
 * The rules and arithmetic are in convex/lib/partners/rules.ts; the records in convex/lib/partners/schema.ts.
 *
 *   Identity     A partner record is keyed by the Clerk sign-in. Joining creates no company and needs no plan.
 *                A person who owns a company that has paid is a "customer" partner and is active at once;
 *                anyone else applies and waits for staff approval. Nothing is linked by email.
 *   Attribution  A partner link visit is recorded on the server (recordClick) and its token kept in a
 *                first-party cookie. When a company is created (companies.create → lockReferral) the token, or a
 *                typed partner code, decides the partner under the program's precedence and window, and the
 *                referral is locked. Later clicks change nothing. Staff may correct it, with a reason.
 *   Commission   Only from Selestial's verified revenue records (revenueEvents, written once per Stripe invoice
 *                by convex/acquisition.ts). Unique per invoice, so a payment reported twice earns once. Only an
 *                active partner earns: nothing is booked while suspended, nothing back-filled on reinstatement.
 *                Refunds reverse proportionally; after payout they become a negative adjustment, never a bank debit.
 *   Payouts      Staff prepare a monthly batch, which reserves each partner's available lines in one transaction,
 *                then release it (recent second factor). Each payout is one Stripe transfer to the partner's
 *                Express account, sent with a fixed idempotency key; a lost answer is reconciled, never resent
 *                under a new key.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { serverMutation, signedInAction, signedInMutation, signedInQuery, staffMutation, staffQuery } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { setAsideCents } from "./lib/finance/connectRuns";
import { accountFacts, createAccountLink, createPartnerAccount, createTransfer, invoiceOfCharge, listTransfersByGroup, platformAvailableCents, retrieveAccount, stripeConfig } from "./lib/finance/stripe";
import { billingState } from "./lib/billing/access";
import { PARTNER_CHANNELS, DESTINATION_KEYS } from "./lib/partners/schema";
import { balances, chooseAttribution, DAY_MS, decideCommission, nextPayoutDate, normalizeCampaign, normalizeCode, payoutCheck, reversalCents, RULES_V1, type ProgramRules } from "./lib/partners/rules";
import { allowShared } from "./lib/rateLimit";
import { literals } from "./lib/statuses";
import { text } from "./lib/text";
import { appOrigin } from "./lib/invitations";

/** Terms version a partner agrees to. Raised whenever the published terms change. */
export const PARTNER_TERMS_VERSION = 1;

function billingEnv(): "sandbox" | "production" | null {
  const state = billingState();
  return state.connected ? state.env : null;
}

const RULES_BY_VERSION: Record<number, ProgramRules> = { 1: RULES_V1 };

async function program(ctx: QueryCtx): Promise<{ row: Doc<"partnerProgram"> | null; rules: ProgramRules }> {
  const row = await ctx.db.query("partnerProgram").first();
  const base = RULES_BY_VERSION[row?.rulesVersion ?? 1] ?? RULES_V1;
  return { row, rules: { ...base, status: row?.published ? "published" : "draft" } };
}

async function partnerOf(ctx: QueryCtx, userId: string): Promise<Doc<"partners"> | null> {
  return ctx.db
    .query("partners")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
}

async function requirePartner(ctx: QueryCtx, userId: string): Promise<Doc<"partners">> {
  const partner = await partnerOf(ctx, userId);
  if (!partner) notFound();
  return partner;
}

const PLAN_PAYMENTS: ReadonlySet<string> = new Set(["first_payment", "renewal", "upgrade", "plan_change"]);

/**
 * Whether a company has a verified plan payment that was not refunded in full. A refund row is kept against the
 * invoice it refunds (`refund:<invoice>:<cumulative>`, convex/acquisition.ts refundSeen), so each payment is netted
 * against its own refunds. The one test of "paid" for joining as a customer, the Home invitation and self-referral.
 */
async function hasStandingPlanPayment(ctx: QueryCtx, companyId: Id<"companies">): Promise<boolean> {
  const rows = await ctx.db
    .query("revenueEvents")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(1000);
  return rows.some((paid) => {
    if (!PLAN_PAYMENTS.has(paid.kind)) return false;
    const refunded = rows.filter((r) => r.kind === "refund" && r.env === paid.env && r.ref.startsWith(`refund:${paid.ref}:`)).reduce((sum, r) => sum + r.amountCents, 0);
    return !(refunded > 0 && refunded >= paid.amountCents);
  });
}

/** A sign-in's memberships, read through the members by_user index (never a scan of the whole table). */
async function membershipsOf(ctx: QueryCtx, userId: string, limit: number): Promise<Doc<"members">[]> {
  return ctx.db
    .query("members")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(limit);
}

/** Whether this sign-in owns a company that has a verified, unrefunded plan payment: a paying customer. */
async function isPayingCustomer(ctx: QueryCtx, userId: string): Promise<boolean> {
  for (const m of await membershipsOf(ctx, userId, 20)) {
    if (m.role !== "owner" || m.status !== "active") continue;
    if (await hasStandingPlanPayment(ctx, m.companyId)) return true;
  }
  return false;
}

async function ownsAnyCompany(ctx: QueryCtx, userId: string): Promise<Id<"companies">[]> {
  return (await membershipsOf(ctx, userId, 50)).map((m) => m.companyId);
}

/**
 * Whether a sign-in is an active teammate of the partner: an active member of a company the partner's own sign-in
 * is an active member of. The company just created is left out (the partner is never in it).
 */
async function isPartnersTeammate(ctx: QueryCtx, partnerUserId: string, userId: string, newCompanyId: Id<"companies">): Promise<boolean> {
  const partnerCompanies = new Set((await membershipsOf(ctx, partnerUserId, 50)).filter((m) => m.status === "active").map((m) => m.companyId));
  if (partnerCompanies.size === 0) return false;
  return (await membershipsOf(ctx, userId, 50)).some((m) => m.status === "active" && m.companyId !== newCompanyId && partnerCompanies.has(m.companyId));
}

function randomToken(bytes = 18): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function uniqueCode(ctx: MutationCtx, name: string): Promise<string> {
  const stem = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 12) || "partner";
  for (let i = 0; i < 6; i += 1) {
    const candidate = normalizeCode(`${stem}-${randomToken(2)}`);
    if (!candidate) continue;
    const taken = await ctx.db
      .query("partners")
      .withIndex("by_code", (q) => q.eq("code", candidate))
      .first();
    if (!taken) return candidate;
  }
  return `p-${randomToken(5)}`;
}

/** What partners see instead of a company's name: first letter and a hint of the rest. Never contact details. */
export function maskLabel(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "Referred business";
  const [first, ...rest] = words;
  const masked = `${first[0].toUpperCase()}${"•".repeat(Math.min(3, Math.max(1, first.length - 1)))}`;
  const tail = rest.find((w) => /^(cleaning|cleaners|maids?|services?|co\.?|llc|inc\.?)$/i.test(w));
  return tail ? `${masked} ${tail}` : masked;
}

/** Records a program event. Its id names that occurrence, so a notice about it is keyed by it (partnerNotices.send). */
async function audit(ctx: MutationCtx, row: Omit<Doc<"partnerAudit">, "_id" | "_creationTime" | "at">): Promise<Id<"partnerAudit">> {
  return ctx.db.insert("partnerAudit", { ...row, reason: row.reason.slice(0, 500), at: Date.now() });
}

// ── Partner: joining and profile ────────────────────────────────────────────────────────────────

export const me = signedInQuery({
  args: {},
  handler: async (ctx) => {
    const { rules } = await program(ctx);
    const partner = await partnerOf(ctx, ctx.userId);
    const customer = partner ? partner.source === "customer" : await isPayingCustomer(ctx, ctx.userId);
    return {
      customer,
      emailVerified: ctx.emailVerified,
      name: ctx.name,
      email: ctx.email,
      termsVersion: PARTNER_TERMS_VERSION,
      rulesPublished: rules.status === "published",
      /** The commission terms, only once published: draft numbers are never shown as an offer. */
      rules: rules.status === "published" ? { rateBps: rules.rateBps, paidInvoices: rules.paidInvoices, holdDays: rules.holdDays, minimumPayoutCents: rules.minimumPayoutCents, payoutDayOfMonth: rules.payoutDayOfMonth, attributionDays: rules.attributionDays, countries: rules.countries } : null,
      partner: partner
        ? {
            id: partner._id,
            code: partner.code,
            status: partner.status,
            statusNote: partner.statusNote ?? null,
            name: partner.name,
            kind: partner.kind,
            publicName: partner.publicName ?? null,
            website: partner.website ?? null,
            channels: partner.channels,
            audience: partner.audience ?? null,
            country: partner.country,
            approvedForPayout: partner.approvedForPayout,
            held: Boolean(partner.hold),
            payoutsEnabled: partner.payoutsEnabled,
            payoutDetailsSubmitted: partner.payoutDetailsSubmitted,
            payoutProblem: partner.payoutProblem ?? null,
            hasPayoutAccount: Boolean(partner.stripeAccountId),
            emailOptOut: partner.emailOptOut ?? false,
          }
        : null,
    };
  },
});

const profileArgs = {
  name: v.string(),
  kind: v.union(v.literal("individual"), v.literal("business")),
  publicName: v.optional(v.string()),
  website: v.optional(v.string()),
  channels: v.array(literals(PARTNER_CHANNELS)),
  audience: v.optional(v.string()),
  country: v.string(),
};

function cleanWebsite(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined;
  const value = raw.trim().slice(0, 300);
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error();
    return url.toString();
  } catch {
    throw userError("Enter a website or profile address, like example.com.");
  }
}

function cleanProfile(args: { name: string; kind: "individual" | "business"; publicName?: string; website?: string; channels: readonly (typeof PARTNER_CHANNELS)[number][]; audience?: string; country: string }) {
  const country = args.country.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw userError("Choose a country.");
  if (args.channels.length === 0) throw userError("Choose at least one way you'll share Selestial.");
  return {
    name: text(args.name, "Name", 120),
    kind: args.kind,
    publicName: args.publicName?.trim() ? text(args.publicName, "Public name", 120) : undefined,
    website: cleanWebsite(args.website),
    channels: [...new Set(args.channels)],
    audience: args.audience?.trim() ? text(args.audience, "Audience", 600) : undefined,
    country,
  };
}

/**
 * Join Selestial Partners with the signed-in identity. No company, no plan. Paying customers are active at once;
 * everyone else applies. Joining twice returns the same partner.
 */
export const join = signedInMutation({
  args: { ...profileArgs, acceptTerms: v.number() },
  handler: async (ctx, args) => {
    if (!ctx.emailVerified) throw userError("Confirm your email address before joining.");
    const existing = await partnerOf(ctx, ctx.userId);
    if (existing) return existing._id;
    if (args.acceptTerms !== PARTNER_TERMS_VERSION) throw userError("The program terms changed. Read them again and agree to continue.");
    return createPartner(ctx, cleanProfile(args), "portal");
  },
});

/**
 * "Get my referral link" inside the Selestial app (/app/referrals). The same partner record as the portal: one per
 * sign-in, owned by the person, never by their company, so teammates never share or see each other's earnings.
 * Only what is missing is asked: the name comes from the sign-in, and the country decides payout eligibility.
 * Repeated clicks, retries and other tabs return the same partner; an existing portal partner is returned as is.
 */
export const activate = signedInMutation({
  args: { acceptTerms: v.number(), country: v.string(), name: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!ctx.emailVerified) throw userError("Confirm your email address before joining.");
    const existing = await partnerOf(ctx, ctx.userId);
    if (existing) return existing._id;
    if (args.acceptTerms !== PARTNER_TERMS_VERSION) throw userError("The program terms changed. Read them again and agree to continue.");
    const name = args.name?.trim() || ctx.name?.trim() || ctx.email.split("@")[0];
    return createPartner(ctx, cleanProfile({ name, kind: "individual", channels: ["other"], country: args.country }), "app");
  },
});

async function createPartner(ctx: MutationCtx & { userId: string; issuer: string; email: string }, profile: ReturnType<typeof cleanProfile>, via: "portal" | "app"): Promise<Id<"partners">> {
  const customer = await isPayingCustomer(ctx, ctx.userId);
  const now = Date.now();
  const partnerId = await ctx.db.insert("partners", {
    userId: ctx.userId,
    issuer: ctx.issuer,
    email: ctx.email,
    ...profile,
    code: await uniqueCode(ctx, profile.publicName ?? profile.name),
    source: customer ? "customer" : "external",
    status: customer ? "active" : "applied",
    approvedForPayout: false,
    termsVersion: PARTNER_TERMS_VERSION,
    payoutsEnabled: false,
    payoutDetailsSubmitted: false,
    createdAt: now,
    updatedAt: now,
  });
  const auditId = await audit(ctx, { by: { kind: "partner", partnerId }, partnerId, kind: customer ? "joined_customer" : "applied", reason: `${customer ? "Paying customer: active at once." : "Application received."} Joined ${via === "app" ? "in the Selestial app" : "on the partner portal"}; terms version ${PARTNER_TERMS_VERSION}.` });
  await ctx.scheduler.runAfter(0, internal.partnerNotices.send, { partnerId, kind: customer ? "welcome_active" : "application_received", occurrence: auditId });
  return partnerId;
}

/**
 * A Founding Partner's referral account, set up when they activate their grant (convex/foundingPartners.ts activate):
 * active at once, no application review, at the Founding Partner rate. Activating is where they accept the partner
 * terms. Someone who already has a partner account keeps it, code and history included: it is made active (unless staff
 * rejected or suspended it, which only staff undo) and given the rate. Calling it twice changes nothing.
 */
export async function setUpFoundingPartnerAccount(
  ctx: MutationCtx,
  who: { userId: string; issuer: string; email: string; name: string; grantId: Id<"foundingPartnerGrants">; rateBps: number },
): Promise<{ partnerId: Id<"partners">; created: boolean; active: boolean }> {
  const now = Date.now();
  const existing = await partnerOf(ctx, who.userId);
  if (existing) {
    const blocked = existing.status === "rejected" || existing.status === "suspended";
    const patch: Partial<Doc<"partners">> = { rateBps: who.rateBps, foundingGrantId: who.grantId, updatedAt: now };
    if (!blocked && existing.status !== "active") Object.assign(patch, { status: "active" as const, statusNote: undefined, source: "customer" as const });
    if (existing.rateBps === who.rateBps && existing.foundingGrantId === who.grantId && (blocked || existing.status === "active")) return { partnerId: existing._id, created: false, active: existing.status === "active" };
    await ctx.db.patch(existing._id, patch);
    const auditId = await audit(ctx, { by: { kind: "system" }, partnerId: existing._id, kind: "founding_partner", reason: `Founding Partner activation: commission rate ${who.rateBps / 100}%${blocked ? `; the account stays ${existing.status} until staff review it` : existing.status === "active" ? "" : "; active at once, no review"}. Terms version ${PARTNER_TERMS_VERSION} accepted on activation.` });
    if (!blocked && existing.status !== "active") await ctx.scheduler.runAfter(0, internal.partnerNotices.send, { partnerId: existing._id, kind: "welcome_active", occurrence: auditId });
    return { partnerId: existing._id, created: false, active: !blocked };
  }
  const name = who.name.trim().slice(0, 120) || who.email.split("@")[0];
  const partnerId = await ctx.db.insert("partners", {
    userId: who.userId,
    issuer: who.issuer,
    email: who.email,
    name,
    kind: "individual",
    channels: ["other"],
    country: "US",
    code: await uniqueCode(ctx, name),
    source: "customer",
    status: "active",
    approvedForPayout: false,
    termsVersion: PARTNER_TERMS_VERSION,
    payoutsEnabled: false,
    payoutDetailsSubmitted: false,
    rateBps: who.rateBps,
    foundingGrantId: who.grantId,
    createdAt: now,
    updatedAt: now,
  });
  const auditId = await audit(ctx, { by: { kind: "system" }, partnerId, kind: "founding_partner", reason: `Founding Partner activation: active at once at ${who.rateBps / 100}%, no review. Terms version ${PARTNER_TERMS_VERSION} accepted on activation.` });
  await ctx.scheduler.runAfter(0, internal.partnerNotices.send, { partnerId, kind: "welcome_active", occurrence: auditId });
  return { partnerId, created: true, active: true };
}

/** Update the profile, or resubmit an application staff asked to change. */
export const updateProfile = signedInMutation({
  args: { ...profileArgs, emailOptOut: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const partner = await requirePartner(ctx, ctx.userId);
    if (partner.status === "rejected") throw userError("This application was not approved.");
    const { emailOptOut, ...rest } = args;
    const profile = cleanProfile(rest);
    // A change of country affects payouts: payout setup is checked again before any payment.
    const patch: Partial<Doc<"partners">> = { ...profile, updatedAt: Date.now(), ...(emailOptOut !== undefined ? { emailOptOut } : {}) };
    if (partner.status === "changes_requested") patch.status = "applied";
    await ctx.db.patch(partner._id, patch);
    return partner._id;
  },
});

/** How much verified agent work makes a gentle Refer & earn invitation appropriate, and over what window. */
export const INVITATION_MIN_TASKS = 25;
export const INVITATION_WINDOW_DAYS = 14;

/**
 * Whether to show the occasional "Refer & earn" invitation on Home. Only after a verified useful outcome: the
 * company's AI team completed real work recently (impactWork rows, never voided ones), the person is the Owner of
 * a paying company, isn't a partner yet, and the terms are published. It says how much work, in plain words.
 * Frequency and dismissal are kept on the browser (src/components/app/referrals/invitation.tsx).
 */
export const invitation = signedInQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const none = { show: false as const };
    const { rules } = await program(ctx);
    if (rules.status !== "published") return none;
    if (await partnerOf(ctx, ctx.userId)) return none;
    const member = await ctx.db
      .query("members")
      .withIndex("by_company_user", (q) => q.eq("companyId", args.companyId).eq("userId", ctx.userId))
      .first();
    if (member?.role !== "owner" || member.status !== "active") return none;
    if (!(await hasStandingPlanPayment(ctx, args.companyId))) return none;
    const since = Date.now() - INVITATION_WINDOW_DAYS * DAY_MS;
    const work = await ctx.db
      .query("impactWork")
      .withIndex("by_company_completed", (q) => q.eq("companyId", args.companyId).gte("completedAt", since))
      .take(500);
    const done = work.filter((w) => w.voidedAt === undefined).reduce((sum, w) => sum + w.quantity, 0);
    if (done < INVITATION_MIN_TASKS) return none;
    return { show: true as const, tasks: done, days: INVITATION_WINDOW_DAYS, rateBps: rules.rateBps, paidInvoices: rules.paidInvoices };
  },
});

// ── Partner: links ──────────────────────────────────────────────────────────────────────────────

export const links = signedInQuery({
  args: {},
  handler: async (ctx) => {
    const partner = await partnerOf(ctx, ctx.userId);
    if (!partner || partner.status !== "active") return null;
    const rows = await ctx.db
      .query("partnerLinks")
      .withIndex("by_partner", (q) => q.eq("partnerId", partner._id))
      .take(100);
    const since = Date.now() - 30 * DAY_MS;
    const clicks = await ctx.db
      .query("partnerClicks")
      .withIndex("by_partner_at", (q) => q.eq("partnerId", partner._id).gte("at", since))
      .take(5000);
    return {
      code: partner.code,
      links: rows.map((l) => ({ id: l._id, destination: l.destination, campaign: l.campaign ?? null, clicks30d: clicks.filter((c) => c.linkId === l._id).length })),
      clicks30d: clicks.length,
    };
  },
});

export const createLink = signedInMutation({
  args: { destination: literals(DESTINATION_KEYS), campaign: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const partner = await requirePartner(ctx, ctx.userId);
    if (partner.status !== "active") throw userError("Your link is available once your partner account is active.");
    const campaign = normalizeCampaign(args.campaign);
    const existing = await ctx.db
      .query("partnerLinks")
      .withIndex("by_partner", (q) => q.eq("partnerId", partner._id))
      .take(100);
    const same = existing.find((l) => l.destination === args.destination && (l.campaign ?? undefined) === campaign);
    if (same) return same._id;
    if (existing.length >= 100) throw userError("You have the most links allowed. Reuse an existing one.");
    return ctx.db.insert("partnerLinks", { partnerId: partner._id, destination: args.destination, ...(campaign ? { campaign } : {}), createdAt: Date.now() });
  },
});

/**
 * A partner link was opened (src/app/r/[code]/route.ts, server only). Records the visit and returns a token for
 * the first-party referral cookie and the approved destination. An unknown or inactive partner records nothing
 * and still sends the visitor to the site.
 */
/** Clicks recorded per partner per hour; far above any real audience a single partner sends. */
export const CLICKS_PER_HOUR = 2000;
const HOUR_MS = 3_600_000;

export const recordClick = serverMutation({
  args: { code: v.string(), linkId: v.optional(v.string()), destination: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const code = normalizeCode(args.code);
    const partner = code
      ? await ctx.db
          .query("partners")
          .withIndex("by_code", (q) => q.eq("code", code))
          .first()
      : null;
    const fallback = (DESTINATION_KEYS as readonly string[]).includes(args.destination ?? "") ? (args.destination as (typeof DESTINATION_KEYS)[number]) : "signup";
    if (!partner || partner.status !== "active") return { token: null, destination: fallback };
    // A link replayed by a bot must not fill the clicks table. Past the ceiling the visitor still goes through,
    // and the remembered code still counts at sign-up; only the click row is not written.
    if (!(await allowShared(ctx, `partner-click:${partner._id}`, CLICKS_PER_HOUR, HOUR_MS))) return { token: null, destination: fallback };
    let link: Doc<"partnerLinks"> | null = null;
    if (args.linkId) {
      const id = ctx.db.normalizeId("partnerLinks", args.linkId);
      const row = id ? await ctx.db.get(id) : null;
      if (row && row.partnerId === partner._id) link = row;
    }
    const destination = link?.destination ?? fallback;
    const token = randomToken();
    await ctx.db.insert("partnerClicks", { token, partnerId: partner._id, ...(link ? { linkId: link._id } : {}), destination, ...(link?.campaign ? { campaign: link.campaign } : {}), at: Date.now() });
    return { token, destination };
  },
});

// ── Attribution: locked when a company is created ───────────────────────────────────────────────

/**
 * Called from companies.create in the same transaction. `tokens` are the referral cookie's click tokens (most
 * recent last); `code` a partner code the owner typed. Code entry counts as a click at creation time, so under
 * last-click it wins. Returns quietly when nothing qualifies: referral is never a reason to refuse sign-up.
 */
export async function lockReferral(ctx: MutationCtx, args: { companyId: Id<"companies">; userId: string; companyName: string; tokens?: readonly string[]; code?: string; now: number }): Promise<Id<"partnerReferrals"> | null> {
  const already = await ctx.db
    .query("partnerReferrals")
    .withIndex("by_company", (q) => q.eq("companyId", args.companyId))
    .first();
  if (already) return already._id;
  const { rules } = await program(ctx);
  const clicks: { partnerId: string; at: number; clickId?: Id<"partnerClicks">; method: "link" | "code" }[] = [];
  for (const token of (args.tokens ?? []).slice(-5)) {
    if (!/^[0-9a-f]{36}$/.test(token)) continue;
    const click = await ctx.db
      .query("partnerClicks")
      .withIndex("by_token", (q) => q.eq("token", token))
      .first();
    if (click) clicks.push({ partnerId: click.partnerId, at: click.at, clickId: click._id, method: "link" });
  }
  const code = args.code ? normalizeCode(args.code) : null;
  if (code) {
    const partner = await ctx.db
      .query("partners")
      .withIndex("by_code", (q) => q.eq("code", code))
      .first();
    if (partner) clicks.push({ partnerId: partner._id, at: args.now, method: "code" });
  }
  const chosen = chooseAttribution(rules, clicks, args.now) as (typeof clicks)[number] | null;
  if (!chosen) return null;
  const partner = await ctx.db.get(chosen.partnerId as Id<"partners">);
  if (!partner || partner.status !== "active") return null;
  // Self-referral: the partner's own sign-in creating a company, or an active teammate at a company the partner
  // belongs to. Not new business either: a sign-in already a member of other companies that paid.
  let ineligibleReason: string | undefined;
  if (partner.userId === args.userId) ineligibleReason = "Self-referral";
  else if (await isPartnersTeammate(ctx, partner.userId, args.userId, args.companyId)) ineligibleReason = "Self-referral: a teammate of the partner";
  else {
    const companies = await ownsAnyCompany(ctx, args.userId);
    for (const companyId of companies) {
      if (companyId === args.companyId) continue;
      if (await hasStandingPlanPayment(ctx, companyId)) {
        ineligibleReason = "Already a Selestial customer";
        break;
      }
    }
  }
  const referralId = await ctx.db.insert("partnerReferrals", {
    companyId: args.companyId,
    partnerId: partner._id,
    method: chosen.method,
    ...(chosen.clickId ? { clickId: chosen.clickId } : {}),
    status: ineligibleReason ? "ineligible" : "registered",
    ...(ineligibleReason ? { ineligibleReason } : {}),
    label: maskLabel(args.companyName),
    rulesVersion: rules.version,
    lockedAt: args.now,
    updatedAt: args.now,
  });
  await audit(ctx, { by: { kind: "system" }, partnerId: partner._id, kind: "referral_locked", reason: ineligibleReason ?? `Attributed by ${chosen.method}.`, refs: [args.companyId, referralId] });
  return referralId;
}

// ── Commission: from verified revenue records only ──────────────────────────────────────────────

/**
 * Called by convex/acquisition.ts right after a revenueEvents row is written (plan payment or refund), in the
 * same transaction. Idempotent per invoice and per refund.
 */
export async function onRevenueEvent(ctx: MutationCtx, revenueEventId: Id<"revenueEvents">): Promise<string> {
  const event = await ctx.db.get(revenueEventId);
  if (!event) return "missing";
  // A refund takes back the share of the commission its invoice earned, whatever became of the referral since
  // (marking it ineligible never moves commissions already earned), as a lost dispute does (disputeClosed).
  if (event.kind === "refund") return reverseForRefund(ctx, event);
  const referral = await ctx.db
    .query("partnerReferrals")
    .withIndex("by_company", (q) => q.eq("companyId", event.companyId))
    .first();
  if (!referral || referral.status === "ineligible") return "no_referral";
  if (event.kind === "cancellation") return "ignored";
  const seen = await ctx.db
    .query("partnerCommissions")
    .withIndex("by_env_invoice", (q) => q.eq("env", event.env).eq("invoiceRef", event.ref))
    .first();
  if (seen) return "duplicate";
  const base = RULES_BY_VERSION[referral.rulesVersion] ?? RULES_V1;
  // A partner with a rate of their own (a Founding Partner's 25%) earns at it; everyone else at the program's.
  const partner = await ctx.db.get(referral.partnerId);
  const rules = partner?.rateBps !== undefined ? { ...base, rateBps: partner.rateBps } : base;
  const earlier = (
    await ctx.db
      .query("partnerCommissions")
      .withIndex("by_referral", (q) => q.eq("referralId", referral._id))
      .collect()
  ).filter((c) => c.env === event.env);
  const reversalsAfter = await Promise.all(earlier.map((c) => reversedAfterPayout(ctx, c._id)));
  // An invoice paid while the partner wasn't active earned nothing but was still one of the company's first paid
  // invoices: it keeps its place, so reinstating never moves the window on to later invoices (nothing back-filled).
  const withheld = await withheldInvoices(ctx, referral);
  if (withheld.has(revenueEventId)) return "duplicate";
  const refunds = withheld.size ? await refundedInFull(ctx, event.companyId, event.env) : null;
  const withheldCounted = [...withheld.values()].filter((ref) => !refunds?.has(ref)).length;
  // A fully refunded invoice does not use up one of the paid invoices.
  const counted = earlier.filter((c, i) => c.reversedCents + reversalsAfter[i] < c.cents).length + withheldCounted;
  const decision = decideCommission(rules, { product: event.product, valueCents: event.valueCents, currency: event.currency, kind: event.kind }, counted);
  if (!decision.earn) {
    if (decision.reason === "earning window complete" && referral.status !== "complete") await ctx.db.patch(referral._id, { status: "complete", updatedAt: Date.now() });
    return decision.reason;
  }
  // Only an active partner earns. A suspended (or otherwise not active) partner books nothing on this invoice, and
  // reinstating them resumes earning from the next one: nothing is back-filled. What they already earned is kept,
  // and refunds and lost disputes still reverse it.
  if (partner?.status !== "active") {
    await audit(ctx, { by: { kind: "system" }, partnerId: referral.partnerId, kind: "commission_withheld", reason: `No commission on invoice ${event.ref}: the partner is ${partner ? partner.status.replace("_", " ") : "missing"}.`, refs: [revenueEventId, referral._id, event.ref] });
    return "partner_not_active";
  }
  const commissionId = await ctx.db.insert("partnerCommissions", {
    partnerId: referral.partnerId,
    referralId: referral._id,
    companyId: event.companyId,
    revenueEventId,
    env: event.env,
    invoiceRef: event.ref,
    ordinal: decision.ordinal,
    eligibleCents: event.valueCents,
    rateBps: rules.rateBps,
    cents: decision.cents,
    reversedCents: 0,
    currency: rules.currency,
    rulesVersion: rules.version,
    earnedAt: event.occurredAt,
    availableAt: event.occurredAt + rules.holdDays * DAY_MS,
    createdAt: Date.now(),
  });
  await ctx.db.patch(referral._id, { status: decision.ordinal >= rules.paidInvoices ? "complete" : "subscribed", updatedAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.partnerNotices.send, { partnerId: referral.partnerId, kind: "commission_earned", commissionId });
  return "earned";
}

async function reversedAfterPayout(ctx: QueryCtx, commissionId: Id<"partnerCommissions">): Promise<number> {
  const rows = await ctx.db
    .query("partnerAdjustments")
    .withIndex("by_commission", (q) => q.eq("commissionId", commissionId))
    .collect();
  return rows.filter((a) => a.kind === "reversal" || a.kind === "reinstatement").reduce((sum, a) => sum - a.cents, 0);
}

/** The invoices of this referral that paid while its partner wasn't active (revenue event id → invoice ref). */
async function withheldInvoices(ctx: QueryCtx, referral: Doc<"partnerReferrals">): Promise<Map<string, string>> {
  const rows = await ctx.db
    .query("partnerAudit")
    .withIndex("by_partner", (q) => q.eq("partnerId", referral.partnerId))
    .order("desc")
    .take(2000);
  const out = new Map<string, string>();
  for (const row of rows) if (row.kind === "commission_withheld" && row.refs?.[1] === referral._id && row.refs[0]) out.set(row.refs[0], row.refs[2] ?? "");
  return out;
}

/** A company's invoices refunded in full, by invoice ref (refund rows are `refund:<invoice>:<cumulative>`). */
async function refundedInFull(ctx: QueryCtx, companyId: Id<"companies">, env: Doc<"revenueEvents">["env"]): Promise<Set<string>> {
  const rows = (await ctx.db
    .query("revenueEvents")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(1000)).filter((row) => row.env === env);
  const out = new Set<string>();
  for (const paid of rows) {
    if (!PLAN_PAYMENTS.has(paid.kind)) continue;
    const refunded = rows.filter((r) => r.kind === "refund" && r.ref.startsWith(`refund:${paid.ref}:`)).reduce((sum, r) => sum + r.amountCents, 0);
    if (refunded > 0 && refunded >= paid.amountCents) out.add(paid.ref);
  }
  return out;
}

async function reverseForRefund(ctx: MutationCtx, refund: Doc<"revenueEvents">): Promise<string> {
  // The refund row's reason names the payment it refunds ("refund of <kind> <invoice>"), and its ref is the charge event.
  const invoiceRef = /\s(\S+)$/.exec(refund.reason)?.[1];
  if (!invoiceRef) return "unmatched";
  // The commission is found by the invoice it was earned on, like a dispute's; the company must be the refund's own.
  const commission = await ctx.db
    .query("partnerCommissions")
    .withIndex("by_env_invoice", (q) => q.eq("env", refund.env).eq("invoiceRef", invoiceRef))
    .first();
  if (!commission || commission.companyId !== refund.companyId) return "no_commission";
  return reverseCommission(ctx, commission, { sourceRef: `refund:${refund._id}`, collectedCents: refund.valueCents, what: "Refund", refs: [refund._id] });
}

/** What a payout's lines are worth now: its commissions less what was reversed on them, plus its adjustments. */
async function payoutLinesCents(ctx: QueryCtx, payoutId: Id<"partnerPayouts">): Promise<number> {
  const commissions = await ctx.db
    .query("partnerCommissions")
    .withIndex("by_payout", (q) => q.eq("payoutId", payoutId))
    .collect();
  const adjustments = await ctx.db
    .query("partnerAdjustments")
    .withIndex("by_payout", (q) => q.eq("payoutId", payoutId))
    .collect();
  return commissions.reduce((sum, c) => sum + c.cents - c.reversedCents, 0) + adjustments.reduce((sum, a) => sum + a.cents, 0);
}

/**
 * Takes back the share of a commission that a refund or lost dispute took from Selestial. Before payout it comes
 * off the commission; after payout it is a negative ledger line netted from future earnings. Idempotent by sourceRef.
 * A commission only reserved in a payout that hasn't started sending is still "before payout": no money has moved,
 * so the share comes off the commission and the payout's amount is recomputed from its lines. Once the payout is
 * processing, its amount is fixed with its Stripe idempotency key, and the reversal is netted from future earnings.
 */
async function reverseCommission(ctx: MutationCtx, commission: Doc<"partnerCommissions">, source: { sourceRef: string; collectedCents: number; what: "Refund" | "Lost dispute"; refs: string[] }): Promise<string> {
  const seen = await ctx.db
    .query("partnerAdjustments")
    .withIndex("by_source", (q) => q.eq("sourceRef", source.sourceRef))
    .first();
  if (seen) return "duplicate";
  const after = await reversedAfterPayout(ctx, commission._id);
  const cents = reversalCents({ commissionCents: commission.cents, eligibleCents: commission.eligibleCents, refundedCents: source.collectedCents, alreadyReversedCents: commission.reversedCents + after });
  if (cents <= 0) return "nothing_to_reverse";
  const amount = `$${(cents / 100).toFixed(2)}`;
  const payout = commission.payoutId ? await ctx.db.get(commission.payoutId) : null;
  if (!payout || payout.status === "reserved") {
    await ctx.db.patch(commission._id, { reversedCents: commission.reversedCents + cents });
    // A zero marker keeps the source traceable and stops the same event being applied twice.
    await ctx.db.insert("partnerAdjustments", { partnerId: commission.partnerId, kind: "reversal", cents: 0, commissionCents: cents, reason: `${source.what} before payout: ${amount} taken from the commission${payout ? " and its unsent payout" : ""}.`, commissionId: commission._id, sourceRef: source.sourceRef, by: { kind: "system" }, at: Date.now() });
    if (payout) await ctx.db.patch(payout._id, { cents: await payoutLinesCents(ctx, payout._id), updatedAt: Date.now() });
  } else {
    await ctx.db.insert("partnerAdjustments", { partnerId: commission.partnerId, kind: "reversal", cents: -cents, reason: `${source.what} after payout: netted from future earnings.`, commissionId: commission._id, sourceRef: source.sourceRef, by: { kind: "system" }, at: Date.now() });
  }
  await audit(ctx, { by: { kind: "system" }, partnerId: commission.partnerId, kind: "reversal", reason: `${source.what} reversed ${amount}.`, refs: [commission._id, source.sourceRef, ...source.refs] });
  await ctx.scheduler.runAfter(0, internal.partnerNotices.send, { partnerId: commission.partnerId, kind: "commission_reversed", commissionId: commission._id });
  return "reversed";
}

/**
 * A chargeback on a plan payment closed (Stripe's charge.dispute.closed on Selestial's billing account, convex/http.ts).
 * Lost: the disputed share of the commission is reversed, like a refund. Won: anything reversed for this dispute is
 * reinstated. Other outcomes (warning_closed, inquiries) change nothing.
 */
export const disputeClosed = internalMutation({
  args: { disputeId: v.string(), invoiceId: v.string(), status: v.string(), amountCents: v.number() },
  handler: async (ctx, args): Promise<string> => {
    const env = billingEnv();
    if (!env) return "billing_off";
    const commission = await ctx.db
      .query("partnerCommissions")
      .withIndex("by_env_invoice", (q) => q.eq("env", env).eq("invoiceRef", args.invoiceId))
      .first();
    if (!commission) return "no_commission";
    const lostRef = `dispute:${args.disputeId}:lost`;
    if (args.status === "lost") {
      // The disputed amount includes any tax; the commission base doesn't, so it is capped at the eligible amount.
      return reverseCommission(ctx, commission, { sourceRef: lostRef, collectedCents: Math.min(args.amountCents, commission.eligibleCents), what: "Lost dispute", refs: [args.disputeId] });
    }
    if (args.status !== "won") return "ignored";
    const lost = await ctx.db
      .query("partnerAdjustments")
      .withIndex("by_source", (q) => q.eq("sourceRef", lostRef))
      .first();
    if (!lost) return "nothing_reversed";
    const wonRef = `dispute:${args.disputeId}:won`;
    const again = await ctx.db
      .query("partnerAdjustments")
      .withIndex("by_source", (q) => q.eq("sourceRef", wonRef))
      .first();
    if (again) return "duplicate";
    // Reinstate exactly what was reversed: off the commission if it was taken there, else as a positive line.
    const cents = lost.cents === 0 ? (lost.commissionCents ?? 0) : -lost.cents;
    if (cents <= 0) return "nothing_reversed";
    if (lost.cents === 0 && !commission.payoutId) {
      await ctx.db.patch(commission._id, { reversedCents: Math.max(0, commission.reversedCents - cents) });
      await ctx.db.insert("partnerAdjustments", { partnerId: commission.partnerId, kind: "reinstatement", cents: 0, commissionCents: -cents, reason: `Dispute won: $${(cents / 100).toFixed(2)} restored to the commission.`, commissionId: commission._id, sourceRef: wonRef, by: { kind: "system" }, at: Date.now() });
    } else {
      await ctx.db.insert("partnerAdjustments", { partnerId: commission.partnerId, kind: "reinstatement", cents, reason: "Dispute won: reversed commission restored.", commissionId: commission._id, sourceRef: wonRef, by: { kind: "system" }, at: Date.now() });
    }
    await audit(ctx, { by: { kind: "system" }, partnerId: commission.partnerId, kind: "reinstatement", reason: `Dispute won: $${(cents / 100).toFixed(2)} restored.`, refs: [commission._id, args.disputeId] });
    return "reinstated";
  },
});

/** Finds the plan invoice a disputed charge paid, from Stripe, then records the outcome. */
export const disputeEvent = internalAction({
  args: { disputeId: v.string(), chargeId: v.string(), paymentIntentId: v.optional(v.string()), status: v.string(), amountCents: v.number() },
  handler: async (ctx, args): Promise<string> => {
    if (args.status !== "lost" && args.status !== "won") return "ignored";
    const invoiceId = await invoiceOfCharge(args.chargeId, args.paymentIntentId);
    if (!invoiceId) return "no_invoice";
    return ctx.runMutation(internal.partners.disputeClosed, { disputeId: args.disputeId, invoiceId, status: args.status, amountCents: args.amountCents });
  },
});

// ── Partner: dashboard ──────────────────────────────────────────────────────────────────────────

async function ledgerOf(ctx: QueryCtx, partnerId: Id<"partners">) {
  const commissions = await ctx.db
    .query("partnerCommissions")
    .withIndex("by_partner", (q) => q.eq("partnerId", partnerId))
    .collect();
  const adjustments = await ctx.db
    .query("partnerAdjustments")
    .withIndex("by_partner", (q) => q.eq("partnerId", partnerId))
    .collect();
  // Earned while Selestial's Stripe was in test mode: nobody paid anything, so it is never owed (nor its reversals).
  const env = billingEnv();
  const other = new Set(env === null ? [] : commissions.filter((c) => c.env !== env).map((c) => c._id));
  if (!other.size) return { commissions, adjustments };
  return { commissions: commissions.filter((c) => !other.has(c._id)), adjustments: adjustments.filter((a) => !a.commissionId || !other.has(a.commissionId)) };
}

function figures(ledger: Awaited<ReturnType<typeof ledgerOf>>, now: number) {
  return balances(
    ledger.commissions.map((c) => ({ cents: c.cents, reversedCents: c.reversedCents, availableAt: c.availableAt, payoutStatus: c.payoutStatus })),
    ledger.adjustments.filter((a) => a.cents !== 0).map((a) => ({ cents: a.cents, reversal: a.kind === "reversal" || a.kind === "reinstatement", payoutStatus: a.payoutStatus })),
    now,
  );
}

export const overview = signedInQuery({
  args: {},
  handler: async (ctx) => {
    const partner = await partnerOf(ctx, ctx.userId);
    if (!partner) return null;
    const { rules, row } = await program(ctx);
    const now = Date.now();
    const ledger = await ledgerOf(ctx, partner._id);
    const referrals = await ctx.db
      .query("partnerReferrals")
      .withIndex("by_partner", (q) => q.eq("partnerId", partner._id))
      .order("desc")
      .take(200);
    const prepared = await ctx.db
      .query("partnerPayouts")
      .withIndex("by_partner", (q) => q.eq("partnerId", partner._id))
      .order("desc")
      .take(50);
    // A draft batch staff cancelled was never a payout to the partner: shown, it reads as money that failed to arrive.
    const payouts = [];
    for (const row of prepared) if ((await ctx.db.get(row.batchId))?.status !== "canceled") payouts.push(row);
    const totals = figures(ledger, now);
    const check = payoutCheck(rules, { availableCents: totals.availableCents, status: partner.status, approvedForPayout: partner.approvedForPayout, country: partner.country, payoutsEnabled: partner.payoutsEnabled, held: Boolean(partner.hold), globalHold: Boolean(row?.globalHold) });
    return {
      totals,
      nextPayoutAt: nextPayoutDate(rules, now),
      payoutBlocked: check.ok ? null : check.reason,
      rules: { rateBps: rules.rateBps, paidInvoices: rules.paidInvoices, holdDays: rules.holdDays, minimumPayoutCents: rules.minimumPayoutCents, published: rules.status === "published" },
      referrals: referrals.map((r) => ({
        id: r._id,
        label: r.label,
        status: r.status,
        ineligibleReason: r.ineligibleReason ?? null,
        lockedAt: r.lockedAt,
        commissions: ledger.commissions.filter((c) => c.referralId === r._id).length,
      })),
      commissions: ledger.commissions
        .sort((a, b) => b.earnedAt - a.earnedAt)
        .slice(0, 200)
        .map((c) => ({
          id: c._id,
          referralId: c.referralId,
          label: referrals.find((r) => r._id === c.referralId)?.label ?? "Referred business",
          ordinal: c.ordinal,
          eligibleCents: c.eligibleCents,
          cents: c.cents,
          // What is still reversed: a won dispute gave its share back.
          reversedCents: c.reversedCents + ledger.adjustments.filter((a) => a.commissionId === c._id && (a.kind === "reversal" || a.kind === "reinstatement")).reduce((s, a) => s - a.cents, 0),
          earnedAt: c.earnedAt,
          availableAt: c.availableAt,
          state: c.payoutStatus ?? (c.reversedCents >= c.cents ? "reversed" : c.availableAt <= now ? "available" : "pending"),
        })),
      adjustments: ledger.adjustments.filter((a) => a.cents !== 0).map((a) => ({ id: a._id, kind: a.kind, cents: a.cents, reason: a.reason, at: a.at })),
      payouts: payouts.map((p) => ({ id: p._id, cents: p.cents, status: p.status, problem: p.problem ?? null, createdAt: p.createdAt, updatedAt: p.updatedAt })),
    };
  },
});

// ── Payout setup: Stripe Connect Express, hosted by Stripe ──────────────────────────────────────

export const partnerForSetup = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, args) => partnerOf(ctx, args.userId),
});

export const saveAccount = internalMutation({
  args: { partnerId: v.id("partners"), stripeAccountId: v.string() },
  handler: async (ctx, args) => {
    const partner = await ctx.db.get(args.partnerId);
    if (!partner) return;
    if (partner.stripeAccountId && partner.stripeAccountId !== args.stripeAccountId) return;
    await ctx.db.patch(args.partnerId, { stripeAccountId: args.stripeAccountId, updatedAt: Date.now() });
  },
});

async function storeAccountFacts(ctx: MutationCtx, args: { stripeAccountId: string; payoutsEnabled: boolean; detailsSubmitted: boolean; problem?: string }): Promise<string> {
  const partner = await ctx.db
    .query("partners")
    .withIndex("by_stripe_account", (q) => q.eq("stripeAccountId", args.stripeAccountId))
    .first();
  if (!partner) return "unknown";
  const wasEnabled = partner.payoutsEnabled;
  const checkedAt = Date.now();
  await ctx.db.patch(partner._id, { payoutsEnabled: args.payoutsEnabled, payoutDetailsSubmitted: args.detailsSubmitted, payoutProblem: args.problem, payoutCheckedAt: checkedAt, updatedAt: checkedAt });
  // Each time payouts stop working is its own notice, named by the check that found it.
  if (wasEnabled && !args.payoutsEnabled) await ctx.scheduler.runAfter(0, internal.partnerNotices.send, { partnerId: partner._id, kind: "payout_setup_incomplete", occurrence: `checked-${checkedAt}` });
  return "saved";
}

export const saveAccountFacts = internalMutation({
  args: { stripeAccountId: v.string(), payoutsEnabled: v.boolean(), detailsSubmitted: v.boolean(), problem: v.optional(v.string()) },
  handler: async (ctx, args) => storeAccountFacts(ctx, args),
});

/** Reads a partner's Express account from Stripe and stores what it says (from account.updated). */
export const syncPartnerAccount = internalAction({
  args: { stripeAccountId: v.string() },
  handler: async (ctx, args) => {
    const account = await retrieveAccount(args.stripeAccountId);
    if (account.kind !== "ok") return;
    const facts = accountFacts(account.data);
    await ctx.runMutation(internal.partners.saveAccountFacts, { stripeAccountId: args.stripeAccountId, payoutsEnabled: facts.payoutsEnabled, detailsSubmitted: facts.detailsSubmitted, ...(facts.problem ? { problem: facts.problem } : {}) });
  },
});

function portalOrigin(): string {
  const origin = (process.env.PARTNERS_ORIGIN ?? process.env.NEXT_PUBLIC_SITE_ORIGIN ?? "").trim().replace(/\/+$/, "");
  if (!/^https:\/\//.test(origin)) throw userError("Payout setup isn't available yet.", "limit");
  // On the partners host the portal is at its root; elsewhere under /partners.
  return process.env.PARTNERS_ORIGIN ? origin : `${origin}/partners`;
}

/**
 * Opens Stripe's hosted onboarding for the partner's Express account, creating the account the first time.
 * Returns Stripe's URL. The return page proves nothing: refreshPayoutStatus asks Stripe.
 */
export const startPayoutSetup = signedInAction({
  args: { returnTo: v.optional(v.literal("app")) },
  handler: async (ctx, args): Promise<string> => {
    const partner = await ctx.runQuery(internal.partners.partnerForSetup, { userId: ctx.identity.subject });
    if (!partner) notFound();
    if (partner.status !== "active") throw userError("Payout setup opens once your partner account is active.");
    if (partner.country !== "US") throw userError("Payouts are only available to partners in the United States right now.");
    if (!stripeConfig()) throw userError("Payout setup isn't available yet.", "limit");
    let accountId = partner.stripeAccountId;
    if (!accountId) {
      const made = await createPartnerAccount({ partnerId: partner._id, email: partner.email, kind: partner.kind });
      if (made.kind !== "ok") throw userError("Stripe couldn't start payout setup. Try again in a few minutes.", "limit");
      accountId = made.data.id;
      await ctx.runMutation(internal.partners.saveAccount, { partnerId: partner._id, stripeAccountId: accountId });
    }
    // From the app, Stripe brings the person back to Refer & earn; the return itself proves nothing (refreshPayoutStatus).
    const app = args.returnTo === "app" ? appOrigin() : null;
    if (args.returnTo === "app" && !app) throw userError("Payout setup isn't available yet.", "limit");
    const urls = app ? { refreshUrl: `${app}/app/referrals?payout=refresh`, returnUrl: `${app}/app/referrals?payout=return` } : { refreshUrl: `${portalOrigin()}/payouts/setup/refresh`, returnUrl: `${portalOrigin()}/payouts/setup/return` };
    const link = await createAccountLink({ accountId, ...urls });
    if (link.kind !== "ok") throw userError("Stripe couldn't open payout setup. Try again in a few minutes.", "limit");
    return link.data.url;
  },
});

/** Reads the account from Stripe and stores what it says. Used by the return page and the payout check. */
export const refreshPayoutStatus = signedInAction({
  args: {},
  handler: async (ctx): Promise<{ payoutsEnabled: boolean; detailsSubmitted: boolean; problem: string | null }> => {
    const partner = await ctx.runQuery(internal.partners.partnerForSetup, { userId: ctx.identity.subject });
    if (!partner?.stripeAccountId) return { payoutsEnabled: false, detailsSubmitted: false, problem: null };
    const account = await retrieveAccount(partner.stripeAccountId);
    if (account.kind !== "ok") return { payoutsEnabled: partner.payoutsEnabled, detailsSubmitted: partner.payoutDetailsSubmitted, problem: "Stripe couldn't be reached. Your status will update shortly." };
    const facts = accountFacts(account.data);
    await ctx.runMutation(internal.partners.saveAccountFacts, { stripeAccountId: partner.stripeAccountId, payoutsEnabled: facts.payoutsEnabled, detailsSubmitted: facts.detailsSubmitted, ...(facts.problem ? { problem: facts.problem } : {}) });
    return { payoutsEnabled: facts.payoutsEnabled, detailsSubmitted: facts.detailsSubmitted, problem: facts.problem ?? null };
  },
});

// ── Staff: review, attribution, ledger, rules ───────────────────────────────────────────────────

export const staffOverview = staffQuery({
  args: { status: v.optional(literals(["applied", "changes_requested", "active", "rejected", "suspended"] as const)) },
  capability: "growth.partners",
  handler: async (ctx, args) => {
    const { rules, row } = await program(ctx);
    const partners = args.status
      ? await ctx.db
          .query("partners")
          .withIndex("by_status", (q) => q.eq("status", args.status!))
          .order("desc")
          .take(200)
      : await ctx.db.query("partners").order("desc").take(200);
    const now = Date.now();
    const rows = await Promise.all(
      partners.map(async (p) => {
        const totals = figures(await ledgerOf(ctx, p._id), now);
        return { id: p._id, name: p.name, publicName: p.publicName ?? null, email: p.email, code: p.code, source: p.source, status: p.status, country: p.country, channels: p.channels, website: p.website ?? null, audience: p.audience ?? null, approvedForPayout: p.approvedForPayout, hold: p.hold ?? null, payoutsEnabled: p.payoutsEnabled, createdAt: p.createdAt, totals };
      }),
    );
    return { rules: { ...rules }, published: rules.status === "published", globalHold: row?.globalHold ?? null, partners: rows };
  },
});

export const staffPartner = staffQuery({
  args: { partnerId: v.id("partners") },
  capability: "growth.partners",
  handler: async (ctx, args) => {
    const partner = await ctx.db.get(args.partnerId);
    if (!partner) notFound();
    const ledger = await ledgerOf(ctx, partner._id);
    const referrals = await ctx.db
      .query("partnerReferrals")
      .withIndex("by_partner", (q) => q.eq("partnerId", partner._id))
      .take(500);
    const payouts = await ctx.db
      .query("partnerPayouts")
      .withIndex("by_partner", (q) => q.eq("partnerId", partner._id))
      .take(200);
    const auditRows = await ctx.db
      .query("partnerAudit")
      .withIndex("by_partner", (q) => q.eq("partnerId", partner._id))
      .order("desc")
      .take(200);
    return { partner, totals: figures(ledger, Date.now()), commissions: ledger.commissions, adjustments: ledger.adjustments, referrals, payouts, audit: auditRows };
  },
});

export const review = staffMutation({
  args: { partnerId: v.id("partners"), decision: v.union(v.literal("approve"), v.literal("request_changes"), v.literal("reject"), v.literal("suspend"), v.literal("reinstate")), reason: v.string() },
  capability: "growth.partnerReview",
  handler: async (ctx, args) => {
    const partner = await ctx.db.get(args.partnerId);
    if (!partner) notFound();
    const reason = text(args.reason, "Reason", 500);
    const next = { approve: "active", request_changes: "changes_requested", reject: "rejected", suspend: "suspended", reinstate: "active" } as const;
    const allowed: Record<typeof args.decision, readonly string[]> = { approve: ["applied", "changes_requested"], request_changes: ["applied"], reject: ["applied", "changes_requested"], suspend: ["active"], reinstate: ["suspended"] };
    if (!allowed[args.decision].includes(partner.status)) throw userError(`A ${partner.status.replace("_", " ")} partner can't be changed that way.`);
    // Suspension keeps every earned balance; payouts are blocked (payoutCheck) and nothing new is earned (onRevenueEvent) while suspended.
    await ctx.db.patch(partner._id, { status: next[args.decision], statusNote: args.decision === "request_changes" || args.decision === "reject" ? reason : undefined, updatedAt: Date.now() });
    const auditId = await audit(ctx, { by: { kind: "staff", staffId: ctx.staff._id }, partnerId: partner._id, kind: `review_${args.decision}`, reason });
    const notice = { approve: "approved", request_changes: "changes_requested", reject: "rejected", suspend: "suspended", reinstate: "approved" } as const;
    // Keyed by this review's audit row: a second request for changes (or a reinstatement after an approval) sends again.
    await ctx.scheduler.runAfter(0, internal.partnerNotices.send, { partnerId: partner._id, kind: notice[args.decision], occurrence: auditId });
  },
});

/** The one-time review before a partner's first payout. */
export const approveForPayout = staffMutation({
  args: { partnerId: v.id("partners"), reason: v.string() },
  capability: "growth.partnerReview",
  handler: async (ctx, args) => {
    const partner = await ctx.db.get(args.partnerId);
    if (!partner) notFound();
    if (partner.status !== "active") throw userError("Only an active partner can be approved for payouts.");
    await ctx.db.patch(partner._id, { approvedForPayout: true, updatedAt: Date.now() });
    await audit(ctx, { by: { kind: "staff", staffId: ctx.staff._id }, partnerId: partner._id, kind: "approved_for_payout", reason: text(args.reason, "Reason", 500) });
  },
});

export const setHold = staffMutation({
  args: { partnerId: v.id("partners"), hold: v.boolean(), reason: v.string() },
  capability: "growth.partnerReview",
  handler: async (ctx, args) => {
    const partner = await ctx.db.get(args.partnerId);
    if (!partner) notFound();
    const reason = text(args.reason, "Reason", 500);
    await ctx.db.patch(partner._id, { hold: args.hold ? { reason, at: Date.now(), staffId: ctx.staff._id } : undefined, updatedAt: Date.now() });
    await audit(ctx, { by: { kind: "staff", staffId: ctx.staff._id }, partnerId: partner._id, kind: args.hold ? "hold_placed" : "hold_lifted", reason });
  },
});

/**
 * Correct which partner a company's referral belongs to, or attribute a company with none (an existing lead
 * staff approve). Never moves commissions already earned: those stay with the partner who earned them.
 */
export const correctAttribution = staffMutation({
  args: { companyId: v.id("companies"), partnerId: v.optional(v.id("partners")), reason: v.string() },
  capability: "growth.partnerReview",
  handler: async (ctx, args) => {
    const reason = text(args.reason, "Reason", 500);
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const current = await ctx.db
      .query("partnerReferrals")
      .withIndex("by_company", (q) => q.eq("companyId", args.companyId))
      .first();
    const { rules } = await program(ctx);
    const now = Date.now();
    if (current) {
      const earned = await ctx.db
        .query("partnerCommissions")
        .withIndex("by_referral", (q) => q.eq("referralId", current._id))
        .first();
      if (earned && args.partnerId && args.partnerId !== current.partnerId) throw userError("Commissions were already earned on this referral. Add an adjustment instead of moving it.");
      if (!args.partnerId) {
        await ctx.db.patch(current._id, { status: "ineligible", ineligibleReason: reason.slice(0, 120), updatedAt: now });
      } else {
        await ctx.db.patch(current._id, { partnerId: args.partnerId, method: "staff", status: "registered", ineligibleReason: undefined, updatedAt: now });
      }
      await audit(ctx, { by: { kind: "staff", staffId: ctx.staff._id }, partnerId: args.partnerId ?? current.partnerId, kind: "attribution_corrected", reason, refs: [args.companyId, current._id, current.partnerId] });
      return current._id;
    }
    if (!args.partnerId) throw userError("Choose the partner.");
    const partner = await ctx.db.get(args.partnerId);
    if (!partner || partner.status !== "active") throw userError("Choose an active partner.");
    const id = await ctx.db.insert("partnerReferrals", { companyId: args.companyId, partnerId: partner._id, method: "staff", status: "registered", label: maskLabel(company.name), rulesVersion: rules.version, lockedAt: now, updatedAt: now });
    await audit(ctx, { by: { kind: "staff", staffId: ctx.staff._id }, partnerId: partner._id, kind: "attribution_added", reason, refs: [args.companyId, id] });
    return id;
  },
});

export const adjust = staffMutation({
  args: { partnerId: v.id("partners"), kind: v.union(v.literal("manual"), v.literal("write_off")), cents: v.number(), reason: v.string(), requestId: v.string() },
  capability: "growth.partnerLedger",
  handler: async (ctx, args) => {
    const partner = await ctx.db.get(args.partnerId);
    if (!partner) notFound();
    if (!Number.isInteger(args.cents) || args.cents === 0 || Math.abs(args.cents) > 1_000_000) throw userError("Enter an amount in whole cents, up to $10,000.");
    if (args.kind === "write_off" && args.cents < 0) throw userError("A write-off clears a negative balance: enter a positive amount.");
    const sourceRef = `staff:${text(args.requestId, "Request", 80)}`;
    const seen = await ctx.db
      .query("partnerAdjustments")
      .withIndex("by_source", (q) => q.eq("sourceRef", sourceRef))
      .first();
    if (seen) {
      if (seen.partnerId !== partner._id || seen.kind !== args.kind || seen.cents !== args.cents) throw userError("That adjustment was already recorded with a different amount. Close this partner, open it again and look at the ledger.");
      return seen._id;
    }
    if (args.kind === "write_off") {
      // Only ever back to zero: a second write-off from another tab would otherwise become money owed to the partner.
      const { availableCents } = figures(await ledgerOf(ctx, partner._id), Date.now());
      if (availableCents >= 0) throw userError("This balance isn't negative, so there is nothing to write off.");
      if (args.cents > -availableCents) throw userError(`This balance is -$${(-availableCents / 100).toFixed(2)}. A write-off can't be more than that.`);
    }
    const reason = text(args.reason, "Reason", 500);
    const id = await ctx.db.insert("partnerAdjustments", { partnerId: partner._id, kind: args.kind, cents: args.cents, reason, sourceRef, by: { kind: "staff", staffId: ctx.staff._id }, at: Date.now() });
    await audit(ctx, { by: { kind: "staff", staffId: ctx.staff._id }, partnerId: partner._id, kind: `adjust_${args.kind}`, reason, refs: [id] });
    return id;
  },
});

/** Publish the program rules (after legal review) or take them back to draft, and pause or resume all payouts. */
export const setProgram = staffMutation({
  args: { published: v.optional(v.boolean()), globalHold: v.optional(v.boolean()), reason: v.string() },
  capability: "growth.partnerRules",
  handler: async (ctx, args) => {
    const reason = text(args.reason, "Reason", 500);
    const { row } = await program(ctx);
    const now = Date.now();
    const patch: Partial<Doc<"partnerProgram">> = { updatedAt: now };
    if (args.published !== undefined) patch.published = args.published;
    if (args.globalHold !== undefined) patch.globalHold = args.globalHold ? { reason, at: now, staffId: ctx.staff._id } : undefined;
    if (row) await ctx.db.patch(row._id, patch);
    else await ctx.db.insert("partnerProgram", { rulesVersion: 1, published: args.published ?? false, ...(args.globalHold ? { globalHold: { reason, at: now, staffId: ctx.staff._id } } : {}), updatedAt: now });
    await audit(ctx, { by: { kind: "staff", staffId: ctx.staff._id }, kind: "program_changed", reason, refs: [JSON.stringify({ published: args.published, globalHold: args.globalHold })] });
  },
});

// ── Payouts: batch, reserve, transfer, reconcile ────────────────────────────────────────────────

/**
 * Prepare this month's batch: for each partner that passes every check, reserve all available lines into one
 * payout in this single transaction. Two staff preparing at once cannot reserve the same line: Convex runs
 * mutations serializably and a reserved line has a payoutId.
 */
export const prepareBatch = staffMutation({
  args: { period: v.string() },
  capability: "growth.partnerPayouts",
  handler: async (ctx, args) => {
    if (!/^\d{4}-\d{2}$/.test(args.period)) throw userError("Choose a month.");
    const existing = await ctx.db
      .query("partnerPayoutBatches")
      .withIndex("by_period", (q) => q.eq("period", args.period))
      .filter((q) => q.neq(q.field("status"), "canceled"))
      .first();
    if (existing) return { batchId: existing._id, payouts: 0, skipped: [] as { partnerId: Id<"partners">; name: string; reason: string }[], already: existing.status };
    const { rules, row } = await program(ctx);
    const now = Date.now();
    const batchId = await ctx.db.insert("partnerPayoutBatches", { status: "draft", period: args.period, preparedBy: ctx.staff._id, createdAt: now });
    const active = await ctx.db
      .query("partners")
      .withIndex("by_status", (q) => q.eq("status", "active"))
      .collect();
    let made = 0;
    const skipped: { partnerId: Id<"partners">; name: string; reason: string }[] = [];
    for (const partner of active) {
      const ledger = await ledgerOf(ctx, partner._id);
      const totals = figures(ledger, now);
      if (totals.availableCents === 0 && totals.pendingCents === 0) continue;
      const check = payoutCheck(rules, { availableCents: totals.availableCents, status: partner.status, approvedForPayout: partner.approvedForPayout, country: partner.country, payoutsEnabled: partner.payoutsEnabled, held: Boolean(partner.hold), globalHold: Boolean(row?.globalHold) });
      if (!check.ok || !partner.stripeAccountId) {
        skipped.push({ partnerId: partner._id, name: partner.name, reason: check.ok ? "No Stripe account." : check.reason });
        continue;
      }
      const payoutId = await ctx.db.insert("partnerPayouts", { partnerId: partner._id, batchId, cents: check.cents, status: "reserved", idempotencyKey: `selestial-partner-payout-${batchId}-${partner._id}`, stripeAccountId: partner.stripeAccountId, attempts: 0, createdAt: now, updatedAt: now });
      let reserved = 0;
      for (const c of ledger.commissions) {
        if (c.payoutId || c.availableAt > now) continue;
        await ctx.db.patch(c._id, { payoutId, payoutStatus: "reserved" });
        reserved += c.cents - c.reversedCents;
      }
      for (const a of ledger.adjustments) {
        if (a.payoutId || a.cents === 0) continue;
        await ctx.db.patch(a._id, { payoutId, payoutStatus: "reserved" });
        reserved += a.cents;
      }
      if (reserved !== check.cents) throw new Error(`Payout reservation mismatch for ${partner._id}: ${reserved} vs ${check.cents}`);
      made += 1;
    }
    await audit(ctx, { by: { kind: "staff", staffId: ctx.staff._id }, kind: "batch_prepared", reason: `${args.period}: ${made} payouts, ${skipped.length} skipped.`, refs: [batchId] });
    return { batchId, payouts: made, skipped, already: null };
  },
});

/** The latest batches with every payout in them: who, how much, and where each one stands. Staff release from this. */
export const batches = staffQuery({
  args: {},
  capability: "growth.partners",
  handler: async (ctx) => {
    const latest = await ctx.db.query("partnerPayoutBatches").order("desc").take(6);
    return Promise.all(
      latest.map(async (batch) => {
        const payouts = await ctx.db
          .query("partnerPayouts")
          .withIndex("by_batch", (q) => q.eq("batchId", batch._id))
          .take(500);
        return {
          id: batch._id,
          period: batch.period,
          status: batch.status,
          createdAt: batch.createdAt,
          releasedAt: batch.releasedAt ?? null,
          payouts: await Promise.all(payouts.map(async (p) => ({ id: p._id, partnerId: p.partnerId, name: (await ctx.db.get(p.partnerId))?.name ?? "A partner", cents: p.cents, status: p.status, problem: p.problem ?? null }))),
        };
      }),
    );
  },
});

async function setPayoutStatus(ctx: MutationCtx, payout: Doc<"partnerPayouts">, status: Doc<"partnerPayouts">["status"], extra: Partial<Doc<"partnerPayouts">> = {}) {
  const release = status === "failed" || status === "returned";
  const lines = [
    ...(await ctx.db
      .query("partnerCommissions")
      .withIndex("by_payout", (q) => q.eq("payoutId", payout._id))
      .collect()),
    ...(await ctx.db
      .query("partnerAdjustments")
      .withIndex("by_payout", (q) => q.eq("payoutId", payout._id))
      .collect()),
  ];
  for (const line of lines) await ctx.db.patch(line._id, release ? { payoutId: undefined, payoutStatus: undefined } : { payoutStatus: status });
  await ctx.db.patch(payout._id, { status, updatedAt: Date.now(), ...extra });
}

/** Release a prepared batch: payouts start. Needs the payouts capability and a recent second factor. */
export const releaseBatch = staffMutation({
  args: { batchId: v.id("partnerPayoutBatches"), reason: v.string() },
  capability: "growth.partnerPayouts",
  verification: "recent",
  handler: async (ctx, args) => {
    const batch = await ctx.db.get(args.batchId);
    if (!batch || batch.status !== "draft") throw userError("This batch can't be released.");
    const { row } = await program(ctx);
    if (row?.globalHold) throw userError("Payouts are paused for the program.");
    const reason = text(args.reason, "Reason", 500);
    await ctx.db.patch(batch._id, { status: "released", releasedBy: ctx.staff._id, releaseReason: reason, releasedAt: Date.now() });
    const payouts = await ctx.db
      .query("partnerPayouts")
      .withIndex("by_batch", (q) => q.eq("batchId", batch._id))
      .collect();
    for (const p of payouts) if (p.status === "reserved") await ctx.scheduler.runAfter(0, internal.partners.sendPayout, { payoutId: p._id });
    await audit(ctx, { by: { kind: "staff", staffId: ctx.staff._id }, kind: "batch_released", reason, refs: [batch._id] });
  },
});

/** Cancel a draft batch: every reserved line returns to available. */
export const cancelBatch = staffMutation({
  args: { batchId: v.id("partnerPayoutBatches"), reason: v.string() },
  capability: "growth.partnerPayouts",
  handler: async (ctx, args) => {
    const batch = await ctx.db.get(args.batchId);
    if (!batch || batch.status !== "draft") throw userError("Only a draft batch can be canceled.");
    const payouts = await ctx.db
      .query("partnerPayouts")
      .withIndex("by_batch", (q) => q.eq("batchId", batch._id))
      .collect();
    for (const p of payouts) await setPayoutStatus(ctx, p, "failed", { problem: "Batch canceled before release." });
    await ctx.db.patch(batch._id, { status: "canceled" });
    await audit(ctx, { by: { kind: "staff", staffId: ctx.staff._id }, kind: "batch_canceled", reason: text(args.reason, "Reason", 500), refs: [batch._id] });
  },
});

export const payoutForSend = internalMutation({
  args: { payoutId: v.id("partnerPayouts") },
  handler: async (ctx, args) => {
    const payout = await ctx.db.get(args.payoutId);
    if (!payout || (payout.status !== "reserved" && payout.status !== "processing")) return null;
    // Recheck just before money moves: the partner, the program and the hold may have changed since the batch.
    const partner = await ctx.db.get(payout.partnerId);
    const { rules, row } = await program(ctx);
    const reason = !partner ? "Partner not found." : partner.status !== "active" ? "Partner is not active." : partner.hold ? "Payouts are on hold for this partner." : row?.globalHold ? "Payouts are paused for the program." : !partner.payoutsEnabled ? "Payout setup with Stripe is not complete." : rules.status !== "published" ? "Program terms are not published." : null;
    if (payout.status === "reserved") {
      // The amount is what its lines are worth now: a refund or lost dispute since the batch was prepared came off
      // its reserved lines (reverseCommission). Below the minimum, the lines return to available and roll over.
      const cents = await payoutLinesCents(ctx, payout._id);
      const why = reason ?? (cents < rules.minimumPayoutCents ? `Below the $${(rules.minimumPayoutCents / 100).toFixed(0)} minimum once refunds and disputes are taken off. The balance rolls over.` : null);
      if (why) {
        await setPayoutStatus(ctx, payout, "failed", { problem: why });
        return null;
      }
      const go = await lookAtBalance(ctx);
      await setPayoutStatus(ctx, payout, "processing", { attempts: payout.attempts + 1, cents, sendingAt: go.sendingAt });
      return { ...payout, ...go, cents, attempts: payout.attempts + 1, stop: null };
    }
    // A retry after a lost answer: the amount was fixed with the idempotency key on the first try.
    // Held or paused since then: it is only looked up at Stripe, and sent no more if it never went out (sendPayout).
    const go = await lookAtBalance(ctx);
    // One already let go stays counted until Stripe has been asked about it.
    await ctx.db.patch(payout._id, { attempts: payout.attempts + 1, updatedAt: Date.now(), sendingAt: go.sendingAt ?? payout.sendingAt });
    return { ...payout, ...go, attempts: payout.attempts + 1, stop: reason };
  },
});

/** Contractors' money in the same Stripe balance, just before that balance is read. With none, a payout is let go at once. */
async function lookAtBalance(ctx: MutationCtx): Promise<{ theirs: number; askedAt: number; sendingAt: number | undefined }> {
  const theirs = await setAsideCents(ctx);
  return { theirs, askedAt: Date.now(), sendingAt: theirs > 0 ? undefined : Date.now() };
}

/** Backends' clocks may differ by this much. */
const CLOCKS_MS = 10_000;

/**
 * Lets a payout go only if Selestial's own money covers it, beside contractors' and every other payout that may be on its way.
 * `have` was read from Stripe after `askedAt`, so a payout answered since then may still be in it and counts too. One that is
 * waiting isn't let go, so it never counts: two that would each fit go one after the other. This may say too much, never too little.
 */
export const payoutFits = internalMutation({
  args: { payoutId: v.id("partnerPayouts"), have: v.number(), theirs: v.number(), askedAt: v.number() },
  handler: async (ctx, args): Promise<boolean> => {
    const payout = await ctx.db.get(args.payoutId);
    if (payout?.status !== "processing") return false;
    const since = (status: "processing" | "transferred" | "paid", from: number) => ctx.db.query("partnerPayouts").withIndex("by_status", (q) => q.eq("status", status).gte("updatedAt", from)).collect();
    const [asked, ...answered] = await Promise.all([since("processing", 0), since("transferred", args.askedAt - CLOCKS_MS), since("paid", args.askedAt - CLOCKS_MS)]);
    const leaving = [...asked.filter((p) => p.sendingAt !== undefined && p._id !== payout._id), ...answered.flat()].reduce((sum, p) => sum + p.cents, 0);
    const fits = args.have - Math.max(args.theirs, await setAsideCents(ctx)) - leaving >= payout.cents;
    await ctx.db.patch(payout._id, { sendingAt: fits ? Date.now() : undefined });
    return fits;
  },
});

export const payoutResult = internalMutation({
  args: { payoutId: v.id("partnerPayouts"), outcome: v.union(v.literal("transferred"), v.literal("failed"), v.literal("unknown")), transferId: v.optional(v.string()), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const payout = await ctx.db.get(args.payoutId);
    if (!payout || payout.status !== "processing") return;
    if (args.outcome === "transferred") {
      await setPayoutStatus(ctx, payout, "transferred", { stripeTransferId: args.transferId, problem: undefined });
      await ctx.scheduler.runAfter(0, internal.partnerNotices.send, { partnerId: payout.partnerId, kind: "payout_sent", payoutId: payout._id });
    } else if (args.outcome === "failed") {
      await setPayoutStatus(ctx, payout, "failed", { problem: args.problem?.slice(0, 300) });
      await audit(ctx, { by: { kind: "system" }, partnerId: payout.partnerId, kind: "payout_failed", reason: args.problem ?? "Stripe refused the transfer.", refs: [payout._id] });
      await ctx.scheduler.runAfter(0, internal.partnerNotices.send, { partnerId: payout.partnerId, kind: "payout_failed", payoutId: payout._id });
    } else {
      // Lost answer: stay processing and reconcile by asking Stripe, never by sending under a new key.
      await ctx.db.patch(payout._id, { problem: args.problem ?? "Waiting to confirm with Stripe.", updatedAt: Date.now() });
      if (payout.attempts < 6) await ctx.scheduler.runAfter(Math.min(3_600_000, 60_000 * 2 ** payout.attempts), internal.partners.sendPayout, { payoutId: payout._id });
    }
  },
});

/**
 * Sends one payout as one Stripe transfer. The idempotency key is fixed per payout, and before any retry the
 * transfer group is searched, so a transfer that went through but whose answer was lost is found, not repeated.
 */
export const sendPayout = internalAction({
  args: { payoutId: v.id("partnerPayouts") },
  handler: async (ctx, args) => {
    const payout = await ctx.runMutation(internal.partners.payoutForSend, args);
    if (!payout) return;
    if (payout.attempts > 1) {
      const found = await listTransfersByGroup(payout._id);
      if (found.kind === "ok" && found.data.data.length > 0) {
        await ctx.runMutation(internal.partners.payoutResult, { payoutId: payout._id, outcome: "transferred", transferId: found.data.data[0].id });
        return;
      }
      if (found.kind !== "ok") {
        await ctx.runMutation(internal.partners.payoutResult, { payoutId: payout._id, outcome: "unknown" });
        return;
      }
      if (payout.stop) {
        await ctx.runMutation(internal.partners.payoutResult, { payoutId: payout._id, outcome: "failed", problem: payout.stop });
        return;
      }
    }
    // Contractors' money may wait in the same Stripe balance. A partner is only ever paid from what is Selestial's own.
    if (payout.theirs > 0) {
      const have = await platformAvailableCents();
      if (have === null) return void (await ctx.runMutation(internal.partners.payoutResult, { payoutId: payout._id, outcome: "unknown" }));
      const fits = await ctx.runMutation(internal.partners.payoutFits, { payoutId: payout._id, have, theirs: payout.theirs, askedAt: payout.askedAt });
      if (!fits) return void (await ctx.runMutation(internal.partners.payoutResult, { payoutId: payout._id, outcome: "unknown", problem: "Waiting: the rest of the Stripe balance is contractors' pay. It goes when Selestial's own money covers it." }));
    }
    const answer = await createTransfer({ payoutId: payout._id, accountId: payout.stripeAccountId, cents: payout.cents, idempotencyKey: payout.idempotencyKey });
    if (answer.kind === "ok") await ctx.runMutation(internal.partners.payoutResult, { payoutId: payout._id, outcome: "transferred", transferId: answer.data.id });
    else if (answer.kind === "refused") await ctx.runMutation(internal.partners.payoutResult, { payoutId: payout._id, outcome: "failed", problem: answer.message });
    else await ctx.runMutation(internal.partners.payoutResult, { payoutId: payout._id, outcome: "unknown" });
  },
});

/** Longer than the longest wait between a payout's own tries, so one picked up here has nothing else coming for it. */
const PAYOUT_STUCK_MS = 60 * 60_000;

/**
 * Hourly: a released payout nobody is working on any more. An action runs at most once, so one cut off by a deploy left
 * its payout "processing" for good, and so did an hour without an answer from Stripe. Each is looked up at Stripe
 * before anything is sent again (sendPayout), under the same key.
 */
export const sweepPayouts = internalMutation({
  // A payout waits as "reserved" for as long as its batch isn't released, so the list is read to the end, a page at a time.
  args: { status: v.optional(v.union(v.literal("processing"), v.literal("reserved"))), cursor: v.optional(v.string()), before: v.optional(v.number()) },
  handler: async (ctx, args): Promise<number> => {
    const before = args.before ?? Date.now() - PAYOUT_STUCK_MS;
    const status = args.status ?? "processing";
    const page = await ctx.db
      .query("partnerPayouts")
      .withIndex("by_status", (q) => q.eq("status", status).lt("updatedAt", before))
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.partners.sweepPayouts, { status, cursor: page.continueCursor, before });
    else if (status === "processing") await ctx.scheduler.runAfter(0, internal.partners.sweepPayouts, { status: "reserved", before });
    let again = 0;
    for (const payout of page.page) {
      if (payout.status === "reserved") {
        const batch = await ctx.db.get(payout.batchId);
        if (batch?.status !== "released" || (batch.releasedAt ?? 0) > before) continue;
      }
      await ctx.scheduler.runAfter(0, internal.partners.sendPayout, { payoutId: payout._id });
      again += 1;
    }
    return again;
  },
});

/**
 * Stripe reversed a payout transfer (convex/financeStripe.ts, convex/http.ts). Only a full reversal returns the payout
 * and makes its lines available again. Stripe sends the same event for a partial reversal: then the partner kept part
 * of the money, so nothing is released (releasing would pay the whole amount again). It is recorded on the payout and
 * in the audit for staff to settle with an adjustment. `reversal` is what the event's transfer said; absent (an older
 * caller), the reversal is taken as full, as before.
 */
export async function transferReversed(ctx: MutationCtx, transferId: string, reversal?: { amountCents: number; reversedCents: number; full: boolean }): Promise<void> {
  const payout = await ctx.db
    .query("partnerPayouts")
    .withIndex("by_transfer", (q) => q.eq("stripeTransferId", transferId))
    .first();
  if (!payout || payout.status === "returned") return;
  const full = !reversal || reversal.full || reversal.reversedCents >= reversal.amountCents;
  if (!full) {
    const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
    const problem = `Stripe reversed ${dollars(reversal!.reversedCents)} of this ${dollars(reversal!.amountCents)} transfer. Staff settle the difference with an adjustment.`;
    if (payout.problem === problem) return;
    await ctx.db.patch(payout._id, { problem });
    await audit(ctx, { by: { kind: "system" }, partnerId: payout.partnerId, kind: "payout_partially_reversed", reason: problem, refs: [payout._id, transferId] });
    return;
  }
  await setPayoutStatus(ctx, payout, "returned", { problem: "The transfer was returned. Your balance is available again." });
  await audit(ctx, { by: { kind: "system" }, partnerId: payout.partnerId, kind: "payout_returned", reason: "Stripe reversed the transfer.", refs: [payout._id, transferId] });
  await ctx.scheduler.runAfter(0, internal.partnerNotices.send, { partnerId: payout.partnerId, kind: "payout_failed", payoutId: payout._id });
}

/** Stripe's transfer.reversed on Selestial's billing webhook (convex/http.ts). Applied once: a returned payout stays returned. */
export const transferReversedEvent = internalMutation({
  args: { transferId: v.string(), amountCents: v.optional(v.number()), reversedCents: v.optional(v.number()), full: v.optional(v.boolean()) },
  handler: async (ctx, { transferId, amountCents, reversedCents, full }) =>
    transferReversed(ctx, transferId, amountCents !== undefined && reversedCents !== undefined ? { amountCents, reversedCents, full: full === true } : undefined),
});

/** Partners with a negative balance for longer than the review period, for the staff queue. */
export const reviewQueue = staffQuery({
  args: {},
  capability: "growth.partners",
  handler: async (ctx) => {
    const { rules } = await program(ctx);
    const applications = await ctx.db
      .query("partners")
      .withIndex("by_status", (q) => q.eq("status", "applied"))
      .take(200);
    const active = await ctx.db
      .query("partners")
      .withIndex("by_status", (q) => q.eq("status", "active"))
      .take(1000);
    const now = Date.now();
    const negative: { partnerId: Id<"partners">; name: string; availableCents: number; since: number }[] = [];
    const firstPayout: { partnerId: Id<"partners">; name: string; availableCents: number }[] = [];
    for (const p of active) {
      const ledger = await ledgerOf(ctx, p._id);
      const totals = figures(ledger, now);
      if (totals.availableCents < 0) {
        const since = Math.min(...ledger.adjustments.filter((a) => a.cents < 0 && !a.payoutId).map((a) => a.at), now);
        if (now - since >= rules.negativeReviewDays * DAY_MS) negative.push({ partnerId: p._id, name: p.name, availableCents: totals.availableCents, since });
      }
      if (!p.approvedForPayout && totals.availableCents >= rules.minimumPayoutCents) firstPayout.push({ partnerId: p._id, name: p.name, availableCents: totals.availableCents });
    }
    return { applications: applications.map((p) => ({ partnerId: p._id, name: p.name, createdAt: p.createdAt })), negative, firstPayout };
  },
});
