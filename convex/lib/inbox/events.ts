/**
 * What happens when a connected inbox stops working or comes back (convex/lib/inbox/mailboxes.ts).
 *
 *  - It stops: the Owner, and whoever connected it, get one "reconnect" notice. Messages meant to go from
 *    it wait; nothing is sent from another address in its place.
 *  - It's reconnected (or a person disconnects it on purpose): the waiting messages are handed to the
 *    sender again, which routes each one as it stands now.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { notifyMembers } from "../notify/route";
import { agentsOf, PURPOSE_INFO, purposesOf, WAITING_FOR_INBOX } from "./mailboxes";

/** How far back a message still waiting is looked for. Past three days it only closes, with the reason (lib/messaging/heldAge.ts). */
export const WAITING_BACK_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Messages of this company held for `refusal`, newest first. Read through everything it wrote in that time, not only its
 * newest messages: a busy company's waiting ones were otherwise never handed back.
 */
export async function waitingOn(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, refusal: string): Promise<Doc<"messages">[]> {
  return ctx.db
    .query("messages")
    .withIndex("by_company_queued", (q) => q.eq("companyId", companyId).gte("queuedAt", Date.now() - WAITING_BACK_MS))
    .order("desc")
    .filter((q) => q.and(q.eq(q.field("status"), "held"), q.eq(q.field("refusal"), refusal)))
    .take(500);
}

/** Messages waiting for one of this company's inboxes, newest first. */
export async function waitingMessages(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"messages">[]> {
  return waitingOn(ctx, companyId, WAITING_FOR_INBOX);
}

/** Hands every waiting message back to the sender. Each is routed again as things stand now. */
export async function resumeWaiting(ctx: MutationCtx, companyId: Id<"companies">): Promise<number> {
  const waiting = await waitingMessages(ctx, companyId);
  for (const [i, message] of waiting.entries()) {
    // Still held until the sender takes it, so one that waited too long to be true closes there (lib/messaging/heldAge.ts).
    await ctx.db.patch(message._id, { refusal: undefined, problem: undefined });
    // A little apart, so a long queue doesn't arrive at Gmail all at once.
    await ctx.scheduler.runAfter(i * 2000, internal.messaging.deliver, { messageId: message._id });
  }
  return waiting.length;
}

/** The inbox just stopped working: tell the Owner and the person who connected it, once per day it stays broken. */
export async function inboxBroke(ctx: MutationCtx, connection: Doc<"mailboxConnections">): Promise<void> {
  const purposes = purposesOf(connection);
  const day = new Date(Date.now()).toISOString().slice(0, 10);
  await notifyMembers(ctx, {
    companyId: connection.companyId,
    event: "inbox_reconnect",
    ref: connection._id,
    key: `${connection.status}:${day}`,
    also: [connection.createdBy],
    facts: {
      purposes: purposes.map((p) => PURPOSE_INFO[p].label).join(", "),
      agents: agentsOf(purposes).join(", "),
      since: Date.now(),
    },
  });
}
