/**
 * What the Selestial mobile app reads that the web did not already have (docs/mobile/00-architecture.md); which backend this
 * is, for the app's build check, is in mobilePublic.ts. Everything
 * else the app shows comes from the same functions the web uses (overview, fieldOps, dispatch, approvals, agentChat,
 * inbox, myWork), so both read the same records through the same checks.
 *
 *   contexts      every company and role this sign-in can open, from the server: memberships and My Work bindings
 *   ownerHome     the Home card: the local day's booked value and its Done / Active / Next visits (lib/metrics/dayBook.ts),
 *                 and the latest agent activity, for the people allowed to see each
 *   notices, markNoticeRead, markAllNoticesRead          the office person's mobile notification center
 *   cleanerNotices, markCleanerNoticeRead               the signed-in cleaner's, through their My Work binding
 *   registerDevice, unregisterDevice                    the phone's push address, per person, company and role
 *
 * Closed unless this backend has the app on (MOBILE_APP=on, lib/mobile/switch.ts): every function here refuses until then,
 * except unregisterDevice. A role chosen in the app grants nothing: each function checks the membership or binding again.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { memberMayUse } from "./lib/areas";
import { verifiedPlan } from "./lib/billing/access";
import { requireMember } from "./lib/access";
import { cleanerMutation, cleanerQuery, companyMutation, companyQuery, isClosing, signedInMutation, signedInQuery, type MemberAccess } from "./lib/builders";
import { staffing } from "./lib/dispatch/crew";
import { notFound, userError } from "./lib/errors";
import { describeEvents, type EventRef } from "./lib/eventWords";
import { accountsFor } from "./lib/field/accounts";
import { DAY_BOOK_DEFINITION, dayBook, dayBookNote, type DayBookJob } from "./lib/metrics/dayBook";
import { MOST_PHONES, mobileAudienceValidator } from "./lib/mobile/schema";
import { requireMobileApp } from "./lib/mobile/switch";
import { isManager, roleOf } from "./lib/roles";
import { addLocalDays, startOfLocalDay } from "./lib/time";

const DAY_READ_CAP = 400;
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

// ── Contexts ─────────────────────────────────────────────────────────────────────────────────────

export type MobileContext =
  | { kind: "office"; companyId: Id<"companies">; company: string; role: "owner" | "manager" | "office"; locked: boolean; closing: boolean; plan: string | null; timezone: string }
  | { kind: "cleaner"; companyId: Id<"companies">; company: string; cleanerFirstName: string; ended: boolean; timezone: string };

/** Every company and role this sign-in may open. The app picks from these; it never invents one. */
export const contexts = signedInQuery({
  args: {},
  handler: async (ctx) => {
    requireMobileApp();
    const out: MobileContext[] = [];
    /** Companies where this person is a Supervisor: their buildings are on the website, not in the app yet. */
    const webOnly: string[] = [];
    const rows = await ctx.db
      .query("members")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .take(50);
    for (const row of rows) {
      if (row.status !== "active") continue;
      if (row.userIssuer !== undefined && row.userIssuer !== ctx.issuer) continue;
      const company = await ctx.db.get(row.companyId);
      if (!company || company.deletedAt !== undefined) continue;
      const role = roleOf(row.role);
      if (role === "supervisor") {
        webOnly.push(company.name);
        continue;
      }
      out.push({ kind: "office", companyId: company._id, company: company.name, role, locked: company.billingLockedAt !== undefined, closing: company.closingAt !== undefined, plan: verifiedPlan(company), timezone: company.timezone });
    }
    for (const row of await accountsFor(ctx, ctx)) {
      out.push({ kind: "cleaner", companyId: row.company._id, company: row.company.name, cleanerFirstName: firstName(row.cleaner.name), ended: row.cleaner.status === "ended", timezone: row.company.timezone });
    }
    return { name: ctx.name, email: ctx.email, contexts: out, webOnly };
  },
});

// ── Owner Home ───────────────────────────────────────────────────────────────────────────────────

type Ctx = QueryCtx & MemberAccess;

async function dayRows(ctx: Ctx, from: number, to: number) {
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", ctx.companyId).gte("startsAt", from).lt("startsAt", to))
    .take(DAY_READ_CAP + 1);
  const complete = jobs.length <= DAY_READ_CAP;
  const rows: (DayBookJob & { job: Doc<"jobs"> })[] = [];
  for (const job of jobs.slice(0, DAY_READ_CAP)) {
    const assignments = await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
      .take(50);
    rows.push({
      job,
      id: job._id,
      status: job.status,
      priceCents: job.priceCents ?? null,
      correction: job.recovery !== undefined,
      held: job.migration?.held === true,
      submitted: job.status === "in_progress" && assignments.some((a) => a.status === "accepted" && a.completion !== undefined),
      staffed: staffing(job, assignments).open === 0,
    });
  }
  return { rows, complete };
}

/**
 * The mobile Home card for the company's local day (lib/metrics/dayBook.ts): booked value, visits, and Done / Active /
 * Next with the visit ids behind each, so a tap opens exactly those. The value is withheld (restricted) from a member
 * whose areas leave out Reporting, as the Performance dashboard withholds it; the counts are operational and shown to
 * everyone in the company. Agent activity is for Owners and Managers, as an agent's feed is.
 */
export const ownerHome = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    requireMobileApp();
    const tz = ctx.company.timezone;
    const from = startOfLocalDay(args.asOf, tz);
    const to = addLocalDays(from, 1, tz);
    const { rows, complete } = await dayRows(ctx, from, to);
    const book = dayBook(rows);
    const seesValue = memberMayUse(ctx.member, ctx.role, "reporting");
    const manager = isManager(ctx.role);

    let activity: { id: string; at: number; actor: string; agent: string | null; text: string; ref: EventRef | null }[] | null = null;
    if (manager) {
      const recent = await ctx.db
        .query("events")
        .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId))
        .order("desc")
        .take(200);
      const byAgents = recent.filter((e) => e.actor.kind === "agent").slice(0, 20);
      const words = await describeEvents(ctx, ctx.company, byAgents, args.asOf);
      activity = words
        .filter((row) => row.described)
        .slice(0, 5)
        .map((row) => ({ id: row.id, at: row.at, actor: row.actor.label, agent: row.actor.agent, text: row.text, ref: row.ref }));
    }

    return {
      company: ctx.company.name,
      timezone: tz,
      memberFirstName: firstName(ctx.member.name || "there"),
      role: ctx.role,
      plan: verifiedPlan(ctx.company),
      day: { from, to },
      book: {
        definition: DAY_BOOK_DEFINITION,
        version: book.version,
        value: seesValue ? { state: complete ? ("measured" as const) : ("incomplete" as const), cents: book.bookedCents, pricedVisits: book.pricedVisits, note: complete ? dayBookNote(book) : `More than ${DAY_READ_CAP} visits today: this is the first ${DAY_READ_CAP}, not a total.` } : { state: "restricted" as const, cents: null, pricedVisits: null, note: "Your access doesn't include this figure. Ask the Owner if you need it." },
        visits: book.visits,
        done: book.done,
        active: book.active,
        next: book.next,
        awaitingReview: book.awaitingReview,
        unstaffed: book.unstaffed,
        cancelled: book.cancelledVisits,
        unpriced: book.unpricedVisits,
        corrections: book.correctionVisits,
        complete,
        ids: book.ids,
      },
      activity,
    };
  },
});

// ── Notices ──────────────────────────────────────────────────────────────────────────────────────

const noticeView = (row: Doc<"mobileNotices">) => ({ id: row._id, kind: row.kind, title: row.title, body: row.body, target: row.target, at: row.createdAt, read: row.readAt !== undefined, push: row.push.state });

async function noticesOf(ctx: QueryCtx, companyId: Id<"companies">, audienceId: string, limit: number | undefined) {
  requireMobileApp();
  const rows = await ctx.db
    .query("mobileNotices")
    .withIndex("by_audience_created", (q) => q.eq("companyId", companyId).eq("audienceId", audienceId))
    .order("desc")
    .take(Math.min(Math.max(limit ?? 40, 1), 100));
  const unread = await ctx.db
    .query("mobileNotices")
    .withIndex("by_audience_unread", (q) => q.eq("companyId", companyId).eq("audienceId", audienceId).eq("readAt", undefined))
    .take(100);
  return { notices: rows.map(noticeView), unread: unread.length };
}

async function markOne(ctx: MutationCtx, companyId: Id<"companies">, audienceId: string, noticeId: Id<"mobileNotices">) {
  requireMobileApp();
  const row = await ctx.db.get(noticeId);
  // Only one's own: another person's notice is "Not found." even inside the same company.
  if (!row || row.companyId !== companyId || row.audienceId !== audienceId) notFound();
  if (row.readAt === undefined) await ctx.db.patch(row._id, { readAt: Date.now() });
  return null;
}

async function markAll(ctx: MutationCtx, companyId: Id<"companies">, audienceId: string) {
  requireMobileApp();
  const rows = await ctx.db
    .query("mobileNotices")
    .withIndex("by_audience_unread", (q) => q.eq("companyId", companyId).eq("audienceId", audienceId).eq("readAt", undefined))
    .take(200);
  const now = Date.now();
  for (const row of rows) await ctx.db.patch(row._id, { readAt: now });
  return { marked: rows.length };
}

export const notices = companyQuery({ args: { limit: v.optional(v.number()) }, handler: async (ctx, args) => noticesOf(ctx, ctx.companyId, ctx.member._id, args.limit) });
export const markNoticeRead = companyMutation({ args: { noticeId: v.id("mobileNotices") }, handler: async (ctx, args) => markOne(ctx, ctx.companyId, ctx.member._id, args.noticeId) });
export const markAllNoticesRead = companyMutation({ args: {}, handler: async (ctx) => markAll(ctx, ctx.companyId, ctx.member._id) });
export const cleanerNotices = cleanerQuery({ args: { limit: v.optional(v.number()) }, handler: async (ctx, args) => noticesOf(ctx, ctx.companyId, ctx.cleaner._id, args.limit) });
// Reading a notice is allowed after an engagement ends (it changes no work), so it is a signed-in write checked here.
export const markCleanerNoticeRead = signedInMutation({
  args: { companyId: v.id("companies"), noticeId: v.id("mobileNotices") },
  handler: async (ctx, args) => {
    const account = (await accountsFor(ctx, ctx)).find((row) => row.company._id === args.companyId);
    if (!account) notFound();
    return markOne(ctx, args.companyId, account.cleaner._id, args.noticeId);
  },
});
export const markAllCleanerNoticesRead = cleanerMutation({ args: {}, handler: async (ctx) => markAll(ctx, ctx.companyId, ctx.cleaner._id) });

// ── Devices ──────────────────────────────────────────────────────────────────────────────────────

const deviceArgs = {
  companyId: v.id("companies"),
  context: v.union(v.literal("office"), v.literal("cleaner")),
  installationId: v.string(),
  expoToken: v.optional(v.string()),
  platform: v.union(v.literal("ios"), v.literal("android")),
  appEnv: v.string(),
  permission: v.union(v.literal("granted"), v.literal("denied"), v.literal("undetermined")),
};

const EXPO_TOKEN = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,80}\]$/;

/**
 * The phone's push address for this person in this company and role. Checked against a live membership or a live
 * My Work binding now; anything else is "Not found.". A phone, and a push address, belong to one person in one company
 * and role at a time: whatever either was registered for before is deleted first, so a shared phone never hears about
 * the previous person's work. A person keeps at most MOST_PHONES phones in one company and role.
 */
export const registerDevice = signedInMutation({
  args: deviceArgs,
  handler: async (ctx, args) => {
    requireMobileApp();
    const installationId = args.installationId.trim();
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(installationId)) throw userError("This device could not be registered.");
    if (args.expoToken !== undefined && !EXPO_TOKEN.test(args.expoToken)) throw userError("This device's notification address isn't valid.");
    if (!["development", "preview"].includes(args.appEnv)) throw userError("This app build can't register with this backend.");
    let audience: typeof mobileAudienceValidator.type;
    if (args.context === "office") {
      // The same membership check as every company function: active, and two-step verification where the company asks for it.
      const { member, company } = await requireMember(ctx, args.companyId);
      if (isClosing(company) || company.billingLockedAt !== undefined || roleOf(member.role) === "supervisor") notFound();
      audience = { kind: "member", memberId: member._id };
    } else {
      const account = (await accountsFor(ctx, ctx)).find((row) => row.company._id === args.companyId);
      if (!account) notFound();
      audience = { kind: "cleaner", cleanerId: account.cleaner._id };
    }
    const audienceId = audience.kind === "member" ? audience.memberId : audience.cleanerId;
    const now = Date.now();
    let createdAt = now;
    const before = await ctx.db
      .query("mobileInstallations")
      .withIndex("by_installation", (q) => q.eq("installationId", installationId))
      .take(20);
    const sameToken = args.expoToken
      ? await ctx.db
          .query("mobileInstallations")
          .withIndex("by_token", (q) => q.eq("expoToken", args.expoToken))
          .take(20)
      : [];
    for (const row of new Map([...before, ...sameToken].map((found) => [found._id, found])).values()) {
      if (row.installationId === installationId && row.userId === ctx.userId && row.issuer === ctx.issuer && row.audienceId === audienceId) createdAt = row.createdAt;
      await ctx.db.delete(row._id);
    }
    const others = await ctx.db
      .query("mobileInstallations")
      .withIndex("by_audience", (q) => q.eq("companyId", args.companyId).eq("audienceId", audienceId))
      .take(MOST_PHONES);
    if (others.length >= MOST_PHONES) await ctx.db.delete(others.reduce((oldest, row) => (row.updatedAt < oldest.updatedAt ? row : oldest))._id);
    const id = await ctx.db.insert("mobileInstallations", { companyId: args.companyId, audience, audienceId, userId: ctx.userId, issuer: ctx.issuer, installationId, expoToken: args.expoToken, platform: args.platform, appEnv: args.appEnv, permission: args.permission, createdAt, updatedAt: now });
    return { installation: id, push: args.permission === "granted" && !!args.expoToken };
  },
});

/**
 * Sign-out, account change or turning notifications off: this phone stops receiving pushes for this sign-in. Works while
 * the app is off here, since it only takes something away.
 */
export const unregisterDevice = signedInMutation({
  args: { installationId: v.string() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("mobileInstallations")
      .withIndex("by_installation", (q) => q.eq("installationId", args.installationId.trim()))
      .take(20);
    let revoked = 0;
    for (const row of rows) {
      if (row.userId !== ctx.userId || row.issuer !== ctx.issuer) continue;
      await ctx.db.delete(row._id);
      revoked += 1;
    }
    return { revoked };
  },
});
