/**
 * Push delivery for mobile notices, through Expo's push service (docs/mobile/00-architecture.md).
 *
 * Off unless the backend sets MOBILE_APP=on and MOBILE_PUSH=on; with only the first, the in-app notification center works alone. On the sandbox the
 * firewall also has to list exp.host (SANDBOX_ALLOWED_HOSTS). Every send re-reads the notice and re-checks each
 * installation's membership or My Work binding at that moment, so a phone whose person was removed, disconnected or
 * signed out gets nothing. Expo's tickets and receipts are kept on the notice; a DeviceNotRegistered answer marks the
 * installation invalid. Failures retry on a bounded schedule (lib/mobile/push.ts RETRY_DELAYS_MS) and then stop.
 *
 * Internal only: nothing here is reachable from the app, and opening a notification performs no business mutation.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { expoMessage, nextRetry, pushEnabled, type ExpoMessage } from "./lib/mobile/push";
import { MOST_PHONES } from "./lib/mobile/schema";
import { roleOf } from "./lib/roles";

const EXPO_SEND = "https://exp.host/--/api/v2/push/send";
const EXPO_RECEIPTS = "https://exp.host/--/api/v2/push/getReceipts";
const RECEIPT_DELAY_MS = 15 * 60_000;

/** Whether this installation's person still holds the access it was registered under. */
async function stillAllowed(ctx: QueryCtx, row: Doc<"mobileInstallations">): Promise<boolean> {
  const company = await ctx.db.get(row.companyId);
  if (!company || company.deletedAt !== undefined || company.closingAt !== undefined) return false;
  if (row.audience.kind === "member") {
    // A locked company opens nothing to its own people (lib/builders.ts), and a Supervisor has no screens in the app.
    if (company.billingLockedAt !== undefined) return false;
    const member = await ctx.db.get(row.audience.memberId);
    return !!member && member.companyId === row.companyId && member.status === "active" && member.userId === row.userId && roleOf(member.role) !== "supervisor";
  }
  const cleanerId = row.audience.cleanerId;
  const accounts = await ctx.db
    .query("cleanerAccounts")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", row.companyId).eq("cleanerId", cleanerId))
    .take(20);
  const cleaner = await ctx.db.get(cleanerId);
  return !!cleaner && cleaner.status !== "ended" && accounts.some((a) => a.revokedAt === undefined && a.userId === row.userId && a.issuer === row.issuer);
}

/** The messages to send for one notice now: one per live, still-authorized device. */
export const prepare = internalQuery({
  args: { noticeId: v.id("mobileNotices") },
  handler: async (ctx, args): Promise<{ messages: (ExpoMessage & { installationId: string })[] } | null> => {
    const notice = await ctx.db.get(args.noticeId);
    if (!notice || notice.push.state === "sent" || notice.readAt !== undefined) return null;
    const rows = await ctx.db
      .query("mobileInstallations")
      .withIndex("by_audience", (q) => q.eq("companyId", notice.companyId).eq("audienceId", notice.audienceId))
      .take(MOST_PHONES);
    const messages = [];
    for (const row of rows) {
      if (row.invalidAt !== undefined || !row.expoToken || row.permission !== "granted") continue;
      if (!(await stillAllowed(ctx, row))) continue;
      messages.push({ ...expoMessage(notice, row.expoToken), installationId: row.installationId });
    }
    return { messages };
  },
});

const ticketValidator = v.object({ installationId: v.string(), ticketId: v.optional(v.string()), error: v.optional(v.string()) });

export const record = internalMutation({
  args: { noticeId: v.id("mobileNotices"), ok: v.boolean(), tickets: v.array(ticketValidator), error: v.optional(v.string()), invalid: v.array(v.string()) },
  handler: async (ctx, args) => {
    const notice = await ctx.db.get(args.noticeId);
    if (!notice) return null;
    const attempts = notice.push.attempts + 1;
    for (const installationId of args.invalid) await markInvalid(ctx, installationId);
    if (args.ok) {
      await ctx.db.patch(notice._id, { push: { ...notice.push, state: "sent", attempts, tickets: args.tickets, sentAt: Date.now(), lastError: undefined } });
      if (args.tickets.some((t) => t.ticketId)) await ctx.scheduler.runAfter(RECEIPT_DELAY_MS, internal.mobilePush.receipts, { noticeId: notice._id });
      return null;
    }
    // A refusal Expo gives for the device or the message itself (DeviceNotRegistered, InvalidCredentials, MessageTooBig)
    // won't change on a retry; a transport failure or a rate limit might.
    const permanent = args.tickets.length > 0 && args.tickets.every((t) => t.error !== undefined && t.error !== "MessageRateExceeded");
    const retry = permanent ? null : nextRetry(notice.push.attempts);
    await ctx.db.patch(notice._id, { push: { ...notice.push, state: retry === null ? "failed" : "queued", attempts, lastError: args.error?.slice(0, 300) } });
    if (retry !== null) await ctx.scheduler.runAfter(retry, internal.mobilePush.deliver, { noticeId: notice._id });
    return null;
  },
});

/** What Expo is sent: the message without this app's own installation id. */
function expoOnly(message: ExpoMessage & { installationId: string }): ExpoMessage {
  return { to: message.to, title: message.title, body: message.body, data: message.data, sound: message.sound, priority: message.priority, channelId: message.channelId };
}

async function markInvalid(ctx: MutationCtx, installationId: string) {
  const rows = await ctx.db
    .query("mobileInstallations")
    .withIndex("by_installation", (q) => q.eq("installationId", installationId))
    .take(20);
  for (const row of rows) if (row.invalidAt === undefined) await ctx.db.patch(row._id, { invalidAt: Date.now() });
}

export const deliver = internalAction({
  args: { noticeId: v.id("mobileNotices") },
  handler: async (ctx, args) => {
    if (!pushEnabled()) return null;
    const prepared = await ctx.runQuery(internal.mobilePush.prepare, { noticeId: args.noticeId });
    if (!prepared) return null;
    if (prepared.messages.length === 0) {
      await ctx.runMutation(internal.mobilePush.record, { noticeId: args.noticeId, ok: true, tickets: [], invalid: [] });
      return null;
    }
    try {
      const response = await fetch(EXPO_SEND, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify(prepared.messages.map(expoOnly)),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`Expo push answered ${response.status}`);
      const body = (await response.json()) as { data?: { status: "ok" | "error"; id?: string; message?: string; details?: { error?: string } }[] };
      const tickets = prepared.messages.map((m, i) => {
        const t = body.data?.[i];
        return { installationId: m.installationId, ticketId: t?.status === "ok" ? t.id : undefined, error: t?.status === "error" ? (t.details?.error ?? t.message ?? "error").slice(0, 120) : undefined };
      });
      const invalid = tickets.filter((t) => t.error === "DeviceNotRegistered").map((t) => t.installationId);
      await ctx.runMutation(internal.mobilePush.record, { noticeId: args.noticeId, ok: tickets.some((t) => t.ticketId), tickets, invalid, error: tickets.every((t) => !t.ticketId) ? "Every device refused the message." : undefined });
    } catch (error) {
      await ctx.runMutation(internal.mobilePush.record, { noticeId: args.noticeId, ok: false, tickets: [], invalid: [], error: error instanceof Error ? error.message : "Push failed" });
    }
    return null;
  },
});

export const ticketsOf = internalQuery({
  args: { noticeId: v.id("mobileNotices") },
  handler: async (ctx, args) => (await ctx.db.get(args.noticeId))?.push.tickets ?? [],
});

export const receiptsChecked = internalMutation({
  args: { noticeId: v.id("mobileNotices"), invalid: v.array(v.string()) },
  handler: async (ctx, args) => {
    for (const installationId of args.invalid) await markInvalid(ctx, installationId);
    const notice = await ctx.db.get(args.noticeId);
    if (notice) await ctx.db.patch(notice._id, { push: { ...notice.push, receiptsCheckedAt: Date.now() } });
    return null;
  },
});

/** Expo's receipts for a sent notice: a device that is no longer registered stops being sent to. */
export const receipts = internalAction({
  args: { noticeId: v.id("mobileNotices") },
  handler: async (ctx, args) => {
    if (!pushEnabled()) return null;
    const tickets = (await ctx.runQuery(internal.mobilePush.ticketsOf, { noticeId: args.noticeId })).filter((t) => t.ticketId);
    if (tickets.length === 0) return null;
    try {
      const response = await fetch(EXPO_RECEIPTS, { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ ids: tickets.map((t) => t.ticketId) }), signal: AbortSignal.timeout(15_000) });
      if (!response.ok) return null;
      const body = (await response.json()) as { data?: Record<string, { status: string; details?: { error?: string } }> };
      const invalid = tickets.filter((t) => body.data?.[t.ticketId!]?.details?.error === "DeviceNotRegistered").map((t) => t.installationId);
      await ctx.runMutation(internal.mobilePush.receiptsChecked, { noticeId: args.noticeId, invalid });
    } catch {
      // Receipts are best effort: a missed check leaves the installation as it was.
    }
    return null;
  },
});
