/**
 * The Inbox (docs/inbox/00-architecture.md): every text conversation, what each person needs to do in it, and the
 * team's work around it.
 *
 * Who answers a conversation, and how a reply is sent, stays in convex/smsConversations.ts and the outbox. This file
 * adds what a team does around the texts: the smart views, unread, internal notes with @mentions, who is looking,
 * snooze and done, saved replies, agent drafts shown in the thread, pictures, and the AI writing help a person asks for.
 *
 * Nothing here texts a customer on its own. A text goes only when a person presses Send, or approves an agent's draft
 * through its approval, with every rule that applies there.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { recordMeter } from "./agentUsage";
import { decideOne } from "./approvals";
import { usageMeter } from "./lib/ai/meter";
import { finishExecution, openExecution } from "./lib/billing/executions";
import { activeRateCard, priceOf } from "./lib/billing/rateCards";
import { reserveExecution } from "./lib/billing/reserve";
import { companyMutation, companyQuery, type MemberAccess } from "./lib/builders";
import { withholdAccess } from "./lib/clientCare/read";
import { unsaidWords, wentOut } from "./lib/messaging/reached";
import { activeSuppressions, excerpt } from "./lib/compliance/permissions";
import { recipientsAt, smsDirectory, type RecipientRecord } from "./lib/compliance/recipients";
import { userError } from "./lib/errors";
import { admitFile, fileUrl } from "./lib/files/intake";
import { checkAssist, inboxWriter, KIND_WORDS, needsDraft, type AssistInput } from "./lib/inbox/assist";
import { cardFor, type Card } from "./lib/inbox/cards";
import { draftsFor, waitingDrafts } from "./lib/inbox/drafts";
import { bookingFact, dateWords, offerFact, quoteFact, stageFact, visitFact, type BookingFact, type OfferFact, type QuoteFact, type StageFact, type VisitFact } from "./lib/inbox/records";
import { highlevelAt, readableByAi, relayedAt, relayedWords } from "./lib/inbox/relayed";
import { OUTBOUND_MAX, OUTBOUND_TYPES, OUTBOUND_WORDS } from "./lib/inbox/media";
import { ASSIST_KINDS } from "./lib/inbox/schema";
import { countViews, fillReply, mentionsIn, stateOf, VIEW_WORDS, VIEWS, viewsOf, type Facts, type View } from "./lib/inbox/views";
import { messageState } from "./lib/messaging/lifecycle";
import { meteringOn } from "./lib/messagingBilling/ledger";
import { rateCardAt } from "./lib/messagingBilling/rates";
import { countSegments } from "./lib/messagingBilling/segments";
import { notifyMembers } from "./lib/notify/route";
import { quoConnectionOf } from "./lib/quo/route";
import { allow } from "./lib/rateLimit";
import { isManager } from "./lib/roles";
import { freshUpload } from "./lib/uploads";
import { memberReply, replyBody } from "./smsConversations";

/** Someone is "here" while their heartbeat is this fresh. The Inbox beats every 20 seconds while a conversation is open. */
export const PRESENCE_MS = 45_000;
const LIST_LIMIT = 150;
const THREAD_LIMIT = 150;

const AGENT_NAMES: Record<string, string> = { sales: "Sales", recruiter: "Recruiter", dispatch: "Dispatch", retention: "Retention", quality: "Quality", "customer-care": "Care", marketing: "Marketing", prospector: "Prospector" };

function firstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first : null;
}

async function teamOf(ctx: QueryCtx, companyId: Id<"companies">) {
  const members = await ctx.db
    .query("members")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(500);
  return members.filter((m) => m.status === "active");
}

function ownerWords(owner: Doc<"smsConversations">["owner"], names: Map<string, string>, me: Id<"members">): string {
  switch (owner.kind) {
    case "agents":
      return "Agents";
    case "member":
      return owner.memberId === me ? "You" : (names.get(owner.memberId) ?? "A teammate");
    case "external":
      return "Answered outside Selestial";
    case "review":
      return "Needs review";
  }
}

/** Why nothing can be sent in this conversation right now, or null. */
async function blockedWords(ctx: QueryCtx, row: Doc<"smsConversations">, quo: Awaited<ReturnType<typeof quoConnectionOf>>): Promise<string | null> {
  if (row.provider === "quo" && (!quo || quo.status !== "ready")) return quo?.problem?.words ?? (quo?.status === "disconnected" ? "Quo is disconnected, so nothing is sent in this conversation." : "The Quo connection isn't ready.");
  if (row.provider === "highlevel") {
    const connection = row.highlevelConnectionId ? await ctx.db.get(row.highlevelConnectionId) : null;
    if (!connection || connection.status === "disconnected") return "HighLevel is disconnected, so nothing is sent in this conversation.";
    if (connection.status !== "connected") return connection.problem ?? "The HighLevel connection isn't ready.";
  }
  return null;
}

/** Whether the AI writing help can run, and why not. Checked again, with the company's limits, when it is asked for. */
function aiState(): { available: boolean; why: string | null } {
  if (!inboxWriter()) return { available: false, why: "Writing help isn't connected on this workspace yet." };
  const card = activeRateCard();
  if (!card || priceOf(card, "inbox_reply_assist", 1) === null) return { available: false, why: "Writing help isn't priced yet. It turns on once the Owner approves its price." };
  return { available: true, why: null };
}

function displayName(people: RecipientRecord[], address: string): string {
  return people[0]?.name ?? address;
}

// ── The list ────────────────────────────────────────────────────────────────────────────────────

export const overview = companyQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const me = ctx.member._id;
    const rows = await ctx.db
      .query("smsConversations")
      .withIndex("by_company_activity", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(LIST_LIMIT);
    const team = await teamOf(ctx, ctx.companyId);
    const names = new Map(team.map((m) => [m._id as string, m.name]));
    const quo = await quoConnectionOf(ctx, ctx.companyId);
    const peopleAt = await smsDirectory(ctx, ctx.companyId);
    const drafts = await waitingDrafts(ctx, ctx.companyId);

    const reads = await ctx.db
      .query("inboxReads")
      .withIndex("by_company_member", (q) => q.eq("companyId", ctx.companyId).eq("memberId", me))
      .take(2000);
    const readAt = new Map(reads.map((r) => [r.conversationId as string, r.readAt]));

    // Notes that name me, newest first: a conversation "mentions me" while one is newer than my last read of it.
    const notes = await ctx.db
      .query("inboxNotes")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(300);
    const mentionedAt = new Map<string, number>();
    for (const note of notes) if (note.mentions.includes(me) && !mentionedAt.has(note.conversationId)) mentionedAt.set(note.conversationId, note.createdAt);

    const present = await ctx.db
      .query("inboxPresence")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId).gte("at", now - PRESENCE_MS))
      .take(200);
    const here = new Map<string, { name: string; typing: boolean }[]>();
    for (const p of present) {
      if (p.memberId === me) continue;
      here.set(p.conversationId, [...(here.get(p.conversationId) ?? []), { name: names.get(p.memberId) ?? "A teammate", typing: p.typing }]);
    }

    const facts: Facts[] = [];
    const out = [];
    for (const row of rows) {
      const people = await peopleAt(row.address);
      const customerIds = people.filter((p) => p.kind === "customer").map((p) => p.id);
      const waiting = draftsFor(drafts, row, customerIds).length;
      const optedOut = (await activeSuppressions(ctx, ctx.companyId, "sms", row.address)).length > 0;
      const read = readAt.get(row._id) ?? 0;
      const f: Facts = {
        owner: row.owner.kind,
        ownerIsMe: row.owner.kind === "member" && row.owner.memberId === me,
        agentsPaused: row.agentsPausedAt !== undefined,
        lastInboundAt: row.lastInboundAt ?? null,
        lastOutboundAt: row.lastOutboundAt ?? null,
        snoozedAt: row.snoozedAt ?? null,
        snoozedUntil: row.snoozedUntil ?? null,
        doneAt: row.doneAt ?? null,
        optedOut,
        drafts: waiting,
        mentionsMe: (mentionedAt.get(row._id) ?? 0) > read,
      };
      facts.push(f);
      const state = stateOf(f, now);
      const lastIn = await ctx.db
        .query("smsInbound")
        .withIndex("by_conversation", (q) => q.eq("conversationId", row._id))
        .order("desc")
        .first();
      const lastOut = await ctx.db
        .query("messages")
        .withIndex("by_company_to", (q) => q.eq("companyId", ctx.companyId).eq("to", row.address))
        .order("desc")
        .first();
      const outAt = lastOut ? (lastOut.attemptedAt ?? lastOut.queuedAt) : 0;
      let preview: { direction: "in" | "out"; text: string; at: number; failed?: boolean } | null = lastIn && lastIn.receivedAt >= outAt ? { direction: "in" as const, text: excerpt(lastIn.body), at: lastIn.receivedAt } : lastOut && (lastOut.channel ?? "sms") === "sms" ? { direction: "out" as const, text: lastOut.body ?? "", at: outAt, failed: ["failed", "not_sent"].includes(lastOut.status) } : null;
      // The newest thing said through HighLevel itself (someone on the team, a workflow, a call), when that is newer.
      const relayed = row.provider === "highlevel" ? (await highlevelAt(ctx, ctx.companyId, row.address, 1))[0] : undefined;
      if (relayed && relayed.occurredAt > (preview?.at ?? 0)) preview = { direction: relayed.direction === "incoming" ? "in" : "out", text: relayedWords(relayed), at: relayed.occurredAt };
      out.push({
        conversationId: row._id,
        address: row.address,
        name: displayName(people, row.address),
        known: people.length > 0,
        kinds: [...new Set(people.map((p) => p.kind))],
        provider: row.provider,
        channel: row.channel ?? "sms",
        owner: row.owner.kind,
        ownerWords: ownerWords(row.owner, names, me),
        ownerIsMe: f.ownerIsMe,
        agentsPaused: f.agentsPaused,
        preview,
        lastAt: Math.max(row.lastInboundAt ?? 0, row.lastOutboundAt ?? 0, preview?.at ?? 0) || row.createdAt,
        unread: (row.lastInboundAt ?? 0) > read,
        waitingSince: state.waitingSince,
        snoozedUntil: state.snoozed ? f.snoozedUntil : null,
        done: state.done,
        optedOut,
        drafts: waiting,
        mentionsMe: f.mentionsMe,
        views: [...viewsOf(f, now)],
        here: here.get(row._id) ?? [],
        blocked: await blockedWords(ctx, row, quo),
      });
    }

    const replies = await ctx.db
      .query("inboxSavedReplies")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(100);

    return {
      me,
      myName: ctx.member.name,
      company: ctx.company.name,
      canManage: isManager(ctx.role),
      team: team.map((m) => ({ id: m._id, name: m.name })),
      views: VIEWS.map((view) => ({ view, label: VIEW_WORDS[view] })),
      counts: countViews(facts, now),
      rows: out,
      replies: replies.filter((r) => r.archivedAt === undefined).map((r) => ({ id: r._id, title: r.title, body: r.body, mine: r.createdBy === me })),
      ai: aiState(),
    };
  },
});

// ── One conversation ────────────────────────────────────────────────────────────────────────────

type ThreadItem =
  | {
      kind: "text";
      id: string;
      direction: "in" | "out";
      at: number;
      body: string;
      by: string | null;
      byKind: "agent" | "member" | "system" | null;
      mine: boolean;
      status: { key: string; label: string; tone: string } | null;
      problem: string | null;
      retry: boolean;
      /** A phone call in HighLevel, said in words; not something anyone wrote. */
      call?: boolean;
      card: Card | null;
      photos: { id: string; url: string | null; state: string; reason: string | null }[];
    }
  | { kind: "note"; id: string; at: number; body: string; by: string; mine: boolean; mentions: string[] };

/** One record in the details column. Fields a kind has no use for are null. */
type ContextRecord = {
  kind: RecipientRecord["kind"];
  id: string;
  name: string;
  email: string | null;
  address: string | null;
  open: string | null;
  /** A client the team hasn't served yet reads as a lead. */
  relationship: "prospect" | "active" | "paused" | "former" | null;
  upcoming: VisitFact | null;
  last: VisitFact | null;
  owedCents: number;
  since: string | null;
  quote: QuoteFact | null;
  booking: BookingFact | null;
  offers: OfferFact | null;
  stage: StageFact | null;
};

const EMPTY = { email: null, address: null, open: null, relationship: null, upcoming: null, last: null, owedCents: 0, since: null, quote: null, booking: null, offers: null, stage: null } as const;

async function contextOf(ctx: QueryCtx & MemberAccess, p: RecipientRecord, now: number, timezone: string): Promise<ContextRecord[]> {
  const companyId = ctx.companyId;
  if (p.kind === "customer") {
    const customer = await ctx.db.get(p.id as Id<"customers">);
    if (!customer) return [];
    const jobs = await ctx.db
      .query("jobs")
      .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id))
      .order("desc")
      .take(6);
    const upcoming = jobs.filter((j) => j.startsAt >= now - 6 * 3600_000 && j.status !== "cancelled").sort((a, b) => a.startsAt - b.startsAt)[0] ?? null;
    const last = jobs.filter((j) => j.startsAt < now).sort((a, b) => b.startsAt - a.startsAt)[0] ?? null;
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id))
      .order("desc")
      .take(10);
    // What is still owed on invoices that were sent: the same sum as the invoice card (lib/inbox/cards.ts).
    const owed = invoices.filter((i) => i.status !== "draft" && i.status !== "void" && i.status !== "paid").reduce((sum, i) => sum + Math.max(0, i.totals.totalCents - i.totals.creditedCents - i.totals.paidCents + i.totals.refundedCents), 0);
    const quote = await ctx.db
      .query("salesQuotes")
      .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id))
      .order("desc")
      .first();
    const booking = await ctx.db
      .query("bookings")
      .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id))
      .order("desc")
      .first();
    return [
      {
        ...EMPTY,
        kind: "customer",
        id: customer._id,
        name: customer.name,
        email: customer.email ?? null,
        open: `/app/clients/${customer._id}`,
        relationship: customer.relationship ?? null,
        upcoming: upcoming ? visitFact(upcoming, timezone) : null,
        last: last ? visitFact(last, timezone) : null,
        owedCents: owed,
        since: dateWords(customer.createdAt ?? customer._creationTime, timezone),
        quote: quote ? quoteFact(quote, now, timezone) : null,
        // A booking that already became a visit is said by the visit.
        booking: booking && !(booking.jobId && upcoming && booking.jobId === upcoming._id) ? bookingFact(booking, timezone) : null,
      },
    ];
  }
  if (p.kind === "cleaner") {
    const cleanerId = p.id as Id<"cleaners">;
    const accepted = await ctx.db
      .query("assignments")
      .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId).eq("status", "accepted").gte("jobStartsAt", now - 6 * 3600_000))
      .take(1);
    const offered = await ctx.db
      .query("assignments")
      .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId).eq("status", "offered").gte("jobStartsAt", now))
      .take(10);
    const nextJob = accepted[0] ? await ctx.db.get(accepted[0].jobId) : null;
    const offers = [];
    for (const o of offered.slice(0, 5)) {
      const job = await ctx.db.get(o.jobId);
      if (job) offers.push({ startsAt: job.startsAt, endsAt: job.endsAt, respondBy: o.respondBy });
    }
    return [{ ...EMPTY, kind: "cleaner", id: p.id, name: p.name, email: p.email, open: `/app/cleaners/${p.id}`, upcoming: nextJob ? visitFact(nextJob, timezone) : null, offers: offered.length ? { ...offerFact(offers, timezone), count: offered.length } : null }];
  }
  if (p.kind === "applicant") {
    const application = await ctx.db
      .query("applications")
      .withIndex("by_company_applicant", (q) => q.eq("companyId", companyId).eq("applicantId", p.id as Id<"applicants">))
      .order("desc")
      .first();
    return [{ ...EMPTY, kind: "applicant", id: p.id, name: p.name, email: p.email, open: `/app/agents/recruiter/applicants?q=${encodeURIComponent(p.name)}`, stage: application && !application.redactedAt ? stageFact(application, timezone) : null }];
  }
  return [{ ...EMPTY, kind: p.kind, id: p.id, name: p.name, email: p.email }];
}

export const thread = companyQuery({
  args: { conversationId: v.id("smsConversations") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.conversationId);
    if (!row || row.companyId !== ctx.companyId) return null;
    const now = Date.now();
    const me = ctx.member._id;
    const team = await teamOf(ctx, ctx.companyId);
    const names = new Map(team.map((m) => [m._id as string, m.name]));
    const people = await recipientsAt(ctx, ctx.companyId, "sms", row.address);
    const customers = people.filter((p) => p.kind === "customer").map((p) => p.id);
    const timezone = ctx.company.timezone;

    const media = await ctx.db
      .query("inboxMedia")
      .withIndex("by_conversation", (q) => q.eq("conversationId", row._id))
      .order("desc")
      .take(200);
    const photosOf = async (key: "inboundId" | "messageId", id: string) => {
      const out = [];
      for (const m of media) {
        if (m[key] !== id) continue;
        out.push({ id: m._id as string, url: m.state === "stored" && m.storageId && ctx.db.system.normalizeId("_storage", m.storageId) ? await fileUrl(ctx, m.storageId) : null, state: m.state, reason: m.reason ?? null });
      }
      return out;
    };

    const items: ThreadItem[] = [];
    const outbound = await ctx.db
      .query("messages")
      .withIndex("by_company_to", (q) => q.eq("companyId", ctx.companyId).eq("to", row.address))
      .order("desc")
      .take(THREAD_LIMIT);
    const cleanerNames = new Map<string, string | null>();
    for (const m of outbound) {
      if ((m.channel ?? "sms") !== "sms") continue;
      const job = m.jobId ? await ctx.db.get(m.jobId) : null;
      const assignment = m.assignmentId ? await ctx.db.get(m.assignmentId) : null;
      const invoice = m.invoiceId ? await ctx.db.get(m.invoiceId) : null;
      let cleanerName: string | null = null;
      if (assignment) {
        if (!cleanerNames.has(assignment.cleanerId)) cleanerNames.set(assignment.cleanerId, (await ctx.db.get(assignment.cleanerId))?.name ?? null);
        cleanerName = cleanerNames.get(assignment.cleanerId) ?? null;
      }
      const state = messageState(m, now);
      const byKind = m.agent ? ("agent" as const) : m.authorId ? ("member" as const) : ("system" as const);
      items.push({
        kind: "text",
        id: m._id,
        direction: "out",
        at: m.attemptedAt ?? m.queuedAt,
        body: m.body ?? "",
        by: m.agent ? (AGENT_NAMES[m.agent] ?? m.agent) : m.authorId ? (m.authorId === me ? "You" : (names.get(m.authorId) ?? "A teammate")) : "Selestial",
        byKind,
        mine: m.authorId === me,
        status: { key: state.key, label: state.label, tone: state.tone },
        problem: m.problem ?? null,
        // A person's own reply that didn't go can be sent again as a new text. Nothing that may have gone is resent.
        retry: byKind === "member" && m.authorId === me && (m.status === "failed" || (m.status === "not_sent" && state.refusalClass !== "suppressed")),
        card: cardFor(m, { job, assignment, invoice, cleanerName }, timezone),
        photos: m.hasMedia ? await photosOf("messageId", m._id) : [],
      });
    }
    const inbound = await ctx.db
      .query("smsInbound")
      .withIndex("by_conversation", (q) => q.eq("conversationId", row._id))
      .order("desc")
      .take(THREAD_LIMIT);
    for (const m of inbound) items.push({ kind: "text", id: m._id, direction: "in", at: m.receivedAt, body: m.body, by: null, byKind: null, mine: false, status: null, problem: null, retry: false, card: null, photos: await photosOf("inboundId", m._id) });

    // What was said through the company's HighLevel that Selestial didn't send or take in itself: the team's own texts,
    // its workflows', calls, the 30 days before it was turned on, and texts still waiting for a person.
    const relayed = await relayedAt(ctx, ctx.companyId, row.address, [...inbound, ...outbound], THREAD_LIMIT);
    const readable = await readableByAi(ctx, ctx.companyId, row);
    for (const m of relayed) {
      const isCall = m.channel !== "sms";
      const out = m.direction === "outgoing";
      const body = relayedWords(m);
      if (!body.trim()) continue;
      const workflow = m.origin === "highlevel_automation";
      items.push({ kind: "text", id: m._id, direction: out ? "out" : "in", at: m.occurredAt, body, by: out ? (workflow ? "HighLevel workflow" : "Your team, in HighLevel") : null, byKind: out ? (workflow ? "system" : "member") : null, mine: false, status: null, problem: null, retry: false, ...(isCall ? { call: true } : {}), card: null, photos: [] });
    }

    const notes = await ctx.db
      .query("inboxNotes")
      .withIndex("by_conversation", (q) => q.eq("conversationId", row._id))
      .order("desc")
      .take(THREAD_LIMIT);
    for (const n of notes) items.push({ kind: "note", id: n._id, at: n.createdAt, body: n.body, by: n.authorId === me ? "You" : (names.get(n.authorId) ?? "A teammate"), mine: n.authorId === me, mentions: n.mentions.map((id) => names.get(id) ?? "A teammate") });
    items.sort((a, b) => a.at - b.at);

    const drafts = draftsFor(await waitingDrafts(ctx, ctx.companyId), row, customers).map((d) => ({ approvalId: d.approvalId, agent: AGENT_NAMES[d.agent] ?? d.agent, summary: d.summary, body: d.body, at: d.createdAt, segments: countSegments(d.body).segments }));

    const present = await ctx.db
      .query("inboxPresence")
      .withIndex("by_conversation", (q) => q.eq("conversationId", row._id).gte("at", now - PRESENCE_MS))
      .take(20);

    const assists = await ctx.db
      .query("inboxAssists")
      .withIndex("by_conversation_member", (q) => q.eq("conversationId", row._id).eq("memberId", me))
      .order("desc")
      .take(3);

    const suppressions = await activeSuppressions(ctx, ctx.companyId, "sms", row.address);
    const closed = stateOf({ owner: row.owner.kind, ownerIsMe: false, agentsPaused: false, lastInboundAt: row.lastInboundAt ?? null, lastOutboundAt: row.lastOutboundAt ?? null, snoozedAt: row.snoozedAt ?? null, snoozedUntil: row.snoozedUntil ?? null, doneAt: row.doneAt ?? null, optedOut: false, drafts: 0, mentionsMe: false }, now);
    const quo = row.provider === "quo" ? await quoConnectionOf(ctx, ctx.companyId) : null;
    const read = await ctx.db
      .query("inboxReads")
      .withIndex("by_member_conversation", (q) => q.eq("memberId", me).eq("conversationId", row._id))
      .first();

    // The records the person is about, for the details column: a client's visits, balance, quote and booking; a
    // cleaner's next visit and open offers; an applicant's stage. Times are words on the company's clock.
    const context: ContextRecord[] = [];
    for (const p of people.slice(0, 3)) context.push(...(await contextOf(ctx, p, now, timezone)));

    return {
      conversationId: row._id,
      address: row.address,
      name: displayName(people, row.address),
      firstName: firstName(people[0]?.name),
      people: people.map((p) => ({ kind: p.kind, id: p.id, name: p.name })),
      provider: row.provider,
      sender: row.sender,
      channel: row.channel ?? "sms",
      owner: row.owner,
      ownerWords: ownerWords(row.owner, names, me),
      ownerReason: row.ownerReason,
      agentsPaused: row.agentsPausedAt !== undefined,
      // The same rule as the views: a new text from the person ends Done and Snooze.
      snoozedUntil: closed.snoozed ? (row.snoozedUntil ?? null) : null,
      doneAt: closed.done ? (row.doneAt ?? null) : null,
      optedOut: suppressions.length > 0,
      blocked: await blockedWords(ctx, row, quo),
      items,
      drafts,
      here: present.filter((p) => p.memberId !== me).map((p) => ({ name: names.get(p.memberId) ?? "A teammate", typing: p.typing })),
      assists: assists.map((a) => ({ id: a._id, kind: a.kind, label: KIND_WORDS[a.kind], state: a.state, text: a.text ?? null, problem: a.problem ?? null, at: a.createdAt })),
      /** Said in the Writing help menu before anyone asks: part of what this thread shows is not read by it. */
      assistSkips: relayed.some((m) => !readable(m) && relayedWords(m).trim()),
      context,
      /** The company's clock: every time in the details column is already in words on it. */
      timezone,
      readAt: read?.readAt ?? 0,
      me,
      canDecide: isManager(ctx.role),
      // Photos go only from the company's own Selestial number: Quo and HighLevel carry their own texts.
      photos: row.provider === "native" ? { allowed: true, words: OUTBOUND_WORDS } : { allowed: false, words: "Photos can be sent only from your Selestial number." },
      pricePerSegment: meteringOn() && row.provider === "native" ? rateCardAt(now).rates.sms_out : null,
      pricePerPhoto: meteringOn() && row.provider === "native" ? rateCardAt(now).rates.mms_out : null,
    };
  },
});

// ── Reading and presence ────────────────────────────────────────────────────────────────────────

async function ownedConversation(ctx: MutationCtx & MemberAccess, id: Id<"smsConversations">): Promise<Doc<"smsConversations">> {
  const row = await ctx.db.get(id);
  if (!row || row.companyId !== ctx.companyId) throw userError("This conversation is no longer in the Inbox.", "not_found");
  return row;
}

export const markRead = companyMutation({
  anyArea: true,
  args: { conversationId: v.id("smsConversations") },
  handler: async (ctx, args) => {
    const row = await ownedConversation(ctx, args.conversationId);
    const existing = await ctx.db
      .query("inboxReads")
      .withIndex("by_member_conversation", (q) => q.eq("memberId", ctx.member._id).eq("conversationId", row._id))
      .first();
    const now = Date.now();
    if (existing) {
      // Writes only when something new arrived since (a text, or a note naming this person), so opening a
      // conversation doesn't write on every look.
      const notes = await ctx.db
        .query("inboxNotes")
        .withIndex("by_conversation", (q) => q.eq("conversationId", row._id).gt("createdAt", existing.readAt))
        .take(200);
      const mentioned = notes.some((note) => note.mentions.includes(ctx.member._id));
      if (!mentioned && existing.readAt >= Math.max(row.lastInboundAt ?? 0, row.lastOutboundAt ?? 0)) return null;
      await ctx.db.patch(existing._id, { readAt: now });
    } else {
      await ctx.db.insert("inboxReads", { companyId: ctx.companyId, memberId: ctx.member._id, conversationId: row._id, readAt: now });
    }
    return null;
  },
});

/** "I have this open", and whether I'm writing. Sent every 20 seconds while a conversation is open. */
export const heartbeat = companyMutation({
  anyArea: true,
  args: { conversationId: v.id("smsConversations"), typing: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ownedConversation(ctx, args.conversationId);
    const now = Date.now();
    const existing = await ctx.db
      .query("inboxPresence")
      .withIndex("by_member_conversation", (q) => q.eq("memberId", ctx.member._id).eq("conversationId", row._id))
      .first();
    if (existing) await ctx.db.patch(existing._id, { at: now, typing: args.typing });
    else await ctx.db.insert("inboxPresence", { companyId: ctx.companyId, conversationId: row._id, memberId: ctx.member._id, typing: args.typing, at: now });
    return null;
  },
});

/** "I closed it." Presence would also lapse on its own after a minute. */
export const leave = companyMutation({
  anyArea: true,
  args: { conversationId: v.id("smsConversations") },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("inboxPresence")
      .withIndex("by_member_conversation", (q) => q.eq("memberId", ctx.member._id).eq("conversationId", args.conversationId))
      .first();
    if (existing) await ctx.db.delete(existing._id);
    return null;
  },
});

/** Presence rows nobody has refreshed in a day are removed (crons.ts). */
export const sweepPresence = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<number> => {
    const page = await ctx.db.query("inboxPresence").paginate({ cursor: args.cursor ?? null, numItems: 500 });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.inbox.sweepPresence, { cursor: page.continueCursor });
    const cutoff = Date.now() - 24 * 3600_000;
    let removed = 0;
    for (const row of page.page) {
      if (row.at < cutoff) {
        await ctx.db.delete(row._id);
        removed += 1;
      }
    }
    return removed;
  },
});

// ── Snooze, done ────────────────────────────────────────────────────────────────────────────────

const MAX_SNOOZE_MS = 60 * 24 * 3600_000;

export const snooze = companyMutation({
  args: { conversationId: v.id("smsConversations"), until: v.number() },
  handler: async (ctx, args) => {
    const row = await ownedConversation(ctx, args.conversationId);
    const now = Date.now();
    if (!Number.isFinite(args.until) || args.until <= now + 60_000) throw userError("Choose a time in the future.");
    if (args.until > now + MAX_SNOOZE_MS) throw userError("Snooze for at most 60 days.");
    await ctx.db.patch(row._id, { snoozedUntil: Math.round(args.until), snoozedAt: now, snoozedBy: ctx.member._id, doneAt: undefined, doneBy: undefined });
    return null;
  },
});

export const markDone = companyMutation({
  args: { conversationId: v.id("smsConversations") },
  handler: async (ctx, args) => {
    const row = await ownedConversation(ctx, args.conversationId);
    await ctx.db.patch(row._id, { doneAt: Date.now(), doneBy: ctx.member._id, snoozedUntil: undefined, snoozedAt: undefined, snoozedBy: undefined });
    return null;
  },
});

export const reopen = companyMutation({
  args: { conversationId: v.id("smsConversations") },
  handler: async (ctx, args) => {
    const row = await ownedConversation(ctx, args.conversationId);
    await ctx.db.patch(row._id, { doneAt: undefined, doneBy: undefined, snoozedUntil: undefined, snoozedAt: undefined, snoozedBy: undefined });
    return null;
  },
});

// ── Notes and @mentions ─────────────────────────────────────────────────────────────────────────

export const addNote = companyMutation({
  args: { conversationId: v.id("smsConversations"), body: v.string() },
  handler: async (ctx, args) => {
    const row = await ownedConversation(ctx, args.conversationId);
    const body = args.body.trim();
    if (!body) throw userError("Write the note first.");
    if (body.length > 2000) throw userError("Keep a note under 2,000 characters.");
    if (!(await allow(ctx, `inbox.note:${ctx.member._id}`, 60, 10 * 60_000))) throw userError("Too many notes in a few minutes. Wait a moment.");
    const team = await teamOf(ctx, ctx.companyId);
    const mentions = mentionsIn(body, team.map((m) => ({ id: m._id, name: m.name }))).filter((id) => id !== ctx.member._id) as Id<"members">[];
    const noteId = await ctx.db.insert("inboxNotes", { companyId: ctx.companyId, conversationId: row._id, authorId: ctx.member._id, body, mentions, createdAt: Date.now() });
    // Each person named is told once, by their own notice settings. Never the person who wrote it.
    if (mentions.length > 0) await notifyMembers(ctx, { companyId: ctx.companyId, event: "inbox_mention", ref: noteId, only: mentions, except: [ctx.member._id] });
    return { noteId, mentioned: mentions.length };
  },
});

export const deleteNote = companyMutation({
  args: { noteId: v.id("inboxNotes") },
  handler: async (ctx, args) => {
    const note = await ctx.db.get(args.noteId);
    if (!note || note.companyId !== ctx.companyId) throw userError("That note was already removed.", "not_found");
    if (note.authorId !== ctx.member._id && !isManager(ctx.role)) throw userError("Only the person who wrote a note, or a Manager, can remove it.", "not_allowed");
    await ctx.db.delete(note._id);
    return null;
  },
});

// ── Saved replies ───────────────────────────────────────────────────────────────────────────────

export const saveReply = companyMutation({
  args: { replyId: v.optional(v.id("inboxSavedReplies")), title: v.string(), body: v.string() },
  handler: async (ctx, args) => {
    const title = args.title.trim();
    const body = args.body.trim();
    if (!title || title.length > 60) throw userError("Give the saved reply a short name, up to 60 characters.");
    if (!body || body.length > 1000) throw userError("A saved reply is up to 1,000 characters.");
    if (args.replyId) {
      const existing = await ctx.db.get(args.replyId);
      if (!existing || existing.companyId !== ctx.companyId || existing.archivedAt !== undefined) throw userError("That saved reply was removed.", "not_found");
      if (existing.createdBy !== ctx.member._id && !isManager(ctx.role)) throw userError("Only the person who wrote it, or a Manager, can change it.", "not_allowed");
      await ctx.db.patch(existing._id, { title, body, updatedAt: Date.now() });
      return existing._id;
    }
    const count = (
      await ctx.db
        .query("inboxSavedReplies")
        .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
        .take(201)
    ).filter((r) => r.archivedAt === undefined).length;
    if (count >= 200) throw userError("Your team has 200 saved replies. Remove one first.");
    return ctx.db.insert("inboxSavedReplies", { companyId: ctx.companyId, title, body, createdBy: ctx.member._id, updatedAt: Date.now() });
  },
});

export const archiveReply = companyMutation({
  args: { replyId: v.id("inboxSavedReplies") },
  handler: async (ctx, args) => {
    const existing = await ctx.db.get(args.replyId);
    if (!existing || existing.companyId !== ctx.companyId) throw userError("That saved reply was removed.", "not_found");
    if (existing.createdBy !== ctx.member._id && !isManager(ctx.role)) throw userError("Only the person who wrote it, or a Manager, can remove it.", "not_allowed");
    await ctx.db.patch(existing._id, { archivedAt: Date.now() });
    return null;
  },
});

/** A saved reply with this conversation's {first} and {company} filled in, for the composer. */
export const fillSavedReply = companyQuery({
  args: { replyId: v.id("inboxSavedReplies"), conversationId: v.id("smsConversations") },
  handler: async (ctx, args) => {
    const reply = await ctx.db.get(args.replyId);
    const row = await ctx.db.get(args.conversationId);
    if (!reply || reply.companyId !== ctx.companyId || !row || row.companyId !== ctx.companyId) return null;
    const people = await recipientsAt(ctx, ctx.companyId, "sms", row.address);
    return fillReply(reply.body, { first: firstName(people[0]?.name), company: ctx.company.name });
  },
});

// ── Sending ─────────────────────────────────────────────────────────────────────────────────────

/** Where the browser uploads a photo before it is attached to a reply. */
export const photoUploadUrl = companyMutation({
  args: {},
  handler: async (ctx) => {
    if (!(await allow(ctx, `inbox.photo:${ctx.member._id}`, 30, 10 * 60_000))) throw userError("Too many photos in a few minutes. Wait a moment.");
    return ctx.storage.generateUploadUrl();
  },
});

/**
 * A person's reply, with an optional photo. The person takes the conversation (smsConversations.memberReply), and the
 * text goes through the sending policy like every business text. A photo goes as MMS, only from the Selestial number.
 */
export const send = companyMutation({
  args: { conversationId: v.id("smsConversations"), body: v.string(), clientKey: v.string(), photo: v.optional(v.id("_storage")) },
  handler: async (ctx, args) => {
    const row = await ownedConversation(ctx, args.conversationId);
    if (row.channel === "rcs") throw userError("RCS isn't turned on yet. This conversation goes by text.");
    let photo: { storageId: Id<"_storage">; contentType: string; size: number } | null = null;
    if (args.photo) {
      if (row.provider !== "native") throw userError("Photos can be sent only from your Selestial number.");
      const file = await freshUpload(ctx, args.photo);
      if (!file) throw userError("That photo upload expired. Attach it again.");
      if (!OUTBOUND_TYPES.includes(file.contentType ?? "") || file.size > OUTBOUND_MAX) throw userError(`Attach ${OUTBOUND_WORDS}.`);
      const admitted = await admitFile(ctx, { storageId: args.photo, policy: "photo", source: "inbox_photo", companyId: ctx.companyId, fromLink: false });
      if ("refused" in admitted) throw userError(admitted.refused);
      photo = { storageId: args.photo, contentType: file.contentType ?? "image/jpeg", size: file.size };
    }
    const message = await memberReply(ctx, row, args.body, args.clientKey);
    // A reply that waits (sending hours, a pause) keeps its photo too, so it never goes later as the words alone.
    if (photo && !message.hasMedia && (message.status === "queued" || message.status === "held")) {
      await ctx.db.patch(message._id, { hasMedia: true });
      await ctx.db.insert("inboxMedia", { companyId: ctx.companyId, conversationId: row._id, direction: "out", messageId: message._id, storageId: photo.storageId, contentType: photo.contentType, size: photo.size, state: "stored", at: Date.now() });
    }
    return { messageId: message._id, status: message.status, problem: message.problem ?? null };
  },
});

/**
 * An agent's draft, sent as the person changed it. The draft's approval is skipped with that reason (so the agent does
 * not also send its own), and the person's words go as their reply. Both happen together or not at all.
 */
export const sendInstead = companyMutation({
  args: { conversationId: v.id("smsConversations"), approvalId: v.id("approvals"), body: v.string(), clientKey: v.string() },
  handler: async (ctx, args) => {
    if (!isManager(ctx.role)) throw userError("Only an Owner or Manager decides on an agent's draft.", "not_allowed");
    const row = await ownedConversation(ctx, args.conversationId);
    replyBody(args.body);
    await decideOne(ctx, args.approvalId, { decision: "skipped", note: "Sent an edited reply from the Inbox instead." });
    const message = await memberReply(ctx, row, args.body, args.clientKey);
    return { messageId: message._id, status: message.status, problem: message.problem ?? null };
  },
});

/** Approve or skip an agent's draft from the thread, with exactly the rules of the Approvals page. */
export const decideDraft = companyMutation({
  args: { approvalId: v.id("approvals"), decision: v.union(v.literal("approved"), v.literal("skipped")), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!isManager(ctx.role)) throw userError("Only an Owner or Manager decides on an agent's draft.", "not_allowed");
    const note = args.decision === "skipped" ? args.note?.trim() || "Skipped from the Inbox." : undefined;
    return decideOne(ctx, args.approvalId, { decision: args.decision, ...(note ? { note } : {}) });
  },
});

// ── AI writing help ─────────────────────────────────────────────────────────────────────────────

const assistKind = v.union(...ASSIST_KINDS.map((k) => v.literal(k)));

/** Ask for writing help. The answer arrives in the thread's `assists`; nothing is sent. */
export const assist = companyMutation({
  args: { conversationId: v.id("smsConversations"), kind: assistKind, draft: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ownedConversation(ctx, args.conversationId);
    const draft = args.draft?.trim() || null;
    if (needsDraft(args.kind) && !draft) throw userError("Write something first, then ask to rewrite it.");
    if (draft && draft.length > 1500) throw userError("That draft is too long to rewrite. Keep it under 1,500 characters.");
    if (!(await allow(ctx, `inbox.assist:${ctx.member._id}`, 30, 10 * 60_000))) throw userError("Too many requests for writing help in a few minutes. Wait a moment.");
    const now = Date.now();
    const assistId = await ctx.db.insert("inboxAssists", { companyId: ctx.companyId, conversationId: row._id, memberId: ctx.member._id, kind: args.kind, ...(draft ? { draft } : {}), state: "running", createdAt: now });
    const ai = aiState();
    if (!ai.available) {
      await ctx.db.patch(assistId, { state: "unavailable", problem: ai.why ?? undefined, finishedAt: now });
      return assistId;
    }
    // One request is one unit, held now and charged only when words come back.
    const opened = await openExecution(ctx, { company: ctx.company, key: `inbox-assist:${assistId}`, agent: "chat", task: "inbox_reply_assist", units: 1, autonomous: false, memberId: ctx.member._id, origin: "member", source: { table: "smsConversations", id: row._id }, link: { label: "Inbox", path: `/app/inbox?c=${row._id}` } });
    if (!opened.ok) {
      await ctx.db.patch(assistId, { state: "unavailable", problem: opened.message, finishedAt: now });
      return assistId;
    }
    await ctx.db.patch(assistId, { executionId: opened.executionId });
    await ctx.scheduler.runAfter(0, internal.inbox.runAssist, { assistId });
    return assistId;
  },
});

/** How many of the latest messages the writing help reads. */
const WRITER_READS = 20;

export const assistInput = internalQuery({
  args: { assistId: v.id("inboxAssists") },
  handler: async (ctx, args): Promise<{ input: AssistInput; executionId: Id<"aiExecutions">; companyId: Id<"companies"> } | null> => {
    const row = await ctx.db.get(args.assistId);
    if (!row || row.state !== "running" || !row.executionId) return null;
    const conversation = await ctx.db.get(row.conversationId);
    const company = await ctx.db.get(row.companyId);
    const member = await ctx.db.get(row.memberId);
    // Nothing is written, or charged, for a company whose account was suspended after they asked.
    if (!conversation || !company || company.suspendedAt || !member) return null;
    const people = await recipientsAt(ctx, row.companyId, "sms", conversation.address);
    const inbound = await ctx.db
      .query("smsInbound")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
      .order("desc")
      .take(THREAD_LIMIT);
    const outbound = await ctx.db
      .query("messages")
      .withIndex("by_company_to", (q) => q.eq("companyId", row.companyId).eq("to", conversation.address))
      .order("desc")
      .take(THREAD_LIMIT);
    const readable = await readableByAi(ctx, row.companyId, conversation);
    const relayed = (await relayedAt(ctx, row.companyId, conversation.address, [...inbound, ...outbound], THREAD_LIMIT)).filter(readable);
    const lines = [
      ...inbound.map((m) => ({ from: "customer" as const, text: m.body, at: m.receivedAt })),
      ...outbound.filter((m) => (m.channel ?? "sms") === "sms" && m.body && wentOut(m)).map((m) => ({ from: "us" as const, text: m.body ?? "", at: m.attemptedAt ?? m.queuedAt })),
      ...relayed.map((m) => ({ from: m.direction === "incoming" ? ("customer" as const) : ("us" as const), text: relayedWords(m), at: m.occurredAt })),
    ]
      .filter((line) => line.text.trim())
      .sort((a, b) => a.at - b.at)
      .slice(-WRITER_READS);
    // Written here and not something they were told, from as far back as the conversation is read.
    const unsaid = outbound
      .flatMap((m) => {
        const why = (m.channel ?? "sms") === "sms" && m.body ? unsaidWords(m) : null;
        return why ? [{ text: m.body ?? "", why, at: m.attemptedAt ?? m.queuedAt }] : [];
      })
      .filter((m) => lines.length < WRITER_READS || m.at >= lines[0].at)
      .sort((a, b) => a.at - b.at)
      .slice(-5);
    const input: AssistInput = {
      kind: row.kind,
      company: company.name,
      writer: firstName(member.name) ?? member.name,
      firstName: firstName(people[0]?.name),
      lines: lines.map(({ from, text }) => ({ from, text: withholdAccess(text).text })),
      unsaid: unsaid.map(({ text, why }) => ({ text: withholdAccess(text).text, why })),
      draft: row.draft ?? null,
    };
    return { input, executionId: row.executionId, companyId: row.companyId };
  },
});

export const runAssist = internalAction({
  args: { assistId: v.id("inboxAssists") },
  handler: async (ctx, args) => {
    const started = await ctx.runQuery(internal.inbox.assistInput, { assistId: args.assistId });
    if (!started) {
      // Nothing to write for any more. Ended here, so the person isn't left waiting for the sweep.
      await ctx.runMutation(internal.inbox.finishAssist, { assistId: args.assistId, outcome: { ok: false, why: "Writing help couldn't start. Nothing was charged." }, charged: false });
      return null;
    }
    const meter = usageMeter(paidAi(ctx, { payer: { companyId: started.companyId }, agent: "chat", what: "inbox.reply_assist" }));
    const writer = inboxWriter(meter);
    const held = writer ? await reserveExecution(ctx, started.executionId) : null;
    if (!writer || !held?.ok) {
      await ctx.runMutation(internal.inbox.finishAssist, { assistId: args.assistId, outcome: { ok: false, why: !writer ? "Writing help isn't connected on this workspace yet." : held && !held.ok ? held.message : "Writing help couldn't start." }, charged: false });
      return null;
    }
    const result = await writer.write(started.input);
    await recordMeter(ctx, meter, { companyId: started.companyId, agent: "chat", task: "inbox.reply_assist", executionId: started.executionId });
    const problem = result.ok ? checkAssist(result.text, started.input) : null;
    const outcome = result.ok && !problem ? { ok: true as const, text: result.text.trim() } : { ok: false as const, why: problem ?? (result.ok ? "Nothing usable came back." : result.why) };
    // Charged only when usable words came back from the model.
    await ctx.runMutation(internal.inbox.finishAssist, { assistId: args.assistId, outcome, charged: outcome.ok && result.byModel });
    return null;
  },
});

export const finishAssist = internalMutation({
  args: { assistId: v.id("inboxAssists"), outcome: v.union(v.object({ ok: v.literal(true), text: v.string() }), v.object({ ok: v.literal(false), why: v.string() })), charged: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.assistId);
    if (!row) return null;
    // An answer that comes after the request was closed is not shown, so it is never charged either.
    const open = row.state === "running";
    if (row.executionId) await finishExecution(ctx, row.executionId, args.charged && open ? { completedUnits: 1 } : { ended: "failed" });
    if (!open) return null;
    await ctx.db.patch(row._id, args.outcome.ok ? { state: "done", text: args.outcome.text, finishedAt: Date.now() } : { state: "failed", problem: args.outcome.why.slice(0, 300), finishedAt: Date.now() });
    return null;
  },
});

export type { View };
