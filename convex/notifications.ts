/**
 * Notifications to the people who run a company (convex/lib/notify). Each person chooses their own, in
 * Settings › Notifications; security notices, and account notices for the Owner, can't be turned off.
 *
 * Public:
 *   mine            this person's settings, their recent notices and whether their address is blocked
 *   setEmail        turn one category on or off for yourself
 *   setProductNews  whether developer changes come with product news. Only major updates are emailed, so nobody is asked how often
 *   clearBlock      a person confirms their own address works again after a bounce
 *   unsubscribeInfo what the unsubscribe link in a notice would turn off (no sign-in; the token is the key)
 *   unsubscribe     turn it off, from the page's button, through Selestial's web server
 *   inbox           this person's in-app notices (memberNotices), newest first, with unread count
 *   markRead        mark one of their own notices read; markAllRead marks them all
 * Internal:
 *   notify          plan a notice for everyone it reaches (called by the code where things happen)
 *   hourly          the weekly summary on Monday morning, and approval reminders two hours before a deadline
 *   oneClick        the mail program's own Unsubscribe button (List-Unsubscribe-Post)
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { companyMutation, companyQuery, publicQuery, serverMutation } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { CATEGORY_INFO, EVENT_INFO, noticeCategoryValidator, noticeEventValidator, noticeFactsValidator } from "./lib/notify/catalog";
import { DEFAULT_SMS_QUIET, emailOn, noticeSuppression, preferenceView, preferencesOf, setEmail as storeEmail, setSms as storeSms, SMS_CATEGORIES, smsOn, SUPPRESSION_WORDS, type Via } from "./lib/notify/preferences";
import { approvalAudience } from "./lib/notify/fromEvents";
import { notifyMembers } from "./lib/notify/route";
import { lastWeekStart } from "./lib/notify/digest";
import { localParts } from "./lib/availability";
import { productFrequencyValidator } from "./lib/notify/schema";
import { newsForToken, noticeForToken } from "./lib/notify/unsubscribe";
import { developerAccessOf } from "./lib/developer/access";
import { newsOn, stopNews } from "./lib/releases/receipts";
import { roleOf } from "./lib/roles";
import type { MutationCtx, QueryCtx } from "./_generated/server";

export const mine = companyQuery({
  args: {},
  handler: async (ctx) => {
    const row = await preferencesOf(ctx, ctx.companyId, ctx.member._id);
    const recent = await ctx.db
      .query("messages")
      .withIndex("by_company_member", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id))
      .order("desc")
      .take(15);
    const block = await noticeSuppression(ctx, ctx.member.email);
    return {
      email: ctx.member.email,
      blocked: block ? { reason: block.reason, words: SUPPRESSION_WORDS[block.reason], at: block.at } : null,
      categories: preferenceView(row, ctx.role).map((category) => ({ ...category, text: smsOn(row, category.category), textable: SMS_CATEGORIES.includes(category.category) })),
      textQuiet: row?.smsQuiet ?? DEFAULT_SMS_QUIET,
      // Developer changes are offered to the Owner of a company with developer access: nobody else could act on one.
      productNews: { frequency: row?.productNews?.frequency ?? ("major" as const), developers: row?.productNews?.developers ?? false, developersOffered: ctx.role === "owner" && (await developerAccessOf(ctx, ctx.companyId))?.status === "granted" },
      recent: recent.map((m) => ({
        id: m._id,
        event: m.notice?.event ?? null,
        category: m.notice ? EVENT_INFO[m.notice.event].category : null,
        subject: m.subject || null,
        status: m.status,
        problem: m.problem ?? null,
        complained: m.complainedAt !== undefined,
        at: m.sentAt ?? m.queuedAt,
      })),
    };
  },
});

export const setEmail = companyMutation({
  anyArea: true,
  args: { category: noticeCategoryValidator, on: v.boolean() },
  handler: async (ctx, args) => {
    const result = await storeEmail(ctx, { companyId: ctx.companyId, member: ctx.member, role: ctx.role, category: args.category, on: args.on, via: "settings", now: Date.now() });
    if (result.refused) throw userError(result.refused, "not_allowed");
    if (result.changed) await recordEvent(ctx, { companyId: ctx.companyId, type: "notifications.changed", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "members", id: ctx.member._id }, data: { category: args.category, on: args.on, via: "settings" } });
    return { changed: result.changed };
  },
});

/** How often product news comes, for someone who has it on. It never turns it on: that is the category's own switch. */
export const setProductNews = companyMutation({
  anyArea: true,
  args: { frequency: productFrequencyValidator, developers: v.boolean() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await preferencesOf(ctx, ctx.companyId, ctx.member._id);
    if (!row || !emailOn(row, "product", ctx.role)) throw userError("Turn on Product news first.");
    if (row.productNews?.frequency === args.frequency && row.productNews.developers === args.developers) return null;
    await ctx.db.patch(row._id, { productNews: { frequency: args.frequency, developers: args.developers, at: now }, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "notifications.changed", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "members", id: ctx.member._id }, data: { category: "product", frequency: args.frequency, developers: args.developers, via: "settings" } });
    return null;
  },
});

/** Texts for one category to the person's own confirmed phone (convex/myPhone.ts). Selestial's own texts, never charged to the company. */
export const setText = companyMutation({
  anyArea: true,
  args: { category: noticeCategoryValidator, on: v.boolean() },
  handler: async (ctx, args) => {
    const result = await storeSms(ctx, { companyId: ctx.companyId, member: ctx.member, category: args.category, on: args.on, now: Date.now() });
    if (result.refused) throw userError(result.refused, "not_allowed");
    if (result.changed) await recordEvent(ctx, { companyId: ctx.companyId, type: "notifications.changed", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "members", id: ctx.member._id }, data: { category: args.category, on: args.on, via: "settings", channel: "sms" } });
    return { changed: result.changed };
  },
});

/** When this person's texts wait until morning (company clock). Critical texts go anyway. */
export const setTextQuiet = companyMutation({
  anyArea: true,
  args: { start: v.string(), end: v.string() },
  handler: async (ctx, args) => {
    const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!clock.test(args.start) || !clock.test(args.end)) throw userError("Use times like 21:00 and 07:00.");
    // As for the company's own quiet hours: a window needs a start and an end that differ (platform review P4-026).
    if (args.start === args.end) throw userError("Quiet hours need different start and end times.");
    const now = Date.now();
    const row = await preferencesOf(ctx, ctx.companyId, ctx.member._id);
    if (row) await ctx.db.patch(row._id, { smsQuiet: { start: args.start, end: args.end }, updatedAt: now });
    else await ctx.db.insert("notificationPreferences", { companyId: ctx.companyId, memberId: ctx.member._id, email: [], smsQuiet: { start: args.start, end: args.end }, updatedAt: now });
    return { start: args.start, end: args.end };
  },
});

/** The signed-in person says their own address works again. Only their own, and only Selestial's notice block. */
export const clearBlock = companyMutation({
  anyArea: true,
  args: {},
  handler: async (ctx) => {
    const block = await noticeSuppression(ctx, ctx.member.email);
    if (!block) return { cleared: false };
    await ctx.db.patch(block._id, { clearedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "notifications.block_cleared", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "members", id: ctx.member._id }, data: { reason: block.reason } });
    return { cleared: true };
  },
});

async function unsubscribeTarget(ctx: QueryCtx | MutationCtx, token: string) {
  const message = await noticeForToken(ctx, token);
  if (!message?.memberId || !message.notice) return null;
  const member = await ctx.db.get(message.memberId);
  const company = await ctx.db.get(message.companyId);
  if (!member || !company || member.companyId !== company._id) return null;
  const category = EVENT_INFO[message.notice.event].category;
  const role = roleOf(member.role);
  return { message, member, company, category, role };
}

/** What the link would turn off. Opening the page changes nothing; a mail scanner can't unsubscribe anyone. */
export const unsubscribeInfo = publicQuery({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const news = await newsForToken(ctx, args.token);
    // Product news is written to a person, not to one of their companies, so it stops for all of them.
    if (news) return { company: "Selestial", label: CATEGORY_INFO.product.label, about: CATEGORY_INFO.product.about, off: !(await newsOn(ctx, news.address)), locked: false, everywhere: true as const };
    const target = await unsubscribeTarget(ctx, args.token);
    if (!target) return null;
    const { category, role, member, company } = target;
    const row = await preferencesOf(ctx, company._id, member._id);
    const view = preferenceView(row, role).find((r) => r.category === category)!;
    return { company: company.name, label: CATEGORY_INFO[category].label, about: CATEGORY_INFO[category].about, off: !view.on, locked: view.locked || !CATEGORY_INFO[category].unsubscribable };
  },
});

async function turnOff(ctx: MutationCtx, token: string, via: Via): Promise<{ ok: true } | { ok: false; why: string }> {
  const news = await newsForToken(ctx, token);
  if (news) {
    const now = Date.now();
    await stopNews(ctx, news.address, via, now);
    if (news.unsubscribedAt === undefined) await ctx.db.patch(news._id, { unsubscribedAt: now });
    return { ok: true };
  }
  const target = await unsubscribeTarget(ctx, token);
  if (!target) return { ok: false, why: "This unsubscribe link isn't valid. You can change notifications in Selestial's settings." };
  if (!CATEGORY_INFO[target.category].unsubscribable) return { ok: false, why: "Security and account notices can't be turned off." };
  const result = await storeEmail(ctx, { companyId: target.company._id, member: target.member, role: target.role, category: target.category, on: false, via, now: Date.now() });
  if (result.refused) return { ok: false, why: result.refused };
  if (result.changed) await recordEvent(ctx, { companyId: target.company._id, type: "notifications.changed", actor: { kind: "member", memberId: target.member._id }, subject: { table: "members", id: target.member._id }, data: { category: target.category, on: false, via } });
  return { ok: true };
}

/** The page's button, through Selestial's web server. */
export const unsubscribe = serverMutation({
  args: { token: v.string() },
  handler: async (ctx, args) => turnOff(ctx, args.token, "unsubscribe_link"),
});

/** The mail program's own Unsubscribe button (RFC 8058): a POST with the token, and nothing else. */
export const oneClick = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, args) => turnOff(ctx, args.token, "one_click"),
});

/** Plans a notice for everyone it reaches (convex/lib/notify/route.ts). For code where something happened. */
export const notify = internalMutation({
  args: {
    companyId: v.id("companies"),
    event: noticeEventValidator,
    ref: v.optional(v.string()),
    key: v.optional(v.string()),
    facts: v.optional(noticeFactsValidator),
    also: v.optional(v.array(v.id("members"))),
    only: v.optional(v.array(v.id("members"))),
  },
  handler: async (ctx, args) => {
    const { planned, skipped } = await notifyMembers(ctx, args);
    return { planned: planned.length, skipped: skipped.length };
  },
});

const HOUR = 3_600_000;
/** When a reminder goes, it also covers what is due within this long. */
const REMIND_AHEAD = 8 * HOUR;

async function remind(ctx: MutationCtx, company: Doc<"companies">, approval: Doc<"approvals">, now: number): Promise<number> {
  await ctx.db.patch(approval._id, { expiryRemindedAt: now });
  const only = await approvalAudience(ctx, company, approval);
  return (await notifyMembers(ctx, { companyId: company._id, event: "approval_expiring", ref: approval._id, ...(only ? { only } : {}) })).planned.length;
}

/**
 * Every hour: the weekly summary for each company whose clock just reached Monday 7 AM, and a reminder for
 * each proposal still undecided with one to two hours left. Each is planned once (dedupe), so running this
 * twice in an hour sends nothing twice.
 */
export const hourly = internalMutation({
  // A page of companies at a time, every page judged at the run's first moment (`at`): every company is reached
  // however many there are, and a page that runs a little later still decides Monday 7 AM the same way.
  args: { cursor: v.optional(v.union(v.string(), v.null())), at: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ digests: number; reminders: number }> => {
    const now = args.at ?? Date.now();
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: 50 });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.notifications.hourly, { cursor: page.continueCursor, at: now });
    const companyIds = page.page.map((company) => company._id);
    if (!companyIds.length) return { digests: 0, reminders: 0 };
    try {
      return await ctx.runMutation(internal.notifications.hourlyFor, { companyIds, at: now });
    } catch {
      // One company's trouble stays its own: each is tried again in a step of its own, where its error is seen.
      for (const companyId of companyIds) await ctx.scheduler.runAfter(0, internal.notifications.hourlyFor, { companyIds: [companyId], at: now });
      return { digests: 0, reminders: 0 };
    }
  },
});

/** These companies' weekly summary, if it is time for it, and their approvals about to run out. */
export const hourlyFor = internalMutation({
  args: { companyIds: v.array(v.id("companies")), at: v.number() },
  handler: async (ctx, args): Promise<{ digests: number; reminders: number }> => {
    const now = args.at;
    let digests = 0;
    let reminders = 0;
    for (const companyId of args.companyIds) {
      const company = await ctx.db.get(companyId);
      if (!company || company.suspendedAt !== undefined) continue;
      const local = localParts(now, company.timezone);
      // Monday, 7:00 to 7:59 company time.
      if (local.weekday === 1 && Math.floor(local.minute / 60) === 7) {
        const weekStart = lastWeekStart(now, company.timezone);
        const planned = await notifyMembers(ctx, { companyId: company._id, event: "weekly_digest", key: String(weekStart), facts: { weekStart } });
        digests += planned.planned.length;
      }
      // Each undecided proposal due within two hours is reminded once, up to 50 a company a run. The next run reaches
      // the rest, even once less than an hour is left: a full first page no longer pushes them past the window
      // (platform review P5-010).
      let budget = 50;
      for await (const approval of ctx.db
        .query("approvals")
        .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", company._id).eq("status", "pending").gt("decideBy", now).lte("decideBy", now + 2 * HOUR))) {
        if (budget === 0) break;
        if (approval.expiryRemindedAt !== undefined) continue;
        // One given an hour or less to decide was only just announced: its "needs your decision" notice is enough.
        if (approval.decideBy - approval.createdAt <= HOUR) continue;
        budget -= 1;
        reminders += await remind(ctx, company, approval, now);
      }
      // Anything else due later today comes in the same email instead of in one of its own a few hours from now.
      if (budget < 50) {
        const later = await ctx.db
          .query("approvals")
          .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", company._id).eq("status", "pending").gt("decideBy", now + 2 * HOUR).lte("decideBy", now + REMIND_AHEAD))
          .take(budget);
        for (const approval of later) {
          // Only one that has already waited longer than it has left: one just asked for was only just announced.
          if (approval.expiryRemindedAt !== undefined || now - approval.createdAt < approval.decideBy - now) continue;
          reminders += await remind(ctx, company, approval, now);
        }
      }
    }
    return { digests, reminders };
  },
});

// ── The in-app inbox (memberNotices) ────────────────────────────────────────────────────────────────

/** Tables an in-app notice may point at, each checked to still belong to this company before it is shown. */
const NOTICE_TARGETS = new Set(["services", "bookingExperiences", "agreements", "companies", "salesActions", "hiringNeeds", "applications", "jobs", "tasks", "retentionCases", "retentionSignals", "activations", "activationTasks", "marketingCampaigns", "marketingLaunches", "marketingReviews", "marketingContentItems", "marketingConnections", "prospectorOrganizations", "objectives", "salesOpportunities"]);

/**
 * This person's own notices, newest first. Another person's notices are never readable, even in the same
 * company. A notice whose record is gone, or belongs elsewhere, is shown without its link.
 */
export const inbox = companyQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("memberNotices")
      .withIndex("by_member_created", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id))
      .order("desc")
      .take(Math.min(Math.max(args.limit ?? 30, 1), 100));
    const unread = await ctx.db
      .query("memberNotices")
      .withIndex("by_member_unread", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id).eq("readAt", undefined))
      .take(100);
    const notices = [];
    for (const row of rows) {
      let target = row.target ?? null;
      if (target) {
        const id = NOTICE_TARGETS.has(target.table) ? ctx.db.normalizeId(target.table as "tasks", target.id) : null;
        const doc = id ? await ctx.db.get(id) : null;
        const company = (doc as { companyId?: string } | null)?.companyId ?? (target.table === "companies" ? target.id : null);
        if (!doc || company !== ctx.companyId) target = null;
      }
      notices.push({ id: row._id, kind: row.kind, agent: row.agent ?? null, headline: row.headline, summary: row.summary, href: target?.href ?? (row.activationId ? `/app?activation=${row.activationId}` : null), targetLabel: target?.label ?? null, activationId: row.activationId ?? null, taskId: row.taskId ?? null, read: row.readAt !== undefined, at: row.createdAt });
    }
    return { notices, unread: unread.length };
  },
});

export const markRead = companyMutation({
  anyArea: true,
  args: { noticeId: v.id("memberNotices") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.noticeId);
    // Only one's own: another person's notice is "Not found." even inside the same company.
    if (!row || row.companyId !== ctx.companyId || row.memberId !== ctx.member._id) notFound();
    if (row.readAt === undefined) await ctx.db.patch(row._id, { readAt: Date.now() });
    return null;
  },
});

export const markAllRead = companyMutation({
  anyArea: true,
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("memberNotices")
      .withIndex("by_member_unread", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id).eq("readAt", undefined))
      .take(200);
    const now = Date.now();
    for (const row of rows) await ctx.db.patch(row._id, { readAt: now });
    return { marked: rows.length };
  },
});
