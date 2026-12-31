/**
 * Retention's messages to customers: a feedback request, an update about an open case, a question about
 * whether a correction worked, a return offer. Planned as `messages` rows and sent through the one door
 * (convex/messaging.ts), so the shared sending policy decides: suspension, a paused agent, sender setup,
 * a usable address, the do-not-contact list, recorded permission, quiet hours and weekly limits.
 *
 * Before anything is planned, Retention checks that the conversation is its to write in: a person who
 * took the conversation over, a case a person holds, and an open Sales conversation each stop it, so two
 * agents never answer the same customer at once. The same checks run again as the message goes, and its
 * private link is made only then.
 */
import { conversationAt, highlevelEmailProvider, ownerBlocks, textingProvider } from "../quo/route";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { readProfile } from "../compliance/profile";
import type { Category, Origin } from "../compliance/schema";
import { recordEvent, type Actor } from "../events";
import { reviewLinkFor } from "../google/reviewLink";
import { addressFor, type Channel } from "../finance/outbox";
import { emailProvider } from "../messaging/email";
import { messageByKey, type SendIntent } from "../messaging/outbox";
import { checkSend, type PolicyAnswer, type PolicyCode } from "../messaging/policy";
import { ownMailbox } from "../sales/outbox";
import { careLinkState, careLinkUrl } from "./links";
import { requestLinkState, requestUrl } from "../quality/outbox";
import { startingState } from "../messaging/planning";
import { oneStop } from "../text";

type Ctx = QueryCtx | MutationCtx;
export type CarePurpose = "feedback_request" | "care_update" | "return_offer";

/** A return offer is marketing and needs that permission. Everything else is about a service the customer had. */
export function careIntent(customer: Pick<Doc<"customers">, "_id">, purpose: CarePurpose, actor: Actor): SendIntent {
  const category: Category = purpose === "return_offer" ? "marketing" : "operational";
  const origin: Origin = actor.kind !== "agent" ? "manual" : purpose === "return_offer" ? "win_back" : "agent";
  return { category, origin, ...(actor.kind === "agent" ? { agent: "retention" as const } : {}), recipient: { kind: "customer", id: customer._id } };
}

/**
 * Whose conversation this is right now. Retention writes to a customer only when nobody else is: a person
 * who took over, or Sales working an open request with them, comes first.
 */
export async function conversationOwner(ctx: Ctx, customer: Doc<"customers">, channel?: Channel): Promise<{ free: true } | { free: false; who: "person" | "sales" | "care"; words: string }> {
  if (customer.conversationHeld) return { free: false, who: "person", words: "A person is handling this customer's conversation, so Retention sends nothing until it is handed back." };
  // Their text conversation was assigned to someone, answered from Quo or HighLevel, or has agent replies paused: the same
  // person's turn, kept on the conversation instead of the client (convex/smsConversations.ts).
  const phone = channel === "sms" ? addressFor(customer, "sms") : null;
  const theirs = phone ? ownerBlocks(await conversationAt(ctx, customer.companyId, phone), { origin: "agent", agent: "retention", category: "operational", conversation: true }) : null;
  if (theirs) return { free: false, who: "person", words: theirs };
  // Care asked the client something and is waiting on their answer: Retention's own outreach waits, so the client hears one voice.
  const care = await ctx.db
    .query("careRequests")
    .withIndex("by_company_customer", (q) => q.eq("companyId", customer.companyId).eq("customerId", customer._id))
    .order("desc")
    .take(20);
  if (care.some((row) => row.status === "waiting_customer" && !row.retentionCaseId)) {
    return { free: false, who: "care", words: "Care is waiting on this customer's answer to a request, so Retention does not write to them at the same time." };
  }
  const opportunities = await ctx.db
    .query("salesOpportunities")
    .withIndex("by_company_customer", (q) => q.eq("companyId", customer.companyId).eq("customerId", customer._id))
    .take(20);
  if (opportunities.some((row) => row.stage !== "won" && row.stage !== "lost" && row.followUps === "on")) {
    return { free: false, who: "sales", words: "Sales is in conversation with this customer about an open request, so Retention does not write to them at the same time." };
  }
  return { free: true };
}

/**
 * Selestial does not meter or cap a company's texts and emails yet, so there is no messaging balance to
 * check. The screens say so instead of showing a made-up number.
 */
export const MESSAGING_BALANCE = { metered: false as const, words: "Messaging usage is not metered in Selestial yet, so there is no balance to check." };

/** Whether a Retention message could reach this customer on this channel now, and if not, why. */
export async function canReach(ctx: Ctx, customer: Doc<"customers">, channel: Channel, purpose: CarePurpose, actor: Actor): Promise<PolicyAnswer & { address: string | null }> {
  const address = addressFor(customer, channel);
  const connected = channel === "sms" ? (await textingProvider(ctx, customer.companyId, address)) !== null : (await highlevelEmailProvider(ctx, customer.companyId, address)) !== null || (await ownMailbox(ctx, customer.companyId)) !== undefined || emailProvider() !== null;
  if (!connected) return { ok: false, code: "sender_not_ready", words: channel === "email" ? "Email isn't connected for Selestial yet." : "Texting isn't connected for Selestial yet.", address };
  const answer = await checkSend(ctx, { companyId: customer.companyId, channel, to: address ?? "", now: Date.now(), ...careIntent(customer, purpose, actor) });
  if (!answer.ok) return { ...answer, words: answer.words.replace(/\bwork (emails|texts)\b/, "service $1"), address };
  return { ...answer, address };
}

/**
 * The channel a message to this customer should use: their preferred one when it can actually reach
 * them, otherwise the other one if that can. A channel the customer has not permitted is not chosen
 * while another would work. With no usable address at all there is no channel.
 */
export async function careChannel(ctx: Ctx, customer: Doc<"customers">, purpose: CarePurpose = "care_update"): Promise<Channel | null> {
  const preferred = customer.communication?.preferredChannel;
  const order: Channel[] = preferred === "sms" ? ["sms", "email"] : preferred === "email" ? ["email", "sms"] : ["email", "sms"];
  const usable = order.filter((channel) => addressFor(customer, channel));
  for (const channel of usable) {
    const answer = await canReach(ctx, customer, channel, purpose, { kind: "agent", agent: "retention" });
    // "Not yet" (quiet hours) is still a channel that works.
    if (answer.ok || answer.retryAt !== undefined) return channel;
  }
  return usable[0] ?? null;
}

export type PlannedCareMessage = {
  company: Doc<"companies">;
  customer: Doc<"customers">;
  action: Doc<"retentionActions">;
  purpose: CarePurpose;
  channel: Channel;
  subject?: string;
  /** With "{link}" where the customer's private link goes, when the message carries one. */
  body: string;
  jobId?: Id<"jobs">;
  dedupeKey: string;
  actor: Actor;
};

/** Plans one message and hands it to the sender. Asked twice with the same key, it answers with the first. */
export async function queueCareMessage(ctx: MutationCtx, planned: PlannedCareMessage): Promise<Doc<"messages">> {
  const existing = await messageByKey(ctx, planned.company._id, planned.dedupeKey);
  if (existing) return existing;
  const { company, customer, channel } = planned;
  const email = channel === "email";
  const to = addressFor(customer, channel);
  const provider = email ? ((await highlevelEmailProvider(ctx, company._id, to)) ?? ((await ownMailbox(ctx, company._id)) ? { name: "gmail" } : emailProvider())) : await textingProvider(ctx, company._id, to);
  const intent = careIntent(customer, planned.purpose, planned.actor);
  const now = Date.now();
  let problem: string | null = null;
  let code: PolicyCode | null = null;
  let refusal: string | undefined;
  let retryAt: number | undefined;
  if (!to) problem = email ? "There is no valid email address for this customer." : "There is no valid phone number for this customer.";
  else if (!provider) problem = email ? "Email isn't connected for Selestial yet." : "Texting isn't connected for Selestial yet.";
  // An agent's message waits for whoever holds the conversation. A person sending by hand is not stopped by this.
  if (!problem && planned.actor.kind === "agent") {
    const owner = await conversationOwner(ctx, customer, channel);
    if (!owner.free) {
      problem = owner.words;
      refusal = owner.who === "person" ? "conversation_held" : owner.who === "care" ? "conversation_with_care" : "conversation_with_sales";
    }
  }
  if (!problem && to) {
    const answer = await checkSend(ctx, { companyId: company._id, channel, to, now, ...intent });
    if (!answer.ok) {
      problem = answer.words.replace(/\bwork (emails|texts)\b/, "service $1");
      code = answer.code;
      retryAt = answer.retryAt;
    }
  }
  const start = startingState({ problem, code: code ?? refusal, retryAt, now });
  const status = start.status;
  const messageId = await ctx.db.insert("messages", {
    companyId: company._id,
    purpose: planned.purpose,
    channel,
    subject: email ? planned.subject : undefined,
    ...(email ? { replyTo: (await readProfile(ctx, company._id)).identity.supportEmail ?? undefined } : {}),
    customerId: customer._id,
    jobId: planned.jobId,
    retentionActionId: planned.action._id,
    // Spending: carrying out one of Retention's prepared actions is Retention's work, even after a person approved or edited it.
    agent: "retention",
    draftedBy: planned.actor.kind === "agent" ? "agent" : "person",
    ...(planned.actor.kind === "member" ? { authorId: planned.actor.memberId } : {}),
    to: status === "not_sent" ? undefined : (to ?? undefined),
    body: oneStop(planned.body),
    dedupeKey: planned.dedupeKey,
    status,
    attempts: 0,
    provider: provider?.name,
    problem: problem ?? undefined,
    ...start.fields,
    queuedAt: now,
  });
  if (status !== "not_sent" && to) await ctx.db.insert("sendIntents", { companyId: company._id, messageId, channel, address: to, at: now, ...intent });
  await recordEvent(ctx, { companyId: company._id, type: `message.${status}`, actor: planned.actor, subject: { table: "messages", id: messageId }, data: { purpose: planned.purpose, channel, ...(code ? { policy: code } : {}), ...(refusal ? { refusal } : {}) } });
  if (status === "queued") await ctx.scheduler.runAfter(0, internal.messaging.deliver, { messageId });
  if (status === "held") await ctx.scheduler.runAt(retryAt!, internal.messaging.deliver, { messageId });
  // The feedback page carries the same public review invitation for everyone (convex/lib/google/reviewLink.ts):
  // the customer counts as asked for a review, whatever they go on to answer.
  if (planned.purpose === "feedback_request" && status !== "not_sent" && (await reviewLinkFor(ctx, company))) {
    await recordEvent(ctx, { companyId: company._id, type: "google.review_requested", actor: planned.actor, subject: { table: "customers", id: customer._id }, data: { channel, via: "feedback_page" } });
  }
  return (await ctx.db.get(messageId))!;
}

/**
 * At the moment of sending: the action is still the one to carry out, its case is still open and not
 * held by a person, the conversation is still Retention's, and the link (if the message has one) is
 * still open. The link's address is made now and never stored.
 */
export async function careClaim(ctx: MutationCtx, message: Doc<"messages">): Promise<{ problem: string } | { body: string; fromName: string; via: { connectionId: Id<"mailboxConnections">; address: string } | null }> {
  const action = message.retentionActionId ? await ctx.db.get(message.retentionActionId) : null;
  if (!action || action.companyId !== message.companyId) return { problem: "The case this message belongs to no longer exists." };
  const row = await ctx.db.get(action.caseId);
  if (!row || row.status === "closed") return { problem: "The case was closed before the message went out." };
  // Asked again only whether it went (lib/operations/reconcile.ts): the action is set aside because nobody knows, not withdrawn.
  const asking = message.reconcile !== undefined && action.status === "blocked" && action.messageId === message._id;
  if (action.status !== "underway" && !asking) return { problem: "This message was withdrawn before it went out." };
  const customer = message.customerId ? await ctx.db.get(message.customerId) : null;
  if (!customer) return { problem: "The customer no longer exists." };
  if (message.draftedBy === "agent") {
    if (row.heldBy || row.serious) return { problem: "A person took over this case before the message went out, so Retention did not send it." };
    const owner = await conversationOwner(ctx, customer, message.channel ?? "sms");
    if (!owner.free) return { problem: owner.words };
  }
  let body = message.body;
  if (body.includes("{link}")) {
    const link = action.linkId ? await ctx.db.get(action.linkId) : null;
    if (!link || careLinkState(link, Date.now()) !== "active") return { problem: "The link was closed before the message went out." };
    const url = await careLinkUrl(link);
    if (!url) return { problem: "Links aren't set up, so there was no link to send." };
    body = body.replaceAll("{link}", url);
  }
  if (body.includes("{qualityLink}")) {
    // A customer question Quality handed to Retention: Quality's page, made now and never stored.
    const request = await ctx.db
      .query("qualityRequests")
      .withIndex("by_company_retention_action", (q) => q.eq("companyId", message.companyId).eq("retentionActionId", action._id))
      .first();
    if (!request || requestLinkState(request, Date.now()) !== "active") return { problem: "Quality's question was closed before the message went out." };
    // Once Quality's case is serious, only the Owner decides who is asked what, whoever wrote the question
    // (platform review P2-015: a question held for quiet hours still went out the next morning).
    const qualityCase = request.caseId ? await ctx.db.get(request.caseId) : null;
    if (qualityCase?.serious) return { problem: "Quality's case became a serious concern before this went out. The Owner decides who is asked what, so it was not sent." };
    if (qualityCase?.stage === "closed") return { problem: "Quality's case was closed before the message went out." };
    const url = await requestUrl(request);
    if (!url) return { problem: "Links aren't set up, so there was no link to send." };
    body = body.replaceAll("{qualityLink}", url);
  }
  const company = await ctx.db.get(message.companyId);
  const profile = await readProfile(ctx, message.companyId);
  const fromName = profile.messaging.senderName?.trim() || company?.name || "";
  let via: { connectionId: Id<"mailboxConnections">; address: string } | null = null;
  if ((message.channel ?? "sms") === "email") {
    const own = await ownMailbox(ctx, message.companyId);
    if (own) {
      via = { connectionId: own._id, address: own.address };
      await ctx.db.patch(message._id, { provider: "gmail" });
    }
  }
  return { body, fromName, via };
}

export function deliveryWords(message: Pick<Doc<"messages">, "status" | "problem">): { state: "pending" | "sent" | "delivered" | "failed" | "unknown" | "not_sent"; words: string } {
  switch (message.status) {
    case "queued":
    case "sending":
      return { state: "pending", words: "Sending" };
    case "held":
      return { state: "pending", words: message.problem ?? "Held until quiet hours end" };
    case "sent":
      return { state: "sent", words: "Sent. Delivery not yet confirmed." };
    case "delivered":
      return { state: "delivered", words: "Delivered" };
    case "failed":
      return { state: "failed", words: message.problem ?? "Not delivered" };
    case "unconfirmed":
      return { state: "unknown", words: "Not known whether it went. It was not sent again." };
    case "not_sent":
      return { state: "not_sent", words: message.problem ?? "Not sent" };
  }
}
