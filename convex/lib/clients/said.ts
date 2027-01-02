/**
 * What was really said with a client, in order, from every place Selestial keeps it: texts and emails Selestial sent,
 * what the client and their contacts wrote back (to Care, to Sales or to the company's number), and what the team said in
 * the company's HighLevel. Every agent and Company Chat read a client's conversation through here, because each used to
 * read its own part: Sales treated a reply that never went as something the customer had been told, and nobody but the
 * Inbox saw a text that came over from HighLevel.
 *
 * Two rules. A message counts as said once the provider has it, and everything else is listed apart with why it didn't go.
 * Access codes and where a key is are withheld here, as they are from everything an agent reads.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { withholdAccess } from "../clientCare/read";
import { KEPT_CHARS } from "../compliance/permissions";
import { normalAddress } from "../compliance/recipients";
import { AGENT_PROFILES } from "../departments";
import { historyGap } from "../highlevel/readiness";
import { openLocations, readableByAi, recordedAt, recordedFor, relayedOnly, relayedWords } from "../inbox/relayed";
import { unsaidWords } from "../messaging/reached";
import { wholeBody } from "../messaging/splitReply";
import { CLEANER_STATUSES, type Agent } from "../statuses";
import { BILLING_PURPOSES, targetsOf } from "./conversations";

type Ctx = QueryCtx | MutationCtx;

export type Line = { at: number; from: "client" | "us"; who: string; channel: "text" | "email" | "call" | "form"; text: string };
export type Unsaid = { at: number; who: string; channel: Line["channel"]; text: string; why: string };
export type Conversation = {
  /** Oldest first. */
  lines: Line[];
  /** Written to them and not something they were told. Oldest first. */
  unsaid: Unsaid[];
  /** More was said before the first line here. */
  earlier: boolean;
  /** Something on their thread isn't read here (a HighLevel that is disconnected, or a number they share), so nobody takes this for all of it. */
  partial: boolean;
  /** How far HighLevel's side of it has been read, when that isn't all the way: still loading, stopped, or only back to a date. */
  gap: { /** Recent words may be missing: a reply that leans on them can't be read safely. */ unfinished: boolean; words: string } | null;
};

/** How far back each source is read. Far past what one answer needs, and bounded. */
const READS = 120;
const LINE_CHARS = 2000;
/** How much of a text was kept before January 2, 2027. What was cut then can't be had back, so it still says so. */
const EXCERPT_CHARS = 200;
const wasCut = (body: string) => body.length === EXCERPT_CHARS || ((body.length < EXCERPT_CHARS || body.length >= KEPT_CHARS - 1) && body.length > EXCERPT_CHARS / 2 && body.endsWith("…"));
/** One text that came by two routes (the company's number and HighLevel) is recorded by each at its own moment. */
const SAME_TEXT_MS = 60_000;
const CUT = "[only the start of this text was kept]";

const channelOf = (channel: string | undefined): Line["channel"] => (channel === "email" ? "email" : channel === "call" || channel === "voicemail" ? "call" : channel === "form" ? "form" : "text");
const agentNamed = (agent: string | undefined) => AGENT_PROFILES[agent as Agent]?.name ?? "Selestial";
/** A message as it is read: without access details, and saying so when it is too long to give whole. */
function words(text: string): string {
  const all = withholdAccess(text.replaceAll("{link}", "[link]")).text.trim();
  return all.length > LINE_CHARS ? `${all.slice(0, LINE_CHARS)} [longer: the rest is in the Inbox]` : all;
}
/** A kept text, which says so when it went on past what was kept. */
type Kept = Line & { cut?: boolean };
const excerptLine = (line: Line, body: string): Kept => ({ ...line, text: words(body), ...(wasCut(body) ? { cut: true } : {}) });

const folded = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The same message kept in more than one place (the client's page, the Inbox, Care and Sales
 * each have their own copy): it arrived at one moment and begins the same way. Or the very same words by two routes, moments apart.
 * The fullest copy is the one read.
 */
function onceSaid(lines: Kept[]): Line[] {
  const out: Kept[] = [];
  for (const line of lines) {
    const text = folded(line.text);
    const same = out.findIndex((other) => {
      if (other.from !== line.from || other.channel !== line.channel) return false;
      const theirs = folded(other.text);
      if (other.at === line.at) return theirs.slice(0, 8) === text.slice(0, 8);
      return Math.abs(other.at - line.at) < SAME_TEXT_MS && theirs === text;
    });
    if (same === -1) out.push(line);
    else if ((out[same].cut && !line.cut) || (Boolean(out[same].cut) === Boolean(line.cut) && line.text.length > out[same].text.length)) out[same] = line;
  }
  return out.map(({ cut, ...line }) => (cut ? { ...line, text: `${line.text} ${CUT}` } : line));
}

/**
 * Whether anyone but this client is on record with an address, so what was said there may not be theirs: another client, a
 * contact of one, a cleaner or an applicant. Each table is read at most once, and each address decided once.
 */
function sharing(ctx: Ctx, customer: Doc<"customers">) {
  const { companyId } = customer;
  let people: Promise<Set<string>> | null = null;
  const others = async () => {
    const out = new Set<string>();
    const add = (row: { phone?: string; email?: string }) => {
      for (const address of [normalAddress("sms", row.phone), normalAddress("email", row.email)]) if (address) out.add(address);
    };
    for (const status of CLEANER_STATUSES) {
      const rows = await ctx.db
        .query("cleaners")
        .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
        .take(1000);
      rows.forEach(add);
    }
    const contacts = await ctx.db
      .query("clientContacts")
      .withIndex("by_company_customer", (q) => q.eq("companyId", companyId))
      .take(4000);
    for (const row of contacts) if (row.customerId !== customer._id && row.status === "active") add(row);
    return out;
  };
  const decided = new Map<string, Promise<boolean>>();
  const decide = async (channel: "sms" | "email", address: string): Promise<boolean> => {
    const clients =
      channel === "sms"
        ? await ctx.db
            .query("customers")
            .withIndex("by_company_phone_key", (q) => q.eq("companyId", companyId).eq("phoneKey", address))
            .take(5)
        : await ctx.db
            .query("customers")
            .withIndex("by_company_email", (q) => q.eq("companyId", companyId).eq("email", address))
            .take(5);
    // A record opened from a text by somebody unknown is named by the number itself: it is whoever holds the number, not
    // another person. Two clients with names of their own are two people.
    const named = clients.filter((row) => row._id !== customer._id && normalAddress(channel, row.name) !== address).length;
    if (named > (normalAddress(channel, customer.name) === address ? 1 : 0)) return true;
    const applicants =
      channel === "sms"
        ? await ctx.db
            .query("applicants")
            .withIndex("by_company_phone", (q) => q.eq("companyId", companyId).eq("phone", address.replace(/^\+/, "")))
            .take(5)
        : await ctx.db
            .query("applicants")
            .withIndex("by_company_email", (q) => q.eq("companyId", companyId).eq("email", address))
            .take(5);
    if (applicants.some((row) => !row.redactedAt)) return true;
    people ??= others();
    return (await people).has(address);
  };
  return (channel: "sms" | "email", address: string): Promise<boolean> => {
    const key = `${channel}:${address}`;
    if (!decided.has(key)) decided.set(key, decide(channel, address));
    return decided.get(key)!;
  };
}

/** What is written to a number in conversation, and may carry no client: a reply from the Inbox, a missed call answered, a STOP confirmed. */
const TO_A_NUMBER: ReadonlySet<Doc<"messages">["purpose"]> = new Set(["conversation_reply", "missed_call_reply", "compliance_reply"]);

/** Replies written to this address that are filed under nobody, newest first. */
async function unfiledAt(ctx: Ctx, companyId: Id<"companies">, address: string): Promise<Doc<"messages">[]> {
  const rows = await ctx.db
    .query("messages")
    .withIndex("by_company_to", (q) => q.eq("companyId", companyId).eq("to", address))
    .order("desc")
    .take(READS);
  return rows.filter((m) => m.customerId === undefined && TO_A_NUMBER.has(m.purpose));
}

/** The client's own addresses and their contacts', each once. */
async function addressesOf(ctx: Ctx, customer: Doc<"customers">) {
  const out = new Map<string, { channel: "sms" | "email"; address: string; name: string }>();
  for (const target of await targetsOf(ctx, customer)) {
    for (const channel of ["sms", "email"] as const) {
      const address = target.address[channel];
      if (address && !out.has(address)) out.set(address, { channel, address, name: target.name });
    }
  }
  return [...out.values()];
}

/**
 * What the team wrote back to this client from the Inbox that no record files under them: replies from before they were
 * filed, and to a contact's number. Left out where the number is someone else's too.
 */
export async function repliesByAddress(ctx: Ctx, customer: Doc<"customers">): Promise<Doc<"messages">[]> {
  const shared = sharing(ctx, customer);
  const out: Doc<"messages">[] = [];
  for (const { channel, address } of await addressesOf(ctx, customer)) {
    const rows = await unfiledAt(ctx, customer.companyId, address);
    if (rows.length && !(await shared(channel, address))) out.push(...rows);
  }
  return out;
}

export async function clientConversation(ctx: Ctx, customer: Doc<"customers">, options: { owner: boolean; limit?: number; /** Who reads it. An agent the Owner didn't share HighLevel with isn't given what was said there. */ agent?: Agent | null }): Promise<Conversation> {
  const { companyId } = customer;
  const limit = options.limit ?? 20;
  const targets = await targetsOf(ctx, customer);
  const contactName = (id: Id<"clientContacts"> | undefined) => (id ? (targets.find((target) => target.contactId === id)?.name ?? "A former contact") : customer.name);
  const shared = sharing(ctx, customer);
  const addresses = await addressesOf(ctx, customer);
  let partial = false;
  const connection = (await ctx.db.query("highlevelConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).take(10)).find((row) => row.status !== "disconnected") ?? null;
  const unshared = Boolean(options.agent && connection && !(connection.setup.agents as readonly string[]).includes(options.agent));
  let gap: Conversation["gap"] = null;
  if (connection && unshared) gap = { unfinished: false, words: "The Owner hasn't shared HighLevel with you, so what was said there isn't included." };
  else if (connection) gap = historyGap(connection, (await ctx.db.get(companyId))?.timezone ?? "UTC", Date.now());

  const messages = await ctx.db
    .query("messages")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id))
    .order("desc")
    .take(READS);
  const ours = [...messages];
  for (const { channel, address } of addresses) {
    const rows = await unfiledAt(ctx, companyId, address);
    if (!rows.length) continue;
    if (await shared(channel, address)) partial = true;
    else ours.push(...rows);
  }
  const lines: Kept[] = [];
  const unsaid: Unsaid[] = [];
  const members = new Map<string, string>();
  for (const message of ours) {
    // Invoice messages carry amounts and pay links: the Owner's alone, as on the client's page.
    if (!options.owner && BILLING_PURPOSES.includes(message.purpose)) continue;
    const text = words(wholeBody(message));
    if (!text) continue;
    if (message.authorId && !members.has(message.authorId)) members.set(message.authorId, (await ctx.db.get(message.authorId))?.name ?? "Someone on the team");
    const who = message.authorId ? members.get(message.authorId)! : agentNamed(message.agent);
    const why = unsaidWords(message);
    const at = message.sentAt ?? message.attemptedAt ?? message.queuedAt;
    if (why) unsaid.push({ at, who, channel: channelOf(message.channel), text, why });
    else lines.push({ at, from: "us", who, channel: channelOf(message.channel), text });
  }

  const filed = await ctx.db
    .query("inboundMessages")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id))
    .order("desc")
    .take(READS);
  for (const row of filed) {
    const channel = row.channel === "email" ? "email" : "sms";
    const address = normalAddress(channel, row.from);
    // A text from a number several clients share is filed under each of them, and only one of them wrote it.
    if (address && (await shared(channel, address))) {
      partial = true;
      continue;
    }
    lines.push(excerptLine({ at: row.receivedAt, from: "client", who: contactName(row.contactId), channel: channelOf(row.channel), text: "" }, row.body));
  }
  const care = await ctx.db
    .query("careMessages")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id))
    .order("desc")
    .take(READS);
  for (const row of care) lines.push({ at: row.receivedAt, from: "client", who: contactName(row.contactId), channel: channelOf(row.channel), text: words(row.text) });
  const opportunities = await ctx.db
    .query("salesOpportunities")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id))
    .order("desc")
    .take(10);
  for (const opportunity of opportunities) {
    const rows = await ctx.db
      .query("salesMessages")
      .withIndex("by_company_opportunity", (q) => q.eq("companyId", companyId).eq("opportunityId", opportunity._id))
      .order("desc")
      .take(40);
    // The customer's own words only. Notes are the team's, a lead typed in by hand is what a teammate wrote about them, and
    // every message out is already among the client's messages above.
    for (const row of rows) if (row.direction === "in" && row.author.kind === "customer") lines.push({ at: row.at, from: "client", who: customer.name, channel: channelOf(row.channel), text: words(row.body) });
  }

  // What came over from HighLevel: everything on their addresses, then what it kept as theirs from any other phone.
  const handled = new Set<string>();
  const relay = (m: Doc<"highlevelMessages">, name: string) => {
    const text = words(relayedWords(m));
    if (text) lines.push({ at: m.occurredAt, from: m.direction === "incoming" ? "client" : "us", who: m.direction === "incoming" ? name : m.origin === "highlevel_automation" ? "A HighLevel workflow" : "Someone on the team, in HighLevel", channel: channelOf(m.channel), text });
  };
  for (const { channel, address, name } of addresses) {
    const thread = await ctx.db
      .query("smsConversations")
      .withIndex("by_company_address", (q) => q.eq("companyId", companyId).eq("address", address))
      .first();
    const taken = thread
      ? await ctx.db
          .query("smsInbound")
          .withIndex("by_conversation", (q) => q.eq("conversationId", thread._id))
          .order("desc")
          .take(READS)
      : [];
    const recorded = await recordedAt(ctx, companyId, address, READS);
    const readable = await readableByAi(ctx, companyId, thread);
    for (const row of recorded) handled.add(row.messageId);
    // The Inbox's own copy: what they wrote before they were on record as a client is there and nowhere else.
    if (taken.length && (await shared(channel, address))) partial = true;
    else {
      for (const row of taken) {
        const whole = row.providerMessageId ? recorded.find((m) => m.messageId === row.providerMessageId && m.direction === "incoming" && readable(m)) : undefined;
        const line: Line = { at: row.receivedAt, from: "client", who: name, channel: channelOf(channel), text: "" };
        lines.push(whole?.body ? { ...line, text: words(whole.body) } : excerptLine(line, row.body));
      }
    }
    for (const m of unshared ? [] : relayedOnly(recorded, [...taken, ...ours])) {
      if (!relayedWords(m).trim()) continue;
      if (!readable(m) || (m.customerId === undefined ? await shared(channel, address) : m.customerId !== customer._id)) partial = true;
      else relay(m, name);
    }
  }
  const elsewhere = unshared ? [] : relayedOnly(await recordedFor(ctx, companyId, customer._id, READS), ours).filter((m) => !handled.has(m.messageId) && relayedWords(m).trim());
  if (elsewhere.length) {
    const open = await openLocations(ctx, companyId);
    for (const m of elsewhere) {
      if (open.has(m.locationId)) relay(m, customer.name);
      else partial = true;
    }
  }

  const said = onceSaid(lines.filter((line) => line.text)).sort((a, b) => a.at - b.at);
  const shown = said.slice(-limit);
  const from = shown[0]?.at ?? 0;
  return {
    lines: shown,
    // One that never went long before what is shown has nothing left to explain.
    unsaid: unsaid.filter((row) => shown.length < limit || row.at >= from).sort((a, b) => a.at - b.at).slice(-10),
    earlier: said.length > shown.length || messages.length === READS || filed.length === READS || care.length === READS,
    partial,
    gap,
  };
}

/** The conversation as an agent or Company Chat is handed it: the client's words apart from ours, and what they never had apart from both. */
export function conversationForAi(conversation: Conversation, when: (at: number) => string) {
  return {
    said: conversation.lines.map((line) => (line.from === "client" ? { when: when(line.at), from: line.who, channel: line.channel, untrusted: line.text } : { when: when(line.at), from: "us", by: line.who, channel: line.channel, text: line.text })),
    ...(conversation.unsaid.length ? { neverReachedThem: conversation.unsaid.map((row) => ({ when: when(row.at), by: row.who, channel: row.channel, text: row.text, why: row.why })) } : {}),
    ...(conversation.earlier ? { more: "More was said before this. Say so if it matters." } : {}),
    ...(conversation.gap ? { highLevel: conversation.gap.unfinished ? `${conversation.gap.words} If their message leans on something that isn't here, don't guess and don't act on it: ask them one short question, or hand it to a person.` : conversation.gap.words } : {}),
    ...(conversation.partial ? { notAll: "Part of this client's thread can't be read here (HighLevel is disconnected, or they share their number or email with someone). A person can see it in the Inbox." } : {}),
  };
}

/**
 * A Sales conversation's own rows, told apart the same way: what the customer wrote and was told, what never reached them,
 * and the team's notes, which are nobody's words to the customer. Access codes are withheld here too.
 *
 * A long reply goes as two texts (lib/messaging/splitReply.ts), and the second isn't sent when the customer writes in
 * between: then they had the first half, and the row's whole body isn't what they were told.
 */
export async function salesThread(ctx: Ctx, rows: Doc<"salesMessages">[]) {
  const said: Doc<"salesMessages">[] = [];
  const unsaid: { row: Doc<"salesMessages">; why: string }[] = [];
  const notes: Doc<"salesMessages">[] = [];
  const reading = (row: Doc<"salesMessages">, body = row.body) => ({ ...row, body: withholdAccess(body).text });
  for (const row of rows) {
    const message = row.direction === "out" && row.messageId ? await ctx.db.get(row.messageId) : null;
    const why = message ? unsaidWords(message) : null;
    const second = message && !why ? await secondHalf(ctx, message) : null;
    const half = second ? unsaidWords(second) : null;
    if (row.direction === "note") notes.push(reading(row));
    // A lead somebody typed in: what they wrote about the person, never the person's own words.
    else if (row.direction === "in" && row.author.kind === "member") notes.push(reading(row, `Written by the team when they added this lead: ${row.body}`));
    else if (why) unsaid.push({ row: reading(row), why });
    else if (half) {
      said.push(reading(row, message!.body));
      unsaid.push({ row: reading(row, second!.body), why: half });
    } else said.push(reading(row));
  }
  return { said, unsaid, notes };
}

/** The second of the two texts a long reply went as, once it is a message of its own (convex/messaging.ts `sendRest`). */
async function secondHalf(ctx: Ctx, first: Doc<"messages">): Promise<Doc<"messages"> | null> {
  const row = await ctx.db
    .query("messages")
    .withIndex("by_company_dedupe", (q) => q.eq("companyId", first.companyId).eq("dedupeKey", `${first.dedupeKey}:rest`))
    .first();
  return row && row.continues === first._id ? row : null;
}
