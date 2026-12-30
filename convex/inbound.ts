/**
 * Texts and opt-outs coming in, from Telnyx's webhook (convex/http.ts, /webhooks/telnyx). Only what is needed to honour the person's choice is kept: never the whole
 * text, at most its first 200 characters with any link taken out, and no IP or device data.
 *
 * Keywords are the whole message, trimmed, in any letter case:
 * STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, REVOKE, OPTOUT, OPT OUT: stop every text from this business.
 * HELP, INFO: one answer with who is texting and how to reach them.
 * START, UNSTOP, YES: undo a STOP, and only what the STOP withdrew.
 * A plain-words request to stop ("stop texting me") stops texts too, and a person checks it.
 * Anything else from someone on record becomes a task for a person to read. Nothing acts on its words.
 */
import { straightQuotes } from "./lib/text";
import { keepInboundMedia } from "./lib/inbox/media";
import { REMOVE_ME } from "./lib/messaging/customerWords";
import { waitingText, type InboundMedia, type WaitingText } from "./lib/messaging/telnyx";
import { salesInboundSms, salesOptedOut } from "./lib/sales/inbound";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { startReading } from "./dispatchReplies";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { readProfile } from "./lib/compliance/profile";
import { activeSuppressions, addSuppression, currentPermission, excerpt, lastAsked, liftSuppression, setPermission, withdrawChannel } from "./lib/compliance/permissions";
import { normalAddress, recipientsAt, type RecipientRecord } from "./lib/compliance/recipients";
import { CATEGORIES, categoryValidator, type Recipient } from "./lib/compliance/schema";
import type { Actor } from "./lib/events";
import { clientsAtPhone, fileClientText } from "./lib/clients/conversations";
import { enqueueRun } from "./lib/retention/runs";
import { queueReply } from "./lib/messaging/outbox";
import { chargeInbound } from "./lib/messagingBilling/ledger";
import { allow } from "./lib/rateLimit";
import type { Agent } from "./lib/statuses";
import { liveTaskByKey, openTask, setTaskState } from "./lib/taskState";
import { ensureConversation } from "./lib/quo/route";
import { firstLook } from "./lib/operations/restored";
import { platformNumbers } from "./lib/platform/senders";
import { receiveDemoSms } from "./lib/demo/sequence/inbound";
import { receiveGrowthSms } from "./lib/growth/inbound";
import { answerNoReply } from "./platformSms";
import { receive as careReceive } from "./lib/clientCare/intake";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const SYSTEM: Actor = { kind: "system" };
/** At most this many automatic answers to one number in an hour, whatever it sends. */
const REPLIES_PER_HOUR = 5;

const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT", "OPT OUT", "OPT-OUT"]);
const HELP_WORDS = new Set(["HELP", "INFO"]);
// "YES" is not a START word: Telnyx doesn't lift its own block on it, and a "yes" to an offer must never undo a STOP.
const START_WORDS = new Set(["START", "UNSTOP"]);
const PLAIN_STOP = /\b(stop (texting|messaging|contacting|sending)|(don'?t|do not) (text|message|contact)|remove me|unsubscribe me|no more (texts|messages)|quit (texting|messaging|contacting)|(take|remove) (me|us|my number) (off|from) (your|the|this|any|all)(?! (?:gate|door|building|visitor))( \w+)? (list|lists|texts?|messages?))\b/i;
/**
 * A message that is nothing but a request to stop, said politely or at a little more length ("please stop",
 * "stop texting me", "stop these texts please"). It is an opt-out in its own right, never only a task.
 * Anything with more in it ("stop by at 3", "don't stop") is left to the rules above and to a person.
 */
const JUST_STOP = /^(please |pls |plz )?(stop|unsubscribe|opt out|optout)( (it|this|that|now|all|everything|please|pls|plz|thanks|thank you|(texting|messaging|contacting|sending)( me)?|(sending |with )?((the|these|those|your|all|any) )?(texts?|messages?|msgs?)( to me)?))*$/i;

export type InboundKind = "stop" | "help" | "start" | "plain_stop" | "ignored";

export function classify(written: string): InboundKind {
  const body = straightQuotes(written);
  const word = body.trim().replace(/[.!]+$/, "").replace(/\s+/g, " ").toUpperCase();
  if (STOP_WORDS.has(word)) return "stop";
  if (HELP_WORDS.has(word)) return "help";
  if (START_WORDS.has(word)) return "start";
  if (PLAIN_STOP.test(body) || REMOVE_ME.test(body)) return "plain_stop";
  // Punctuation aside, the whole message asks to stop.
  if (JUST_STOP.test(body.trim().replace(/[.,!?;:'"]+/g, " ").replace(/\s+/g, " ").trim())) return "plain_stop";
  return "ignored";
}

async function companyForNumber(ctx: MutationCtx, to: string): Promise<Id<"companies"> | null> {
  const rows = await ctx.db
    .query("complianceProfiles")
    .withIndex("by_sms_number", (q) => q.eq("messaging.smsNumber", to))
    .take(2);
  // A number set on two companies cannot say which one the person meant, so it answers for neither.
  return rows.length === 1 ? rows[0].companyId : null;
}

function asRecipient(row: RecipientRecord): Recipient {
  return { kind: row.kind, id: row.id };
}

async function reply(ctx: MutationCtx, companyId: Id<"companies">, to: string, body: string, kind: "stop" | "help" | "start", dedupeKey: string, answeredBy?: "stop" | "help" | "start"): Promise<Doc<"messages"> | null> {
  // The messaging profile already answered this keyword itself (Telnyx's auto-response, in the company's words):
  // a second confirmation would be a duplicate, and after a STOP Telnyx would refuse it anyway (40300).
  if (answeredBy === kind) return null;
  if (!(await allow(ctx, `inbound-reply:${companyId}:${to}`, REPLIES_PER_HOUR, HOUR))) return null;
  return queueReply(ctx, { companyId, to, body, reply: kind, dedupeKey });
}

type InboundResult = { kind: InboundKind | "unknown_number" | "bad_number" | "duplicate" | "platform_number" | "growth_number" | "demo_number"; replied: boolean };

export const sms = internalMutation({
  args: { to: v.string(), from: v.string(), body: v.string(), receivedAt: v.number() },
  handler: async (ctx, args): Promise<InboundResult> => handleSms(ctx, args),
});

/**
 * A text from Telnyx's webhook. The same event delivered twice is recognised by its id and handled once,
 * so a STOP is not confirmed twice and a reply does not open two tasks.
 */
export const telnyx = internalMutation({
  args: { eventId: v.string(), ...waitingText },
  handler: async (ctx, args): Promise<InboundResult> => {
    if (await telnyxSeen(ctx, args.eventId)) return { kind: "duplicate", replied: false };
    await ctx.db.insert("providerReceipts", { provider: "telnyx", eventId: args.eventId, receivedAt: Date.now() });
    return handleSms(ctx, fromTelnyx(args.eventId, args));
  },
});

const telnyxSeen = (ctx: MutationCtx, eventId: string) => ctx.db.query("providerReceipts").withIndex("by_provider_event", (q) => q.eq("provider", "telnyx").eq("eventId", eventId)).first();

const fromTelnyx = (eventId: string, text: WaitingText): ReceiveSms => ({ to: text.to, from: text.from, body: text.body, receivedAt: text.receivedAt, providerId: `telnyx:${eventId}`, billing: { providerMessageId: text.providerMessageId ?? eventId, parts: text.parts, mms: (text.media ?? 0) > 0 }, ...(text.mediaItems?.length ? { media: text.mediaItems } : {}), ...(text.autoresponseType ? { answeredBy: text.autoresponseType } : {}), ...(text.messagingProfileId ? { profileId: text.messagingProfileId } : {}) });

/**
 * A text from the webhook, taken in. Handling one touches rows a whole company shares (its balance, its counters, its lists),
 * and when many people text at once Convex gives up on some of a webhook's own writes: on a real backend 18 of 50 were
 * answered with an error, STOPs among them, and came again late if the provider sent them again. So this step writes only
 * rows of its own: the text on its receipt, and a STOP, which holds from this moment. The rest is a job, which Convex
 * tries until it gets through. If the job itself fails, convex/stuckWork.ts finds the receipt still waiting.
 */
export const telnyxArrived = internalMutation({
  args: { eventId: v.string(), ...waitingText },
  handler: async (ctx, { eventId, ...text }): Promise<"taken" | "duplicate"> => {
    if (await telnyxSeen(ctx, eventId)) return "duplicate";
    const stop = await stopNow(ctx, text);
    const now = Date.now();
    const receiptId = await ctx.db.insert("providerReceipts", { provider: "telnyx", eventId, receivedAt: now, waiting: { since: now, lookAt: firstLook(now), text, ...(stop ? { stop } : {}) } });
    await ctx.scheduler.runAfter(0, internal.inbound.telnyxWaiting, { receiptId });
    return "taken";
  },
});

/** The company a STOP is for, and the stop, recorded. Null for anything else, and for Selestial's own numbers, which keep their own. */
async function stopNow(ctx: MutationCtx, text: WaitingText): Promise<{ suppressionId: Id<"suppressions">; created: boolean } | null> {
  const kind = text.autoresponseType ?? classify(text.body);
  if (kind !== "stop" && kind !== "plain_stop") return null;
  const to = normalAddress("sms", text.to);
  const from = normalAddress("sms", text.from);
  const companyId = to && from && !platformNumbers().includes(to) ? await companyForNumber(ctx, to) : null;
  if (!companyId || !from) return null;
  const { suppression, created } = await addSuppression(ctx, { companyId, channel: "sms", address: from, scope: "all", reason: kind === "stop" ? "stop_keyword" : "natural_language", sourceMessage: excerpt(text.body), at: text.receivedAt, actor: SYSTEM });
  return { suppressionId: suppression._id, created };
}

/** A STOP may be answered with one confirmation, right after it. The rule (47 CFR 64.1200(a)(12)) takes five minutes as right after. */
const CONFIRM_WITHIN = 5 * 60_000;

/** Handles one text that was taken in. `late`: found long after it came, so no agent answers it and a person reads it. */
export const telnyxWaiting = internalMutation({
  args: { receiptId: v.id("providerReceipts"), late: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<null> => {
    const receipt = await ctx.db.get(args.receiptId);
    if (!receipt?.waiting) return null;
    const { text, stop, since } = receipt.waiting;
    await ctx.db.patch(receipt._id, { waiting: undefined });
    const confirm = stop?.created === true && Date.now() - since <= CONFIRM_WITHIN;
    await handleSms(ctx, { ...fromTelnyx(receipt.eventId, text), ...(stop ? { stop: { ...stop, created: confirm } } : {}), ...(args.late ? { late: true } : {}) });
    return null;
  },
});

/**
 * A text that failed every time it was tried (convex/stuckWork.ts): its words go to a person at the company, in a task of
 * its own, because nothing else has them. A STOP among them holds already. One to Selestial's own number has no company to
 * tell: it stays on its receipt, and operations has seen its job fail.
 */
export const telnyxUnhandled = internalMutation({
  args: { receiptId: v.id("providerReceipts") },
  handler: async (ctx, args): Promise<null> => {
    const receipt = await ctx.db.get(args.receiptId);
    if (!receipt?.waiting) return null;
    const { text, stop } = receipt.waiting;
    const to = normalAddress("sms", text.to);
    const companyId = to && !platformNumbers().includes(to) ? await companyForNumber(ctx, to) : null;
    if (!companyId) return null;
    const from = normalAddress("sms", text.from) ?? text.from;
    const said = excerpt(text.body);
    const now = Date.now();
    const taskId = await openTask(ctx, { companyId, agent: "sales", title: `Read a text from ${from}`, nextAction: "Read the text and answer it", dueAt: now + HOUR, completionCondition: "A person read the text and dealt with it", key: `inbound.unhandled:${receipt._id}`, actor: SYSTEM });
    const question = `${from} texted the company: ${said ? `"${said}"` : "a picture with no words"}. Selestial couldn't add it to the conversation, so read it here and answer it yourself.${stop ? " They asked to stop texts, and texts to this number are stopped." : ""}`;
    await setTaskState(ctx, (await ctx.db.get(taskId))!, "needs_decision", { openQuestion: question, withPersonSince: now }, SYSTEM);
    await ctx.db.patch(receipt._id, { waiting: undefined });
    return null;
  },
});

export type ReceiveSms = {
  to: string;
  from: string;
  body: string;
  receivedAt: number;
  providerId?: string;
  billing?: { providerMessageId: string; parts?: number; mms: boolean };
  /** Known from a trusted connection (a Quo webhook to this company's own URL). Otherwise found from the number. */
  companyId?: Id<"companies">;
  provider?: "telnyx" | "quo" | "highlevel";
  quo?: { connectionId: Id<"quoConnections">; senderId: string; providerConversationId?: string; providerMessageId?: string };
  /**
   * A text through the company's HighLevel phone system (lib/highlevel/ingest.ts). Only the agents the Owner allowed
   * take it; the others' share becomes a task for a person. HighLevel's own phone system answers STOP, HELP and START,
   * so Selestial records them but sends no keyword reply of its own.
   */
  highlevel?: { connectionId: Id<"highlevelConnections">; contactId?: string; providerConversationId?: string; providerMessageId: string; agents: readonly string[]; /** Who the HighLevel contact is, when known: they may text from a number their record doesn't have. */ person?: RecipientRecord };
  /** Pictures that came with it (Telnyx MMS). Kept with the conversation in the Inbox (convex/inboxMedia.ts). */
  media?: InboundMedia[];
  /** The provider already answered this STOP, START or HELP itself (Telnyx `autoresponse_type`). Its state is still recorded here. */
  answeredBy?: "stop" | "help" | "start";
  /** The Telnyx messaging profile it arrived on. */
  profileId?: string;
  /** A STOP already recorded when the text was taken in (telnyxArrived), and whether it was the one that began the stop. */
  stop?: { suppressionId: Id<"suppressions">; created: boolean };
  /** Found long after it came: kept and put in front of a person, and no agent answers it. */
  late?: boolean;
};

/** A text to the company, from either provider. The same handling, whichever carried it. */
export async function receiveSms(ctx: MutationCtx, args: ReceiveSms): Promise<InboundResult> {
  return handleSms(ctx, args);
}

async function handleSms(ctx: MutationCtx, args: ReceiveSms): Promise<InboundResult> {
  {
    const to = normalAddress("sms", args.to);
    // A text to Selestial's acquisition number is Selestial's own Growth conversation (lib/growth/inbound.ts): never a
    // company's, never charged to a company's balance. Checked only when no trusted connection named a company.
    if (to && !args.companyId && !args.highlevel && !args.quo) {
      // The number for appointment texts about Selestial's own sales calls (lib/demo/sequence/inbound.ts).
      const demo = await receiveDemoSms(ctx, { to, from: args.from, body: args.body, receivedAt: args.receivedAt, providerId: args.providerId, profileId: args.profileId, keyword: args.answeredBy ?? classify(args.body), answered: args.answeredBy !== undefined });
      if (demo) return demo;
      const growth = await receiveGrowthSms(ctx, { to, from: args.from, body: args.body, receivedAt: args.receivedAt, providerId: args.providerId, keyword: args.answeredBy ?? classify(args.body), media: args.billing?.mms ? 1 : 0 });
      if (growth) return growth;
    }
    // A text to one of Selestial's own numbers is Selestial's, never a company's: they take no replies.
    if (to && !args.companyId && platformNumbers().includes(to)) {
      const from = normalAddress("sms", args.from);
      if (!from) return { kind: "bad_number", replied: false };
      const answered = await answerNoReply(ctx, { from, keyword: args.answeredBy ?? classify(args.body), at: args.receivedAt, providerAnswered: args.answeredBy !== undefined });
      return { kind: "platform_number", replied: answered.answered };
    }
    const companyId = args.companyId ?? (to ? await companyForNumber(ctx, to) : null);
    if (!companyId || !to) return { kind: "unknown_number", replied: false };
    // An incoming text costs money whether or not the balance covers it, and is always received and handled:
    // it is charged (within the overdraft bound, with the Owner and staff told) and never refused.
    if (args.billing) await chargeInbound(ctx, { companyId, providerMessageId: args.billing.providerMessageId, provider: "telnyx", mms: args.billing.mms, parts: args.billing.parts, activity: args.billing.mms ? "Incoming picture message" : "Incoming text" });
    const from = normalAddress("sms", args.from);
    if (!from) return { kind: "bad_number", replied: false };
    // The provider's own word for it decides when it gives one: a text Telnyx answered as a STOP (for any keyword the
    // messaging profile lists, not only Selestial's) has stopped texts at the carrier, so it is recorded as a STOP here
    // too. Otherwise the company would go on sending to someone the carrier refuses (platform review P2-062).
    const kind = args.answeredBy ?? classify(args.body);
    const answeredBy = args.highlevel && (kind === "stop" || kind === "help" || kind === "start") ? kind : args.answeredBy;
    // Which agents take it: every one, except for a HighLevel text, where only those the Owner allowed.
    const allowed = (agent: string) => !args.late && (!args.highlevel || args.highlevel.agents.includes(agent));
    // The conversation, whichever provider carries it: its route is fixed on its first text (lib/quo/route.ts), and
    // every text received is kept with it, so the thread is complete. Received and handled even while agents are paused.
    const conversation = await ensureConversation(ctx, companyId, from, args.highlevel ? { provider: "highlevel", sender: to, highlevelConnectionId: args.highlevel.connectionId, highlevelContactId: args.highlevel.contactId, providerConversationId: args.highlevel.providerConversationId } : args.provider === "quo" && args.quo ? { provider: "quo", sender: to, connectionId: args.quo.connectionId, senderId: args.quo.senderId, providerConversationId: args.quo.providerConversationId } : { provider: "native", sender: to });
    await ctx.db.patch(conversation._id, { lastInboundAt: args.receivedAt });
    const inboundId = await ctx.db.insert("smsInbound", { companyId, conversationId: conversation._id, provider: args.highlevel ? "highlevel" : args.provider === "quo" ? "quo" : "native", providerMessageId: args.highlevel?.providerMessageId ?? args.quo?.providerMessageId, body: excerpt(args.body) ?? "", receivedAt: args.receivedAt, routedTo: kind === "ignored" ? undefined : kind === "plain_stop" ? "opt_out_review" : kind });
    // Pictures are fetched from the provider at once (it keeps them only briefly) and kept with the conversation.
    if (args.media?.length) await keepInboundMedia(ctx, { companyId, conversationId: conversation._id, inboundId, items: args.media, at: args.receivedAt });
    // Not a keyword. Someone on record who texts the company's number is answered by a person, and a
    // cleaner's text is also read against their own visits (dispatchReplies.ts).
    // Kept in the client's conversation when the number is a client's or one of its contacts'.
    const file = async (kind: Doc<"inboundMessages">["kind"], taskId?: Id<"tasks">) => fileClientText(ctx, { companyId, from, excerpt: excerpt(args.body) ?? "", kind, at: args.receivedAt, taskId });
    const ordinary = async (): Promise<InboundResult> => {
      const known = await recipientsAt(ctx, companyId, "sms", from);
      const clients = await clientsAtPhone(ctx, companyId, from);
      // A prospect's reply, or a first text asking about service, is the Sales agent's conversation
      // (convex/lib/sales/inbound.ts). It is still kept on the client's record. Everything else goes where it
      // always went: a task for a person.
      // A number that is only a client's contact (on no record of its own) is the client's conversation, never a new inquiry.
      const contactOnly = known.length === 0 && clients.length > 0;
      // Someone on record texting from a number their record doesn't have: a person answers them, never a new inquiry.
      const linked = known.length === 0 && clients.length === 0 ? args.highlevel?.person : undefined;
      if (!contactOnly && !linked && allowed("sales") && (await salesInboundSms(ctx, { companyId, from, body: args.body, receivedAt: args.receivedAt, known, providerId: args.providerId }))) {
        if (clients.length > 0) await fileClientText(ctx, { companyId, from, excerpt: excerpt(args.body) ?? "", kind: "message", at: args.receivedAt }, clients);
        return { kind: "ignored", replied: false };
      }
      // A known client's text, or one of its contacts', is Care's: it reads it against their visits, plans and
      // invoices and works the request (convex/lib/clientCare/intake.ts). It is kept in the client's conversation too.
      // Care also tells Retention of a stated wish to cancel, so Retention's own reading of the text is not queued.
      if (clients.length > 0 && allowed("customer-care")) {
        const care = await careReceive(ctx, { companyId, channel: "sms", from, text: args.body, receivedAt: args.receivedAt, providerKey: args.providerId ?? `sms:${from}:${args.receivedAt}`, conversationId: conversation._id });
        if (care.taken) {
          if (!care.repeated) await fileClientText(ctx, { companyId, from, excerpt: excerpt(args.body) ?? "", kind: "message", at: args.receivedAt }, clients);
          return { kind: "ignored", replied: false };
        }
      }
      // A client's contact is on no record the sending policy reads, so their text is filed under the client.
      const people: RecipientRecord[] = known.length > 0 ? known : linked ? [linked] : await contactSenders(ctx, clients, from);
      if (people.length > 0) await replyTask(ctx, companyId, from, people, args.body, args.receivedAt, allowed("dispatch"));
      // A text from someone on no record, that Sales didn't take: the review queue, with a person and a next step.
      else await unknownSender(ctx, companyId, from, args.body, args.receivedAt, conversation);
      const task = await liveTaskByKey(ctx, companyId, `inbound.reply:${from}`);
      await fileClientText(ctx, { companyId, from, excerpt: excerpt(args.body) ?? "", kind: "message", at: args.receivedAt, taskId: task?._id }, clients);
      // A text from exactly one known client is also read by Retention for a stated wish to cancel or a described problem.
      // It reads the same excerpt the conversation keeps, once per message, and a few an hour per number at most.
      const read = excerpt(args.body);
      if (clients.length === 1 && read && allowed("retention") && (await allow(ctx, `retention-text:${companyId}:${from}`, 6, HOUR))) {
        await enqueueRun(ctx, { companyId, kind: "customer_text", key: `text:${clients[0].customerId}:${args.providerId ?? args.receivedAt}`, customerId: clients[0].customerId, payload: read });
      }
      return { kind: "ignored", replied: false };
    };
    if (kind === "ignored") return ordinary();

    const profile = await readProfile(ctx, companyId);
    const sender = profile.messaging.senderName ?? (await ctx.db.get(companyId))?.name ?? "this business";
    const people = await recipientsAt(ctx, companyId, "sms", from);
    // The replies registered with the carriers, in the company's own words, when it set up texting through Selestial.
    const latest = await ctx.db
      .query("textingRequests")
      .withIndex("by_company_requested", (q) => q.eq("companyId", companyId))
      .order("desc")
      .first();
    const registered = latest && (latest.status === "active" || latest.status === "interrupted") ? latest.drafts : undefined;
    const at = args.receivedAt;
    const byRecipient = { kind: "recipient" as const };
    // Recorded when the text was taken in. If their START was handled first, it already lifted the stop, and it stays lifted.
    const recorded = args.stop ? { suppression: (await ctx.db.get(args.stop.suppressionId))!, created: args.stop.created } : null;
    const lifted = recorded?.suppression.liftedAt !== undefined;
    const suppress = (reason: "stop_keyword" | "natural_language") => recorded ?? addSuppression(ctx, { companyId, channel: "sms", address: from, scope: "all", reason, sourceMessage: excerpt(args.body), at, actor: SYSTEM });

    if (kind === "stop") {
      const { suppression, created } = await suppress("stop_keyword");
      if (lifted) {
        await file("opt_out");
        return { kind, replied: false };
      }
      for (const person of people) {
        await withdrawChannel(ctx, { companyId, recipient: asRecipient(person), channel: "sms", source: "text_reply", recordedBy: byRecipient, stopKeyword: true, evidence: "Replied STOP.", actor: SYSTEM, at });
      }
      await file("opt_out");
      await salesOptedOut(ctx, companyId, people);
      // One confirmation per STOP that started a suppression. A second STOP while it stands gets no new answer.
      let replied = false;
      if (created) {
        const message = await reply(ctx, companyId, from, registered?.stop_reply ?? `You will no longer receive texts from ${sender}. Reply START to resubscribe.`, "stop", `reply:stop:${suppression._id}`, answeredBy);
        replied = answeredBy === "stop" || (message !== null && message.status !== "not_sent");
      }
      return { kind, replied };
    }

    if (kind === "help") {
      const reach = [profile.identity.supportPhone ? `call ${profile.identity.supportPhone}` : null, profile.identity.supportEmail ? `email ${profile.identity.supportEmail}` : null].filter(Boolean).join(" or ");
      const body = registered?.help_reply ?? `${sender}: ${reach ? `for help, ${reach}.` : "for help, contact the business directly."} Reply STOP to stop texts.`;
      await file("help");
      const message = await reply(ctx, companyId, from, body, "help", `reply:help:${from}:${at}`, answeredBy);
      return { kind, replied: answeredBy === "help" || (message !== null && message.status !== "not_sent") };
    }

    if (kind === "start") {
      // A stop asked for in the person's own words is theirs to undo with START, exactly like a keyword STOP.
      const stops = (await activeSuppressions(ctx, companyId, "sms", from)).filter((row) => row.reason === "stop_keyword" || row.reason === "natural_language" || row.reason === "provider_block");
      // START means something only after a STOP. Otherwise it is an ordinary reply.
      if (stops.length === 0) return ordinary();
      // They asked to stop again after writing this, and it is only handled now: their last word holds, so nothing changes.
      if (stops.some((row) => lastAsked(row) >= at)) {
        await file("opt_in");
        return { kind, replied: false };
      }
      for (const row of stops) await liftSuppression(ctx, row, { liftedBy: byRecipient, note: "Replied START.", actor: SYSTEM });
      for (const person of people) {
        for (const category of CATEGORIES) {
          const row = await currentPermission(ctx, companyId, asRecipient(person), "sms", category);
          // Only what a STOP withdrew comes back. A START is never a new marketing permission.
          if (!row || row.status !== "withdrawn" || !row.stopKeyword) continue;
          await setPermission(ctx, { companyId, recipient: asRecipient(person), channel: "sms", category, status: "granted", source: "text_reply", evidence: "Replied START.", recordedBy: byRecipient, at, actor: SYSTEM });
        }
      }
      await file("opt_in");
      const message = await reply(ctx, companyId, from, registered?.start_reply ?? `You will receive texts from ${sender} again. Reply STOP to stop.`, "start", `reply:start:${stops[0]._id}`, answeredBy);
      return { kind, replied: answeredBy === "start" || (message !== null && message.status !== "not_sent") };
    }

    // A plain-words request to stop. Texts stop now; a person reads it and confirms what the person wants.
    // Marked as withdrawn by the person's own stop, so their own START gives back exactly this and nothing more.
    const { suppression } = await suppress("natural_language");
    if (lifted) {
      await file("opt_out");
      return { kind, replied: false };
    }
    for (const person of people) {
      await withdrawChannel(ctx, { companyId, recipient: asRecipient(person), channel: "sms", source: "text_reply", recordedBy: byRecipient, stopKeyword: true, evidence: "Asked in their own words to stop texts.", actor: SYSTEM, at });
    }
    await reviewTask(ctx, companyId, from, people, suppression);
    await salesOptedOut(ctx, companyId, people, args.body);
    await file("opt_out", (await liveTaskByKey(ctx, companyId, `consent.review:${from}`))?._id);
    return { kind, replied: false };
  }
}

/** The people behind a contact's number, as the client they are a contact for. */
async function contactSenders(ctx: MutationCtx, clients: Awaited<ReturnType<typeof clientsAtPhone>>, from: string): Promise<RecipientRecord[]> {
  const out: RecipientRecord[] = [];
  for (const client of clients) {
    if (!client.contact) continue;
    const customer = await ctx.db.get(client.customerId);
    if (customer) out.push({ kind: "customer", id: customer._id, name: `${client.contact.name} at ${customer.name}`, phone: from, email: null });
  }
  return out;
}

/**
 * One open task per number for texts a person needs to read. A later text from the same number updates
 * the task with the newest words. Only an excerpt is kept, with any link taken out.
 */
async function replyTask(ctx: MutationCtx, companyId: Id<"companies">, address: string, people: RecipientRecord[], body: string, at: number, dispatchReads = true) {
  const key = `inbound.reply:${address}`;
  const person = people.length === 1 ? people[0] : null;
  const who = person ? person.name : `${people.length} people who share ${address}`;
  const question = `${who} texted the company's number: "${excerpt(body) ?? ""}". Read it and act on it yourself: a text is not recorded as an answer to an offer, an ETA or a check-in. Reply by phone or from your own texting tool.`.slice(0, 1000);
  const existing = await liveTaskByKey(ctx, companyId, key);
  // A text from exactly one cleaner is also read against that cleaner's own visits (dispatchReplies.ts).
  const read = async (taskId: Id<"tasks">) => {
    // Each reading may call a model, so one number gets at most ten an hour; the task still shows every text.
    if (person?.kind === "cleaner" && dispatchReads && (await allow(ctx, `reply-read:${companyId}:${address}`, 10, HOUR))) await startReading(ctx, { companyId, cleanerId: person.id as Id<"cleaners">, excerpt: excerpt(body) ?? "", receivedAt: at, taskId });
  };
  if (existing) {
    await setTaskState(ctx, existing, "needs_decision", { openQuestion: question, dueAt: at + HOUR, withPersonSince: existing.withPersonSince ?? Date.now() }, SYSTEM, { sameStatus: true });
    await read(existing._id);
    return;
  }
  // Rate-limited per number, so a stream of texts cannot open a stream of tasks.
  if (!(await allow(ctx, `inbound-task:${companyId}:${address}`, 5, HOUR))) return;
  const agent: Agent = person?.kind === "customer" ? "retention" : person?.kind === "applicant" ? "recruiter" : "dispatch";
  const taskId = await openTask(ctx, {
    companyId,
    agent,
    title: `Text from ${who}`,
    nextAction: "Read the text and answer it",
    dueAt: at + HOUR,
    completionCondition: "A person read the text and dealt with it",
    about: person ? (person.kind === "cleaner" ? { table: "cleaners", id: person.id as Id<"cleaners"> } : { table: "customers", id: person.id as Id<"customers"> }) : undefined,
    key,
    actor: SYSTEM,
  });
  await setTaskState(ctx, (await ctx.db.get(taskId))!, "needs_decision", { openQuestion: question, dueAt: at + HOUR, withPersonSince: Date.now() }, SYSTEM);
  await read(taskId);
}

/**
 * A text from a number on no record, that Sales didn't take as an inquiry: the conversation goes to the review
 * queue, and a person gets one task per number to read it and decide. Nothing is answered automatically.
 */
async function unknownSender(ctx: MutationCtx, companyId: Id<"companies">, address: string, body: string, at: number, conversation: Doc<"smsConversations">) {
  if (conversation.owner.kind === "agents") await ctx.db.patch(conversation._id, { owner: { kind: "review" }, ownerReason: "A text from a number that isn't on any record. A person decides who it is and who answers.", ownerChangedAt: Date.now() });
  const key = `inbound.unknown:${address}`;
  const question = `A number that isn't on any record texted the company: "${excerpt(body) ?? ""}". Decide who it is and answer, or link it to a customer, applicant or cleaner.`.slice(0, 1000);
  const existing = await liveTaskByKey(ctx, companyId, key);
  if (existing) {
    await setTaskState(ctx, existing, "needs_decision", { openQuestion: question, dueAt: at + HOUR, withPersonSince: existing.withPersonSince ?? Date.now() }, SYSTEM, { sameStatus: true });
    return;
  }
  if (!(await allow(ctx, `inbound-task:${companyId}:${address}`, 5, HOUR))) return;
  const taskId = await openTask(ctx, { companyId, agent: "sales", title: `Text from ${address}`, nextAction: "Read the text and decide who answers it", dueAt: at + HOUR, completionCondition: "A person read the text and dealt with it", key, actor: SYSTEM });
  await setTaskState(ctx, (await ctx.db.get(taskId))!, "needs_decision", { openQuestion: question, dueAt: at + HOUR, withPersonSince: Date.now() }, SYSTEM);
}

/** A task for a person to read a plain-words opt-out and confirm it. Opened once per number while it is open. */
async function reviewTask(ctx: MutationCtx, companyId: Id<"companies">, address: string, people: RecipientRecord[], suppression: Doc<"suppressions">) {
  const key = `consent.review:${address}`;
  if (await liveTaskByKey(ctx, companyId, key)) return;
  const person = people.length === 1 ? people[0] : null;
  // Filed under the agent that would text this person. Dispatch texts cleaners today; the others are queues a person works.
  const agent: Agent = person?.kind === "customer" ? "retention" : person?.kind === "applicant" ? "recruiter" : "dispatch";
  const who = person ? person.name : people.length > 1 ? `${people.length} people who share ${address}` : address;
  const taskId = await openTask(ctx, {
    companyId,
    agent,
    title: `Check a request to stop texts from ${who}`,
    nextAction: "Read the reply and confirm the person asked to stop texts. Texts to this number are stopped until a person decides.",
    dueAt: Date.now() + DAY,
    completionCondition: "A person confirmed the opt-out, or recorded what the person actually wants",
    about: person ? (person.kind === "cleaner" ? { table: "cleaners", id: person.id as Id<"cleaners"> } : { table: "customers", id: person.id as Id<"customers"> }) : undefined,
    key,
    actor: SYSTEM,
  });
  await setTaskState(
    ctx,
    (await ctx.db.get(taskId))!,
    "needs_decision",
    { openQuestion: `${who} wrote: "${suppression.sourceMessage ?? ""}". Texts are stopped. Is this a request to stop all texts? If not, the Owner can lift the stop with a note.`.slice(0, 1000), withPersonSince: Date.now() },
    SYSTEM,
  );
}

/** An email unsubscribe link was used. The address gets no more email of that kind from this company. */
export const emailUnsubscribe = internalMutation({
  args: { companyId: v.id("companies"), address: v.string(), category: categoryValidator },
  handler: async (ctx, args) => {
    const address = normalAddress("email", args.address);
    if (!address || !(await ctx.db.get(args.companyId))) return { suppressed: false };
    const at = Date.now();
    await addSuppression(ctx, { companyId: args.companyId, channel: "email", address, scope: args.category, reason: "unsubscribe", at, actor: SYSTEM });
    for (const person of await recipientsAt(ctx, args.companyId, "email", address)) {
      await withdrawChannel(ctx, { companyId: args.companyId, recipient: asRecipient(person), channel: "email", categories: [args.category], source: "email_reply", recordedBy: { kind: "recipient" }, evidence: "Used the unsubscribe link.", actor: SYSTEM, at });
    }
    return { suppressed: true };
  },
});
