/**
 * A client's message coming in, by text or by email, and what Care makes of it.
 *
 * `receive` runs inside the webhook's own transaction (convex/inbound.ts) or the inbox reader's: it decides
 * whether the message is Care's, keeps the client's words once (by the provider's id), and queues a run. It
 * does no reading and sends nothing, so a slow model or a paused agent never holds up the webhook.
 *
 * A message is Care's only when its address belongs to exactly one active client, as the client or one of
 * its contacts, and to nobody else on record (a cleaner or an applicant sharing the number is a person's to
 * sort out). A first name never identifies anyone, and a shared address never picks a property.
 *
 * `applyReading` (the worker) attaches the reading to the requests it belongs to: an answer to Care's own
 * question, a reply on an open request of the same kind, a resolved request the client says isn't done, or a
 * new request. Thanks and acknowledgments are kept on the request and open nothing.
 */
import { beforeWords, leaningOf, saidBefore, type Before } from "../clients/leaning";
import { straightQuotes } from "../text";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { recipientsAt } from "../compliance/recipients";
import { seal } from "../recruiter/secrets";
import { replyPause } from "../messaging/replyPace";
import { allow } from "../rateLimit";
import { noteStatedWish } from "../retention/continuity";
import { seriousReason } from "../retention/cases";
import { liveTaskByKey, openTask } from "../taskState";
import { PAUSED_WAITING_KEY } from "./pausedKey";
import { writersAt } from "./context";
import { withholdAccess, type Intent, type Reading } from "./read";
import { addEntry, CARE, cancelOpenSteps, isOpen, moveRequest, openRequest, openRequestsFor, recentRequestsFor, reopenRequest, type Request } from "./requests";
import type { Authority, CareCategory } from "./schema";
import { careSettings } from "./settings";
import { advance, couldAnswer, keepAsIs } from "./workflows";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** How much of a message is kept and read. An email can raise its second request a long way down. */
const KEEP = 4000;
/** A message older than this when it reaches Care is a replay or an import: it is kept for the record and starts nothing. */
const STALE_AFTER = 2 * DAY;
const UNDONE = /\b(still|again|not (?:fixed|resolved|done|right)|didn'?t (?:work|fix|help)|same (?:problem|issue)|hasn'?t been)\b/i;

export type Incoming = {
  companyId: Id<"companies">;
  channel: "sms" | "email";
  /** The sender's address, already normalized. */
  from: string;
  text: string;
  receivedAt: number;
  /** The provider's own id for this message (a Telnyx event, a Quo message, a Gmail message). */
  providerKey: string;
  conversationId?: Id<"smsConversations">;
  mailbox?: { connectionId: Id<"mailboxConnections">; threadId?: string; subject?: string };
};

export type Received = { taken: true; messageId: Id<"careMessages">; customerId: Id<"customers">; repeated: boolean } | { taken: false; why: string };

export async function receive(ctx: MutationCtx, input: Incoming): Promise<Received> {
  const company = await ctx.db.get(input.companyId);
  if (!company || company.closingAt || company.deletedAt) return { taken: false, why: "The company is not active." };
  const seen = await ctx.db
    .query("careMessages")
    .withIndex("by_company_provider", (q) => q.eq("companyId", input.companyId).eq("providerKey", input.providerKey.slice(0, 300)))
    .first();
  if (seen) return { taken: true, messageId: seen._id, customerId: seen.customerId, repeated: true };
  const writers = await writersAt(ctx, input.companyId, input.channel, input.from);
  if (writers.length !== 1) return { taken: false, why: writers.length ? "The address is on more than one client's record." : "The address is on no client's record." };
  const others = (await recipientsAt(ctx, input.companyId, input.channel, input.from)).filter((row) => row.kind !== "customer");
  if (others.length) return { taken: false, why: "The address is also a cleaner's or an applicant's." };
  const { customer, authority } = writers[0];
  // A stream of messages cannot become a stream of requests.
  if (!(await allow(ctx, `care-in:${input.companyId}:${input.from}`, 30, HOUR))) return { taken: false, why: "Too many messages from this address in an hour." };
  const kept = withholdAccess(input.text.slice(0, KEEP));
  const stale = Date.now() - input.receivedAt > STALE_AFTER;
  const messageId = await ctx.db.insert("careMessages", {
    companyId: input.companyId,
    customerId: customer._id,
    contactId: authority.contactId,
    channel: input.channel,
    from: input.from,
    providerKey: input.providerKey.slice(0, 300),
    text: kept.text,
    withheld: kept.withheld,
    receivedAt: input.receivedAt,
    status: stale ? "skipped" : "queued",
    requestIds: [],
    ...(stale ? { note: "Received more than two days after it was sent (a replay or an import). Kept for the record; Care started nothing." } : {}),
    conversationId: input.conversationId,
    mailbox: input.mailbox,
  });
  // New access details are kept only sealed, bound to this message, to be written to the property's restricted field.
  if (kept.withheld) {
    const sealed = await seal(input.text.slice(0, KEEP), messageId);
    if (sealed) await ctx.db.patch(messageId, { sealed });
  }
  if (!stale) {
    const runId = await ctx.db.insert("careRuns", { companyId: input.companyId, kind: "read", key: `read:${messageId}`, messageId, status: "queued", attempts: 0, queuedAt: Date.now() });
    await ctx.scheduler.runAfter(replyPause(input.channel, messageId), internal.clientCareWork.read, { runId });
    if (company.pausedAgents.includes("customer-care")) await tellTeamWhilePaused(ctx, company._id, customer, input.text);
  }
  return { taken: true, messageId, customerId: customer._id, repeated: false };
}

/**
 * Care is paused: the message is kept unread and worked when Care is resumed, but a person must know clients are
 * waiting, and at once if what one wrote sounds serious (platform review P2-013). Before this, nothing told anyone.
 * Only a task is opened: nothing is answered here, so nothing is answered twice when Care resumes.
 */
async function tellTeamWhilePaused(ctx: MutationCtx, companyId: Id<"companies">, customer: Doc<"customers">, text: string) {
  const now = Date.now();
  const actor = { kind: "agent" as const, agent: "customer-care" as const };
  if (seriousReason(text)) {
    await openTask(ctx, { companyId, agent: "customer-care", title: `${customer.name} may have reported something serious while Care is paused`, nextAction: "Read what they wrote in Care and answer them yourself. Care doesn't read or answer anything while it's paused.", dueAt: now + HOUR, completionCondition: "A person read the message and answered the client", actor });
  }
  if (await liveTaskByKey(ctx, companyId, PAUSED_WAITING_KEY(companyId))) return;
  await openTask(ctx, { companyId, agent: "customer-care", title: "Clients are writing while Care is paused", nextAction: "Their messages are kept unread in Care. Resume Care to have it work them, or open Care and answer them yourself.", dueAt: now + 4 * HOUR, completionCondition: "Care was resumed, or a person answered the waiting messages", key: PAUSED_WAITING_KEY(companyId), actor });
}

function urgencyOf(intent: Intent, reading: Reading): { urgency: Request["urgency"]; reason?: string } {
  if (reading.serious || intent.ask.serious) return { urgency: "urgent", reason: reading.serious ?? intent.ask.serious };
  if (intent.category === "complaint") return { urgency: "high", reason: "A client reported a problem with a visit." };
  const soon = intent.ask.target?.day && Date.parse(`${intent.ask.target.day}T12:00:00Z`) - Date.now() < 2 * DAY;
  if ((intent.category === "reschedule" || intent.category === "cancellation" || intent.category === "access") && soon) return { urgency: "high", reason: "It is about a visit in the next two days." };
  return { urgency: "normal" };
}

const SUMMARY: Record<CareCategory, string> = {
  appointment: "Asked about a visit",
  preference: "Gave a preference",
  access: "Sent new access details",
  reschedule: "Asked to move a visit",
  cancellation: "Asked to cancel",
  complaint: "Reported a problem",
  billing: "Asked about an invoice or payment",
  extra: "Asked for an extra service",
  new_service: "Asked about new service",
  general: "The client wrote",
};

const OUTCOME: Record<CareCategory, string> = {
  appointment: "A verified answer about their visit.",
  preference: "The preference recorded where it applies, and the crew able to see it.",
  access: "The property's access instructions updated.",
  reschedule: "The visit moved to a time the team can cover.",
  cancellation: "The visit or service changed exactly as they asked.",
  complaint: "The concern reviewed by Quality, any remedy arranged, and the client kept informed.",
  billing: "The invoice's verified status and its payment link.",
  extra: "The extra added at its published price, once accepted.",
  new_service: "A quote from Sales.",
  general: "An answer from the team.",
};

function summaryOf(intent: Intent, authority: Authority): string {
  const words = intent.ask.detail ?? intent.words;
  return `${SUMMARY[intent.category]}: "${words.replace(/\s+/g, " ").slice(0, 140)}"${authority.as === "contact" ? ` (${authority.name})` : ""}`;
}

/** "Yes." by itself tells a person nothing, so what it answers is said with it. */
function generalSummary(text: string, before: Before | null): string {
  const words = text.replace(/\s+/g, " ").slice(0, 140);
  return before?.ours && before.asks ? `The client answered "${words.slice(0, 80)}" to: "${before.ours.text.replace(/\s+/g, " ").slice(0, 120)}"` : `The client wrote: "${words}"`;
}

const SAME_BREATH_MS = 60_000;

/**
 * They wrote again while this text waited to be read: it joins their next one, which is read as a whole. A text with
 * access details is always read by itself, because what was withheld is sealed to its own row. True when it joined.
 */
export async function joinNext(ctx: MutationCtx, message: Doc<"careMessages">): Promise<boolean> {
  if (message.channel !== "sms" || message.withheld) return false;
  const next = (
    await ctx.db
      .query("careMessages")
      .withIndex("by_company_customer", (q) => q.eq("companyId", message.companyId).eq("customerId", message.customerId).gte("receivedAt", message.receivedAt))
      .take(10)
  ).find((row) => row._creationTime > message._creationTime && row.channel === "sms" && row.from === message.from && row.status === "queued");
  if (!next || next.withheld || next.receivedAt - message.receivedAt > SAME_BREATH_MS) return false;
  const text = `${message.readText ?? message.text}\n${next.readText ?? next.text}`;
  if (text.length > KEEP) return false;
  await ctx.db.patch(next._id, { readText: text });
  await ctx.db.patch(message._id, { status: "skipped", note: "They were still writing. Read together with their next text." });
  return true;
}

/** Puts one reading on the requests it belongs to and works each forward. Called once per message. */
export async function applyReading(ctx: MutationCtx, company: Doc<"companies">, row: Doc<"careMessages">, reading: Reading, options: { recordOnly: string | null }): Promise<string> {
  const message = { ...row, text: row.readText ?? row.text };
  if (message.status !== "queued") return "Already read.";
  const customer = await ctx.db.get(message.customerId);
  if (!customer) return "The client no longer exists.";
  const writers = await writersAt(ctx, company._id, message.channel, message.from);
  const writer = writers.find((row) => row.customer._id === customer._id);
  if (!writer) {
    await ctx.db.patch(message._id, { status: "skipped", note: "The address no longer belongs to this client.", reader: reading.reader });
    return "The address no longer belongs to this client.";
  }
  const authority = writer.authority;
  const conversation = { channel: message.channel, address: message.from, smsConversationId: message.conversationId, mailboxConnectionId: message.mailbox?.connectionId, threadId: message.mailbox?.threadId, subject: message.mailbox?.subject };
  const open = (await openRequestsFor(ctx, company._id, customer._id)).filter((row) => row.conversation.address === message.from);
  const touched = new Map<string, { request: Request; text: string; answer: boolean }>();
  const received = async (request: Request, words: string) => {
    await addEntry(ctx, request, { kind: "received", text: `${authority.name} wrote: "${message.text.slice(0, 400)}"`, source: { table: "careMessages", id: message._id, label: message.channel === "sms" ? "Text" : "Email" }, at: message.receivedAt });
    return moveRequest(ctx, request, { lastCustomerAt: message.receivedAt, summary: request.summary, ...(words ? {} : {}) });
  };

  // They changed their mind about a change that hasn't happened yet: it is withdrawn, whoever was about to approve it.
  const changing = reading.keeps && !options.recordOnly ? open.filter((row) => row.category === "cancellation" || row.category === "reschedule") : [];
  for (const row of changing) await keepAsIs(ctx, company, (await received(row, message.text))._id);
  const withdrawn = new Set(changing.map((row) => row._id));
  if (changing.length && reading.intents.length === 0) {
    await ctx.db.patch(message._id, { status: "read", requestIds: [...withdrawn], reader: reading.reader });
    return "They asked to keep things as they are.";
  }
  // "Please don't cancel my cleaning", with no such change under way: what is booked, from the record.
  const intents = reading.keeps?.declined && !changing.length && reading.intents.length === 0 ? [{ category: "appointment" as const, ask: { question: "when" as const, ...(reading.keeps.target ? { target: reading.keeps.target } : {}) }, words: message.text.slice(0, 300) }] : reading.intents;

  // An answer to a question Care asked on this thread: the one asked last that these words could answer. A message that
  // raises something else answers only with what it says beside that ("Can you add the oven on Thursday?" takes no time
  // offered for Thursday).
  const answerTo = (row: Request) => (intents.length && !intents.some((intent) => intent.category === row.category) ? reading.beside : reading.answer);
  const questions = open.filter((row) => row.pending && !withdrawn.has(row._id)).sort((a, b) => b.pending!.askedAt - a.pending!.askedAt);
  const asking = questions.find((row) => { const said = answerTo(row); return said !== null && couldAnswer(row.pending!, said); }) ?? questions.find((row) => answerTo(row) !== null);
  const said = asking ? answerTo(asking) : null;
  // "Sounds good" answers "does that work?" only: a price is confirmed with a yes.
  const answers = said && (!reading.ack || asking?.pending?.kind === "choose_time");
  if (asking && answers && !touched.has(asking._id)) {
    const request = await received(asking, message.text);
    touched.set(request._id, { request, text: message.text, answer: true });
  }
  // "Yes." and "Same as last time." lean on something said before. What that was goes on the request, for whoever takes it
  // up. It is never taken as leave to book, move, cancel or charge: only an answer to Care's own open question is an answer.
  const leaning = touched.size ? null : leaningOf(message.text);
  const before = leaning ? await saidBefore(ctx, customer, { text: message.text, at: message.receivedAt }, "customer-care") : null;
  const answersUs = reading.ack && before !== null && before.asks && !open.length;
  if (reading.ack && reading.intents.length === 0 && !touched.size && !answersUs) {
    const latest = open[0];
    if (latest) await received(latest, message.text);
    await ctx.db.patch(message._id, { status: "read", requestIds: latest ? [latest._id] : [], note: "Thanks or an acknowledgment. Nothing new was opened.", reader: reading.reader });
    return "An acknowledgment; nothing new opened.";
  }
  const recent = await recentRequestsFor(ctx, company._id, customer._id, Date.now() - 14 * DAY);
  for (const intent of intents) {
    if (asking && touched.has(asking._id) && asking.category === intent.category) continue;
    const same = open.find((row) => row.category === intent.category && !touched.has(row._id));
    if (same) {
      // A reply on a request already open: its ask is updated with what is new, and anything prepared on the old one is set aside,
      // its approval withdrawn, so an outdated approval can never be carried out.
      await cancelOpenSteps(ctx, same, `${authority.name} changed the request before it was carried out.`);
      const updated = await moveRequest(ctx, await received(same, intent.words), { ask: { ...same.ask, ...intent.ask }, material: true, clear: ["pending"], status: "in_progress" });
      touched.set(updated._id, { request: updated, text: intent.words, answer: false });
      continue;
    }
    const resolved = recent.find((row) => !isOpen(row) && row.category === intent.category && row.conversation.address === message.from);
    if (resolved && (intent.category === "complaint" || UNDONE.test(straightQuotes(message.text)))) {
      const reopened = await reopenRequest(ctx, await received(resolved, intent.words), `${authority.name} wrote again: "${intent.words.slice(0, 160)}"`);
      touched.set(reopened._id, { request: reopened, text: intent.words, answer: false });
      continue;
    }
    const urgency = urgencyOf(intent, reading);
    const request = await openRequest(ctx, {
      companyId: company._id,
      customerId: customer._id,
      authority,
      conversation,
      category: intent.category,
      summary: summaryOf(intent, authority),
      requestedOutcome: OUTCOME[intent.category],
      ask: { ...intent.ask, ...(reading.serious && !intent.ask.serious && intent.category === "complaint" ? { serious: reading.serious } : {}) },
      urgency: urgency.urgency,
      urgencyReason: urgency.reason,
      reader: reading.reader,
      origin: message.channel,
      lastCustomerAt: message.receivedAt,
      nextCheckAt: Date.now() + careSettings(company).respondWithinMinutes * 60_000,
    });
    await addEntry(ctx, request, { kind: "received", text: `${authority.name} wrote: "${message.text.slice(0, 400)}"`, source: { table: "careMessages", id: message._id, label: message.channel === "sms" ? "Text" : "Email" }, at: message.receivedAt });
    if (authority.as === "contact") await addEntry(ctx, request, { kind: "found", text: `${authority.name} is a contact for ${customer.name} (${authority.roles.join(", ") || "no role"})${authority.propertyIds.length ? `, for ${authority.propertyIds.length} ${authority.propertyIds.length === 1 ? "property" : "properties"} only` : ""}. Care acts only within that.` });
    if (before) await addEntry(ctx, request, { kind: "found", text: beforeWords(before, company.timezone) });
    touched.set(request._id, { request, text: intent.words, answer: false });
  }
  // Words that raise nothing Care recognises: a reply on the open request waiting for the client, or a message for a person.
  if (touched.size === 0) {
    const waiting = open.find((row) => row.status === "waiting_customer") ?? open[0];
    // "Still not fixed" names no request type: it is about the request most recently resolved on this thread.
    const undone = !waiting && UNDONE.test(straightQuotes(message.text)) ? recent.find((row) => !isOpen(row) && row.status === "resolved" && row.conversation.address === message.from) : undefined;
    if (undone) {
      const reopened = await reopenRequest(ctx, await received(undone, message.text), `${authority.name} wrote again: "${message.text.slice(0, 160)}"`);
      touched.set(reopened._id, { request: reopened, text: message.text, answer: false });
    } else if (waiting) {
      const request = await moveRequest(ctx, await received(waiting, message.text), { status: "in_progress", material: true });
      touched.set(request._id, { request, text: message.text, answer: false });
    } else {
      const request = await openRequest(ctx, { companyId: company._id, customerId: customer._id, authority, conversation, category: "general", summary: generalSummary(message.text, before), requestedOutcome: OUTCOME.general, ask: {}, urgency: reading.serious ? "urgent" : "normal", urgencyReason: reading.serious ?? undefined, reader: reading.reader, origin: message.channel, lastCustomerAt: message.receivedAt });
      await addEntry(ctx, request, { kind: "received", text: `${authority.name} wrote: "${message.text.slice(0, 400)}"`, source: { table: "careMessages", id: message._id, label: message.channel === "sms" ? "Text" : "Email" }, at: message.receivedAt });
      if (before) await addEntry(ctx, request, { kind: "found", text: beforeWords(before, company.timezone) });
      touched.set(request._id, { request, text: message.text, answer: false });
    }
  }
  await ctx.db.patch(message._id, { status: "read", requestIds: [...touched.keys()] as Id<"careRequests">[], reader: reading.reader });
  // A stated wish to cancel or to have less service is Retention's relationship signal, recorded once per message.
  // It never delays the request: Care carries out what the client asked.
  const wish = reading.intents.find((i) => i.category === "cancellation" && (i.ask.cancel === "end_plan" || i.ask.cancel === "pause_plan")) ?? (reading.answer?.cancel === "end_plan" || reading.answer?.cancel === "pause_plan" ? { ask: { cancel: reading.answer.cancel } } : null);
  if (wish) await noteStatedWish(ctx, company, customer, message.text, message.receivedAt, message.channel === "sms" ? "text" : "email", wish.ask.cancel === "end_plan" ? "cancel_request" : "reduce_request");
  if (options.recordOnly) {
    for (const { request } of touched.values()) {
      const fresh = (await ctx.db.get(request._id))!;
      if (isOpen(fresh)) await moveRequest(ctx, fresh, { status: "waiting_owner", waiting: { on: "owner", reason: options.recordOnly, since: Date.now() }, blocker: options.recordOnly, nextAction: "Answer the client yourself from the conversation." }, CARE);
    }
    return `Recorded ${touched.size} ${touched.size === 1 ? "request" : "requests"} for a person: ${options.recordOnly}`;
  }
  for (const { request, text, answer } of touched.values()) await advance(ctx, company, request._id, { text, answer: answer ? said : null });
  return `${touched.size} ${touched.size === 1 ? "request" : "requests"} worked.`;
}
