/**
 * Reading the company's outreach mailbox for replies to Prospector's own emails (lib/prospector/inbound.ts).
 *
 * Most replies come back to the thread's reply address and never need this. It catches the rest: someone who wrote
 * to the mailbox's own address, and a mail server's bounce notice, which always goes to the mailbox. Narrow on
 * purpose, like Care's reader (convex/retentionInbox.ts):
 *  - Headers are listed; a message is opened only when it is in one of Prospector's Gmail threads from this
 *    mailbox, or comes from the address of someone Prospector wrote to from it. Everything else in the inbox is
 *    never opened and nothing about it is kept.
 *  - Nothing earlier than two weeks before reading first started is read.
 *  - Nothing is sent, deleted, moved or marked. The inbox stays the company's.
 *
 * Its own cursor and lease on the connection keep it apart from Recruiter's and Care's reading of a shared inbox.
 * Internal only: a browser cannot start a run.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { steadyCtx } from "./agents/runtime/steady";
import { inboxBroke } from "./lib/inbox/events";
import { purposesOf } from "./lib/inbox/mailboxes";
import { receiveReply } from "./lib/prospector/inbound";
import { settingsOf } from "./lib/prospector/settings";
import { accessToken, gmailConnector, googleApp } from "./lib/recruiter/gmail";
import { addressOf } from "./lib/recruiter/mail";
import { connectorFor, MailboxAuthError } from "./lib/recruiter/mailbox";
import { unseal } from "./lib/recruiter/secrets";
import { isAutomatic, replyText } from "./lib/sales/replyAddress";

const LEASE = 3 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const LOOK_BACK = 14 * DAY;
const PAGE = 25;
const MAX_PAGES = 4;

/** What a run needs to start. Null when Prospector has nothing to read here. */
export const begin = internalQuery({
  args: { connectionId: v.id("mailboxConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status !== "connected" || !purposesOf(connection).includes("outreach")) return null;
    const company = await ctx.db.get(connection.companyId);
    const settings = company ? await settingsOf(ctx, company._id) : null;
    if (!company || company.suspendedAt || !settings || settings.status !== "active") return null;
    return { provider: connection.provider, address: connection.address, folder: connection.folder, cursor: connection.prospectorCursor ?? null };
  },
});

/** One read at a time. The first run fixes how far back reading goes: two weeks, never before the connection. */
export const lease = internalMutation({
  args: { connectionId: v.id("mailboxConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    const now = Date.now();
    if (!connection || (connection.prospectorLeaseUntil ?? 0) > now) return null;
    const from = connection.prospectorFrom ?? Math.max(connection.createdAt, now - LOOK_BACK);
    await ctx.db.patch(connection._id, { prospectorLeaseUntil: now + LEASE, prospectorFrom: from });
    return { from };
  },
});

/**
 * Which listed messages are replies to Prospector, from headers alone: in a thread Prospector started from this
 * mailbox, or from someone it wrote to from it. A bounce notice counts only inside such a thread.
 */
export const triage = internalQuery({
  args: { connectionId: v.id("mailboxConnections"), headers: v.array(v.object({ id: v.string(), threadId: v.optional(v.string()), from: v.string() })) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return [];
    const own = connection.address.toLowerCase();
    const out: { id: string; sequenceId: Id<"prospectorSequences">; inThread: boolean }[] = [];
    for (const header of args.headers.slice(0, PAGE)) {
      const sender = addressOf(header.from);
      if (!sender || sender === own) continue;
      if (header.threadId) {
        const inThread = await ctx.db
          .query("prospectorSequences")
          .withIndex("by_company_thread", (q) => q.eq("companyId", connection.companyId).eq("threadId", header.threadId!.slice(0, 100)))
          .first();
        if (inThread && inThread.mailboxConnectionId === connection._id) {
          out.push({ id: header.id, sequenceId: inThread._id, inThread: true });
          continue;
        }
      }
      if (/^(mailer-daemon|postmaster)@/.test(sender)) continue;
      const contact = await ctx.db
        .query("prospectorContacts")
        .withIndex("by_company_email", (q) => q.eq("companyId", connection.companyId).eq("email", sender))
        .first();
      if (!contact) continue;
      const threads = await ctx.db
        .query("prospectorSequences")
        .withIndex("by_contact", (q) => q.eq("contactId", contact._id))
        .order("desc")
        .take(5);
      const thread = threads.find((row) => row.mailboxConnectionId === connection._id && row.sent > 0);
      if (thread) out.push({ id: header.id, sequenceId: thread._id, inThread: false });
    }
    return out;
  },
});

export const file = internalMutation({
  args: {
    connectionId: v.id("mailboxConnections"),
    sequenceId: v.id("prospectorSequences"),
    messageId: v.string(),
    from: v.string(),
    subject: v.string(),
    text: v.string(),
    receivedAt: v.number(),
    inThread: v.boolean(),
  },
  handler: async (ctx, args) => {
    const [connection, sequence] = await Promise.all([ctx.db.get(args.connectionId), ctx.db.get(args.sequenceId)]);
    if (!connection || !sequence || sequence.companyId !== connection.companyId) return false;
    const result = await receiveReply(ctx, {
      sequence,
      via: "mailbox",
      providerKey: `gmail:${connection._id}:${args.messageId.slice(0, 200)}`,
      from: args.from,
      to: connection.address,
      subject: args.subject,
      text: replyText(args.text).slice(0, 4000),
      automatic: isAutomatic({}, args.from),
      // Gmail delivered it to the company's own inbox and its spam checks passed it there.
      failedAuthentication: false,
      receivedAt: args.receivedAt,
      inThread: args.inThread,
    });
    return result.taken && result.why !== "duplicate";
  },
});

export const commit = internalMutation({
  args: { connectionId: v.id("mailboxConnections"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (connection) await ctx.db.patch(connection._id, { prospectorCursor: args.cursor ?? connection.prospectorCursor, prospectorSyncAt: Date.now() });
    return null;
  },
});

/** The run ended. An authorization that has ended is the Owner's to fix, and they are told once. */
export const release = internalMutation({
  args: { connectionId: v.id("mailboxConnections"), auth: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return null;
    await ctx.db.patch(connection._id, { prospectorLeaseUntil: undefined });
    if (args.auth && connection.status === "connected") {
      await ctx.db.patch(connection._id, { status: "expired", problem: "The mailbox's authorization has ended. Reconnect the inbox." });
      await inboxBroke(ctx, (await ctx.db.get(connection._id))!);
    }
    return null;
  },
});

export const sync = internalAction({
  args: { connectionId: v.id("mailboxConnections") },
  handler: async (raw, args): Promise<{ listed: number; opened: number; filed: number } | null> => {
    const ctx = steadyCtx(raw);
    const start = await ctx.runQuery(internal.prospectorInbox.begin, { connectionId: args.connectionId });
    if (!start) return null;
    const leased = await ctx.runMutation(internal.prospectorInbox.lease, { connectionId: args.connectionId });
    if (!leased) return null;
    let auth = false;
    try {
      let connector = connectorFor(start.provider);
      if (start.provider === "gmail") {
        const app = googleApp();
        const credential = await ctx.runQuery(internal.recruiterMailbox.credentialFor, { connectionId: args.connectionId });
        const refreshToken = credential ? await unseal(credential.sealedRefreshToken, args.connectionId) : null;
        if (!app || !refreshToken) return null;
        connector = gmailConnector({ token: await accessToken(app, refreshToken) });
      }
      if (!connector) return null;
      const scope = { address: start.address, folder: start.folder, after: leased.from };
      let cursor = start.cursor;
      let listed = 0;
      let opened = 0;
      let filed = 0;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const found = await connector.list(scope, cursor, PAGE);
        listed += found.headers.length;
        const headers = found.headers.map((header) => ({ id: header.id, from: header.from, ...(header.threadId ? { threadId: header.threadId } : {}) }));
        const matches = headers.length ? await ctx.runQuery(internal.prospectorInbox.triage, { connectionId: args.connectionId, headers }) : [];
        for (const match of matches) {
          const header = found.headers.find((row) => row.id === match.id)!;
          const message = await connector.fetch(scope, header.id);
          if (!message) continue;
          opened += 1;
          if (await ctx.runMutation(internal.prospectorInbox.file, { connectionId: args.connectionId, sequenceId: match.sequenceId, messageId: header.id, from: header.from, subject: header.subject, text: message.text, receivedAt: header.receivedAt, inThread: match.inThread })) filed += 1;
        }
        cursor = found.cursor;
        // Saved after the page is filed: a crash replays the page, and filing ignores what it already has.
        await ctx.runMutation(internal.prospectorInbox.commit, { connectionId: args.connectionId, cursor });
        if (!found.more) break;
      }
      return { listed, opened, filed };
    } catch (error) {
      // Anything else is the provider failing for now: the cursor is untouched and the next run starts where this one did.
      auth = error instanceof MailboxAuthError;
      return null;
    } finally {
      await ctx.runMutation(internal.prospectorInbox.release, { connectionId: args.connectionId, auth });
    }
  },
});

/** Every ten minutes: a run for each outreach inbox of a company whose Prospector is working. */
export const sweep = internalMutation({
  // Connected inboxes only, a page at a time: every one is reached however many there are; later pages are their
  // own steps.
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<number> => {
    let started = 0;
    const page = await ctx.db
      .query("mailboxConnections")
      .withIndex("by_status", (q) => q.eq("status", "connected"))
      .paginate({ cursor: args.cursor ?? null, numItems: 200 });
    for (const connection of page.page) {
      if (!purposesOf(connection).includes("outreach")) continue;
      const settings = await settingsOf(ctx, connection.companyId);
      if (!settings || settings.status !== "active") continue;
      await ctx.scheduler.runAfter(0, internal.prospectorInbox.sync, { connectionId: connection._id });
      started += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.prospectorInbox.sweep, { cursor: page.continueCursor });
    return started;
  },
});
