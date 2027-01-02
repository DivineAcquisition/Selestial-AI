/**
 * Erasing one customer's or one cleaner's personal details from a company's records, at the Owner's
 * request. Personal fields are cleared or overwritten; rows other records point at stay, so a visit,
 * a pay line or an event still makes sense, now naming "Erased customer" or "Erased cleaner".
 *
 * Every step is written to a deletion record with what it did, and what was kept and why.
 */
import { redactAbout, scrubShared } from "../../agents/collab/erase";
import { endWatchesOn } from "../../agents/collab/subscriptions";
import { eraseFromKnowledge } from "../knowledge/erase";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { assignmentLinks, revokeLink } from "../dispatch/links";
import { revokePortalLink } from "../cleaners/portal";
import { normalAddress } from "../compliance/recipients";
import { recordEvent, type Actor } from "../events";
import { OPEN_ACTION_STATUSES } from "../jobber/schema";
import { setStage, SYSTEM, view } from "../sales/agentOpportunity";

export const ERASED_CUSTOMER = "Erased customer";
export const ERASED_CLEANER = "Erased cleaner";

export type EraseStep = { step: string; state: "done" | "kept" | "failed"; detail: string };

type Ctx = MutationCtx & { companyId: Id<"companies"> };

const MAX_ROWS = 5000;
const DAY = 24 * 60 * 60_000;

/** Reasons shared by both kinds of erasure. */
export const SHARED_KEPT: EraseStep[] = [
  {
    step: "Event log",
    state: "kept",
    detail: "The event log keeps ids and the kind of each thing that happened, with no personal text. It now shows the erased name.",
  },
  {
    step: "Opt-out records",
    state: "kept",
    detail: "Any record that the person asked not to be messaged (a STOP) is kept, so they are never messaged again by mistake.",
  },
  {
    step: "Backups",
    state: "kept",
    detail: "Backups are managed by Convex and are not rewritten. The erased details leave them as the backups expire on the provider's schedule.",
  },
];

function replaceName(value: string | undefined, name: string, replacement: string): string | undefined {
  if (value === undefined || !value.includes(name)) return value;
  return value.split(name).join(replacement);
}

/**
 * Replaces a full name wherever the company's tasks, approvals and coverage notes wrote it. Short
 * names are left alone: replacing two letters would damage other words.
 */
export async function scrubName(ctx: Ctx, name: string, replacement: string): Promise<number> {
  const full = name.trim();
  if (full.length < 3 || full === replacement) return 0;
  let changed = 0;
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_company_status_due", (q) => q.eq("companyId", ctx.companyId))
    .take(MAX_ROWS);
  for (const row of tasks) {
    const patch = {
      title: replaceName(row.title, full, replacement)!,
      nextAction: replaceName(row.nextAction, full, replacement),
      openQuestion: replaceName(row.openQuestion, full, replacement),
      outcome: replaceName(row.outcome, full, replacement),
      trigger: replaceName(row.trigger, full, replacement),
      escalation: replaceName(row.escalation, full, replacement),
    };
    if (Object.entries(patch).some(([field, value]) => value !== row[field as keyof typeof patch])) {
      await ctx.db.patch(row._id, patch);
      changed += 1;
    }
  }
  const approvals = await ctx.db
    .query("approvals")
    .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", ctx.companyId))
    .take(MAX_ROWS);
  for (const row of approvals) {
    const patch = {
      summary: replaceName(row.summary, full, replacement)!,
      reason: replaceName(row.reason, full, replacement)!,
      authorizes: replaceName(row.authorizes, full, replacement),
      ifWaiting: replaceName(row.ifWaiting, full, replacement),
      note: replaceName(row.note, full, replacement),
    };
    const detail = row.carriedOut ? replaceName(row.carriedOut.detail, full, replacement)! : undefined;
    const carriedChanged = row.carriedOut !== undefined && detail !== row.carriedOut.detail;
    if (carriedChanged || Object.entries(patch).some(([field, value]) => value !== row[field as keyof typeof patch])) {
      await ctx.db.patch(row._id, { ...patch, ...(carriedChanged && row.carriedOut ? { carriedOut: { ...row.carriedOut, detail: detail! } } : {}) });
      changed += 1;
    }
  }
  const coverage = await ctx.db
    .query("coverageRequests")
    .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId))
    .take(MAX_ROWS);
  for (const row of coverage) {
    const patch = { detail: replaceName(row.detail, full, replacement), summary: replaceName(row.summary, full, replacement) };
    if (patch.detail !== row.detail || patch.summary !== row.summary) {
      await ctx.db.patch(row._id, patch);
      changed += 1;
    }
  }
  // A schedule check names who was free, whichever customer it was for.
  return changed + (await scrubShared(ctx, ctx.companyId, (text) => replaceName(text, full, replacement)!));
}

/**
 * Ready exports still hold the details that were just erased. Their files are deleted and the exports
 * marked expired; the Owner can ask for a new one.
 */
export async function withdrawExports(ctx: Ctx): Promise<number> {
  const rows = await ctx.db
    .query("dataExports")
    .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
    .take(200);
  let count = 0;
  for (const row of rows) {
    if (row.status !== "ready" && row.status !== "preparing") continue;
    if (row.storageId) await ctx.storage.delete(row.storageId);
    await ctx.db.patch(row._id, { status: "expired", storageId: undefined, problem: "Withdrawn because details in it were erased." });
    count += 1;
  }
  return count;
}

// ── Customers ─────────────────────────────────────────────────────────────────────────────────────

/** Visits that are still to happen or happening. A customer with any of these is not erased. */
export async function openVisitsOf(ctx: Ctx, customer: Doc<"customers">): Promise<Doc<"jobs">[]> {
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  return jobs.filter((job) => job.status === "scheduled" || job.status === "in_progress");
}

/** Blanks the Inbox conversation with this number, unless another client or cleaner here still uses it. Returns texts blanked. */
async function eraseInboxConversation(ctx: Ctx, phone: string, erasing: Id<"customers">): Promise<number> {
  const others = (await ctx.db.query("customers").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId)).take(MAX_ROWS)).some((row) => row._id !== erasing && row.phone && normalAddress("sms", row.phone) === phone);
  const cleaners = (await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId)).take(MAX_ROWS)).some((row) => row.phone && normalAddress("sms", row.phone) === phone);
  if (others || cleaners) return 0;
  const conversation = await ctx.db
    .query("smsConversations")
    .withIndex("by_company_address", (q) => q.eq("companyId", ctx.companyId).eq("address", phone))
    .first();
  if (!conversation) return 0;
  const texts = await ctx.db.query("smsInbound").withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id)).take(MAX_ROWS);
  for (const text of texts) await ctx.db.patch(text._id, { body: "(erased)" });
  // What the team kept around the conversation goes too: the pictures (with their files), the notes, and the writing help that quoted it.
  const media = await ctx.db.query("inboxMedia").withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id)).take(MAX_ROWS);
  for (const row of media) {
    if (row.storageId) await ctx.storage.delete(row.storageId).catch(() => undefined);
    await ctx.db.delete(row._id);
  }
  const notes = await ctx.db.query("inboxNotes").withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id)).take(MAX_ROWS);
  for (const row of notes) await ctx.db.delete(row._id);
  const assists = await ctx.db.query("inboxAssists").withIndex("by_conversation_member", (q) => q.eq("conversationId", conversation._id)).take(MAX_ROWS);
  for (const row of assists) await ctx.db.delete(row._id);
  await ctx.db.patch(conversation._id, { address: `erased:${conversation._id}` });
  return texts.length;
}

/**
 * What Selestial kept from the company's HighLevel sub-account about her: the words, number and email of her texts,
 * calls and emails, and the HighLevel contact linked to her record. An address someone else here still uses keeps
 * its messages (as the Inbox does); only her link to them goes. HighLevel's own copy is the company's, in HighLevel.
 */
async function eraseHighLevelCopies(ctx: Ctx, erasing: Id<"customers">, phone: string | null, email: string | null): Promise<{ messages: number; contacts: number }> {
  const shared = async (address: string, channel: "sms" | "email") => {
    const customers = (await ctx.db.query("customers").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId)).take(MAX_ROWS)).some((row) => row._id !== erasing && (channel === "sms" ? row.phone && normalAddress("sms", row.phone) === address : row.email && normalAddress("email", row.email) === address));
    const cleaners = (await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId)).take(MAX_ROWS)).some((row) => (channel === "sms" ? row.phone && normalAddress("sms", row.phone) === address : row.email && normalAddress("email", row.email) === address));
    return customers || cleaners;
  };
  let messages = 0;
  const contactIds = new Set<string>();
  const keep = new Set<string>();
  for (const [address, channel] of [[phone, "sms"], [email, "email"]] as const) {
    if (!address) continue;
    const others = await shared(address, channel);
    if (others) keep.add(address);
    const rows = await ctx.db
      .query("highlevelMessages")
      .withIndex("by_company_counterpart", (q) => q.eq("companyId", ctx.companyId).eq("counterpart", address))
      .take(MAX_ROWS);
    for (const row of rows) {
      if (row.contactId) contactIds.add(`${row.connectionId}:${row.contactId}`);
      if (others) {
        if (row.customerId === erasing) await ctx.db.patch(row._id, { customerId: undefined });
        continue;
      }
      await ctx.db.patch(row._id, { body: row.body === undefined ? undefined : "(erased)", subject: undefined, transcriptText: undefined, counterpart: undefined, customerId: undefined });
      messages += 1;
    }
  }
  // The HighLevel contacts linked to her, or holding her number or email.
  const contacts: Doc<"highlevelContacts">[] = [];
  for (const state of ["matched", "review", "dismissed"] as const) {
    const rows = await ctx.db
      .query("highlevelContacts")
      .withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", state))
      .take(MAX_ROWS);
    contacts.push(...rows.filter((row) => row.customerId === erasing || contactIds.has(`${row.connectionId}:${row.contactId}`) || (phone !== null && row.phones.includes(phone)) || (email !== null && row.emails.includes(email))));
  }
  for (const contact of contacts) {
    const someoneElse = contact.applicantId !== undefined || contact.cleanerId !== undefined || contact.phones.some((p) => keep.has(p)) || contact.emails.some((e) => keep.has(e));
    if (someoneElse) {
      await ctx.db.patch(contact._id, { customerId: undefined, ...(contact.customerId === erasing && !contact.applicantId && !contact.cleanerId ? { state: "review" as const, method: undefined } : {}) });
    } else {
      await ctx.db.delete(contact._id);
    }
  }
  return { messages, contacts: contacts.length };
}

// ── Jobber ────────────────────────────────────────────────────────────────────────────────────────

/** A Jobber record's personal fields as erasure leaves them: blank now, and kept blank on every later read from Jobber. */
export function erasedJobberFields(kind: "client" | "property" | "user") {
  if (kind === "property") return { address: { line1: "Erased address" } };
  return { name: kind === "client" ? ERASED_CUSTOMER : ERASED_CLEANER, companyName: undefined, email: undefined, phone: undefined, address: undefined };
}

/** Whether the Owner erased this client (dataRights.eraseCustomer keeps a deletion record of it). */
export async function customerErased(ctx: { db: QueryCtx["db"] }, customer: Doc<"customers">): Promise<boolean> {
  const rows = await ctx.db
    .query("deletionRecords")
    .withIndex("by_company_subject", (q) => q.eq("companyId", customer.companyId).eq("subject.id", customer._id))
    .take(10);
  return rows.some((row) => row.subject.kind === "customer");
}

/**
 * The Jobber client Selestial kept about an erased client, and its properties: name, contact details and addresses
 * blanked, and the rows marked erased. They stay, so her work in Jobber still points somewhere; the sync keeps them
 * blank and never writes Jobber's details back to her or makes a new client from them (convex/jobberSync.ts).
 * Returns the properties blanked.
 */
export async function eraseJobberClient(ctx: MutationCtx, record: Doc<"jobberRecords">): Promise<number> {
  const now = Date.now();
  await ctx.db.patch(record._id, { ...erasedJobberFields("client"), erasedAt: record.erasedAt ?? now });
  const children = await ctx.db
    .query("jobberRecords")
    .withIndex("by_company_parent_client", (q) => q.eq("companyId", record.companyId).eq("parent.clientId", record.jobberId))
    .take(MAX_ROWS);
  let properties = 0;
  for (const child of children) {
    if (child.kind !== "property") continue;
    await ctx.db.patch(child._id, { ...erasedJobberFields("property"), erasedAt: child.erasedAt ?? now });
    properties += 1;
  }
  return properties;
}

/** Every Jobber client linked to her (Settings › Jobber listed her name, email, phone and addresses). */
async function eraseJobberCopies(ctx: Ctx, customerId: Id<"customers">): Promise<{ clients: number; properties: number }> {
  const clients = await ctx.db
    .query("jobberRecords")
    .withIndex("by_company_customer_kind", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customerId).eq("kind", "client"))
    .take(MAX_ROWS);
  let properties = 0;
  for (const record of clients) properties += await eraseJobberClient(ctx, record);
  // What agents noticed in Jobber's records is worked out again, naming her as erased.
  if (clients.length) await ctx.scheduler.runAfter(0, internal.jobberFindings.refresh, { companyId: ctx.companyId });
  return { clients: clients.length, properties };
}

const FOLLOW_UP_STOPPED = "Not done: the client's details were erased.";

/**
 * The quote follow-ups agents prepared for her from Jobber (convex/jobberActions.ts prepareFromFindings). Every one
 * loses its drafted words ("Hi Avery, …"). One that hasn't gone is cancelled and its approval closed, so nobody can
 * approve or send it; a message it already handed over and still waiting is stopped. One that went stays recorded,
 * without its words. The approval's summary names her in full, and scrubName rewrites it.
 */
async function stopJobberFollowUps(ctx: Ctx, customer: Doc<"customers">): Promise<{ stopped: number; blanked: number }> {
  const rows = await ctx.db
    .query("jobberActions")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  const full = customer.name.trim();
  const now = Date.now();
  let stopped = 0;
  let blanked = 0;
  for (const action of rows) {
    if (action.change.kind !== "quote_follow_up") continue;
    let went = false;
    if (action.messageId) {
      const message = await ctx.db.get(action.messageId);
      if (message && (message.status === "queued" || message.status === "held")) await ctx.db.patch(message._id, { status: "not_sent", problem: "The customer's details were erased before it went.", body: "Erased.", to: undefined, subject: undefined });
      else if (message && message.status !== "not_sent") went = true;
    }
    const open = OPEN_ACTION_STATUSES.includes(action.status) && !went;
    const result = full.length >= 3 ? replaceName(action.result, full, ERASED_CUSTOMER) : action.result;
    await ctx.db.patch(action._id, {
      change: { kind: "quote_follow_up", channel: action.change.channel, body: "Erased." },
      ...(open ? { status: "cancelled" as const, result: FOLLOW_UP_STOPPED, leaseUntil: undefined, updatedAt: now } : { result }),
    });
    blanked += 1;
    if (!open) continue;
    stopped += 1;
    const approval = action.approvalId ? await ctx.db.get(action.approvalId) : null;
    if (approval?.status === "pending") await ctx.db.patch(approval._id, { status: "expired", note: `No longer needed: ${FOLLOW_UP_STOPPED}`, decidedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "jobber.action_cancelled", actor: { kind: "system" }, subject: { table: "companies", id: ctx.companyId }, data: { kind: action.kind, actionId: action._id } });
  }
  return { stopped, blanked };
}

/**
 * The Jobber team member confirmed as this cleaner: name and contact details blanked, kept blank through later reads.
 * A team member only suggested as her loses the suggestion: nobody confirmed it is her, so it is not erased.
 */
async function eraseJobberTeamMember(ctx: Ctx, cleanerId: Id<"cleaners">): Promise<number> {
  const users = await ctx.db
    .query("jobberRecords")
    .withIndex("by_company_kind_jobber", (q) => q.eq("companyId", ctx.companyId).eq("kind", "user"))
    .take(MAX_ROWS);
  let erased = 0;
  for (const row of users) {
    if (row.cleanerId === cleanerId) {
      await ctx.db.patch(row._id, { ...erasedJobberFields("user"), erasedAt: row.erasedAt ?? Date.now() });
      erased += 1;
    } else if (row.suggestedCleanerId === cleanerId) await ctx.db.patch(row._id, { suggestedCleanerId: undefined });
  }
  return erased;
}

/**
 * A person's business email conversations (convex/managedEmail.ts) and the emails they sent in them: words and
 * addresses blanked, attachments deleted. A conversation found only by address is erased only when it belongs to
 * nobody else on record.
 */
async function eraseEmailConversations(ctx: Ctx, linked: Doc<"emailThreads">[], byAddress: Doc<"emailThreads">[]): Promise<{ threads: number; emails: number }> {
  const threads = new Map<string, Doc<"emailThreads">>();
  for (const thread of linked) threads.set(thread._id, thread);
  for (const thread of byAddress) if (!thread.customerId && !thread.cleanerId && !thread.applicantId) threads.set(thread._id, thread);
  let emails = 0;
  for (const thread of threads.values()) {
    const inbound = await ctx.db.query("emailInbound").withIndex("by_thread", (q) => q.eq("threadId", thread._id)).take(MAX_ROWS);
    for (const row of inbound) {
      for (const file of row.attachments ?? []) if (file.storageId) await ctx.storage.delete(file.storageId).catch(() => undefined);
      await ctx.db.patch(row._id, { from: "erased", fromName: undefined, to: [], cc: undefined, subject: undefined, text: undefined, replyText: undefined, html: undefined, attachments: [] });
      emails += 1;
    }
    await ctx.db.patch(thread._id, { counterpart: `erased:${thread._id}`, counterpartName: undefined, subject: undefined, about: undefined });
  }
  return { threads: threads.size, emails };
}

const emailWords = (erased: { threads: number; emails: number }) =>
  `${erased.threads} email conversation${erased.threads === 1 ? "" : "s"} and ${erased.emails} email${erased.emails === 1 ? "" : "s"} received blanked; attachments deleted.`;

/** Recurring's list repeats a client's name and address to search by, and their own page holds what they wrote there. */
async function eraseRecurring(ctx: Ctx, customerId: Id<"customers">): Promise<EraseStep> {
  const plans = await ctx.db.query("recurringPlanIndex").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customerId)).take(MAX_ROWS);
  const links = await ctx.db.query("planLinks").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customerId)).take(MAX_ROWS);
  const asks = (await Promise.all(plans.map((row) => ctx.db.query("planAsks").withIndex("by_company_ref", (q) => q.eq("companyId", ctx.companyId).eq("ref", row.ref)).take(MAX_ROWS)))).flat();
  for (const row of plans) await ctx.db.patch(row._id, { client: ERASED_CUSTOMER, sortName: `${ERASED_CUSTOMER.toLowerCase()} ${row.ref}`, address: "Erased address", searchText: "" });
  for (const row of links) if (!row.revoked) await ctx.db.patch(row._id, { revoked: { at: Date.now(), by: "system", reason: "The client was erased." }, updatedAt: Date.now() });
  for (const row of asks) if ("words" in row.ask) await ctx.db.patch(row._id, { ask: { ...row.ask, words: "" } as Doc<"planAsks">["ask"], answer: undefined });
  const drafts = (await ctx.db.query("recurringDrafts").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId)).take(MAX_ROWS)).filter((row) => row.customerId === customerId);
  for (const row of drafts) await ctx.db.patch(row._id, { scopeNote: undefined, ...(row.status === "open" ? { status: "dropped" as const } : {}), updatedAt: Date.now() });
  return { step: "Recurring plans", state: "done", detail: `${plans.length} plan${plans.length === 1 ? "" : "s"} in Recurring no longer name or find them; ${links.length} private page${links.length === 1 ? "" : "s"} closed.` };
}

export async function eraseCustomerRecords(ctx: Ctx, customer: Doc<"customers">): Promise<EraseStep[]> {
  const steps: EraseStep[] = [];
  const name = customer.name;
  const phone = customer.phone ? normalAddress("sms", customer.phone) : null;
  const email = customer.email ? normalAddress("email", customer.email) : null;

  await ctx.db.patch(customer._id, { name: ERASED_CUSTOMER, email: undefined, phone: undefined, phoneKey: "", preferences: undefined, privateNotes: undefined, communication: undefined, relationshipNote: undefined, archivedReason: undefined, status: "archived" });
  steps.push({ step: "Customer details", state: "done", detail: "Name replaced with \"Erased customer\"; email, phone, preferences and notes removed; the customer is archived." });

  steps.push(await eraseRecurring(ctx, customer._id));

  const contacts = await ctx.db
    .query("clientContacts")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  for (const contact of contacts) await ctx.db.patch(contact._id, { name: ERASED_CUSTOMER, title: undefined, email: undefined, phone: undefined, status: "archived" });
  const notes = await ctx.db
    .query("clientNotes")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  for (const note of notes) await ctx.db.delete(note._id);
  const inbound = await ctx.db
    .query("inboundMessages")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  for (const message of inbound) await ctx.db.patch(message._id, { from: "erased", body: "(erased)" });
  steps.push({ step: "Contacts, notes and texts", state: "done", detail: `${contacts.length} contact${contacts.length === 1 ? "" : "s"} scrubbed, ${notes.length} internal note${notes.length === 1 ? "" : "s"} deleted, ${inbound.length} received text${inbound.length === 1 ? "" : "s"} blanked.` });

  // Retention: what the customer wrote is blanked, their links are closed, and the cases keep only that they existed.
  const cases = await ctx.db
    .query("retentionCases")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  for (const row of cases) {
    await ctx.db.patch(row._id, { title: "Erased case", happened: "(erased)", customerWords: undefined, ...(row.status === "closed" ? {} : { status: "closed" as const, closedAt: Date.now(), needs: undefined, doing: "Closed.", outcome: { code: "unknown" as const, note: "The customer's data was erased.", by: { kind: "system" as const }, at: Date.now() } }) });
    const entries = await ctx.db.query("retentionEntries").withIndex("by_company_case", (q) => q.eq("companyId", ctx.companyId).eq("caseId", row._id)).take(MAX_ROWS);
    for (const entry of entries) await ctx.db.patch(entry._id, { text: "(erased)", quote: undefined });
    const actions = await ctx.db.query("retentionActions").withIndex("by_company_case", (q) => q.eq("companyId", ctx.companyId).eq("caseId", row._id)).take(MAX_ROWS);
    for (const action of actions) await ctx.db.patch(action._id, { summary: "(erased)", reason: "(erased)", message: undefined, ...(action.status === "proposed" || action.status === "awaiting_approval" || action.status === "underway" ? { status: "cancelled" as const } : {}) });
  }
  const feedback = await ctx.db
    .query("retentionFeedback")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  for (const row of feedback) await ctx.db.patch(row._id, { comment: undefined, ...(row.issue ? { issue: { ...row.issue, description: "(erased)" } } : {}) });
  const careLinks = await ctx.db
    .query("retentionLinks")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  for (const link of careLinks) if (link.revokedAt === undefined) await ctx.db.patch(link._id, { revokedAt: Date.now(), revokeReason: "The customer's data was erased." });
  const signals = await ctx.db
    .query("retentionSignals")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  for (const signal of signals) await ctx.db.patch(signal._id, { what: "(erased)", status: signal.status === "open" || signal.status === "in_case" ? "cleared" : signal.status });
  // Care: the client's words are blanked, steps not yet carried out stop, and requests keep only that they existed.
  const careRequests = await ctx.db
    .query("careRequests")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  for (const row of careRequests) {
    await ctx.db.patch(row._id, { summary: "Erased request", requestedOutcome: "(erased)", ask: {}, facts: [], blocker: undefined, nextAction: undefined, pending: undefined, promised: undefined, nextCheckAt: undefined, waiting: undefined, authority: { ...row.authority, name: ERASED_CUSTOMER }, conversation: { channel: row.conversation.channel, address: "erased" }, ...(row.status === "resolved" || row.status === "closed_no_action" ? {} : { status: "closed_no_action" as const, closedAt: Date.now(), resolution: { at: Date.now(), words: "The client's data was erased.", evidence: [] } }) });
    const entries = await ctx.db.query("careEntries").withIndex("by_request", (q) => q.eq("requestId", row._id)).take(MAX_ROWS);
    for (const entry of entries) await ctx.db.patch(entry._id, { text: "(erased)" });
    const careSteps = await ctx.db.query("careSteps").withIndex("by_request", (q) => q.eq("requestId", row._id)).take(MAX_ROWS);
    for (const step of careSteps) await ctx.db.patch(step._id, { summary: "(erased)", message: undefined, payload: {}, ...(step.status === "proposed" || step.status === "awaiting_approval" || step.status === "ready" ? { status: "cancelled" as const, result: "The client's data was erased." } : {}) });
    const outbox = await ctx.db.query("messages").withIndex("by_company_care_request", (q) => q.eq("companyId", ctx.companyId).eq("careRequestId", row._id)).take(MAX_ROWS);
    for (const message of outbox) await ctx.db.patch(message._id, { body: "Erased.", to: undefined, subject: undefined, ...(message.status === "queued" || message.status === "held" ? { status: "not_sent" as const, problem: "The client's details were erased before it went." } : {}) });
  }
  const careMessages = await ctx.db
    .query("careMessages")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  for (const message of careMessages) await ctx.db.patch(message._id, { text: "(erased)", from: "erased", sealed: undefined, status: message.status === "queued" ? "skipped" : message.status, mailbox: undefined });
  steps.push({ step: "Care requests", state: "done", detail: `${careRequests.length} request${careRequests.length === 1 ? "" : "s"} and ${careMessages.length} message${careMessages.length === 1 ? "" : "s"} blanked; anything not yet sent was stopped.` });
  const customerEmail = customer.email?.trim().toLowerCase();
  const customerThreads = await eraseEmailConversations(
    ctx,
    await ctx.db.query("emailThreads").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id)).take(MAX_ROWS),
    customerEmail ? await ctx.db.query("emailThreads").withIndex("by_company_counterpart", (q) => q.eq("companyId", ctx.companyId).eq("counterpart", customerEmail)).take(MAX_ROWS) : [],
  );
  steps.push({ step: "Business email", state: "done", detail: emailWords(customerThreads) });
  steps.push({ step: "Retention cases and feedback", state: "done", detail: `${cases.length} case${cases.length === 1 ? "" : "s"} and ${feedback.length} feedback record${feedback.length === 1 ? "" : "s"} blanked; ${careLinks.length} customer link${careLinks.length === 1 ? "" : "s"} closed.` });

  const properties = await ctx.db
    .query("properties")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  for (const property of properties) {
    await ctx.db.patch(property._id, { label: undefined, address: { line1: "Erased address", city: "", region: "", postalCode: "" }, accessInstructions: undefined, parking: undefined, crewNotes: undefined, clientNotes: undefined, officeNotes: undefined, details: undefined, geo: undefined, geoMiss: undefined, status: "archived" });
  }
  steps.push({ step: "Properties", state: "done", detail: `${properties.length} address${properties.length === 1 ? "" : "es"} and access instructions removed.` });

  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  let cleared = 0;
  for (const job of jobs) {
    const cancelReason = replaceName(job.cancelReason, name, ERASED_CUSTOMER);
    if (job.instructions !== undefined || job.customerAccess !== undefined || cancelReason !== job.cancelReason) {
      await ctx.db.patch(job._id, { instructions: undefined, customerAccess: undefined, cancelReason });
      cleared += 1;
    }
  }
  steps.push({ step: "Visit instructions", state: "done", detail: `Instructions removed from ${cleared} visit${cleared === 1 ? "" : "s"}.` });

  const shared = await redactAbout(ctx, ctx.companyId, `customers:${customer._id}`);
  steps.push({ step: "Agents' shared work", state: "done", detail: `The words were removed from ${shared} conversation${shared === 1 ? "" : "s"} between agents about them.` });
  const scrubbed = await scrubName(ctx, name, ERASED_CUSTOMER);
  steps.push({ step: "Name in tasks and approvals", state: "done", detail: `The name was replaced in ${scrubbed} task${scrubbed === 1 ? "" : "s"}, approval${scrubbed === 1 ? "" : "s"} or coverage note${scrubbed === 1 ? "" : "s"}.` });

  // What Sales holds: the conversation's words, what the customer told it, and anything still waiting to go.
  const opportunities = await ctx.db
    .query("salesOpportunities")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  let words = 0;
  let stopped = 0;
  for (const opportunity of opportunities) {
    const thread = await ctx.db
      .query("salesMessages")
      .withIndex("by_company_opportunity", (q) => q.eq("companyId", ctx.companyId).eq("opportunityId", opportunity._id))
      .take(MAX_ROWS);
    for (const row of thread) {
      await ctx.db.patch(row._id, { body: "Erased.", subject: undefined });
      words += 1;
    }
    const actions = await ctx.db
      .query("salesActions")
      .withIndex("by_company_opportunity", (q) => q.eq("companyId", ctx.companyId).eq("opportunityId", opportunity._id))
      .take(MAX_ROWS);
    for (const action of actions) await ctx.db.patch(action._id, { body: undefined, subject: undefined, evidence: [], summary: "Erased.", reason: "Erased.", ...(action.status === "prepared" || action.status === "awaiting_approval" ? { status: "discarded" as const, result: "The customer's details were erased." } : {}) });
    const reminders = await ctx.db
      .query("salesFollowUps")
      .withIndex("by_company_opportunity", (q) => q.eq("companyId", ctx.companyId).eq("opportunityId", opportunity._id))
      .take(MAX_ROWS);
    for (const reminder of reminders) {
      if (reminder.status === "scheduled") stopped += 1;
      await ctx.db.patch(reminder._id, { preview: "Erased.", ...(reminder.status === "scheduled" ? { status: "cancelled" as const, stopReason: "The customer's details were erased." } : {}) });
    }
    const outbox = await ctx.db
      .query("messages")
      .withIndex("by_company_opportunity", (q) => q.eq("companyId", ctx.companyId).eq("opportunityId", opportunity._id))
      .take(MAX_ROWS);
    for (const message of outbox) await ctx.db.patch(message._id, { body: "Erased.", to: undefined, subject: undefined, ...(message.status === "queued" || message.status === "held" ? { status: "not_sent" as const, problem: "The customer's details were erased before it went." } : {}) });
    // What the customer told Sales goes; the reply address stops naming this conversation. A closed deal keeps why
    // in a word ("Price"), not in the customer's own words.
    await ctx.db.patch(opportunity._id, { inquiry: opportunity.inquiry === undefined ? undefined : "Erased.", facts: opportunity.facts === undefined ? undefined : [], asked: opportunity.asked === undefined ? undefined : [], timing: undefined, replyKey: undefined, closedReason: opportunity.closedReason === undefined ? undefined : opportunity.closedReason.split(": ")[0] });
    const open = view((await ctx.db.get(opportunity._id))!);
    if (open && open.agent.stage !== "won" && open.agent.stage !== "closed_lost") {
      await ctx.db.patch(opportunity._id, { followUps: "stopped", nextAction: undefined, nextActionAt: undefined, nextBy: undefined });
      await setStage(ctx, view((await ctx.db.get(opportunity._id))!)!, "closed_lost", SYSTEM, { reason: "other", note: "The customer's details were erased." });
    }
  }
  // Her quotes keep their amounts, for the company's records. What she wrote on them goes, and their links close
  // (platform review: the public quote link still served her question and her reason for declining, word for word).
  const quotes = await ctx.db
    .query("salesQuotes")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  let quoteLinks = 0;
  for (const quote of quotes) {
    if (quote.publicId !== undefined) quoteLinks += 1;
    await ctx.db.patch(quote._id, { publicId: undefined, question: undefined, declined: quote.declined ? { at: quote.declined.at } : undefined, acceptance: quote.acceptance ? { name: "Erased.", at: quote.acceptance.at } : undefined });
  }
  steps.push({ step: "Sales conversations", state: "done", detail: `${opportunities.length} inquir${opportunities.length === 1 ? "y" : "ies"} closed or cleared; the words of ${words} message${words === 1 ? "" : "s"} and what the customer told Sales removed; ${stopped} planned reminder${stopped === 1 ? "" : "s"} cancelled. Quotes keep their amounts, for the company's records.` });
  await eraseFromKnowledge(ctx, { companyId: ctx.companyId, name, replacement: ERASED_CUSTOMER, records: [customer._id, ...careRequests.map((r) => r._id), ...opportunities.map((o) => o._id)], ownWords: true });
  steps.push({ step: "Company Knowledge", state: "done", detail: "Calls with this client are being stopped and their transcripts deleted. Unanswered questions and reply suggestions made from this client's words are being blanked and closed, and the name replaced in other knowledge records, a few hundred at a time. Approved entries keep the company's own words." });

  // Google Ads leads keep that a lead came in, not who it was. The click id goes, and a report not yet sent to Google
  // stops (platform review P4-072: the leads page showed her name, email and phone, and her click id was still reported).
  const adLeads = await ctx.db
    .query("googleLeads")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  let reportsStopped = 0;
  for (const lead of adLeads) {
    await ctx.db.patch(lead._id, { name: undefined, email: undefined, phone: undefined, postalCode: undefined, gclid: undefined });
    const reports = await ctx.db
      .query("googleConversions")
      .withIndex("by_company_lead", (q) => q.eq("companyId", ctx.companyId).eq("leadId", lead._id))
      .take(MAX_ROWS);
    for (const report of reports) {
      if (report.status !== "queued") continue;
      await ctx.db.patch(report._id, { status: "skipped", reason: "The customer's details were erased." });
      const job = await ctx.db
        .query("googleJobs")
        .withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", `conversion:${report.jobId}`))
        .first();
      if (job && (job.status === "queued" || job.status === "uncertain")) await ctx.db.patch(job._id, { status: "cancelled", lastError: "The customer's details were erased.", updatedAt: Date.now() });
      reportsStopped += 1;
    }
  }
  steps.push({ step: "Google Ads leads", state: "done", detail: `Name, email, phone, ZIP code and Google click id removed from ${adLeads.length} lead${adLeads.length === 1 ? "" : "s"}; ${reportsStopped} conversion report${reportsStopped === 1 ? "" : "s"} not yet sent stopped.` });

  // Every message stored against her, whatever planned it: one still waiting stops, and none keeps her number or words
  // (platform review P4-020: a follow-up the office scheduled before the erasure still went to her old number).
  const toHer = await ctx.db
    .query("messages")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
    .take(MAX_ROWS);
  for (const message of toHer) {
    const waiting = message.status === "queued" || message.status === "held";
    await ctx.db.patch(message._id, { body: "Erased.", to: undefined, subject: undefined, ...(waiting ? { status: "not_sent" as const, problem: "The customer's details were erased before it went." } : {}) });
  }
  steps.push({ step: "Queued messages", state: "done", detail: "Any message still waiting to go to this customer was stopped." });
  // The Inbox keeps its own copy of each text: blanked too, and the conversation stops naming her number, unless
  // someone else at the company still uses it (P4-021).
  const inboxCleared = phone ? await eraseInboxConversation(ctx, phone, customer._id) : 0;
  steps.push({ step: "Inbox", state: "done", detail: `${inboxCleared} text${inboxCleared === 1 ? "" : "s"} in the Inbox blanked, and her number removed from the conversation.` });
  const highlevel = await eraseHighLevelCopies(ctx, customer._id, phone, email);
  if (highlevel.messages || highlevel.contacts) {
    steps.push({ step: "HighLevel", state: "done", detail: `${highlevel.messages} message${highlevel.messages === 1 ? "" : "s"} read from HighLevel blanked and ${highlevel.contacts} HighLevel contact link${highlevel.contacts === 1 ? "" : "s"} removed. HighLevel's own copy stays in the company's sub-account.` });
  }
  const jobber = await eraseJobberCopies(ctx, customer._id);
  const followUps = await stopJobberFollowUps(ctx, customer);
  if (jobber.clients || followUps.blanked) {
    const copies = jobber.clients ? `Name, email, phone and addresses removed from ${jobber.clients} Jobber client record${jobber.clients === 1 ? "" : "s"} and ${jobber.properties} Jobber propert${jobber.properties === 1 ? "y" : "ies"} kept in Selestial; later reads from Jobber don't bring them back. Jobber's own copy stays in the company's Jobber account.` : "";
    const drafts = followUps.blanked ? `The words of ${followUps.blanked} quote follow-up${followUps.blanked === 1 ? "" : "s"} prepared for this client removed; ${followUps.stopped} not yet sent ${followUps.stopped === 1 ? "was" : "were"} cancelled, and can't be approved or sent.` : "";
    steps.push({ step: "Jobber", state: "done", detail: [copies, drafts].filter(Boolean).join(" ") });
  }
  steps.push({ step: "Action links", state: "done", detail: `${quoteLinks} quote link${quoteLinks === 1 ? "" : "s"} closed.` });

  const withdrawn = await withdrawExports(ctx);
  steps.push({ step: "Earlier exports", state: "done", detail: `${withdrawn} earlier export${withdrawn === 1 ? "" : "s"} of the company's records deleted.` });

  steps.push({ step: "Visits", state: "kept", detail: "Past and cancelled visits stay, with their times and prices, for the company's records and cleaners' pay. They now point at the erased customer." });
  steps.push(...SHARED_KEPT);
  return steps;
}

// ── Cleaners ──────────────────────────────────────────────────────────────────────────────────────

/** Photos deleted in one transaction: each is a row and a file in storage. */
const PHOTOS_PER_STEP = 500;

/** Deletes up to one step's worth of the photos a cleaner uploaded, files and rows (platform review P2-087). */
export async function erasePhotoBatch(ctx: MutationCtx, companyId: Id<"companies">, cleanerId: Id<"cleaners">): Promise<{ deleted: number; gone: number; more: boolean }> {
  const rows = await ctx.db
    .query("evidence")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId))
    .take(PHOTOS_PER_STEP + 1);
  const batch = rows.slice(0, PHOTOS_PER_STEP);
  let gone = 0;
  for (const row of batch) {
    try {
      await ctx.storage.delete(row.storageId);
    } catch {
      // The file is already gone. The row still goes, so nothing points at it.
      gone += 1;
    }
    await ctx.db.delete(row._id);
  }
  return { deleted: batch.length, gone, more: rows.length > PHOTOS_PER_STEP };
}

async function cleanerAssignments(ctx: Ctx, cleaner: Doc<"cleaners">): Promise<Doc<"assignments">[]> {
  return ctx.db
    .query("assignments")
    .withIndex("by_company_cleaner_status", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id))
    .take(MAX_ROWS);
}

/**
 * An open offer, or an accepted place on a visit that is still to happen or happening. Read by status and, for accepted
 * work, by visit start from two days ago on (plus rows with no start kept): the first 5,000 of all the cleaner's rows,
 * oldest accepted first, missed tomorrow's visit for a cleaner with a long history, and the erasure went ahead
 * (platform review P2-081).
 */
export async function openWorkOf(ctx: Ctx, cleaner: Doc<"cleaners">): Promise<Doc<"assignments">[]> {
  const out: Doc<"assignments">[] = [];
  const offered = await ctx.db
    .query("assignments")
    .withIndex("by_company_cleaner_status", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id).eq("status", "offered"))
    .take(MAX_ROWS);
  const accepted = await ctx.db
    .query("assignments")
    .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id).eq("status", "accepted").gte("jobStartsAt", Date.now() - 2 * DAY))
    .take(MAX_ROWS);
  const unknown = await ctx.db
    .query("assignments")
    .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id).eq("status", "accepted").eq("jobStartsAt", undefined))
    .take(MAX_ROWS);
  for (const assignment of [...offered, ...accepted, ...unknown]) {
    const job = await ctx.db.get(assignment.jobId);
    if (job && (job.status === "scheduled" || job.status === "in_progress")) out.push(assignment);
  }
  return out;
}

export async function eraseCleanerRecords(ctx: Ctx, cleaner: Doc<"cleaners">, actor: Actor): Promise<EraseStep[]> {
  const steps: EraseStep[] = [];
  const name = cleaner.name;
  const cleanerEmail = cleaner.email?.trim().toLowerCase();

  // The verified phone is a copy of the number too (platform review P2-050).
  await ctx.db.patch(cleaner._id, { name: ERASED_CLEANER, email: undefined, phone: undefined, phoneVerified: undefined, skills: [], serviceAreas: [], pay: undefined, status: "ended" });
  steps.push({ step: "Cleaner details", state: "done", detail: "Name replaced with \"Erased cleaner\"; email, phone, skills, service areas and pay rate removed; the cleaner is ended." });
  const cleanerThreads = await eraseEmailConversations(
    ctx,
    await ctx.db.query("emailThreads").withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id)).take(MAX_ROWS),
    cleanerEmail ? await ctx.db.query("emailThreads").withIndex("by_company_counterpart", (q) => q.eq("companyId", ctx.companyId).eq("counterpart", cleanerEmail)).take(MAX_ROWS) : [],
  );
  steps.push({ step: "Business email", state: "done", detail: emailWords(cleanerThreads) });

  const windows = await ctx.db
    .query("availabilityWindows")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id))
    .take(MAX_ROWS);
  for (const row of windows) await ctx.db.delete(row._id);
  const timeOff = await ctx.db
    .query("timeOff")
    .withIndex("by_company_cleaner_end", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id))
    .take(MAX_ROWS);
  for (const row of timeOff) await ctx.db.delete(row._id);
  steps.push({ step: "Availability and time off", state: "done", detail: `${windows.length} availability window${windows.length === 1 ? "" : "s"} and ${timeOff.length} time-off entr${timeOff.length === 1 ? "y" : "ies"} deleted.` });

  const assignments = await cleanerAssignments(ctx, cleaner);
  // Read by the cleaner, not through their first 5,000 assignments' jobs: photos on any later visit stayed in file
  // storage (platform review P2-087). More than one step deletes go in steps of their own, straight after.
  const photos = await erasePhotoBatch(ctx, ctx.companyId, cleaner._id);
  if (photos.more) await ctx.scheduler.runAfter(0, internal.dataRights.erasePhotos, { companyId: ctx.companyId, cleanerId: cleaner._id });
  steps.push({
    step: "Photos",
    state: "done",
    detail: `${photos.deleted} photo${photos.deleted === 1 ? "" : "s"} the cleaner uploaded deleted from file storage${photos.gone ? ` (${photos.gone} were already gone)` : ""}${photos.more ? ". The rest are being deleted now, a few hundred at a time" : ""}.`,
  });

  const messages = await ctx.db
    .query("messages")
    .withIndex("by_company_queued", (q) => q.eq("companyId", ctx.companyId))
    .take(MAX_ROWS * 4);
  let cancelled = 0;
  let numbers = 0;
  for (const message of messages) {
    if (message.cleanerId !== cleaner._id) continue;
    if (message.status === "queued") {
      await ctx.db.patch(message._id, { status: "not_sent", problem: "Withdrawn: the cleaner's details were erased.", to: undefined });
      cancelled += 1;
    } else if (message.to !== undefined) {
      await ctx.db.patch(message._id, { to: undefined });
    }
    numbers += 1;
  }
  steps.push({ step: "Queued messages", state: "done", detail: `${cancelled} waiting message${cancelled === 1 ? "" : "s"} withdrawn.` });
  steps.push({ step: "Phone number on past messages", state: "done", detail: `Removed from ${numbers} message${numbers === 1 ? "" : "s"}. What each message said is kept; it holds no link and no phone number.` });

  let revoked = 0;
  for (const assignment of assignments) {
    for (const link of await assignmentLinks(ctx, assignment)) {
      if (link.revokedAt !== undefined) continue;
      await revokeLink(ctx, link, "The cleaner's details were erased.", actor);
      revoked += 1;
    }
  }
  steps.push({ step: "Action links", state: "done", detail: `${revoked} link${revoked === 1 ? "" : "s"} still open were closed.` });
  // How she is paid, what she uploaded for her requirements, and her own portal (platform review P4-022: her Zelle phone,
  // mailing address, scanned licence and portal link all stayed).
  const payouts = await ctx.db
    .query("payoutPreferences")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id))
    .take(MAX_ROWS);
  for (const row of payouts) await ctx.db.patch(row._id, { handle: undefined, mailingAddress: undefined });
  // Stripe's answer about their bank for company-funded ACH: their bank's last four digits, and nothing owed depends on it.
  const enrolled = await ctx.db
    .query("achEnrollments")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id))
    .take(MAX_ROWS);
  for (const row of enrolled) await ctx.db.delete(row._id);
  // Their own Stripe payout account for this company is only pointed at from here. Stripe keeps what the law has it keep.
  const payee = await ctx.db
    .query("connectPayees")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id))
    .take(MAX_ROWS);
  for (const row of payee) await ctx.db.delete(row._id);
  const requirements = await ctx.db
    .query("workerRequirements")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id))
    .take(MAX_ROWS);
  let files = 0;
  for (const row of requirements) {
    for (const file of row.evidence?.files ?? []) {
      await ctx.storage.delete(file.storageId).catch(() => undefined);
      files += 1;
    }
    if (row.evidence) await ctx.db.patch(row._id, { evidence: undefined });
  }
  const portals = await ctx.db
    .query("portalLinks")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id))
    .take(MAX_ROWS);
  let codes = 0;
  for (const link of portals) {
    await revokePortalLink(ctx, link, "The cleaner's details were erased.", actor);
    // The codes sent to her keep the phone or email she typed for them: they go too (platform review P3-057).
    const sent = await ctx.db
      .query("portalCodes")
      .withIndex("by_link", (q) => q.eq("linkId", link._id))
      .take(MAX_ROWS);
    for (const row of sent) await ctx.db.delete(row._id);
    codes += sent.length;
  }
  steps.push({ step: "Pay details, documents and portal", state: "done", detail: `Payout details removed from ${payouts.length} record${payouts.length === 1 ? "" : "s"}; ${files} uploaded document${files === 1 ? "" : "s"} deleted from file storage; ${portals.length} portal link${portals.length === 1 ? "" : "s"} closed${codes ? `, with the ${codes} verification code${codes === 1 ? "" : "s"} sent to her` : ""}.` });
  steps.push({ step: "Tax documents", state: "kept", detail: "Tax documents stay as the law requires for the company's filings." });

  let located = 0;
  for (const assignment of assignments) {
    const checkIn = assignment.checkIn ? { at: assignment.checkIn.at } : undefined;
    const late = assignment.late ? { reportedAt: assignment.late.reportedAt, etaAt: assignment.late.etaAt } : undefined;
    const completion = assignment.completion ? { submittedAt: assignment.completion.submittedAt, incomplete: assignment.completion.incomplete } : undefined;
    const endReason = replaceName(assignment.endReason, name, ERASED_CLEANER);
    const touched =
      (assignment.checkIn && (assignment.checkIn.lat !== undefined || assignment.checkIn.lng !== undefined || assignment.checkIn.accuracyM !== undefined)) ||
      assignment.late?.reason !== undefined ||
      assignment.completion?.note !== undefined ||
      endReason !== assignment.endReason;
    if (!touched) continue;
    await ctx.db.patch(assignment._id, { checkIn, late, completion, endReason });
    located += 1;
  }
  // Time records keep their times for pay; the positions taken at check-in and check-out go, and so do correction reasons in her words.
  const entries = await ctx.db
    .query("timeEntries")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id))
    .take(MAX_ROWS);
  for (const row of entries) if (row.startPosition || row.endPosition) await ctx.db.patch(row._id, { startPosition: undefined, endPosition: undefined });
  const corrections = await ctx.db
    .query("timeCorrections")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id))
    .take(MAX_ROWS);
  for (const row of corrections) if (row.byMember === undefined) await ctx.db.patch(row._id, { reason: "Removed when the cleaner's details were erased." });
  const signIns = await ctx.db
    .query("cleanerAccounts")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id))
    .take(MAX_ROWS);
  for (const row of signIns) await ctx.db.delete(row._id);
  steps.push({ step: "Check-in locations and notes", state: "done", detail: `Location, delay reasons and completion notes cleared on ${located} assignment${located === 1 ? "" : "s"}; positions cleared on ${entries.length} time record${entries.length === 1 ? "" : "s"}; ${signIns.length} My Work sign-in${signIns.length === 1 ? "" : "s"} removed. The times are kept.` });
  const jobberUsers = await eraseJobberTeamMember(ctx, cleaner._id);
  if (jobberUsers) {
    steps.push({ step: "Jobber", state: "done", detail: `Name, email and phone removed from ${jobberUsers} Jobber team member record${jobberUsers === 1 ? "" : "s"} kept in Selestial; later reads from Jobber don't bring them back. Jobber's own copy stays in the company's Jobber account.` });
  }

  await eraseFromKnowledge(ctx, { companyId: ctx.companyId, name, replacement: ERASED_CLEANER, records: [cleaner._id], ownWords: false });
  steps.push({ step: "Company Knowledge", state: "done", detail: "The name is being replaced in knowledge records, a few hundred at a time. Instructions the cleaner suggested stay, as the company's." });
  const shared = await redactAbout(ctx, ctx.companyId, `cleaners:${cleaner._id}`);
  await endWatchesOn(ctx, ctx.companyId, `cleaners:${cleaner._id}`, "The cleaner's details were erased.");
  steps.push({ step: "Agents' shared work", state: "done", detail: `The words were removed from ${shared} conversation${shared === 1 ? "" : "s"} between agents about them.` });
  const scrubbed = await scrubName(ctx, name, ERASED_CLEANER);
  steps.push({ step: "Name in tasks and approvals", state: "done", detail: `The name was replaced in ${scrubbed} task${scrubbed === 1 ? "" : "s"}, approval${scrubbed === 1 ? "" : "s"} or coverage note${scrubbed === 1 ? "" : "s"}.` });

  const withdrawn = await withdrawExports(ctx);
  steps.push({ step: "Earlier exports", state: "done", detail: `${withdrawn} earlier export${withdrawn === 1 ? "" : "s"} of the company's records deleted.` });

  steps.push({ step: "Assignments and pay", state: "kept", detail: "Assignments stay, with the pay each one carried, for the company's pay records. They now point at the erased cleaner." });
  steps.push({ step: "Job reports", state: "kept", detail: "Reports from jobs describe the property and the work, and stay with the visit." });
  steps.push(...SHARED_KEPT);
  return steps;
}
