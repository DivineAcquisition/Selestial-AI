/**
 * Product news on its way (docs/releases/00-runbook.md). Internal only; staff act through convex/releases.ts.
 *
 *   tick       every five minutes: read the public page for what is approved, draft digests, find what was left behind
 *   check      reads the public changelog, then goes on, waits, or hands the edition back to a person
 *   list       reads members a page at a time and makes one row for each eligible address, once
 *   deliver    claim (every check again, in one transaction), send, settle. One row, one message.
 *   reconcile  a send that got no answer is asked about once more under the same key: the provider replays, never repeats
 *   clicked    someone opened a link, where the email service is set to say so. Which link, and from where, isn't kept.
 *   purge      addresses are deleted 180 days after the edition
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { sha256 } from "./lib/agreements/hash";
import { entryRevision } from "./lib/docs/releaseNotes";
import { emailProvider } from "./lib/email/provider";
import { isVerifiedFrom } from "./lib/email/senders";
import { unsubscribeFromNews } from "./lib/notify/unsubscribe";
import { admit, noteOutcome } from "./lib/providerBreaker";
import { EXCLUDED, newCache, readerFor, wordsOf } from "./lib/releases/audience";
import { addressFor, buttonFor, editionEmail } from "./lib/releases/content";
import { ACTIVE, advance, approvalHolds, FINAL, finish, hold, kick, notReleased, noteMissed, PACE, prepareDigests } from "./lib/releases/editions";
import { readPublicPage } from "./lib/releases/publicPage";
import { receiptFor } from "./lib/releases/receipts";
import { DAY } from "./lib/releases/schedule";
import { origins, releaseSettings, senderFor, sendingOpen } from "./lib/releases/settings";

const MINUTE = 60_000;
const MAX_ATTEMPTS = 4;
const RETRY_MS = [MINUTE, 5 * MINUTE, 15 * MINUTE];
const STALE_MS = 10 * MINUTE;
const RECONCILE_AFTER_MS = 2 * MINUTE;
/** The email service remembers a key for a day. Past this, the same key could send a second copy, so nothing is asked again. */
const SAFE_REPEAT_MS = 23 * 60 * MINUTE;
const KEEP_MS = 180 * DAY;

// ── Is it live? ──────────────────────────────────────────────────────────────────────────────────

export const toCheck = internalQuery({
  args: { editionId: v.id("releaseEditions") },
  handler: async (ctx, args) => {
    const edition = await ctx.db.get(args.editionId);
    if (!edition || !ACTIVE.includes(edition.status)) return null;
    const at = origins();
    if (!at) return { digest: edition.approval?.digest ?? "", page: null, notes: [], links: [] };
    const words = wordsOf(edition);
    const hrefs = [buttonFor(words, words.items).href, ...words.items.flatMap((item) => item.entry.links.map((link) => link.href))].filter((href) => !href.startsWith("/changelog"));
    return {
      digest: edition.approval?.digest ?? "",
      page: `${at.docs}/changelog`,
      notes: edition.items.map(({ entry }) => ({ id: entry.id, revision: entryRevision(entry), title: entry.title })),
      links: [...new Set(hrefs.map((href) => addressFor(href, at)).filter((url): url is string => url !== null).map((url) => url.split("#")[0]))],
    };
  },
});

export const check = internalAction({
  args: { editionId: v.id("releaseEditions") },
  handler: async (ctx, args): Promise<string> => {
    const plan = await ctx.runQuery(internal.releaseWorker.toCheck, args);
    if (!plan) return "nothing";
    const answer = plan.page ? await readPublicPage({ page: plan.page, notes: plan.notes, links: plan.links }) : { state: "unreachable" as const, words: "This deployment doesn’t know the changelog’s address (DOCS_ORIGIN)." };
    return await ctx.runMutation(internal.releaseWorker.checked, { ...args, digest: plan.digest, ...answer });
  },
});

export const checked = internalMutation({
  args: { editionId: v.id("releaseEditions"), digest: v.string(), state: v.union(v.literal("live"), v.literal("waiting"), v.literal("unreachable")), words: v.optional(v.string()) },
  handler: async (ctx, args): Promise<string> => {
    const now = Date.now();
    const edition = await ctx.db.get(args.editionId);
    // Changed or approved again while the page was being read: that answer was about other words.
    if (!edition || !ACTIVE.includes(edition.status) || edition.approval?.digest !== args.digest) return "stale";
    // The page is served by the site. This backend must have the same notes, or a rollback of either would go unseen.
    const missing = args.state === "live" ? notReleased(edition) : [];
    const state = missing.length ? ("waiting" as const) : args.state;
    const words = missing.length ? `The page has it, but this release of the backend doesn’t: ${missing.map((title) => `“${title}”`).join(", ")}.` : args.words;
    const before = edition.publication;
    await ctx.db.patch(edition._id, { publication: { state, checkedAt: now, ...(words ? { words: words.slice(0, 400) } : {}), ...(state === "live" ? { liveAt: before.liveAt ?? now } : before.liveAt ? { liveAt: before.liveAt } : {}) } });
    if (edition.status !== "sending") return await advance(ctx, edition._id, now);
    // Part way through. A page that can't be read is waited for; a note taken back or reworded stops the rest for a person.
    if (state === "waiting") {
      await ctx.db.patch(edition._id, { status: "paused", pausedFrom: "sending", hold: { at: now, reason: `Stopped part way: ${words}`.slice(0, 300) }, updatedAt: now });
      return "held";
    }
    if (state === "live" && before.state !== "live") await kick(ctx, edition._id, now);
    return "sending";
  },
});

// ── Who gets it ──────────────────────────────────────────────────────────────────────────────────

export const list = internalMutation({
  args: { editionId: v.id("releaseEditions") },
  handler: async (ctx, args): Promise<{ made: number; done: boolean }> => {
    const now = Date.now();
    const edition = await ctx.db.get(args.editionId);
    if (edition?.status !== "sending" || !edition.listing || edition.listing.done) return { made: 0, done: true };
    const words = wordsOf(edition);
    const page = await ctx.db.query("members").withIndex("by_email_status").paginate({ cursor: edition.listing.cursor, numItems: 100 });
    const addresses = [...new Set(page.page.filter((member) => member.status === "active" && member.email.includes("@")).map((member) => member.email))];
    const cache = newCache();
    let made = 0;
    for (const address of addresses) {
      const reader = await readerFor(ctx, words, address, cache, edition._id);
      // Only the people it goes to get a row. Who was left out, and why, is a count shown before approval.
      if (!reader.ok) continue;
      const exists = await ctx.db
        .query("releaseDeliveries")
        .withIndex("by_edition_address", (q) => q.eq("editionId", edition._id).eq("address", address))
        .first();
      if (exists) continue;
      const id = await ctx.db.insert("releaseDeliveries", { editionId: edition._id, address, entryIds: reader.items.map((item) => item.entry.id), state: "queued", attempts: 0, dueAt: now, idempotencyKey: `release-${sha256(`${edition._id}:${address}`).slice(0, 40)}`, createdAt: now, updatedAt: now });
      made += 1;
      await ctx.scheduler.runAfter(made * PACE, internal.releaseWorker.deliver, { deliveryId: id });
    }
    await ctx.db.patch(edition._id, { listing: { cursor: page.continueCursor, done: page.isDone } });
    // The next page waits for this one's emails, so two pages never go at once.
    if (!page.isDone) await ctx.scheduler.runAfter(made * PACE, internal.releaseWorker.list, args);
    else await finish(ctx, edition._id, now);
    return { made, done: page.isDone };
  },
});

// ── Sending one ──────────────────────────────────────────────────────────────────────────────────

type Message = NonNullable<Doc<"releaseDeliveries">["message"]>;
type Claimed = { deliveryId: Id<"releaseDeliveries">; to: string; key: string; attempt: number; message: Message };

async function skip(ctx: MutationCtx, row: Doc<"releaseDeliveries">, reason: string, now: number) {
  // A first try that may have gone stays as it is: not sending again says nothing about whether it arrived.
  await ctx.db.patch(row._id, { state: row.attempts > 0 && row.message ? "unconfirmed" : "skipped", reason: reason.slice(0, 200), message: undefined, updatedAt: now });
  await finish(ctx, row.editionId, now);
}

/** Takes a due row, or says no. Everything is read again here, so two workers, a pause or an unsubscribe a moment ago can't both win. */
export const claim = internalMutation({
  args: { deliveryId: v.id("releaseDeliveries") },
  handler: async (ctx, args): Promise<Claimed | null> => {
    const now = Date.now();
    const row = await ctx.db.get(args.deliveryId);
    if (!row || row.state !== "queued" || row.dueAt > now + 1000) return null;
    const edition = await ctx.db.get(row.editionId);
    if (!edition) return null;
    if (FINAL.includes(edition.status)) {
      await skip(ctx, row, "The edition was canceled first", now);
      return null;
    }
    // Paused, or the public page can't be read: it stays in line.
    if (edition.status !== "sending" || edition.publication.state !== "live") return null;
    if (!(await sendingOpen(ctx, undefined, edition.reach)).ok) return null;
    if (!approvalHolds(edition) || edition.approval?.mode === "publish_only" || notReleased(edition).length) {
      await ctx.db.patch(edition._id, { status: "paused", pausedFrom: "sending", hold: { at: now, reason: "Stopped: what would go isn’t what was approved and published any more. Cancel the rest and make a new edition." }, updatedAt: now });
      return null;
    }
    if (row.firstAt !== undefined && now - row.firstAt > SAFE_REPEAT_MS) {
      await ctx.db.patch(row._id, { state: "unconfirmed", reason: "It waited too long after its first try to be repeated safely", message: undefined, updatedAt: now });
      await finish(ctx, edition._id, now);
      return null;
    }
    const words = wordsOf(edition);
    const reader = await readerFor(ctx, words, row.address, newCache(), edition._id);
    if (!reader.ok) {
      await skip(ctx, row, EXCLUDED[reader.why], now);
      return null;
    }
    const ids = reader.items.map((item) => item.entry.id);
    let message = row.message;
    if (message && ids.join() !== row.entryIds.join()) {
      // The same key must carry the same message. What this person may be told changed since the first try, so there is no second.
      await skip(ctx, row, "Their plan or role changed between tries", now);
      return null;
    }
    const admission = await admit(ctx, "resend", now);
    if (!admission.admit) {
      await ctx.db.patch(row._id, { dueAt: admission.until, reason: "The email service isn’t answering, so this waits", updatedAt: now });
      await ctx.scheduler.runAt(admission.until + PACE, internal.releaseWorker.deliver, args);
      return null;
    }
    if (!message) {
      const sender = senderFor(edition.reach);
      const at = origins();
      // A service notice isn't something to unsubscribe from. For news: no way out, no email.
      const unsubscribe = edition.reach === "affected" ? { pageUrl: undefined, headers: {} } : await unsubscribeFromNews(row._id);
      if (!sender.ok || !isVerifiedFrom(sender.from) || !at || !unsubscribe) return null;
      if (edition.reach !== "affected" && (!unsubscribe.pageUrl || !unsubscribe.headers["List-Unsubscribe"])) return null;
      const mail = editionEmail(words, reader.items, { origins: at, preferencesUrl: `${at.app}/app/settings/notifications`, ...(unsubscribe.pageUrl ? { unsubscribeUrl: unsubscribe.pageUrl } : {}) });
      message = { from: sender.from, replyTo: sender.replyTo, subject: mail.subject, html: mail.html, text: mail.text, headers: { ...unsubscribe.headers, "X-Entity-Ref-ID": row.idempotencyKey } };
    }
    const attempt = row.attempts + 1;
    await ctx.db.patch(row._id, { state: "sending", attempts: attempt, entryIds: ids, message, sendingAt: now, firstAt: row.firstAt ?? now, reason: undefined, updatedAt: now });
    return { deliveryId: row._id, to: row.address, key: row.idempotencyKey, attempt, message };
  },
});

const outcomeValidator = v.union(v.literal("accepted"), v.literal("retry"), v.literal("failed"), v.literal("unconfirmed"));
type Outcome = { outcome: "accepted" | "retry" | "failed" | "unconfirmed"; provider?: string; providerMessageId?: string; problem?: string };

export const settle = internalMutation({
  args: { deliveryId: v.id("releaseDeliveries"), outcome: outcomeValidator, provider: v.optional(v.string()), providerMessageId: v.optional(v.string()), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await ctx.db.get(args.deliveryId);
    if (!row || (row.state !== "sending" && row.state !== "unconfirmed")) return;
    const reason = args.problem?.slice(0, 200);
    if (args.outcome === "accepted" || args.outcome === "retry") await noteOutcome(ctx, "resend", args.outcome === "accepted" ? { ok: true } : { ok: false, retryable: true, problem: reason ?? "" }, now);
    if (args.outcome === "accepted") {
      await ctx.db.patch(row._id, { state: "accepted", provider: args.provider, providerMessageId: args.providerMessageId, acceptedAt: now, message: undefined, reason: undefined, updatedAt: now });
      await applyEarly(ctx, row._id, args.provider, args.providerMessageId);
    } else if (args.outcome === "unconfirmed") {
      await ctx.db.patch(row._id, { state: "unconfirmed", reason, updatedAt: now });
      if (!row.reconciled) await ctx.scheduler.runAfter(RECONCILE_AFTER_MS, internal.releaseWorker.reconcile, { deliveryId: row._id });
    } else if (args.outcome === "retry" && row.state === "sending" && row.attempts < MAX_ATTEMPTS) {
      const dueAt = now + RETRY_MS[Math.min(row.attempts, RETRY_MS.length) - 1];
      await ctx.db.patch(row._id, { state: "queued", dueAt, reason, updatedAt: now });
      await ctx.scheduler.runAt(dueAt, internal.releaseWorker.deliver, { deliveryId: row._id });
    } else if (row.state === "sending") {
      await ctx.db.patch(row._id, { state: "failed", reason: reason ?? "It couldn’t be sent", message: undefined, updatedAt: now });
    }
    await finish(ctx, row.editionId, now);
  },
});

/** A delivery report that beat the provider's own answer was kept (convex/messaging.ts); it is applied now. */
async function applyEarly(ctx: MutationCtx, deliveryId: Id<"releaseDeliveries">, provider: string | undefined, providerMessageId: string | undefined) {
  if (!provider || !providerMessageId) return;
  const rows = await ctx.db
    .query("providerReceipts")
    .withIndex("by_provider_early", (q) => q.eq("provider", provider).eq("early.providerMessageId", providerMessageId))
    .take(20);
  for (const receipt of rows) {
    if (!receipt.early || receipt.early.appliedAt !== undefined) continue;
    await ctx.db.patch(receipt._id, { early: { ...receipt.early, appliedAt: Date.now() } });
    await receiptFor(ctx, (await ctx.db.get(deliveryId))!, receipt.early.outcome);
  }
}

async function transmit({ to, key, message }: Claimed): Promise<Outcome> {
  const provider = emailProvider();
  if (!provider) return { outcome: "failed", problem: "Email isn’t connected on this deployment" };
  try {
    const result = await provider.send({ to, from: message.from, replyTo: message.replyTo, subject: message.subject, html: message.html, text: message.text, headers: message.headers, idempotencyKey: key });
    if (result.ok) return { outcome: "accepted", provider: provider.name, providerMessageId: result.providerMessageId };
    return { outcome: result.retryable ? "retry" : "failed", provider: provider.name, problem: result.problem };
  } catch {
    // It may have been taken before the connection died. Never sent again as something new.
    return { outcome: "unconfirmed", provider: provider.name, problem: "The email service didn’t answer, so it may or may not have gone" };
  }
}

export const deliver = internalAction({
  args: { deliveryId: v.id("releaseDeliveries") },
  handler: async (ctx, args): Promise<string> => {
    const claimed = await ctx.runMutation(internal.releaseWorker.claim, args);
    if (!claimed) return "not_now";
    const result = await transmit(claimed);
    await ctx.runMutation(internal.releaseWorker.settle, { deliveryId: claimed.deliveryId, ...result });
    return result.outcome;
  },
});

/** The same message under the same key, once, while the provider still remembers it. A repeat is answered with the first one's id. */
export const claimReconcile = internalMutation({
  args: { deliveryId: v.id("releaseDeliveries") },
  handler: async (ctx, args): Promise<Claimed | null> => {
    const now = Date.now();
    const row = await ctx.db.get(args.deliveryId);
    if (!row || row.state !== "unconfirmed" || row.reconciled || !row.message) return null;
    const edition = await ctx.db.get(row.editionId);
    const reader = edition?.status === "sending" || edition?.status === "sent" ? await readerFor(ctx, wordsOf(edition), row.address, newCache(), edition._id) : null;
    // The first may never have gone, so this could be the one that arrives: only while it would still be right to send.
    const right = reader?.ok && reader.items.map((item) => item.entry.id).join() === row.entryIds.join() && approvalHolds(edition!) && (await sendingOpen(ctx, undefined, edition!.reach)).ok && now - (row.firstAt ?? 0) < SAFE_REPEAT_MS;
    await ctx.db.patch(row._id, { reconciled: true, ...(right ? {} : { message: undefined }), updatedAt: now });
    return right ? { deliveryId: row._id, to: row.address, key: row.idempotencyKey, attempt: row.attempts, message: row.message } : null;
  },
});

export const reconcile = internalAction({
  args: { deliveryId: v.id("releaseDeliveries") },
  handler: async (ctx, args): Promise<string> => {
    const claimed = await ctx.runMutation(internal.releaseWorker.claimReconcile, args);
    if (!claimed) return "left";
    const result = await transmit(claimed);
    // Another "no" says nothing about the first try, which stays unknown. Only a yes, or its own replayed answer, settles it.
    if (result.outcome === "accepted") await ctx.runMutation(internal.releaseWorker.settle, { deliveryId: claimed.deliveryId, ...result });
    else await ctx.runMutation(internal.releaseWorker.forget, args);
    return result.outcome;
  },
});

export const forget = internalMutation({
  args: { deliveryId: v.id("releaseDeliveries") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.deliveryId);
    if (row?.state === "unconfirmed") await ctx.db.patch(row._id, { message: undefined, updatedAt: Date.now() });
  },
});

export const clicked = internalMutation({
  args: { providerMessageId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("releaseDeliveries")
      .withIndex("by_provider_message", (q) => q.eq("provider", "resend").eq("providerMessageId", args.providerMessageId))
      .first();
    if (row && row.clickedAt === undefined) await ctx.db.patch(row._id, { clickedAt: Date.now() });
  },
});

// ── Keeping time ─────────────────────────────────────────────────────────────────────────────────

export const tick = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ checks: number; prepared: number; found: number }> => {
    const now = Date.now();
    const settings = await releaseSettings(ctx);
    let checks = 0;
    for (const status of ACTIVE) {
      const rows = await ctx.db
        .query("releaseEditions")
        .withIndex("by_status", (q) => q.eq("status", status))
        .order("desc")
        .take(20);
      for (const row of rows) {
        // Published, and never meant as an email: there is nothing left to watch.
        if (row.approval?.mode === "publish_only" && row.publication.state === "live") continue;
        if (!approvalHolds(row) && row.status !== "sending") {
          await hold(ctx, row, "It isn’t the version that was approved any more. Read it again and approve it.", now);
          continue;
        }
        await ctx.scheduler.runAfter(0, internal.releaseWorker.check, { editionId: row._id });
        checks += 1;
      }
    }
    await noteMissed(ctx, now);
    const prepared = await prepareDigests(ctx, settings, now);

    // A worker that died between the provider's answer and ours: unknown, and asked about under the same key.
    let found = 0;
    const sending = await ctx.db
      .query("releaseDeliveries")
      .withIndex("by_state_due", (q) => q.eq("state", "sending"))
      .take(100);
    for (const row of sending) {
      if ((row.sendingAt ?? 0) > now - STALE_MS) continue;
      await ctx.db.patch(row._id, { state: "unconfirmed", reason: "The send was interrupted, so it may or may not have gone", updatedAt: now });
      if (!row.reconciled) await ctx.scheduler.runAfter(0, internal.releaseWorker.reconcile, { deliveryId: row._id });
      await finish(ctx, row.editionId, now);
      found += 1;
    }
    // A timer that was lost.
    const late = await ctx.db
      .query("releaseDeliveries")
      .withIndex("by_state_due", (q) => q.eq("state", "queued").lte("dueAt", now - 2 * MINUTE))
      .take(100);
    for (const [at, row] of late.entries()) await ctx.scheduler.runAfter(at * PACE, internal.releaseWorker.deliver, { deliveryId: row._id });
    return { checks, prepared, found: found + late.length };
  },
});

export const purge = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const old = await ctx.db
      .query("releaseDeliveries")
      .withIndex("by_created", (q) => q.lt("createdAt", Date.now() - KEEP_MS))
      .take(500);
    for (const row of old) await ctx.db.delete(row._id);
    if (old.length === 500) await ctx.scheduler.runAfter(0, internal.releaseWorker.purge, {});
    return old.length;
  },
});
