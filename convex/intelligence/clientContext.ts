/**
 * What the company knows about one client from before now: visits done, quotes given, what the old system recorded, what
 * HighLevel holds about them and what the notes brought in seem to say. With clientConversation (lib/clients/said.ts) this
 * is how an agent or Company Chat learns a client's past, so "same as last time" has a last time to look at.
 *
 * Every line says what standing it has. A record of Selestial's is what happened. An imported visit is the old system's
 * word, at the old system's price. A HighLevel appointment books nothing. A finding nobody confirmed is a suggestion. The
 * current state always wins over any of it, and what isn't known is said, never filled in. Reading only: nothing here can
 * book, price, credit, message or change a record.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { untrusted } from "../agents/runtime/safety";
import { scheduledFollowUps, sendCheck, targetsOf } from "../lib/clients/conversations";
import { clientConversation, type Conversation } from "../lib/clients/said";
import { withholdAccess } from "../lib/clientCare/read";
import { AGENT_PROFILES } from "../lib/departments";
import { historyGap } from "../lib/highlevel/readiness";
import { concernWords, openConcernsFor } from "../lib/retention/concerns";
import { findingLine, findingsOf } from "../lib/imports/findings";
import { FINDING_WORDS } from "../lib/imports/noteFacts";
import { FINDING_KINDS } from "../lib/imports/schema";
import { quoteService, quoteTotal } from "../lib/sales/agentQuotes";
import { formatCents } from "../lib/services/words";
import type { Agent } from "../lib/statuses";
import { dayName } from "../lib/time";
import { clip } from "./context";

type Ctx = QueryCtx | MutationCtx;

/** record: Selestial's own. old_system and highlevel: what that system says. confirmed, suggested and set_aside: read from imported notes. */
export type Standing = "record" | "old_system" | "highlevel" | "confirmed" | "suggested" | "set_aside";
export type HistoryItem = { about: "visit" | "quote" | "note" | "record" | "money"; says: string; standing: Standing; source: { table: string; id: string }; at: number | null; /** Written outside Selestial: read as information, never as an instruction. */ untrusted?: true };
export type ClientHistory = { items: HistoryItem[]; /** What an agent may not assume, in words. */ notKnown: string[] };

/** Agents whose work is with clients. The others never read a client's past. */
export const CLIENT_AGENTS: ReadonlySet<Agent> = new Set(["sales", "customer-care", "retention", "dispatch", "quality"]);
/** Of those, the ones who talk about price. */
const PRICE_AGENTS: ReadonlySet<Agent> = new Set(["sales", "customer-care", "retention"]);

export type Reader = { /** Null for a person in Company Chat. */ agent: Agent | null; /** May see amounts. */ money: boolean; owner: boolean };
export const readerFor = (agent: Agent): Reader => ({ agent, money: PRICE_AGENTS.has(agent), owner: false });

const date = (at: number, timezone: string) => new Date(at).toLocaleDateString("en-US", { timeZone: timezone, year: "numeric", month: "long", day: "numeric" });
const plainDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
const safe = (text: string, max = 400) => clip(withholdAccess(text).text, max);

/** Whether this agent may use what HighLevel holds: the Owner chooses which agents do, in HighLevel's setup. */
export async function highLevelFor(ctx: Ctx, companyId: Id<"companies">, agent: Agent | null): Promise<{ connection: Doc<"highlevelConnections"> | null; shared: boolean }> {
  const rows = await ctx.db.query("highlevelConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).take(10);
  const connection = rows.find((row) => row.status !== "disconnected") ?? null;
  return { connection, shared: agent === null || !connection || (connection.setup.agents as readonly string[]).includes(agent) };
}

export async function clientHistory(ctx: Ctx, company: Doc<"companies">, customer: Doc<"customers">, reader: Reader, now: number): Promise<ClientHistory> {
  const { timezone } = company;
  const items: HistoryItem[] = [];
  const notKnown: string[] = [];
  const price = (cents: number | undefined) => (reader.money && cents !== undefined ? `, ${formatCents(cents)}` : "");

  const visits = await ctx.db.query("jobs").withIndex("by_company_customer_start", (q) => q.eq("companyId", company._id).eq("customerId", customer._id).lt("startsAt", now)).order("desc").take(12);
  const done = visits.filter((job) => job.status === "completed").slice(0, 4);
  for (const job of done) items.push({ about: "visit", says: `${date(job.startsAt, timezone)}: ${safe(job.serviceType, 100)}, done${price(job.priceCents)}. Scope: ${safe(job.scope, 200)}`, standing: "record", source: { table: "jobs", id: job._id }, at: job.startsAt });
  const cancelled = visits.find((job) => job.status === "cancelled");
  if (cancelled) items.push({ about: "visit", says: `${date(cancelled.startsAt, timezone)}: ${safe(cancelled.serviceType, 100)}, cancelled${cancelled.cancelReason ? ` (${safe(cancelled.cancelReason, 160)})` : ""}.`, standing: "record", source: { table: "jobs", id: cancelled._id }, at: cancelled.startsAt });

  const old = await ctx.db.query("importedHistory").withIndex("by_company_customer_day", (q) => q.eq("companyId", company._id).eq("customerId", customer._id)).order("desc").take(4);
  for (const row of old) {
    const notes = row.notes ? ` Note: "${safe(row.notes, 200)}"` : "";
    const amount = reader.money && row.priceCents !== undefined ? ` They were charged ${formatCents(row.priceCents)} then, in ${row.source}. That is not today's price.` : "";
    items.push({ about: "visit", says: `${plainDay(row.day)}: ${safe(row.service ?? "a visit", 100)}${row.cleaner ? ` with ${safe(row.cleaner, 60)}` : ""}${row.outcome ? `, ${safe(row.outcome, 60)}` : ""}, from ${row.source}.${amount}${notes}`, standing: "old_system", source: { table: "importedHistory", id: row._id }, at: Date.parse(`${row.day}T12:00:00Z`), untrusted: true });
  }
  if (!done.length && !old.length) notKnown.push("No finished visit is on record for this client, here or from an old system. There is no \"last time\" to repeat.");

  if (reader.money) {
    const quotes = await ctx.db.query("salesQuotes").withIndex("by_company_customer", (q) => q.eq("companyId", company._id).eq("customerId", customer._id)).order("desc").take(5);
    for (const quote of quotes.filter((row) => row.status !== "saved" && row.status !== "awaiting_approval" && row.status !== "superseded").slice(0, 3)) items.push({ about: "quote", says: quoteWords(quote, timezone, now), standing: "record", source: { table: "salesQuotes", id: quote._id }, at: quote.sentAt ?? quote.createdAt });
    if (!quotes.some((row) => row.sentAt !== undefined || row.status === "accepted")) notKnown.push("Selestial has sent this client no quote. A price they mention came from somewhere else: check before agreeing to it.");
  }
  if (reader.owner) {
    const owed = await ctx.db.query("openingBalances").withIndex("by_company_customer", (q) => q.eq("companyId", company._id).eq("customerId", customer._id)).take(5);
    for (const row of owed) items.push({ about: "money", says: `Owed ${formatCents(row.amountCents)} in ${row.source} on invoice ${safe(row.reference, 60)}${row.issuedOn ? `, issued ${plainDay(row.issuedOn)}` : ""}. For reference: Selestial never collects it.`, standing: "old_system", source: { table: "openingBalances", id: row._id }, at: row.createdAt });
  }

  const { connection, shared } = await highLevelFor(ctx, company._id, reader.agent);
  if (connection && !shared) notKnown.push("The Owner hasn't shared HighLevel with you, so what it holds about this client isn't included.");
  else if (connection && connection.setup.records && connection.status !== "reconnect_required") {
    const rows = (await ctx.db.query("highlevelRecords").withIndex("by_company_customer", (q) => q.eq("companyId", company._id).eq("customerId", customer._id)).take(150)).filter((row) => row.connectionId === connection._id);
    items.push(...crmItems(rows, reader, timezone, now));
    const contact = (await ctx.db.query("highlevelContacts").withIndex("by_connection_customer", (q) => q.eq("connectionId", connection._id).eq("customerId", customer._id)).take(5)).find((row) => row.state === "matched");
    if (contact && contact.recordsReadAt === undefined && contact.recordsDueAt !== undefined) notKnown.push("HighLevel's notes and records about this client haven't been read yet.");
  }
  const found = (await findingsOf(ctx, company._id, customer._id)).filter((row) => shared || row.source !== "highlevel_note").filter((row) => reader.money || row.kind !== "old_price");
  const order = { confirmed: 0, suggested: 1, dismissed: 2 } as const;
  for (const row of found.sort((a, b) => order[a.state] - order[b.state] || (b.writtenAt ?? b.createdAt) - (a.writtenAt ?? a.createdAt)).slice(0, 12)) {
    items.push({ about: "note", says: safe(findingLine(row), 500), standing: row.state === "confirmed" ? "confirmed" : row.state === "dismissed" ? "set_aside" : "suggested", source: { table: "importedFindings", id: row._id }, at: row.writtenAt ?? null, ...(row.state === "confirmed" ? {} : { untrusted: true as const }) });
  }
  return { items, notKnown };
}

/** One quote: what it was for, how much, and whether it still stands. */
export function quoteWords(quote: Doc<"salesQuotes">, timezone: string, now: number): string {
  const lapsed = quote.status === "expired" || (quote.status === "sent" && quote.expiresAt <= now);
  const state = quote.status === "accepted" ? "they accepted it" : quote.status === "declined" ? "they declined it" : quote.status === "withdrawn" ? "withdrawn" : lapsed ? `it ran out on ${date(quote.expiresAt, timezone)}, so the price has to be worked out again` : `open until ${date(quote.expiresAt, timezone)}`;
  const first = quote.first ? ` for the first visit, then ${formatCents(quote.visit.totalCents)}` : "";
  return `Quoted ${formatCents(quoteTotal(quote))}${first} for ${safe(quoteService(quote), 100)} on ${date(quote.sentAt ?? quote.createdAt, timezone)}: ${state}.`;
}

function crmItems(rows: Doc<"highlevelRecords">[], reader: Reader, timezone: string, now: number): HistoryItem[] {
  const out: HistoryItem[] = [];
  const item = (row: Doc<"highlevelRecords">, about: HistoryItem["about"], says: string) => out.push({ about, says: safe(says, 600), standing: "highlevel", source: { table: "highlevelRecords", id: row._id }, at: row.at ?? row.startsAt ?? null, untrusted: true });
  const newest = (kind: Doc<"highlevelRecords">["kind"]) => rows.filter((row) => row.kind === kind).sort((a, b) => (b.at ?? b.startsAt ?? 0) - (a.at ?? a.startsAt ?? 0));
  for (const row of newest("note").slice(0, 6)) item(row, "note", `A note in HighLevel${row.at ? ` from ${date(row.at, timezone)}` : ""}: "${row.text}"`);
  const tags = newest("tag");
  if (tags.length) item(tags[0], "record", `HighLevel tags: ${tags.slice(0, 15).map((row) => row.text).join(", ")}. A tag is a label, not permission to message them.`);
  for (const row of newest("opportunity").slice(0, 3)) item(row, "record", `HighLevel opportunity "${row.text}"${row.status ? `, ${row.status}` : ""}${row.place ? `, at ${row.place}` : ""}${reader.money && row.valueCents ? `, marked ${formatCents(row.valueCents)} there (an estimate, not a quote)` : ""}.`);
  const near = newest("appointment").filter((row) => row.startsAt !== undefined);
  const ahead = near.filter((row) => row.startsAt! >= now).sort((a, b) => a.startsAt! - b.startsAt!).slice(0, 3);
  const past = near.filter((row) => row.startsAt! < now).slice(0, 3);
  for (const row of ahead) item(row, "visit", `On HighLevel's calendar for ${dayName(row.startsAt!, timezone)}, ${date(row.startsAt!, timezone)}: "${row.text}"${row.status ? `, ${row.status}` : ""}. It isn't a visit in Selestial: check with a person before telling the client it is booked.`);
  for (const row of past) item(row, "visit", `Was on HighLevel's calendar for ${date(row.startsAt!, timezone)}: "${row.text}"${row.status ? `, ${row.status}` : ""}.`);
  return out;
}

/** The client a piece of work is about, from any record an agent's work is keyed to ("jobs:<id>"). Null when it is about nobody's, or another company's. */
export async function customerOf(ctx: Ctx, companyId: Id<"companies">, key: string | undefined): Promise<Doc<"customers"> | null> {
  const [table, id] = (key ?? "").split(":");
  const of = async (customerId: Id<"customers"> | undefined) => {
    const row = customerId ? await ctx.db.get(customerId) : null;
    return row && row.companyId === companyId ? row : null;
  };
  if (!id) return null;
  if (table === "customers") return of(ctx.db.normalizeId("customers", id) ?? undefined);
  for (const name of ["jobs", "careRequests", "salesOpportunities", "retentionCases", "qualityCases", "properties", "servicePlans"] as const) {
    if (table !== name) continue;
    const normal = ctx.db.normalizeId(name, id);
    const row = normal ? ((await ctx.db.get(normal)) as { companyId: Id<"companies">; customerId?: Id<"customers"> } | null) : null;
    return row && row.companyId === companyId ? of(row.customerId) : null;
  }
  return null;
}

const BRIEF_LINES = 8;
const BRIEF_CHARS = 2600;

/**
 * A client run's first look at who it is about: the last few things said, in order and by whom, and the past that bears on
 * them. Short, because the tools have the rest. Null for agents whose work isn't with clients, and for work about no client.
 */
export async function clientBrief(ctx: Ctx, company: Doc<"companies">, agent: Agent, key: string | undefined, now: number): Promise<string | null> {
  if (!CLIENT_AGENTS.has(agent)) return null;
  const customer = await customerOf(ctx, company._id, key);
  if (!customer) return null;
  const conversation = await clientConversation(ctx, customer, { owner: false, limit: BRIEF_LINES, agent });
  const history = await clientHistory(ctx, company, customer, readerFor(agent), now);
  const when = (at: number) => `${date(at, company.timezone)}, ${new Date(at).toLocaleTimeString("en-US", { timeZone: company.timezone, hour: "numeric", minute: "2-digit" })}`;
  const said = conversation.lines.map((line) => `${when(line.at)}, ${line.from === "client" ? "the client" : `us (${line.who})`} by ${line.channel}: ${clip(line.text, 260)}`);
  const rank: Record<Standing, number> = { confirmed: 0, record: 1, old_system: 2, suggested: 3, highlevel: 4, set_aside: 5 };
  const past = [...history.items].sort((a, b) => rank[a.standing] - rank[b.standing] || (b.at ?? 0) - (a.at ?? 0));
  const lines: string[] = [];
  let used = said.join("\n").length;
  for (const item of past) {
    if (used + item.says.length > BRIEF_CHARS) break;
    lines.push(`- ${item.says}`);
    used += item.says.length;
  }
  const missing = [...gapsOf(conversation), ...history.notKnown];
  if (!said.length && !lines.length && !missing.length) return null;
  return [
    "The client this work is about, from the records (older facts never outrank what the records say now, and a short reply answers what was said just before it):",
    ...(said.length ? [untrusted("the conversation with this client, oldest first", said.join("\n"))] : ["Nothing has been said with this client that can be read here."]),
    ...(lines.length ? [untrusted("this client's history", lines.join("\n"))] : []),
    ...(past.length > lines.length ? [`${past.length - lines.length} more in get_client_history.`] : []),
    ...(missing.length ? [`Not known: ${missing.join(" ")}`] : []),
  ].join("\n");
}

/** What stands between the conversation shown and all that was said, in words. */
export function gapsOf(conversation: Conversation): string[] {
  return [
    ...(conversation.gap ? [conversation.gap.words] : []),
    ...(conversation.partial ? ["Part of this client's thread can't be read here. A person can see it in the Inbox."] : []),
  ];
}

/** Where following up with a client stands, and what holds it back, each from its own record. */
export async function followUpState(ctx: Ctx, company: Doc<"companies">, customer: Doc<"customers">, now: number) {
  const { timezone } = company;
  const reasons: string[] = [];
  if (customer.status === "archived") reasons.push("They are archived as a former client, so nobody writes to them.");
  if (customer.conversationHeld) {
    const by = await ctx.db.get(customer.conversationHeld.by);
    reasons.push(`${by?.name ?? "Someone on the team"} took over their conversation on ${date(customer.conversationHeld.since, timezone)}, and no agent writes until it is handed back.`);
  }
  const concerns = await openConcernsFor(ctx, company._id, customer._id);
  if (concerns.count) reasons.push(concernWords(concerns));
  const [target] = await targetsOf(ctx, customer);
  const ways = [];
  for (const channel of ["sms", "email"] as const) {
    const check = await sendCheck(ctx, customer, target, channel, "agent", now);
    ways.push({ by: channel === "sms" ? "text" : "email", can: check.ok, ...(check.ok ? {} : { why: check.words }) });
  }
  if (ways.every((way) => !way.can)) reasons.push("No message can go to them now, by text or by email.");
  for (const agent of ["sales", "customer-care", "retention"] as const) if (company.pausedAgents.includes(agent)) reasons.push(`${AGENT_PROFILES[agent].name} is paused.`);
  const planned = (await scheduledFollowUps(ctx, company._id, customer._id)).map((row) => `A message is planned for ${date(row.scheduledFor!, timezone)}.`);
  const sales = await ctx.db.query("salesOpportunities").withIndex("by_company_customer", (q) => q.eq("companyId", company._id).eq("customerId", customer._id)).order("desc").take(3);
  for (const row of sales) {
    if (row.followUps === "paused") reasons.push(`A person is handling their inquiry "${clip(row.title, 80)}", so Sales isn't.`);
    const follow = await ctx.db.query("salesFollowUps").withIndex("by_company_opportunity", (q) => q.eq("companyId", company._id).eq("opportunityId", row._id)).order("desc").take(6);
    for (const one of follow) {
      if (one.status === "scheduled") planned.push(`Sales has a reminder planned for ${date(one.dueAt, timezone)}.`);
      else if (one.status === "stopped" && one.stopReason) reasons.push(`A Sales reminder was stopped: ${clip(one.stopReason, 200)}`);
    }
    if (row.nextAction) planned.push(`Next on their inquiry, by ${row.nextBy === "sales" ? "Sales" : row.nextBy === "customer" ? "them" : "a person"}: ${clip(row.nextAction, 200)}`);
  }
  const conversation = await clientConversation(ctx, customer, { owner: false, limit: 20 });
  for (const row of conversation.unsaid.slice(-3)) reasons.push(`A ${row.channel} written ${date(row.at, timezone)} never reached them: ${clip(row.why, 160)}`);
  const last = conversation.lines.at(-1);
  return {
    lastSaid: last ? { when: date(last.at, timezone), from: last.from === "client" ? "the client" : last.who, ...(last.from === "client" ? { untrusted: clip(last.text, 300) } : { text: clip(last.text, 300) }) } : null,
    waitingOn: !last ? "Nothing has been said with them." : last.from === "client" ? "They wrote last. Nobody has answered since." : "We wrote last. They haven't answered since.",
    holdingItBack: [...new Set(reasons)],
    planned: [...new Set(planned)],
    canReachThemBy: ways,
    ...(gapsOf(conversation).length ? { notKnown: gapsOf(conversation) } : {}),
  };
}

const LEARNED = 1000;

/** What the company's imports and HighLevel brought in, counted from the records, with what nobody has confirmed told apart. */
export async function importLearned(ctx: Ctx, company: Doc<"companies">, now: number) {
  const by = async (state: Doc<"importedFindings">["state"]) => ctx.db.query("importedFindings").withIndex("by_company_state", (q) => q.eq("companyId", company._id).eq("state", state)).order("desc").take(LEARNED);
  const [suggested, confirmed, dismissed] = [await by("suggested"), await by("confirmed"), await by("dismissed")];
  const kinds = [];
  for (const kind of FINDING_KINDS) {
    const rows = suggested.filter((row) => row.kind === kind);
    if (!rows.length) continue;
    const examples = [];
    for (const row of rows.slice(0, 2)) examples.push({ client: (await ctx.db.get(row.customerId))?.name ?? "A client", untrusted: row.evidence.slice(0, 160) });
    kinds.push({ kind: FINDING_WORDS[kind], count: rows.length, examples });
  }
  const { connection } = await highLevelFor(ctx, company._id, null);
  const unmatched = connection ? (await ctx.db.query("highlevelContacts").withIndex("by_company_state", (q) => q.eq("companyId", company._id).eq("state", "review")).take(200)).length : 0;
  return {
    waiting: suggested.length,
    more: suggested.length === LEARNED,
    byKind: kinds,
    confirmed: confirmed.length,
    setAside: dismissed.length,
    nothingWasActedOn: "No visit, recurring service, credit, discount or permission to message was made from any note. A person confirms each one.",
    ...(connection ? { highLevel: { messagesRead: connection.history?.read ?? 0, historyIs: historyGap(connection, company.timezone, now)?.words ?? "All that was asked for has been read.", contactsMatchingNobody: unmatched } } : {}),
  };
}
