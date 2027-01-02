/**
 * Prospector's workspace, shared by its screens (convex/prospectorAccounts.ts) and Chat (lib/chat/prospectorTools.ts):
 * the Accounts list, one account's full record (research cards with their sources, the people, the thread),
 * Conversations, and what a person can do to an account (docs/prospector/02-architecture.md).
 *
 * Everything here is read from Prospector's own tables. Words from a business's website or a prospect's reply are
 * shown as data; nothing here acts on them. A person's actions on an account are a manager's, and each is recorded.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Role } from "../roles";
import { userError } from "../errors";
import { byMember, recordEvent, type Actor } from "../events";
import { nameKeyOf } from "./fit";
import { handOff, qualificationOf } from "./handoff";
import { openSequenceOf } from "./outreach";
import { enqueueRun } from "./runs";
import { settingsOf, targetLabel } from "./settings";
import { FACT_TOPICS, QUALIFIER_WORDS, REPLY_WORDS, ROLE_WORDS, SOURCE_WORDS, STAGE_WORDS, STAGES, TOPIC_WORDS, VERIFICATION_WORDS, type FactTopic, type ReplyCategory, type Stage } from "./spec";
import { ACCOUNT_PAUSED } from "./gate";
import { agentStage, STAGE_WORDS as SALES_STAGE_WORDS } from "../sales/agentOpportunity";
import { endThread } from "./threads";
import { currentVerification } from "./contacts";
import { setTaskState } from "../taskState";

/** The person acting: a manager on a screen, or the member chatting. */
export type Who = { companyId: Id<"companies">; company: Doc<"companies">; member: Doc<"members">; role: Role };

const LIST = 200;

/** The Accounts page's views. Each is a plain filter on what is recorded; nothing is inferred. */
export const VIEWS = {
  all: null,
  working: ["suitable", "researched", "ready", "contacted"],
  replied: ["replied"],
  sales: ["handed_off"],
  set_aside: ["set_aside", "finished", "do_not_contact", "new"],
  // The five views' own cuts (docs/prospector/08-five-views.md): one just saved is waiting for a contact, not set aside.
  ready: ["ready"],
  needs_contact: ["new", "suitable", "researched"],
  aside: ["set_aside", "finished", "do_not_contact"],
} as const satisfies Record<string, readonly Stage[] | null>;
export type View = keyof typeof VIEWS;

const SEQUENCE_WORDS: Record<Doc<"prospectorSequences">["state"], string> = {
  awaiting_approval: "Waiting for your approval",
  scheduled: "First email scheduled",
  active: "Waiting for a reply",
  answering: "In conversation",
  stopped: "Ended",
  completed: "Finished, no reply",
};

const STOP_WORDS: Record<NonNullable<Doc<"prospectorSequences">["stopReason"]>, string> = {
  replied: "They replied",
  opted_out: "Asked not to be contacted",
  bounced: "The address bounced",
  paused: "Paused",
  handed_off: "Handed to Sales",
  owner: "Ended by your team",
  declined: "Not interested",
  superseded: "Replaced",
  not_eligible: "No longer eligible",
  unconfirmed: "Send not confirmed",
  failed: "Couldn't be sent",
};

async function orgFor(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, organizationId: Id<"prospectorOrganizations">): Promise<Doc<"prospectorOrganizations">> {
  const org = await ctx.db.get(organizationId);
  if (!org || org.companyId !== companyId) throw userError("That account isn't in this company.");
  return org;
}

export async function contactsOf(ctx: QueryCtx | MutationCtx, org: Doc<"prospectorOrganizations">): Promise<Doc<"prospectorContacts">[]> {
  return ctx.db
    .query("prospectorContacts")
    .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
    .take(30);
}

async function sequencesOf(ctx: QueryCtx | MutationCtx, org: Doc<"prospectorOrganizations">): Promise<Doc<"prospectorSequences">[]> {
  const rows = await ctx.db
    .query("prospectorSequences")
    .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
    .take(20);
  return rows.sort((a, b) => b._creationTime - a._creationTime);
}

async function messagesOf(ctx: QueryCtx | MutationCtx, sequence: Doc<"prospectorSequences">): Promise<Doc<"prospectorMessages">[]> {
  return ctx.db
    .query("prospectorMessages")
    .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
    .take(40);
}

/** The person Prospector is (or was last) writing to, for a list row. */
export function leadContact(org: Doc<"prospectorOrganizations">, contacts: Doc<"prospectorContacts">[]): Doc<"prospectorContacts"> | null {
  return contacts.find((c) => c._id === org.activeContactId) ?? contacts.find((c) => c.state === "replied" || c.state === "active") ?? contacts.find((c) => c.email) ?? contacts[0] ?? null;
}

function contactView(contact: Doc<"prospectorContacts">, now: number) {
  const verified = currentVerification(contact, now);
  return {
    id: contact._id,
    name: contact.name ?? null,
    title: contact.title ?? null,
    role: ROLE_WORDS[contact.role],
    roleBasis: contact.roleBasis,
    email: contact.email ?? null,
    emailSource: contact.emailSource ? { words: contact.emailSource.words, source: SOURCE_WORDS[contact.emailSource.kind], at: contact.emailSource.at } : null,
    verification: verified ? { result: verified, words: VERIFICATION_WORDS[verified], provider: contact.verification?.provider ?? null, checkedAt: contact.verification?.checkedAt ?? null } : null,
    eligible: contact.eligibility ? { ok: contact.eligibility.ok, reason: contact.eligibility.reason } : null,
    state: contact.state,
    referred: contact.source.kind === "referral",
  };
}

// ── Accounts ──────────────────────────────────────────────────────────────────────────────────────────

/** Whether an account answers a search: the words as typed in its name, website or town, or each word starting one of its name's words. */
function answers(org: Doc<"prospectorOrganizations">, query: string): boolean {
  const name = org.name.toLowerCase();
  if (name.includes(query) || (org.domain ?? "").includes(query) || (org.address?.city ?? "").toLowerCase().includes(query)) return true;
  const words = name.split(/[^a-z0-9]+/).filter(Boolean);
  const terms = query
    .split(" ")
    .map((term) => term.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);
  return terms.length > 0 && terms.every((term) => words.some((word) => word.startsWith(term)));
}

/**
 * The accounts a search finds, newest first: among the most recently updated (`recent`), and among every account of
 * the company through the name's search index and the website's own index, so an older account is found as well.
 */
export async function searchAccounts(ctx: QueryCtx, companyId: Id<"companies">, query: string, recent: Doc<"prospectorOrganizations">[]): Promise<Doc<"prospectorOrganizations">[]> {
  const terms = query.split(" ").slice(0, 8).join(" ");
  const byName = await ctx.db
    .query("prospectorOrganizations")
    .withSearchIndex("search_name", (q) => q.search("name", terms).eq("companyId", companyId))
    .take(LIST);
  const site = query.replace(/^https?:\/\//, "").replace(/^www\./, "");
  const byDomain = /^[a-z0-9][a-z0-9.-]*$/.test(site)
    ? await ctx.db
        .query("prospectorOrganizations")
        .withIndex("by_company_domain", (q) => q.eq("companyId", companyId).gte("domain", site).lt("domain", `${site}￿`))
        .take(LIST)
    : [];
  const found = new Map<string, Doc<"prospectorOrganizations">>();
  for (const org of [...recent, ...byName, ...byDomain]) if (org.companyId === companyId && !found.has(org._id) && answers(org, query)) found.set(org._id, org);
  return [...found.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

async function accountRow(ctx: QueryCtx, org: Doc<"prospectorOrganizations">, customSegments: Doc<"prospectorSettings">["customSegments"], now: number) {
  const contact = leadContact(org, await contactsOf(ctx, org));
  return {
    id: org._id,
    name: org.name,
    place: [org.address?.city, org.address?.state].filter(Boolean).join(", ") || null,
    target: org.target ? targetLabel(org.target, customSegments) : null,
    kind: org.target ?? null,
    stage: org.stage,
    stageWords: STAGE_WORDS[org.stage],
    owner: org.owner,
    paused: org.pausedAt !== undefined,
    saved: org.savedAt !== undefined,
    fit: org.fit?.verdict ?? null,
    contact: contact ? { name: contact.name ?? null, title: contact.title ?? null, verification: currentVerification(contact, now) } : null,
    nextAction: org.nextAction ?? null,
    lastContactedAt: org.lastContactedAt ?? null,
    qualified: org.qualifiedAt !== undefined,
    updatedAt: org.updatedAt,
  };
}

export async function listAccounts(ctx: QueryCtx, companyId: Id<"companies">, args: { view?: View; search?: string; limit?: number }) {
  const settings = await settingsOf(ctx, companyId);
  if (!settings) return { started: false as const };
  const view: View = args.view ?? "all";
  const stages: readonly Stage[] | null = VIEWS[view];
  const query = (args.search ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 80);
  const recent = await ctx.db
    .query("prospectorOrganizations")
    .withIndex("by_company_updated", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(1000);
  const counts = Object.fromEntries((Object.keys(VIEWS) as View[]).map((key) => [key, recent.filter((org) => VIEWS[key] === null || (VIEWS[key] as readonly Stage[]).includes(org.stage)).length])) as Record<View, number>;
  const matching = (query ? await searchAccounts(ctx, companyId, query, recent) : recent).filter((org) => stages === null || stages.includes(org.stage));
  const now = Date.now();
  const rows = [];
  const limit = Math.max(1, Math.min(LIST, args.limit ?? LIST));
  for (const org of matching.slice(0, limit)) rows.push(await accountRow(ctx, org, settings.customSegments, now));
  return { started: true as const, view, counts, rows, more: matching.length > limit, capped: recent.length >= 1000 };
}

/** The most one stage is counted to. A bigger one reads "400+", and its list still goes on to the end. */
const COUNTED = 400;
const ACCOUNT_PAGE = 60;

/**
 * Accounts as the five views list them: every one of them, however many there are, newest change first. Each stage is read from its own index, so a view
 * is never what happens to be among the newest thousand. `limit` grows as a person asks for more.
 */
export async function accountsPage(ctx: QueryCtx, companyId: Id<"companies">, args: { view?: View; search?: string; limit?: number }) {
  const settings = await settingsOf(ctx, companyId);
  if (!settings) return { started: false as const };
  const view: View = args.view ?? "all";
  const stages: readonly Stage[] = VIEWS[view] ?? STAGES;
  const limit = Math.max(ACCOUNT_PAGE, Math.min(2000, Math.floor(args.limit ?? ACCOUNT_PAGE)));
  const query = (args.search ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 80);
  const ofStage = (stage: Stage, take: number) => ctx.db.query("prospectorOrganizations").withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", stage)).order("desc").take(take);
  const counted = new Map(await Promise.all(STAGES.map(async (stage) => [stage, (await ofStage(stage, COUNTED + 1)).length] as const)));
  const count = (of: readonly Stage[]) => of.reduce((sum, stage) => sum + Math.min(COUNTED, counted.get(stage)!), 0);
  const over = (of: readonly Stage[]) => of.some((stage) => counted.get(stage)! > COUNTED);
  const counts = Object.fromEntries((Object.keys(VIEWS) as View[]).map((key) => [key, { n: count(VIEWS[key] ?? STAGES), over: over(VIEWS[key] ?? STAGES) }])) as Record<View, { n: number; over: boolean }>;
  const newest = (rows: Doc<"prospectorOrganizations">[]) => rows.sort((a, b) => b.updatedAt - a.updatedAt || b._creationTime - a._creationTime);
  const matching = query
    ? (await searchAccounts(ctx, companyId, query, await ctx.db.query("prospectorOrganizations").withIndex("by_company_updated", (q) => q.eq("companyId", companyId)).order("desc").take(1000))).filter((org) => stages.includes(org.stage))
    : newest((await Promise.all(stages.map((stage) => ofStage(stage, limit + 1)))).flat());
  const now = Date.now();
  return {
    started: true as const,
    view,
    counts,
    rows: await Promise.all(matching.slice(0, limit).map((org) => accountRow(ctx, org, settings.customSegments, now))),
    more: matching.length > limit,
    /** A search reads the closest matches by name and website. This many means there may be others: a longer name finds them. */
    cut: Boolean(query) && matching.length >= LIST,
  };
}

/** One account, everything Prospector knows and did, each fact with its source, date and confidence. */
export async function accountRecord(ctx: QueryCtx, companyId: Id<"companies">, organizationId: Id<"prospectorOrganizations">) {
  const org = await ctx.db.get(organizationId);
  if (!org || org.companyId !== companyId) return null;
  const settings = await settingsOf(ctx, companyId);
  const now = Date.now();
  const [contacts, sequences, locations, facts, tasks] = await Promise.all([
    contactsOf(ctx, org),
    sequencesOf(ctx, org),
    ctx.db
      .query("prospectorLocations")
      .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
      .take(20),
    ctx.db
      .query("prospectorFacts")
      .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
      .take(80),
    ctx.db
      .query("tasks")
      .withIndex("by_company_about", (q) => q.eq("companyId", companyId).eq("about.id", org._id))
      .take(20),
  ]);
  const threads = [];
  for (const sequence of sequences.slice(0, 5)) {
    const contact = contacts.find((c) => c._id === sequence.contactId);
    // In the order they were recorded: a reply's own timestamp can be a moment off from ours.
    const messages = (await messagesOf(ctx, sequence)).sort((a, b) => a._creationTime - b._creationTime);
    threads.push({
      id: sequence._id,
      state: sequence.state,
      stateWords: sequence.state === "stopped" && sequence.stopReason ? STOP_WORDS[sequence.stopReason] : SEQUENCE_WORDS[sequence.state],
      to: contact ? [contact.name, contact.email].filter(Boolean).join(" · ") : null,
      nextSendAt: sequence.nextSendAt ?? null,
      messages: messages
        .filter((m) => m.state !== "draft")
        .map((m) => ({
          id: m._id,
          direction: m.direction,
          kind: m.kind,
          subject: m.subject,
          body: m.body,
          state: m.state,
          at: m.sentAt ?? m.receivedAt ?? m.createdAt,
          from: m.direction === "in" ? (m.from ?? null) : null,
          category: m.category ?? null,
          categoryWords: m.category ? REPLY_WORDS[m.category] : null,
          summary: m.summary ?? null,
          problem: m.problem ?? null,
        })),
    });
  }
  const opportunity = org.opportunityId ? await ctx.db.get(org.opportunityId) : null;
  const qualification = qualificationOf(org);
  const replied = sequences.find((s) => s.state !== "awaiting_approval" && s.state !== "scheduled");
  const hasReply = replied ? (await messagesOf(ctx, replied)).some((m) => m.direction === "in" && m.kind === "reply") : false;
  const referrals = contacts.filter((c) => c.source.kind === "referral" && c.state === "candidate");
  const byTopic = new Map<string, typeof facts>();
  for (const fact of facts.filter((f) => f.source.kind !== "reply")) byTopic.set(fact.topic, [...(byTopic.get(fact.topic) ?? []), fact]);
  return {
    id: org._id,
    name: org.name,
    website: org.website ?? (org.domain ? `https://${org.domain}` : null),
    phone: org.phone ?? null,
    address: org.address ?? null,
    employees: org.employees ?? null,
    kind: org.kind,
    targetKey: org.target ?? null,
    target: org.target && settings ? targetLabel(org.target, settings.customSegments) : null,
    source: SOURCE_WORDS[org.source.kind],
    sourceKind: org.source.kind,
    stage: org.stage,
    stageWords: STAGE_WORDS[org.stage],
    owner: org.owner,
    setAsideReason: org.setAsideReason ?? null,
    nextAction: org.nextAction ?? null,
    pausedAt: org.pausedAt ?? null,
    coolDownUntil: org.coolDownUntil && org.coolDownUntil > now ? org.coolDownUntil : null,
    lastContactedAt: org.lastContactedAt ?? null,
    fit: org.fit ? { verdict: org.fit.verdict, checkedAt: org.fit.checkedAt, checks: org.fit.checks.map((c) => ({ key: c.key, ok: c.ok, words: c.words })) } : null,
    qualification: {
      known: qualification.have.map((q) => ({ key: q, words: QUALIFIER_WORDS[q], quote: qualification.notes.find((note) => note.qualifier === q)?.words ?? null })),
      open: qualification.open.map((q) => ({ key: q, words: QUALIFIER_WORDS[q] })),
      qualifiedAt: org.qualifiedAt ?? null,
    },
    handedOffAt: org.handedOffAt ?? null,
    opportunity: opportunity && opportunity.companyId === companyId ? { id: opportunity._id, title: opportunity.title, stage: agentStage(opportunity), stageWords: SALES_STAGE_WORDS[agentStage(opportunity)] } : null,
    locations: locations.map((l) => ({ id: l._id, label: l.label ?? null, address: l.address, inArea: l.inArea, source: SOURCE_WORDS[l.source.kind] })),
    contacts: contacts.map((c) => contactView(c, now)),
    // Research cards in a steady order; each fact keeps its own source, date and confidence.
    research: [...byTopic.entries()].sort(([a], [b]) => FACT_TOPICS.indexOf(a as FactTopic) - FACT_TOPICS.indexOf(b as FactTopic)).map(([topic, rows]) => ({
      topic,
      label: TOPIC_WORDS[topic as FactTopic] ?? "Other notes",
      facts: rows
        .sort((a, b) => b.retrievedAt - a.retrievedAt)
        .map((f) => ({ id: f._id, statement: f.statement, kind: f.kind, source: f.source.label, url: f.source.url ?? null, retrievedAt: f.retrievedAt, confidence: f.confidence, evidence: f.evidence ?? null, usable: f.usable })),
    })),
    threads,
    tasks: tasks.filter((t) => t.status !== "done" && t.status !== "cancelled").map((t) => ({ id: t._id, title: t.title, nextAction: t.nextAction ?? null, dueAt: t.dueAt })),
    can: {
      pause: org.owner === "prospector" && org.pausedAt === undefined && org.stage !== "do_not_contact",
      resume: org.pausedAt !== undefined,
      handOff: org.owner === "prospector" && hasReply && org.stage !== "do_not_contact",
      exclude: org.owner === "prospector" && org.stage !== "do_not_contact",
      writeTo: org.owner === "prospector" && org.stage !== "do_not_contact" && org.pausedAt === undefined ? referrals.map((c) => ({ id: c._id, email: c.email ?? null })) : [],
    },
  };
}

// ── Conversations ─────────────────────────────────────────────────────────────────────────────────────

/** When opening a reply began to be kept (January 2, 2027). An older one is never shown as new. */
export const READING_KEPT_FROM = Date.UTC(2027, 0, 2);

const PEOPLE: readonly ReplyCategory[] = ["interested", "more_info", "pricing", "walkthrough", "referral", "not_now", "not_interested", "unsubscribe", "needs_review", "has_provider", "renewal_later", "wrong_contact", "complaint"];

/** One thread's newest reply, as a row: who, their words, and whose move it is. Null when its business or thread is gone. */
async function replyRow(ctx: QueryCtx, message: Doc<"prospectorMessages">) {
  const [org, sequence, contact] = await Promise.all([ctx.db.get(message.organizationId), ctx.db.get(message.sequenceId), ctx.db.get(message.contactId)]);
  if (!org || !sequence) return null;
  const pending = (await messagesOf(ctx, sequence)).find((m) => m.direction === "out" && m.state === "awaiting_approval");
  return {
    id: message._id,
    organizationId: org._id,
    organization: org.name,
    target: org.target ?? null,
    contact: contact ? (contact.name ?? contact.email ?? null) : null,
    from: message.from ?? null,
    at: message.receivedAt ?? message.createdAt,
    category: message.category ?? null,
    categoryWords: message.category ? REPLY_WORDS[message.category] : null,
    excerpt: message.body.replace(/\s+/g, " ").slice(0, 220),
    stage: org.stage,
    stageWords: STAGE_WORDS[org.stage],
    owner: org.owner,
    what: org.nextAction ?? null,
    waitingForYou: Boolean(pending),
    // Nobody has opened their newest words yet. Replies from before reading was kept count as read.
    unread: message.readAt === undefined && (message.receivedAt ?? message.createdAt) >= READING_KEPT_FROM,
    needsReview: message.category === "needs_review" || message.category === "wrong_contact" || message.category === "complaint",
    messageId: message._id,
  };
}

/** Replies from people, newest first, with what Prospector did. Mail programs' and mail servers' notes are left out. */
export async function listConversations(ctx: QueryCtx, companyId: Id<"companies">, args: { include?: "people" | "all"; limit?: number }) {
  const settings = await settingsOf(ctx, companyId);
  if (!settings) return { started: false as const };
  const inbound = (await ctx.db.query("prospectorMessages").withIndex("by_company_inbound", (q) => q.eq("companyId", companyId).eq("direction", "in")).order("desc").take(600)).filter((m) => args.include === "all" || (m.category && PEOPLE.includes(m.category)));
  const rows = [];
  const seen = new Set<string>();
  for (const message of inbound) {
    // One row per thread: its newest reply.
    if (seen.has(message.sequenceId)) continue;
    seen.add(message.sequenceId);
    const row = await replyRow(ctx, message);
    if (row) rows.push(row);
    if (rows.length >= Math.max(1, Math.min(60, args.limit ?? 60))) break;
  }
  return { started: true as const, rows };
}

/**
 * Replies as the five views list them: the newest threads, as many as were asked for, and whatever its age every one nobody has opened and every one with
 * an answer waiting for a person. Nothing that waits is ever too old to show.
 */
export async function repliesPage(ctx: QueryCtx, companyId: Id<"companies">, args: { limit?: number }) {
  if (!(await settingsOf(ctx, companyId))) return { started: false as const };
  const limit = Math.max(1, Math.min(500, Math.floor(args.limit ?? 50)));
  const person = (m: Doc<"prospectorMessages">) => Boolean(m.category && PEOPLE.includes(m.category));
  const [recent, unread, waiting] = await Promise.all([
    ctx.db.query("prospectorMessages").withIndex("by_company_inbound", (q) => q.eq("companyId", companyId).eq("direction", "in")).order("desc").take(limit * 4 + 1),
    ctx.db.query("prospectorMessages").withIndex("by_company_unread", (q) => q.eq("companyId", companyId).eq("direction", "in").eq("readAt", undefined).gte("createdAt", READING_KEPT_FROM)).order("desc").take(300),
    ctx.db.query("prospectorMessages").withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", "awaiting_approval")).order("desc").take(200),
  ]);
  const newest = new Map<string, Doc<"prospectorMessages">>();
  const keep = (m: Doc<"prospectorMessages">) => {
    const other = newest.get(m.sequenceId);
    if (!other || m.createdAt > other.createdAt) newest.set(m.sequenceId, m);
  };
  let threads = 0;
  let more = recent.length > limit * 4;
  for (const message of recent.filter(person)) {
    if (!newest.has(message.sequenceId)) {
      if (threads >= limit) {
        more = true;
        break;
      }
      threads += 1;
    }
    keep(message);
  }
  for (const message of unread.filter(person)) keep(message);
  for (const answer of waiting) {
    if (newest.has(answer.sequenceId)) continue;
    const last = (await ctx.db.query("prospectorMessages").withIndex("by_organization_inbound", (q) => q.eq("organizationId", answer.organizationId).eq("direction", "in")).order("desc").take(20)).find((m) => m.sequenceId === answer.sequenceId && person(m));
    if (last) keep(last);
  }
  const rows = (await Promise.all([...newest.values()].map((message) => replyRow(ctx, message)))).filter((row) => row !== null);
  return { started: true as const, rows: rows.sort((a, b) => b.at - a.at), more };
}

/** A person opened an account's replies: every one that came in is read. Who did is kept on the reply, for the team to see. */
export async function markRepliesReadAs(ctx: MutationCtx & Who, args: { organizationId: Id<"prospectorOrganizations"> }): Promise<null> {
  const org = await orgFor(ctx, ctx.companyId, args.organizationId);
  const now = Date.now();
  const inbound = await ctx.db.query("prospectorMessages").withIndex("by_organization_inbound", (q) => q.eq("organizationId", org._id).eq("direction", "in")).order("desc").take(500);
  for (const message of inbound) if (message.readAt === undefined) await ctx.db.patch(message._id, { readAt: now, readBy: ctx.member._id });
  return null;
}

// ── A person's actions on an account ─────────────────────────────────────────────────────────────────

/** A person decided what happens to this account: the tasks Prospector opened asking them to are done. */
export async function closeTasks(ctx: MutationCtx, org: Doc<"prospectorOrganizations">, outcome: string, actor: Actor, now: number): Promise<void> {
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_company_about", (q) => q.eq("companyId", org.companyId).eq("about.id", org._id))
    .take(20);
  for (const task of tasks) {
    if (task.agent !== "prospector" || task.status === "done" || task.status === "cancelled") continue;
    await setTaskState(ctx, task, "done", { outcome: outcome.slice(0, 500), closedAt: now }, actor);
  }
}

/** Pauses Prospector for this account alone: nothing is prepared or sent there until it is resumed. */
export async function pauseAccountAs(ctx: MutationCtx & Who, args: { organizationId: Id<"prospectorOrganizations"> }): Promise<null> {
  const org = await orgFor(ctx, ctx.companyId, args.organizationId);
  if (org.pausedAt !== undefined) return null;
  const now = Date.now();
  await ctx.db.patch(org._id, { pausedAt: now, pausedBy: ctx.member._id, nextAction: "Paused for this account by your team.", updatedAt: now });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.account_paused", actor: byMember(ctx), subject: { table: "prospectorOrganizations", id: org._id } });
  return null;
}

export async function resumeAccountAs(ctx: MutationCtx & Who, args: { organizationId: Id<"prospectorOrganizations"> }): Promise<null> {
  const org = await orgFor(ctx, ctx.companyId, args.organizationId);
  if (org.pausedAt === undefined) return null;
  const now = Date.now();
  await ctx.db.patch(org._id, { pausedAt: undefined, pausedBy: undefined, nextAction: "Resumed. Everything is checked again before anything is sent.", updatedAt: now });
  // An email that waited only for this pause goes at the next check, not an hour later. The gate still checks it all.
  const open = await openSequenceOf(ctx, org._id);
  if (open?.nextSendAt !== undefined && open.nextSendAt > now) {
    const held = (await messagesOf(ctx, open)).some((m) => m.direction === "out" && m.problem === ACCOUNT_PAUSED && m.state === "queued");
    if (held) await ctx.db.patch(open._id, { nextSendAt: now, updatedAt: now });
  }
  await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.account_resumed", actor: byMember(ctx), subject: { table: "prospectorOrganizations", id: org._id } });
  return null;
}

/** Never contact this business: its thread ends, and its domain (or name) goes on Prospector's do-not-contact list. */
export async function excludeAccountAs(ctx: MutationCtx & Who, args: { organizationId: Id<"prospectorOrganizations">; reason?: string }): Promise<null> {
  const org = await orgFor(ctx, ctx.companyId, args.organizationId);
  if (org.owner !== "prospector") throw userError("Sales owns this account now. Close it in Sales instead.");
  if (org.stage === "do_not_contact") return null;
  const now = Date.now();
  const reason = (args.reason ?? "").trim().slice(0, 200) || "Your team asked Prospector not to contact this business.";
  const open = await openSequenceOf(ctx, org._id);
  if (open) await endThread(ctx, open, "owner", "Your team asked Prospector not to contact this business.", now, { coolDown: false });
  const kind = org.domain ? ("domain" as const) : ("name" as const);
  const value = org.domain ?? nameKeyOf(org.name);
  const listed = await ctx.db
    .query("prospectorExclusions")
    .withIndex("by_company_kind_value", (q) => q.eq("companyId", ctx.companyId).eq("kind", kind).eq("value", value))
    .first();
  if (!listed) await ctx.db.insert("prospectorExclusions", { companyId: ctx.companyId, kind, value, reason, addedBy: { kind: "member", memberId: ctx.member._id }, createdAt: now });
  await ctx.db.patch(org._id, { stage: "do_not_contact", activeContactId: undefined, nextAction: reason, updatedAt: now });
  await closeTasks(ctx, org, "Put on the do-not-contact list.", byMember(ctx), now);
  await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.account_excluded", actor: byMember(ctx), subject: { table: "prospectorOrganizations", id: org._id } });
  return null;
}

/** A person hands a business that wrote back to Sales, with everything Prospector knows, whatever it would have done. */
export async function handToSalesAs(ctx: MutationCtx & Who, args: { organizationId: Id<"prospectorOrganizations"> }): Promise<{ opportunityId: Id<"salesOpportunities"> }> {
  const org = await orgFor(ctx, ctx.companyId, args.organizationId);
  if (org.owner !== "prospector") throw userError("Sales already has this account.");
  let chosen: Doc<"prospectorSequences"> | null = null;
  for (const sequence of await sequencesOf(ctx, org)) {
    if ((await messagesOf(ctx, sequence)).some((m) => m.direction === "in" && m.kind === "reply")) {
      chosen = sequence;
      break;
    }
  }
  if (!chosen) throw userError("Prospector hands a business to Sales once someone there has written back. Nobody here has yet.");
  const name = ctx.member.name?.trim();
  const now = Date.now();
  const opportunityId = await handOff(ctx, { sequence: chosen, why: `${name || "Your team"} handed this to Sales from Prospector.`, actor: byMember(ctx), now });
  if (!opportunityId) throw userError("Sales already has this account.");
  await closeTasks(ctx, org, "Handed to Sales.", byMember(ctx), now);
  return { opportunityId };
}

/**
 * Write to someone a prospect pointed to. The address is verified first, like any other, and the first email is
 * prepared as usual: it waits for the first-email review if none was approved yet, and for approval under Ask me first.
 */
export async function writeToReferredAs(ctx: MutationCtx & Who, args: { organizationId: Id<"prospectorOrganizations">; contactId: Id<"prospectorContacts"> }): Promise<{ runId: Id<"prospectorRuns"> }> {
  const org = await orgFor(ctx, ctx.companyId, args.organizationId);
  const contact = await ctx.db.get(args.contactId);
  if (!contact || contact.organizationId !== org._id || contact.source.kind !== "referral") throw userError("That person isn't someone a reply here pointed to.");
  if (org.owner !== "prospector") throw userError("Sales owns this account now, so Prospector writes to nobody there.");
  if (org.stage === "do_not_contact") throw userError("This business asked not to be contacted.");
  if (org.pausedAt !== undefined) throw userError("Prospector is paused for this account. Resume it first.");
  if (contact.state !== "candidate") throw userError("Prospector can't write to this person.");
  if (await openSequenceOf(ctx, org._id)) throw userError("Prospector is already in a conversation with this business.");
  const settings = await settingsOf(ctx, ctx.companyId);
  if (!settings || settings.status !== "active") throw userError("Prospector isn't set up yet.");
  const now = Date.now();
  const { runId, created } = await enqueueRun(ctx, { companyId: ctx.companyId, kind: "prepare", key: `referral:${contact._id}`, startedBy: { kind: "member", memberId: ctx.member._id }, organizationId: org._id, contactId: contact._id });
  if (!created) throw userError("Prospector was already asked to write to this person.");
  // The referral is the reason to write; the person who pointed to them isn't written to again.
  await ctx.db.patch(org._id, { stage: "researched", runId, doneStep: undefined, coolDownUntil: undefined, nextAction: `Verifying ${contact.email ?? "their address"} before writing.`, updatedAt: now });
  await closeTasks(ctx, org, `Prospector was asked to write to ${contact.email ?? "the person they pointed to"}.`, byMember(ctx), now);
  await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.referral_accepted", actor: byMember(ctx), subject: { table: "prospectorOrganizations", id: org._id } });
  return { runId };
}
