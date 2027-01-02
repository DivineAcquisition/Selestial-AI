/**
 * Planning a message. A message is a row first: what is to be sent, to whom, about what. Sending it is
 * a separate step (convex/messaging.ts), and whether it arrived is a third. The same message is never
 * planned twice: `dedupeKey` names it. Every message is checked by the sending policy
 * (convex/lib/messaging/policy.ts) when it is planned and again when it is sent.
 */
import { textingProvider } from "../quo/route";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Category, Origin, Recipient, ReplyKind } from "../compliance/schema";
import { recordEvent, type Actor } from "../events";
import type { Agent } from "../statuses";
import { isCustomerNotification } from "./identity";
import { checkSend, type PolicyCode } from "./policy";
import { sendablePhone } from "./provider";
import { startingState } from "./planning";
import { oneStop } from "../text";

export type MessagePurpose = Doc<"messages">["purpose"];

export type PlannedMessage = {
  companyId: Id<"companies">;
  purpose: MessagePurpose;
  cleaner: Doc<"cleaners">;
  jobId?: Id<"jobs">;
  assignmentId?: Id<"assignments">;
  /** The link the text carries. `undefined` means the text has none. `null` means it needs one and none could be issued. */
  link?: Doc<"actionLinks"> | null;
  linkPath?: string;
  /** With "{link}" where the link goes. */
  body: string;
  dedupeKey: string;
  actor: Actor;
};

export async function messageByKey(ctx: MutationCtx, companyId: Id<"companies">, dedupeKey: string): Promise<Doc<"messages"> | null> {
  return ctx.db
    .query("messages")
    .withIndex("by_company_dedupe", (q) => q.eq("companyId", companyId).eq("dedupeKey", dedupeKey))
    .first();
}

/**
 * Where a Dispatch text started, for the sending policy. An agent acting is that agent; a person acting
 * is a manual send; a text that follows from someone else's action (a cleaner accepting through a link,
 * the system recording a check-in) names no agent, so pausing an agent does not hold it.
 */
export function originOf(actor: Actor): { origin: Origin; agent?: Agent } {
  if (actor.kind === "agent") return { origin: "dispatch", agent: actor.agent };
  if (actor.kind === "member") return { origin: "manual" };
  return { origin: "dispatch" };
}

export type SendIntent = { category: Category; origin: Origin; agent?: Agent; recipient?: Recipient; reply?: ReplyKind; conversation?: boolean };

type Plan = {
  companyId: Id<"companies">;
  purpose: MessagePurpose;
  cleanerId?: Id<"cleaners">;
  /** The client it is written to, when the address is one client's alone. Without it, nobody reading the client finds the message. */
  customerId?: Id<"customers">;
  contactId?: Id<"clientContacts">;
  jobId?: Id<"jobs">;
  assignmentId?: Id<"assignments">;
  link?: Doc<"actionLinks"> | null;
  linkPath?: string;
  to: string | null;
  body: string;
  dedupeKey: string;
  actor: Actor;
  /** A problem found before the policy is asked: no number, no link. */
  problem: string | null;
  intent: SendIntent;
  /** The person it goes to asked for it themselves (their own test text): no contact permission is needed. */
  requestedByRecipient?: boolean;
  /** The team member who wrote it, when a person did. */
  authorId?: Id<"members">;
};

/**
 * Writes the message row and, when it may go, hands it to the sender. Refused by the policy: it is kept
 * as not sent with the policy's words, and nothing is scheduled. Not yet (quiet hours): it is held and
 * planned for the end of the window, when the policy is asked again.
 */
async function plan(ctx: MutationCtx, input: Plan): Promise<Doc<"messages">> {
  const provider = await textingProvider(ctx, input.companyId, input.to);
  const now = Date.now();
  let problem = input.problem ?? (provider ? null : "Text messaging is not connected.");
  let code: PolicyCode | null = null;
  let retryAt: number | undefined;
  if (!problem && input.to) {
    const answer = await checkSend(ctx, { companyId: input.companyId, channel: "sms", to: input.to, now, ...input.intent, ...(input.requestedByRecipient ? { requestedCode: true } : {}) });
    if (!answer.ok) {
      problem = answer.words;
      code = answer.code;
      retryAt = answer.retryAt;
    }
  }
  const start = startingState({ problem, code: code, retryAt, now });
  const status = start.status;
  const messageId = await ctx.db.insert("messages", {
    companyId: input.companyId,
    purpose: input.purpose,
    cleanerId: input.cleanerId,
    customerId: input.customerId,
    contactId: input.contactId,
    jobId: input.jobId,
    assignmentId: input.assignmentId,
    linkId: input.link?._id,
    linkPath: input.linkPath,
    to: input.to ?? undefined,
    body: oneStop(input.body),
    dedupeKey: input.dedupeKey,
    ...(input.authorId ? { authorId: input.authorId, draftedBy: "person" as const } : {}),
    status,
    attempts: 0,
    provider: provider?.name,
    problem: problem ?? undefined,
    ...start.fields,
    queuedAt: now,
  });
  // What the message is for, kept so the policy can be asked again at sending time and the weekly limit counted.
  if (input.to && status !== "not_sent") await ctx.db.insert("sendIntents", { companyId: input.companyId, messageId, channel: "sms", address: input.to, at: now, ...input.intent });
  await recordEvent(ctx, {
    companyId: input.companyId,
    type: `message.${status}`,
    actor: input.actor,
    subject: { table: "messages", id: messageId },
    data: {
      purpose: input.purpose,
      cleanerId: input.cleanerId ?? null,
      jobId: input.jobId ?? null,
      assignmentId: input.assignmentId ?? null,
      ...(code ? { policy: code } : {}),
      ...(retryAt !== undefined ? { retryAt } : {}),
    },
  });
  // An offer whose text the policy refused was never made to the cleaner. Dispatch deals with it in its own step.
  if (status === "not_sent" && code && input.assignmentId && (input.purpose === "offer" || input.purpose === "backup_offer")) {
    await ctx.scheduler.runAfter(0, internal.dispatchOps.offerTextRefused, { messageId, byAgent: input.actor.kind === "agent" });
  }
  if (status === "queued") await ctx.scheduler.runAfter(0, internal.messaging.deliver, { messageId });
  if (status === "held") await ctx.scheduler.runAt(retryAt!, internal.messaging.deliver, { messageId });
  return (await ctx.db.get(messageId))!;
}

/** Plans one text to a cleaner and hands it to the sender. Asked twice for the same message, it answers with the first. */
export async function queueMessage(ctx: MutationCtx, planned: PlannedMessage): Promise<Doc<"messages">> {
  const existing = await messageByKey(ctx, planned.companyId, planned.dedupeKey);
  if (existing) return existing;

  const to = sendablePhone(planned.cleaner.phone);
  let problem: string | null = null;
  if (!planned.cleaner.phone) problem = "No phone number on file.";
  else if (!to) problem = "The phone number on file is not valid.";
  else if (planned.link === null) problem = "Action links are not set up, so there was no link to send.";

  return plan(ctx, {
    companyId: planned.companyId,
    purpose: planned.purpose,
    cleanerId: planned.cleaner._id,
    jobId: planned.jobId,
    assignmentId: planned.assignmentId,
    link: planned.link,
    linkPath: planned.linkPath,
    to,
    body: planned.body,
    dedupeKey: planned.dedupeKey,
    actor: planned.actor,
    problem,
    // Every Dispatch text is about work arranged with, or offered to, a cleaner on the team.
    intent: { category: "operational", recipient: { kind: "cleaner", id: planned.cleaner._id }, ...originOf(planned.actor) },
  });
}

/**
 * The answer to a keyword the person texted to the company's number. It goes through the same policy,
 * marked as a reply, so a suspension or a sender that is not ready still stops it.
 */
export async function queueReply(ctx: MutationCtx, input: { companyId: Id<"companies">; to: string; body: string; reply: ReplyKind; dedupeKey: string }): Promise<Doc<"messages">> {
  const existing = await messageByKey(ctx, input.companyId, input.dedupeKey);
  if (existing) return existing;
  const to = sendablePhone(input.to);
  return plan(ctx, {
    companyId: input.companyId,
    purpose: "compliance_reply",
    to,
    body: input.body,
    dedupeKey: input.dedupeKey,
    actor: { kind: "system" },
    problem: to ? null : "The number is not valid.",
    intent: { category: "operational", origin: "integration", reply: input.reply },
  });
}

/**
 * An agent's short text to someone whose call to the company's HighLevel number went unanswered: the team will call
 * them back (lib/highlevel/ingest.ts). It goes by the person's conversation (HighLevel), through the same policy as
 * every agent's text: their permission, STOP, quiet hours, pauses. One per key.
 */
export async function queueMissedCallReply(ctx: MutationCtx, input: { companyId: Id<"companies">; to: string; body: string; agent: Agent; recipient: Recipient; dedupeKey: string }): Promise<Doc<"messages">> {
  const existing = await messageByKey(ctx, input.companyId, input.dedupeKey);
  if (existing) return existing;
  const to = sendablePhone(input.to);
  return plan(ctx, {
    companyId: input.companyId,
    purpose: "missed_call_reply",
    ...(input.recipient.kind === "customer" ? { customerId: input.recipient.id as Id<"customers"> } : {}),
    to,
    body: input.body,
    dedupeKey: input.dedupeKey,
    actor: { kind: "agent", agent: input.agent },
    problem: to ? null : "The number is not valid.",
    intent: { category: "operational", origin: "agent", agent: input.agent, recipient: input.recipient },
  });
}

/**
 * The Owner's own test text from Business texting (convex/businessTexting.ts), to their own confirmed phone.
 * It takes the same path as every business text: the company's number and profile, the policy, the provider.
 */
export async function queueOwnerTest(ctx: MutationCtx, input: { companyId: Id<"companies">; to: string; memberId: Id<"members">; body: string; dedupeKey: string }): Promise<Doc<"messages">> {
  const to = sendablePhone(input.to);
  return plan(ctx, {
    companyId: input.companyId,
    purpose: "texting_test",
    to,
    body: input.body,
    dedupeKey: input.dedupeKey,
    actor: { kind: "member", memberId: input.memberId },
    problem: to ? null : "The number is not valid.",
    intent: { category: "operational", origin: "manual" },
    requestedByRecipient: true,
  });
}

/**
 * A person on the team writing in an Inbox conversation. Same path and the same policy as every business text:
 * the recipient's permission, STOP, sending hours, the company's pause and balance. One per key from the
 * person's browser, so a double click sends once.
 */
export async function queueMemberReply(ctx: MutationCtx, input: { companyId: Id<"companies">; to: string; memberId: Id<"members">; body: string; dedupeKey: string; recipient?: Recipient; client?: { customerId: Id<"customers">; contactId?: Id<"clientContacts"> } }): Promise<Doc<"messages">> {
  const existing = await messageByKey(ctx, input.companyId, input.dedupeKey);
  if (existing) return existing;
  const to = sendablePhone(input.to);
  return plan(ctx, {
    companyId: input.companyId,
    purpose: "conversation_reply",
    ...input.client,
    to,
    body: input.body,
    dedupeKey: input.dedupeKey,
    actor: { kind: "member", memberId: input.memberId },
    problem: to ? null : "The number is not valid.",
    intent: { category: "operational", origin: "manual", ...(input.recipient ? { recipient: input.recipient } : {}) },
    authorId: input.memberId,
  });
}

/** The messages about one assignment, oldest first. */
export async function assignmentMessages(ctx: { db: MutationCtx["db"] } | { db: import("../../_generated/server").QueryCtx["db"] }, assignment: Pick<Doc<"assignments">, "_id" | "companyId">): Promise<Doc<"messages">[]> {
  return ctx.db
    .query("messages")
    .withIndex("by_company_assignment", (q) => q.eq("companyId", assignment.companyId).eq("assignmentId", assignment._id))
    .take(100);
}

// ── How to stop, once for each customer ──────────────────────────────────────────────────────────

/** The owner's decision, December 30, 2026: the first text a company sends a customer ends with this. */
export const STOP_LINE = "Reply STOP to opt out.";
const SAYS_STOP = /\b(?:[Rr]eply|[Tt]ext|[Ss]end)\s+["“']?STOP\b/;
/** On its way or gone. One that was refused or failed told nobody. */
const WENT: ReadonlySet<Doc<"messages">["status"]> = new Set(["sending", "sent", "delivered", "unconfirmed"]);

/** Whether a text from this company has told this number how to stop. */
export async function toldHowToStop(ctx: MutationCtx | QueryCtx, companyId: Id<"companies">, to: string | null | undefined): Promise<boolean> {
  if (!to) return false;
  const told = await ctx.db
    .query("messages")
    .withIndex("by_company_to_stop_line", (q) => q.eq("companyId", companyId).eq("to", to).eq("stopLine", true))
    .order("desc")
    .take(20);
  return told.some((row) => WENT.has(row.status));
}

/** The words with the line after them, unless they say it already. A link stays whole: nothing is written against it. */
export function withStopLine(body: string): string {
  if (SAYS_STOP.test(body)) return body;
  const words = body.trimEnd();
  return `${words}${/(?:[.!?…)\]]|https?:\/\/\S+|\{link\})$/.test(words) ? "" : "."} ${STOP_LINE}`;
}

/**
 * The final words of a customer's text, as it goes. The first one the company sends a number by itself (a notice, a
 * reminder, a receipt) ends with how to stop, and is kept that way, so a second try reads the same. A person's own message
 * and an answer in a conversation are left as written: the next one that goes by itself says it. Whatever says it in its
 * own words counts.
 */
export async function sayHowToStop(ctx: MutationCtx, message: Doc<"messages">, conversation: boolean | undefined, body: string): Promise<string> {
  if (message.stopLine) return withStopLine(body);
  if (message.authorId || !isCustomerNotification(message, conversation)) return body;
  if (!SAYS_STOP.test(body)) {
    // Tried before without it: a second try, or a check with the provider, goes under the same key, so its words can't change.
    if (message.reconcile || message.attempts > 0 || (await toldHowToStop(ctx, message.companyId, message.to))) return body;
    await ctx.db.patch(message._id, { stopLine: true, ...(message.body ? { body: withStopLine(message.body) } : {}) });
    return withStopLine(body);
  }
  await ctx.db.patch(message._id, { stopLine: true });
  return body;
}
