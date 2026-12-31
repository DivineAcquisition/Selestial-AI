/**
 * The one sending policy. Every outbound message is checked here when it is planned and again at the
 * moment it is handed to the provider, so a STOP, a withdrawn permission, a suspension or a paused agent
 * that arrives in between still stops it. The checks run in a fixed order and the first that fails
 * answers, with its own code and words a person can act on. Nothing here is written by a model.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { clockMinutes, readProfile } from "../compliance/profile";
import { activeSuppressions, blockingSuppression, currentPermission } from "../compliance/permissions";
import { normalAddress, recipientRecord, recipientsAt } from "../compliance/recipients";
import { CATEGORIES, CHANNELS, type Category, type Channel, type Origin, type Recipient, type ReplyKind } from "../compliance/schema";
import { localParts } from "../availability";
import { concernWords, openConcernsFor } from "../retention/concerns";
import { planEnded } from "../billing/access";
import { AGENT_PROFILES } from "../departments";
import { covers } from "../texting/plan";
import type { Agent } from "../statuses";
import { clock } from "../time";
import { conversationAt, emailOwnerBlocks, highlevelEmailRoute, highlevelGaps, highlevelWaits, ownerBlocks, quoGaps, smsRouteFor } from "../quo/route";
import { recipientTimezone, SENDING_FLOOR } from "./recipientTime";
import { agentsStopped } from "../../agents/runtime/settings";

type Ctx = QueryCtx | MutationCtx;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const WEEK = 7 * DAY;

export const POLICY_CODES = ["company_suspended", "messaging_paused", "agent_paused", "sender_not_ready", "no_address", "not_registered", "suppressed", "no_permission", "quiet_hours", "frequency", "conversation_owned", "no_plan", "too_late", "open_case", "agent_overlap"] as const;
export type PolicyCode = (typeof POLICY_CODES)[number];

/** The general words for each code. An answer carries more exact words for the case at hand. */
export const POLICY_WORDS: Record<PolicyCode, string> = {
  company_suspended: "Sending is suspended for this company by Selestial.",
  messaging_paused: "Texting is paused by the owner. Messages wait and go when it is resumed.",
  agent_paused: "The agent is paused, so it sends nothing. A person can still send.",
  no_plan: "The subscription has ended, so agents send nothing. A person can still send.",
  sender_not_ready: "The company's sending setup is not finished.",
  no_address: "There is no usable address for this person on this channel.",
  not_registered: "The company's texting registration does not cover this kind of text to this person.",
  suppressed: "This address asked not to be contacted.",
  no_permission: "There is no recorded permission to send this kind of message to this person.",
  quiet_hours: "It is within the company's quiet hours. It can go when they end.",
  frequency: "This person has had as many of these messages this week as the company allows.",
  too_late: "It waited too long to still be true, so it was not sent.",
  conversation_owned: "A person has this conversation, so agents don't answer in it.",
  open_case: "This customer has an unresolved service issue, so promotional messages wait until it's resolved. It is checked again daily.",
  agent_overlap: "Another agent sent this person a promotional message recently, so this one waits.",
};

export type PolicyInput = {
  companyId: Id<"companies">;
  channel: Channel;
  to: string;
  recipient?: Recipient;
  category: Category;
  origin: Origin;
  /** The agent sending, for automated sends. A send with no agent named is never held by a pause. */
  agent?: Agent;
  now: number;
  /** The planned message being checked again at sending time, so it does not count against its own weekly limit. */
  messageId?: Id<"messages">;
  /** A direct answer to a STOP, HELP or START the person just texted. See checkSend. */
  reply?: ReplyKind;
  /**
   * A one-time code the person asked for themselves, from their own link, sent to the number they gave to
   * prove they hold it. Like a reply, it answers their own request: it needs no standing permission for
   * work texts (holding a phone is not agreeing to texts) and is not held for quiet hours. A STOP, the
   * registration and every other check still apply.
   */
  requestedCode?: boolean;
  /** An agent's own words in a conversation: they wait while a person has it, though the category is operational. */
  conversation?: boolean;
};

export type PolicyAnswer = { ok: true } | { ok: false; code: PolicyCode; words: string; retryAt?: number };

const AGENT_ORIGINS: readonly Origin[] = ["agent", "dispatch", "follow_up", "win_back", "recruiting"];
/** How often a message waiting on a briefly unreachable HighLevel is tried again, and for how long it waits at most. */
const HIGHLEVEL_RETRY_MS = 15 * 60_000;
const HIGHLEVEL_HOLD_MS = 24 * 60 * 60_000;
const COUNTED: readonly Doc<"messages">["status"][] = ["queued", "held", "sending", "sent", "delivered", "unconfirmed"];

const CATEGORY_WORDS: Record<Category, string> = { operational: "work", marketing: "marketing", recruiting: "recruiting" };
const CHANNEL_WORDS: Record<Channel, string> = { sms: "texts", email: "emails" };
const AUDIENCE_WORDS: Record<Recipient["kind"], string> = { customer: "customers", cleaner: "cleaners", applicant: "applicants" };

function no(code: PolicyCode, words: string, retryAt?: number): PolicyAnswer {
  return retryAt === undefined ? { ok: false, code, words } : { ok: false, code, words, retryAt };
}

/** The reasons, in words, that the profile cannot send on this channel yet. Empty means ready. */
export function senderGaps(messaging: Awaited<ReturnType<typeof readProfile>>["messaging"], channel: Channel): { key: string; words: string }[] {
  const gaps: { key: string; words: string }[] = [];
  if (channel === "sms") {
    if (!messaging.senderName) gaps.push({ key: "sender_name", words: "Texting needs the business name texts are sent as." });
    if (!messaging.smsNumber) gaps.push({ key: "sms_number", words: "Texting needs the company's texting number." });
    // What a provider requires before business texts go out varies by provider and by use case. The
    // profile records whether the registration was approved, so the code asks for exactly that.
    const status = messaging.registration.status;
    if (status !== "approved") {
      gaps.push({
        key: "registration",
        words:
          status === "rejected"
            ? "Texting is blocked: the carrier registration was rejected."
            : status === "suspended"
              ? "Texting is paused: the carriers suspended the registration. Selestial is looking into it."
            : status === "submitted"
              ? "Texting needs carrier registration approval. It was submitted and is waiting."
              : "Texting needs carrier registration approval. It has not been submitted.",
      });
    }
  } else if (!messaging.emailFromAddress) {
    gaps.push({ key: "email_from", words: "Email needs the address messages are sent from." });
  }
  return gaps;
}

/**
 * What email still needs for this company. The address of its own that Selestial made at sign-up is what its email goes
 * from (lib/email/managed.ts), so a company that has one needs no other. On December 28, 2026 a customer's first online
 * booking request got no email because the older setting, which nothing sends from, was empty.
 */
export async function emailGapsOf(ctx: Ctx, companyId: Id<"companies">, messaging: Awaited<ReturnType<typeof readProfile>>["messaging"]): Promise<{ key: string; words: string }[]> {
  const gaps = senderGaps(messaging, "email");
  if (gaps.length === 0) return gaps;
  const managed = await ctx.db
    .query("emailSettings")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
  if (!managed) return gaps;
  const senders = await ctx.db
    .query("emailSenders")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(50);
  return senders.some((row) => row.status === "active") ? [] : gaps;
}

/** If `now` is inside the quiet window on the company's clock, the instant the window ends. Otherwise null. */
export function quietUntil(now: number, timezone: string, window: { start: string; end: string }): number | null {
  const minute = localParts(now, timezone).minute;
  const start = clockMinutes(window.start);
  const end = clockMinutes(window.end);
  // An equal start and end is an empty window, never "quiet all day until that time" (platform review P4-026).
  if (start === end) return null;
  const inside = start < end ? minute >= start && minute < end : minute >= start || minute < end;
  if (!inside) return null;
  const wait = (end - minute + 1440) % 1440;
  return Math.floor(now / MINUTE) * MINUTE + wait * MINUTE;
}

/**
 * Whether this message may be sent now. In order: company suspended, agent paused, sender not ready,
 * no usable address, not covered by the texting registration, suppressed, no permission, quiet hours,
 * weekly limit.
 *
 * A reply to a keyword (STOP, HELP, START) is the answer to the person's own text: it is not held by
 * the suppression that the STOP just made, it needs no permission because the person wrote first, and
 * it is not held for quiet hours because it answers them right away. Everything else still applies.
 */

/** A paused company's messages are looked at again this often; resuming sends them at once (companies.resumeMessaging). */
const PAUSE_RECHECK_MS = 6 * 60 * 60 * 1000;
/** A text to someone who texted the company within this time answers them, and isn't held by the sending-hours floor. */
const ANSWERING_WINDOW_MS = 2 * 60 * 60 * 1000;

export async function checkSend(ctx: Ctx, input: PolicyInput): Promise<PolicyAnswer> {
  const company = await ctx.db.get(input.companyId);
  if (!company || company.suspendedAt !== undefined) return no("company_suspended", "Sending is suspended for this company by Selestial. Nothing is sent until Selestial lifts it.");

  // The Owner's pause holds everything to contacts until they resume; nothing is lost or refused. The answer to
  // a person's own STOP/HELP/START and a code they asked for still go: they are the person's, not the company's.
  if (company.messagingPause && !input.reply && !input.requestedCode) {
    return no("messaging_paused", "Texting is paused by the owner. This message waits and goes when texting is resumed.", input.now + PAUSE_RECHECK_MS);
  }

  // An emergency stop (the Owner's "Stop all agents", or Selestial's) refuses every agent's message at the moment it
  // would go, whether the runtime or an older workflow wrote it, queued or retried. Refused, not held: resuming never
  // sends a backlog of messages written before the stop. A person's own sends and answers to STOP/HELP/START still go,
  // and so does a text that only follows someone else's action (origin "dispatch" naming no agent).
  if (AGENT_ORIGINS.includes(input.origin) && (input.agent || input.origin !== "dispatch") && !input.reply && (await agentsStopped(ctx, input.companyId))) {
    return no("agent_paused", "All agents are stopped for this company, so no agent's message is sent. A person can still send.");
  }

  if (AGENT_ORIGINS.includes(input.origin) && input.agent && company.pausedAgents.includes(input.agent)) {
    return no("agent_paused", `${AGENT_PROFILES[input.agent].name} is paused, so it sends nothing. A person can still send.`);
  }

  // An agent's message is checked against the plan when it goes, not when it was queued: once paid access
  // ended, nothing an agent wrote earlier (a campaign, a follow-up) is sent, through any route, including the
  // company's own Gmail or Quo, which Selestial's messaging balance never sees. It is refused, not held, so a
  // later reactivation never replays it. A person's own messages and replies to STOP/HELP still go.
  if (AGENT_ORIGINS.includes(input.origin) && !input.reply && (await planEnded(ctx, company))) {
    return no("no_plan", "The subscription has ended, so agents send nothing. A person can still send.");
  }

  const profile = await readProfile(ctx, input.companyId);
  // A text goes by its conversation's route: the company's own Selestial number, or its connected Quo account
  // (lib/quo/route.ts). Each has its own readiness; a blocked route is reported, never swapped for another.
  const route = input.channel === "sms" ? await smsRouteFor(ctx, input.companyId, input.to) : null;
  // An email to someone whose latest email came through the company's HighLevel goes back through HighLevel.
  const hlMail = input.channel === "email" ? await highlevelEmailRoute(ctx, input.companyId, input.to, input.now) : null;
  const gaps = route?.kind === "quo" ? quoGaps(route, input) : route?.kind === "highlevel" ? highlevelGaps(route, input) : hlMail ? highlevelGaps(hlMail, input) : (input.channel === "email" ? await emailGapsOf(ctx, input.companyId, profile.messaging) : senderGaps(profile.messaging, "sms")).map((gap) => gap.words);
  if (gaps.length > 0) {
    // HighLevel briefly unreachable (or being checked): a planned message waits and goes once it answers, for a day.
    const hl = route?.kind === "highlevel" ? route : hlMail;
    if (hl && highlevelWaits(hl, input)) {
      const planned = input.messageId ? await ctx.db.get(input.messageId) : null;
      if (!planned || input.now - planned._creationTime < HIGHLEVEL_HOLD_MS) return no("sender_not_ready", gaps.join(" "), input.now + HIGHLEVEL_RETRY_MS);
    }
    return no("sender_not_ready", gaps.join(" "));
  }

  const address = normalAddress(input.channel, input.to);
  if (!address) return no("no_address", input.channel === "sms" ? "There is no valid phone number to text." : "There is no valid email address to send to.");

  // Who answers this conversation: an agent writing in it waits while a person has it (operational texts still go).
  if (input.channel === "sms" && !input.reply) {
    const owned = ownerBlocks(await conversationAt(ctx, input.companyId, address), input);
    if (owned) return no("conversation_owned", owned);
  }
  if (hlMail && !input.reply) {
    const owned = emailOwnerBlocks(hlMail, input);
    if (owned) return no("conversation_owned", owned);
  }

  // A text goes only if the registration was filed for this audience and this kind of text. A reply to
  // STOP, HELP or START answers the person's own text and is always allowed on a registered number. A Quo or
  // HighLevel number's registration is the company's own with that provider: Selestial cannot read what it covers.
  const coverage = profile.messaging.registration.coverage;
  if (input.channel === "sms" && route?.kind !== "quo" && route?.kind !== "highlevel" && !input.reply && coverage) {
    const kinds = input.recipient ? [input.recipient.kind] : [...new Set((await recipientsAt(ctx, input.companyId, "sms", address)).map((row) => row.kind))];
    if (kinds.length === 0 && !covers(coverage, undefined, input.category)) {
      return no("not_registered", `Your texting registration doesn't cover ${CATEGORY_WORDS[input.category]} texts. Add them in Set up business texting.`);
    }
    const missing = kinds.find((kind) => !covers(coverage, kind, input.category));
    if (missing) return no("not_registered", `Your texting registration doesn't cover ${CATEGORY_WORDS[input.category]} texts to ${AUDIENCE_WORDS[missing]}. Add them in Set up business texting.`);
  }

  if (!input.reply) {
    const suppression = blockingSuppression(await activeSuppressions(ctx, input.companyId, input.channel, address), input.category);
    if (suppression) {
      return no(
        "suppressed",
        suppression.reason === "stop_keyword" || suppression.reason === "provider_block"
          ? "This number replied STOP, so it gets no texts from this business until it replies START."
          : `This ${input.channel === "sms" ? "number" : "address"} is on the do-not-contact list${suppression.scope === "all" ? "" : ` for ${CATEGORY_WORDS[suppression.scope as Category]} messages`}.`,
      );
    }

    const permission = input.requestedCode || (await personsOwnReply(ctx, input, address, route?.kind ?? null)) ? null : await permissionAnswer(ctx, input, address);
    if (permission) return permission;
  }

  // Marketing email must carry the company's postal address in its footer. Checked when it's planned and again as it goes;
  // nobody else's address ever stands in for a missing one.
  if (input.channel === "email" && input.category === "marketing" && !(await marketingAddress(ctx, input.companyId))) return no("sender_not_ready", MARKETING_ADDRESS_MISSING);

  // Sending hours, on the recipient's own clock (lib/messaging/recipientTime.ts). Selestial's floor: no texts to
  // people outside the company from 9 PM to 8 AM their time. The company's own quiet hours can narrow that further,
  // never widen it. A reply to STOP/HELP/START and something the person asked for themselves go at once. Texts to
  // the company's own cleaners about their work follow only the company's quiet hours, when it applies them to work texts.
  if (!input.reply && !input.requestedCode) {
    const quiet = profile.messaging.quietHours;
    const people: Recipient[] = input.recipient ? [input.recipient] : (await recipientsAt(ctx, input.companyId, input.channel, address)).map((row) => ({ kind: row.kind, id: row.id }));
    const teamWork = input.category === "operational" && people.length > 0 && people.every((row) => row.kind === "cleaner");
    // Answering someone who wrote in the last two hours isn't an unprompted text: the floor doesn't hold it.
    const conversation = input.channel === "sms" ? await conversationAt(ctx, input.companyId, address) : null;
    // Marketing is never an answer to anyone: it always waits for the floor (platform review P4-025).
    const answering = input.category !== "marketing" && conversation?.lastInboundAt !== undefined && input.now - conversation.lastInboundAt < ANSWERING_WINDOW_MS;
    const zone = (await recipientTimezone(ctx, input.companyId, people)) ?? company.timezone;
    const waits: number[] = [];
    if (input.channel === "sms" && !teamWork && !answering) {
      const until = quietUntil(input.now, zone, SENDING_FLOOR);
      if (until !== null) waits.push(until);
    }
    if (quiet && (input.category !== "operational" || quiet.appliesToOperational)) {
      const until = quietUntil(input.now, zone, quiet);
      if (until !== null) waits.push(until);
    }
    if (waits.length) {
      const until = Math.max(...waits);
      const theirs = zone === company.timezone ? "" : " their time";
      return no("quiet_hours", `It is within quiet hours for this person (no texts 9 PM to 8 AM their time). It can go at ${clock(until, zone)}${theirs}.`, until);
    }
  }

  // One customer, one conversation at a time across agents (agent autonomy, workstream 7). An agent's promotion waits
  // while the customer has an unresolved complaint or recovery case, and while another agent's promotion is recent.
  if (input.category === "marketing" && input.agent) {
    if (input.recipient?.kind === "customer") {
      const customerId = ctx.db.normalizeId("customers", input.recipient.id);
      const concerns = customerId ? await openConcernsFor(ctx, input.companyId, customerId) : null;
      if (concerns && concerns.count > 0) return no("open_case", `${concernWords(concerns)} It is checked again daily.`, input.now + DAY);
    }
    const other = await recentPromotionByAnother(ctx, input.companyId, input.channel, address, input.agent, input.now, input.messageId);
    if (other) return no("agent_overlap", `${AGENT_PROFILES[other.agent].name} sent this person a promotional message ${Math.max(1, Math.round((input.now - other.at) / (60 * MINUTE)))} hours ago. This one can go after ${clock(other.at + OVERLAP_MS, company.timezone)}.`, other.at + OVERLAP_MS);
  }

  if (input.category === "marketing" || input.category === "recruiting") {
    const limit = input.category === "marketing" ? profile.messaging.frequency.marketingPerWeek : profile.messaging.frequency.recruitingPerWeek;
    const sent = await countThisWeek(ctx, input.companyId, input.channel, address, input.category, input.now, input.messageId);
    if (sent >= limit) {
      return no("frequency", `This person already has ${sent} ${CATEGORY_WORDS[input.category]} ${sent === 1 ? "message" : "messages"} in the last 7 days. The company allows ${limit} a week.`);
    }
  }
  return { ok: true };
}

export const MARKETING_ADDRESS_MISSING = "Marketing email must show your business mailing address. Add it in Booking › Booking rules, then send this again.";

/** The mailing address the company gave for its email footers, or null. */
export async function marketingAddress(ctx: Ctx, companyId: Id<"companies">): Promise<string | null> {
  const row = await ctx.db
    .query("bookingSettings")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
  return row?.profile.mailingAddress?.trim() || null;
}

/**
 * A person on the team answering, themselves, in a conversation that is already in the company's own Quo or HighLevel
 * account, with someone who is on no record here. Selestial holds no permission for them because it doesn't know them; the
 * person could send the same words from Quo or HighLevel. An agent never writes to someone it doesn't know, a stranger with
 * no conversation can't be texted this way, and a STOP was checked before this.
 */
async function personsOwnReply(ctx: Ctx, input: PolicyInput, address: string, via: "native" | "quo" | "highlevel" | null): Promise<boolean> {
  if (input.origin !== "manual" || input.category !== "operational" || input.agent || input.recipient || (via !== "quo" && via !== "highlevel")) return false;
  if (!(await conversationAt(ctx, input.companyId, address))) return false;
  return (await recipientsAt(ctx, input.companyId, "sms", address)).length === 0;
}

/** How long after a client's last text an answer to it needs no permission on record. */
export const ANSWER_CLIENT_MS = 14 * DAY;
/** The agents that answer clients' texts. Retention's and the others' messages are their own idea, not an answer. */
const ANSWERS_CLIENTS: readonly Agent[] = ["customer-care", "sales"];

/**
 * An answer to a client who texted the company in the last two weeks, by the agent or the person whose conversation it is
 * (the Owner's choice, December 30, 2026). Writing first asks for an answer; it isn't agreement to anything else, so
 * nothing is recorded, other work texts and all marketing still need permission, and a choice they made (a withdrawal, a
 * STOP) always stands.
 */
async function answersTheirText(ctx: Ctx, input: PolicyInput, address: string, recipients: Recipient[]): Promise<boolean> {
  if (input.channel !== "sms" || input.category !== "operational" || !recipients.every((row) => row.kind === "customer")) return false;
  if (input.origin !== "manual" && !(input.origin === "agent" && input.agent && ANSWERS_CLIENTS.includes(input.agent))) return false;
  const wrote = (await conversationAt(ctx, input.companyId, address))?.lastInboundAt;
  return wrote !== undefined && input.now - wrote < ANSWER_CLIENT_MS;
}

async function permissionAnswer(ctx: Ctx, input: PolicyInput, address: string): Promise<PolicyAnswer | null> {
  const what = `${CATEGORY_WORDS[input.category]} ${CHANNEL_WORDS[input.channel]}`;
  let recipients: Recipient[];
  if (input.recipient) recipients = [input.recipient];
  else recipients = (await recipientsAt(ctx, input.companyId, input.channel, address)).map((row) => ({ kind: row.kind, id: row.id }));
  if (recipients.length === 0) return no("no_permission", `Nobody in the record has this ${input.channel === "sms" ? "number" : "address"}, so there is no permission to send ${what}.`);
  const answering = await answersTheirText(ctx, input, address, recipients);
  // When several people share an address, every one of them must have agreed: one person's withdrawal stands.
  for (const recipient of recipients) {
    const row = await currentPermission(ctx, input.companyId, recipient, input.channel, input.category);
    // Nobody has recorded a choice of theirs, and they wrote first.
    if (answering && (!row || row.source === "import")) continue;
    if (row?.status === "withdrawn" && row.numberChanged) return no("no_permission", "This person's phone number changed, and they haven't agreed to texts on the new one yet.");
    if (!row || row.status !== "granted") return no("no_permission", `There is no recorded permission to send ${what} to this person.`);
    if (row.source === "import") return no("no_permission", `There is no recorded permission to send ${what} to this person. An imported contact is not permission.`);
    if (input.channel === "sms" && input.category === "marketing" && !row.disclosureId && !row.disclosureText) {
      return no("no_permission", "Marketing texts need the exact wording the person agreed to, and none is recorded.");
    }
  }
  return null;
}

/** How long one agent's promotion holds another agent's to the same person. */
export const OVERLAP_MS = 48 * 60 * MINUTE;

/** The most recent promotional message another agent sent this address inside the overlap window, if any. */
async function recentPromotionByAnother(ctx: Ctx, companyId: Id<"companies">, channel: Channel, address: string, agent: Agent, now: number, except?: Id<"messages">): Promise<{ agent: Agent; at: number } | null> {
  const rows = await ctx.db
    .query("sendIntents")
    .withIndex("by_company_address_category_at", (q) => q.eq("companyId", companyId).eq("channel", channel).eq("address", address).eq("category", "marketing").gt("at", now - OVERLAP_MS))
    .order("desc")
    .take(20);
  for (const row of rows) {
    if (row.messageId === except || !row.agent || row.agent === agent) continue;
    const message = await ctx.db.get(row.messageId);
    if (message && COUNTED.includes(message.status)) return { agent: row.agent, at: row.at };
  }
  return null;
}

async function countThisWeek(ctx: Ctx, companyId: Id<"companies">, channel: Channel, address: string, category: Category, now: number, except?: Id<"messages">): Promise<number> {
  const rows = await ctx.db
    .query("sendIntents")
    .withIndex("by_company_address_category_at", (q) => q.eq("companyId", companyId).eq("channel", channel).eq("address", address).eq("category", category).gt("at", now - WEEK))
    .take(100);
  let count = 0;
  for (const row of rows) {
    if (row.messageId === except) continue;
    const message = await ctx.db.get(row.messageId);
    if (message && COUNTED.includes(message.status)) count += 1;
  }
  return count;
}

export type Explained = { channel: Channel; category: Category; address: string | null; answer: PolicyAnswer };

/** What would happen now if a person sent each kind of message to this recipient by hand. For the screens. */
export async function explainRecipient(ctx: Ctx, companyId: Id<"companies">, recipient: Recipient, now = Date.now()): Promise<Explained[]> {
  const record = await recipientRecord(ctx, companyId, recipient);
  const out: Explained[] = [];
  for (const channel of CHANNELS) {
    const address = record ? (channel === "sms" ? record.phone : record.email) : null;
    for (const category of CATEGORIES) {
      const answer = await checkSend(ctx, { companyId, channel, to: address ?? "", recipient, category, origin: "manual", now });
      out.push({ channel, category, address, answer });
    }
  }
  return out;
}
