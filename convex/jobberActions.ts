/**
 * What agents do from Jobber's records (docs/integrations/jobber/phase-4.md): prepare an action, put it through
 * the shared approvals queue and Agent permissions, and carry it out only on what is true at that moment.
 *
 *  - A change to Jobber (assign or reschedule a visit) is offered only once its mutation is verified
 *    (convex/lib/jobber/writes.ts). It is written once, under its persisted action id. When Jobber doesn't
 *    answer, the visit is read back before anything is tried again, so a slow answer never makes it twice.
 *    It shows as done only after Jobber confirms.
 *  - A follow-up on an open Jobber quote goes through Selestial's own texting or email, under the shared
 *    sending policy (consent, quiet hours, do-not-contact), never through Jobber. The quote is read again
 *    from Jobber before it is handed over and checked again as it goes. An accepted, converted, declined
 *    or archived quote, a reply, or a message someone on the team sent stops it.
 *  - Each action type is off until the Owner turns it on in Agent permissions. Agents prepare follow-ups
 *    only for quotes made after Jobber was connected: records brought over at connection are context, never
 *    a reason to contact anyone.
 *  - Disconnecting Jobber stops everything that hasn't happened yet.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { jobberAccess } from "./jobberAccess";
import { queueRefresh } from "./jobberFindings";
import { firstImportedAt, go, usable, wait } from "./jobberSync";
import { requestApproval } from "./lib/approvalQueue";
import { authorityFor } from "./lib/authority";
import { companyQuery, managerMutation } from "./lib/builders";
import { ConnectorError } from "./lib/connectors/common";
import { userError } from "./lib/errors";
import { recordEvent, type Actor } from "./lib/events";
import { graphql, mutate, oneQuery, toRecords } from "./lib/jobber/api";
import { norm } from "./lib/jobber/findings";
import { agentsOf, OPEN_ACTION_STATUSES, type ActionKind, type JobberAgent } from "./lib/jobber/schema";
import { isWrite, WRITES, writeAvailability, type WriteKind } from "./lib/jobber/writes";
import { readProfile } from "./lib/compliance/profile";
import { normalAddress } from "./lib/compliance/recipients";
import { highlevelAt } from "./lib/inbox/relayed";
import { canReach, channelFor, deliveryWords, queueSalesMessage } from "./lib/sales/outbox";
import { customerFacingName } from "./lib/booking/settings";
import { greetingName } from "./lib/greeting";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** How long an approval waits before it expires. Silence is never approval. */
const DECIDE_WITHIN = 48 * HOUR;
/** Someone contacted the client this recently: another follow-up would be a second voice on the same thing. */
const RECENT_CONTACT = 3 * DAY;
/** How long one worker holds a write, and when an unanswered write is read back. */
const LEASE = 2 * 60_000;
const RECONCILE_AFTER = 60_000;
/** A write Jobber didn't confirm is tried again at most once, and only after reading the visit back. */
const MAX_WRITE_ATTEMPTS = 2;

const PERMISSION: Record<ActionKind, string> = {
  assign_visit: WRITES.assign_visit.permission,
  reschedule_visit: WRITES.reschedule_visit.permission,
  quote_follow_up: "sales.jobber_quote_follow_up",
};
const AGENT: Record<ActionKind, JobberAgent> = { assign_visit: "dispatch", reschedule_visit: "dispatch", quote_follow_up: "sales" };
/** A quote still waiting on the client. "Changes requested" waits on the business, so it gets no follow-up. */
const FOLLOW_UP_STATUSES = ["awaiting_response", "sent"];

type Ctx = QueryCtx | MutationCtx;
type Action = Doc<"jobberActions">;
type JobberRecord = Doc<"jobberRecords">;
type Change = Action["change"];
type Refusal = { ok: false; why: string };

// ── Reading what's true now ─────────────────────────────────────────────────────────────────────

async function connectionOf(ctx: Ctx, companyId: Id<"companies">) {
  return ctx.db
    .query("connectorConnections")
    .withIndex("by_company_system", (q) => q.eq("companyId", companyId).eq("system", "jobber"))
    .order("desc")
    .first();
}

/** The record as it stood: anything here that changes means someone changed it in Jobber since. */
export function stampOf(record: JobberRecord): string {
  return JSON.stringify([record.jobberUpdatedAt ?? null, record.status ?? null, [...(record.assignedUserIds ?? [])].sort(), record.startsAt ?? null, record.endsAt ?? null, record.completedAt ?? null, Boolean(record.removedAt), Boolean(record.detachedAt), Boolean(record.archived)]);
}

/** The record's current version is the one Selestial wrote, so it changed because of Selestial, not a person. */
export function changedBySelestial(record: JobberRecord): boolean {
  return Boolean(record.selestialWrite && record.jobberUpdatedAt !== undefined && record.selestialWrite.updatedAt === record.jobberUpdatedAt);
}

const live = (r: JobberRecord) => !r.removedAt && !r.detachedAt;
const labelOf = (r: JobberRecord) => (r.kind === "quote" ? (r.number ? `Quote #${r.number}` : "A quote") : r.kind === "visit" ? (r.title ?? "A visit") : (r.title ?? r.name ?? "A record"));

/** Why a quote can't be followed up now, or null. Read from the records kept in sync with Jobber. */
async function quoteClosed(ctx: Ctx, quote: JobberRecord): Promise<string | null> {
  if (!live(quote)) return quote.detachedAt ? "Jobber is no longer connected." : "The quote was deleted in Jobber.";
  const status = norm(quote.status);
  if (!FOLLOW_UP_STATUSES.includes(status)) return `Jobber shows the quote as ${status.replace(/_/g, " ") || "closed"}.`;
  if (quote.parent.clientId) {
    const work = await ctx.db
      .query("jobberRecords")
      .withIndex("by_company_parent_client", (q) => q.eq("companyId", quote.companyId).eq("parent.clientId", quote.parent.clientId))
      .take(2000);
    if (work.some((r) => r.kind === "job" && r.parent.quoteId === quote.jobberId && live(r))) return "A job was made from the quote in Jobber.";
  }
  return null;
}

/** Whether contacting this client now would be a second voice, or would talk over their own reply. */
async function contactBlocked(ctx: Ctx, companyId: Id<"companies">, customerId: Id<"customers">, since: number, now: number): Promise<string | null> {
  const replied = await ctx.db
    .query("inboundMessages")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId).gt("receivedAt", since))
    .first();
  if (replied) return "The client has written to you since. Read their message first.";
  // The team's own text from HighLevel is contact too, and so is what the client wrote there.
  const customer = await ctx.db.get(customerId);
  const address = normalAddress("sms", customer?.phone);
  const relayed = address ? await highlevelAt(ctx, companyId, address, 20) : [];
  if (relayed.some((m) => m.direction === "incoming" && m.occurredAt > since)) return "The client has written to you since. Read their message first.";
  if (relayed.some((m) => m.direction === "outgoing" && m.occurredAt > now - RECENT_CONTACT)) return "Someone already contacted this client in the last 3 days.";
  const filed = await ctx.db
    .query("messages")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId).gt("queuedAt", now - RECENT_CONTACT))
    .take(50);
  // A reply from the Inbox is filed by the number it went to when that number isn't this client's alone.
  const toThem = address
    ? await ctx.db
        .query("messages")
        .withIndex("by_company_to", (q) => q.eq("companyId", companyId).eq("to", address).gt("queuedAt", now - RECENT_CONTACT))
        .take(50)
    : [];
  const recent = [...filed, ...toThem];
  if (recent.some((m) => m.purpose !== "member_notice" && m.status !== "not_sent" && m.status !== "failed")) return "Someone already contacted this client in the last 3 days.";
  return null;
}

/** Whether the agent and the Owner's permissions allow this action now. */
async function allowed(ctx: Ctx, connection: Doc<"connectorConnections">, kind: ActionKind): Promise<{ ok: true; level: "propose" | "execute_and_report" | "execute" } | Refusal> {
  if (!usable(connection) || !connection.sync) return { ok: false, why: "Jobber isn't being kept in sync." };
  if (!agentsOf(connection.jobberSetup).includes(AGENT[kind])) return { ok: false, why: "This agent isn't using Jobber. Turn it on in Settings › Jobber." };
  if (isWrite(kind)) {
    const available = writeAvailability(connection, kind);
    if (!available.ok) return available;
  }
  const authority = await authorityFor(ctx, connection.companyId, PERMISSION[kind]);
  if (authority.kind === "unavailable") return { ok: false, why: authority.why };
  if (authority.kind === "paused") return { ok: false, why: "This agent is paused." };
  if (authority.kind !== "level") return { ok: false, why: "This isn't something an agent can do." };
  if (authority.level === "off") return { ok: false, why: "Off in Agent permissions. The Owner can turn it on." };
  return { ok: true, level: authority.level };
}

/** The checks that depend on the record and the client, at preparing, approving and sending. */
async function stillRight(ctx: Ctx, action: Pick<Action, "kind" | "companyId" | "customerId" | "createdAt">, record: JobberRecord | null): Promise<string | null> {
  if (!record || record.companyId !== action.companyId) return "The Jobber record no longer exists.";
  if (!live(record)) return record.detachedAt ? "Jobber is no longer connected." : "The record was deleted in Jobber.";
  if (action.kind === "quote_follow_up") {
    const closed = await quoteClosed(ctx, record);
    if (closed) return closed;
    if (!action.customerId) return "The quote's client isn't linked to a Selestial client yet.";
    return contactBlocked(ctx, action.companyId, action.customerId, Math.min(action.createdAt, record.jobberCreatedAt ?? action.createdAt), Date.now());
  }
  if (record.completedAt !== undefined || norm(record.status) === "completed") return "The visit was completed in Jobber.";
  return null;
}

// ── Preparing ───────────────────────────────────────────────────────────────────────────────────

async function followUpDraft(ctx: MutationCtx, company: Doc<"companies">, customer: Doc<"customers">, quote: JobberRecord): Promise<Change> {
  const profile = await readProfile(ctx, company._id);
  const from = profile.messaging.senderName?.trim() || (await customerFacingName(ctx, company));
  const first = greetingName(customer.name);
  const what = quote.title ? ` for ${quote.title}` : "";
  const channel = channelFor(customer);
  const body = `Hi ${first}, it's ${from}. Following up on the quote we sent${what}. Do you have any questions, or would you like to go ahead? Reply here anytime.`;
  return channel === "email" ? { kind: "quote_follow_up", channel, subject: `Your quote from ${from}`, body } : { kind: "quote_follow_up", channel, body };
}

function describe(kind: ActionKind, record: JobberRecord, change: Change, customer: string | null): { summary: string; authorizes: string } {
  if (change.kind === "assign_visit")
    return { summary: `Assign ${change.names.join(", ") || "no one"} to ${labelOf(record)} in Jobber`, authorizes: `Selestial changes who is on this visit in Jobber to ${change.names.join(", ") || "no one"}. Nobody is messaged by Selestial; Jobber's own notifications are Jobber's.` };
  if (change.kind === "reschedule_visit")
    return { summary: `Move ${labelOf(record)} in Jobber`, authorizes: `Selestial changes the visit's time in Jobber. Nobody is messaged by Selestial; Jobber's own reminders and notifications are Jobber's.` };
  const how = change.channel === "email" ? "email" : "text";
  return { summary: `Follow up with ${customer ?? "the client"} about ${labelOf(record)} by ${how}`, authorizes: `Selestial sends ${customer ?? "the client"} one ${how} from your Selestial ${change.channel === "email" ? "email" : "number"}, as written. Nothing changes in Jobber.` };
}

type PrepareInput = { companyId: Id<"companies">; kind: ActionKind; record: JobberRecord; change?: Change; findingKey?: string; by: Action["preparedBy"]; reason: string };

/**
 * Prepares one action and routes it by the Owner's permission: Ask me first goes to the approvals queue;
 * a level that lets the agent act starts it now. Prepared twice, it answers with the first.
 */
async function prepareAction(ctx: MutationCtx, input: PrepareInput): Promise<{ ok: true; actionId: Id<"jobberActions"> } | Refusal> {
  const { kind, record } = input;
  const connection = await connectionOf(ctx, input.companyId);
  if (!connection || record.connectionId !== connection._id) return { ok: false, why: "This record isn't from the Jobber account that's connected." };
  const may = await allowed(ctx, connection, kind);
  if (!may.ok) return may;
  const company = (await ctx.db.get(input.companyId))!;
  const customer = record.customerId ? await ctx.db.get(record.customerId) : null;
  let change = input.change;
  if (kind === "quote_follow_up") {
    if (record.kind !== "quote") return { ok: false, why: "Only a quote can be followed up." };
    if (!customer) return { ok: false, why: "The quote's client isn't linked to a Selestial client yet." };
    const reach = await canReach(ctx, company._id, customer, channelFor(customer));
    if (!reach.ok) return { ok: false, why: reach.words };
    change = await followUpDraft(ctx, company, customer, record);
  } else if (record.kind !== "visit") return { ok: false, why: "Only a visit can be changed this way." };
  if (!change || change.kind !== kind) return { ok: false, why: "Say what should change." };
  const wrong = await stillRight(ctx, { kind, companyId: input.companyId, customerId: customer?._id, createdAt: Date.now() }, record);
  if (wrong) return { ok: false, why: wrong };
  const stamp = stampOf(record);
  // One follow-up per quote, ever. A change is one per record version and content.
  const key = kind === "quote_follow_up" ? `${kind}:${record.jobberId}` : `${kind}:${record.jobberId}:${record.jobberUpdatedAt ?? 0}:${JSON.stringify(change)}`;
  const existing = await ctx.db
    .query("jobberActions")
    .withIndex("by_company_key", (q) => q.eq("companyId", input.companyId).eq("key", key))
    .first();
  if (existing) return { ok: true, actionId: existing._id };
  if (kind === "quote_follow_up" && customer) {
    // Another follow-up for this client still waiting: one voice at a time.
    const open = await ctx.db
      .query("jobberActions")
      .withIndex("by_company_status", (q) => q.eq("companyId", input.companyId).eq("status", "awaiting_approval"))
      .take(200);
    if (open.some((a) => a.customerId === customer._id && a.kind === "quote_follow_up")) return { ok: false, why: "A follow-up to this client is already waiting for approval." };
  }
  const now = Date.now();
  const actionId = await ctx.db.insert("jobberActions", {
    companyId: input.companyId,
    connectionId: connection._id,
    key,
    kind,
    agent: AGENT[kind],
    permission: PERMISSION[kind],
    findingKey: input.findingKey,
    record: { recordId: record._id, kind: record.kind, jobberId: record.jobberId, label: labelOf(record) },
    customerId: customer?._id,
    change,
    stamp,
    status: may.level === "propose" ? "awaiting_approval" : "queued",
    attempts: 0,
    preparedBy: input.by,
    createdAt: now,
    updatedAt: now,
  });
  const words = describe(kind, record, change, customer?.name ?? null);
  await recordEvent(ctx, { companyId: input.companyId, type: "jobber.action_prepared", actor: input.by.kind === "member" ? { kind: "member", memberId: input.by.memberId } : { kind: "agent", agent: AGENT[kind] === "care" ? "customer-care" : AGENT[kind] }, subject: { table: "companies", id: input.companyId }, data: { kind, level: may.level } });
  if (may.level === "propose") {
    const approvalId = await requestApproval(ctx, {
      companyId: input.companyId,
      action: PERMISSION[kind],
      summary: words.summary,
      reason: input.reason,
      authorizes: words.authorizes,
      ifWaiting: "Nothing happens. It expires in 48 hours, and it is never treated as approved.",
      decideBy: now + DECIDE_WITHIN,
      proposal: { kind: "jobber_action", actionId, stamp },
      ...(customer ? { about: { table: "customers" as const, id: customer._id } } : {}),
    });
    await ctx.db.patch(actionId, { approvalId });
  } else await start(ctx, (await ctx.db.get(actionId))!);
  return { ok: true, actionId };
}

/**
 * An action whose job was lost (convex/stuckWork.ts). A follow-up has queued no message yet, and a change never claimed was never
 * asked for: `again` starts them once more, with every check run again. A change that was claimed may be in Jobber, so the visit
 * is read back first, as always. Too long after, it is closed and says so.
 */
export async function carryOn(ctx: MutationCtx, actionId: Id<"jobberActions">, again: boolean): Promise<void> {
  const action = await ctx.db.get(actionId);
  if (!action || action.messageId || !["queued", "sending", "unconfirmed"].includes(action.status)) return;
  const unsent = action.kind === "quote_follow_up" || action.status === "queued";
  if (!again) return settle(ctx, action, "failed", unsent ? "It stopped before anything was sent. Ask again if it's still wanted." : "It isn't known whether Jobber made this change. Look at the visit in Jobber.");
  if (!unsent) await ctx.db.patch(action._id, { status: "unconfirmed", leaseUntil: undefined });
  if (action.kind === "quote_follow_up") await ctx.scheduler.runAfter(0, internal.jobberActions.sendFollowUp, { actionId });
  else await ctx.scheduler.runAfter(0, internal.jobberActions.write, { actionId });
}

/** Starts an action that may go: a write is handed to the worker; a follow-up checks the quote with Jobber first. */
async function start(ctx: MutationCtx, action: Action) {
  await ctx.db.patch(action._id, { status: action.kind === "quote_follow_up" ? "sending" : "queued", updatedAt: Date.now() });
  if (action.kind === "quote_follow_up") await ctx.scheduler.runAfter(0, internal.jobberActions.sendFollowUp, { actionId: action._id });
  else await ctx.scheduler.runAfter(0, internal.jobberActions.write, { actionId: action._id });
}

async function settle(ctx: MutationCtx, action: Action, status: "done" | "failed" | "cancelled", result: string) {
  await ctx.db.patch(action._id, { status, result: result.slice(0, 500), leaseUntil: undefined, updatedAt: Date.now(), ...(status === "done" ? { doneAt: Date.now() } : {}) });
  await recordEvent(ctx, { companyId: action.companyId, type: `jobber.action_${status}`, actor: { kind: "system" }, subject: { table: "companies", id: action.companyId }, data: { kind: action.kind, actionId: action._id } });
  if (action.approvalId) {
    const approval = await ctx.db.get(action.approvalId);
    if (approval?.status === "pending") await ctx.db.patch(approval._id, { status: "expired", note: `No longer needed: ${result}`.slice(0, 500), decidedAt: Date.now() });
  }
}

/** A person asks for an action from a finding or a record. Agent permissions still decide whether it waits for approval. */
export const prepare = managerMutation({
  fullPlan: true,
  args: {
    recordId: v.id("jobberRecords"),
    kind: v.union(v.literal("assign_visit"), v.literal("reschedule_visit"), v.literal("quote_follow_up")),
    userIds: v.optional(v.array(v.string())),
    startAt: v.optional(v.number()),
    endAt: v.optional(v.number()),
    findingKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.recordId);
    if (!record || record.companyId !== ctx.companyId) throw userError("This Jobber record no longer exists.");
    let change: Change | undefined;
    if (args.kind === "assign_visit") {
      const ids = [...new Set(args.userIds ?? [])];
      const users = await Promise.all(ids.map((id) => ctx.db.query("jobberRecords").withIndex("by_company_kind_jobber", (q) => q.eq("companyId", ctx.companyId).eq("kind", "user").eq("jobberId", id)).first()));
      if (users.some((u) => !u || !live(u))) throw userError("Choose team members from your Jobber account.");
      change = { kind: "assign_visit", userIds: ids, names: users.map((u) => u!.name ?? "Team member") };
    } else if (args.kind === "reschedule_visit") {
      if (args.startAt === undefined || args.endAt === undefined || args.endAt <= args.startAt) throw userError("Choose a start and an end after it.");
      if (args.startAt < Date.now()) throw userError("Choose a time that hasn't passed.");
      change = { kind: "reschedule_visit", startAt: args.startAt, endAt: args.endAt };
    }
    const result = await prepareAction(ctx, { companyId: ctx.companyId, kind: args.kind, record, change, findingKey: args.findingKey, by: { kind: "member", memberId: ctx.member._id }, reason: "Asked for by someone on your team from Settings › Jobber." });
    if (!result.ok) throw userError(result.why);
    return result.actionId;
  },
});

/**
 * Agents prepare follow-ups on their own, within the Owner's permissions, for quotes that became due for one.
 * Only quotes made after quotes were brought over: what their import brought over never starts outreach, whether
 * quotes came with the first import or were added to the sync later.
 */
export async function prepareFromFindings(ctx: MutationCtx, companyId: Id<"companies">, findings: Pick<Doc<"jobberFindings">, "key" | "kind" | "status" | "records">[]) {
  const connection = await connectionOf(ctx, companyId);
  const since = connection ? await firstImportedAt(ctx, connection, "quote") : null;
  if (!connection || since === null) return 0;
  const may = await allowed(ctx, connection, "quote_follow_up");
  if (!may.ok) return 0;
  let prepared = 0;
  for (const finding of findings) {
    if (finding.kind !== "quote_follow_up" || finding.status !== "open" || prepared >= 10) continue;
    const jobberId = finding.records[0]?.jobberId;
    const quote = jobberId ? await ctx.db.query("jobberRecords").withIndex("by_company_kind_jobber", (q) => q.eq("companyId", companyId).eq("kind", "quote").eq("jobberId", jobberId)).first() : null;
    if (!quote || (quote.jobberCreatedAt ?? 0) <= since) continue;
    const done = await ctx.db.query("jobberActions").withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", `quote_follow_up:${quote.jobberId}`)).first();
    if (done) continue;
    const result = await prepareAction(ctx, { companyId, kind: "quote_follow_up", record: quote, findingKey: finding.key, by: { kind: "agent" }, reason: `${labelOf(quote)} has waited for an answer for 3 days or more and no job was made from it. Nobody has written to or heard from the client in Selestial since.` });
    if (result.ok) prepared += 1;
  }
  return prepared;
}

// ── Deciding ────────────────────────────────────────────────────────────────────────────────────

export function isJobberProposal(approval: Pick<Doc<"approvals">, "proposal">): boolean {
  return approval.proposal?.kind === "jobber_action";
}

async function recordCarriedOut(ctx: MutationCtx, approval: Doc<"approvals">, result: { ok: boolean; detail: string }) {
  const carriedOut = { ...result, at: Date.now() };
  await ctx.db.patch(approval._id, { carriedOut });
  return carriedOut;
}

/** Approving binds to exactly this action on the record as it was. Every check runs again now. */
export async function afterJobberDecision(ctx: MutationCtx, approval: Doc<"approvals">, decision: "approved" | "changed" | "skipped", decidedBy: Actor) {
  const proposal = approval.proposal;
  if (proposal?.kind !== "jobber_action") return null;
  const action = await ctx.db.get(proposal.actionId);
  if (!action || action.companyId !== approval.companyId) return recordCarriedOut(ctx, approval, { ok: false, detail: "Not carried out. The action no longer exists." });
  if (action.status !== "awaiting_approval") return recordCarriedOut(ctx, approval, { ok: false, detail: `Not carried out. It was already ${action.status.replace(/_/g, " ")}.` });
  await ctx.db.patch(action._id, { approvalId: undefined });
  if (decision !== "approved") {
    await settle(ctx, action, "cancelled", decision === "changed" ? `A person chose to handle it another way: ${approval.note ?? ""}` : "Not approved.");
    return recordCarriedOut(ctx, approval, { ok: true, detail: "Set aside. Nothing was sent or changed." });
  }
  const record = await ctx.db.get(action.record.recordId);
  const connection = await ctx.db.get(action.connectionId);
  const may = connection ? await allowed(ctx, connection, action.kind) : { ok: false as const, why: "Jobber isn't connected." };
  const why = !may.ok ? may.why : record && (proposal.stamp !== action.stamp || stampOf(record) !== action.stamp) && !changedBySelestial(record) ? "The record changed in Jobber after this was prepared." : await stillRight(ctx, action, record);
  if (why) {
    await settle(ctx, action, "cancelled", `Approved, but not carried out: ${why}`);
    return recordCarriedOut(ctx, approval, { ok: false, detail: `Not carried out. ${why}` });
  }
  await start(ctx, action);
  await recordEvent(ctx, { companyId: action.companyId, type: "jobber.action_approved", actor: decidedBy, subject: { table: "companies", id: action.companyId }, data: { kind: action.kind, actionId: action._id } });
  return recordCarriedOut(ctx, approval, { ok: true, detail: action.kind === "quote_follow_up" ? "Approved. The quote is checked with Jobber once more, then the message goes through Selestial's messaging." : "Approved. It's being written to Jobber, and shows as done once Jobber confirms." });
}

export async function afterJobberExpiry(ctx: MutationCtx, approval: Doc<"approvals">) {
  const proposal = approval.proposal;
  if (proposal?.kind !== "jobber_action") return;
  const action = await ctx.db.get(proposal.actionId);
  if (action?.status === "awaiting_approval") await settle(ctx, { ...action, approvalId: undefined }, "cancelled", "Nobody decided in time, so it was not done.");
}

// ── The follow-up message ───────────────────────────────────────────────────────────────────────

export const followUpContext = internalQuery({
  args: { actionId: v.id("jobberActions") },
  handler: async (ctx, args) => {
    const action = await ctx.db.get(args.actionId);
    if (!action || action.status !== "sending" || action.kind !== "quote_follow_up" || action.messageId) return null;
    return { connectionId: action.connectionId, jobberId: action.record.jobberId };
  },
});

/** Reads the quote from Jobber once more, then hands the message over. If Jobber can't be read, nothing is sent. */
export const sendFollowUp = internalAction({
  args: { actionId: v.id("jobberActions") },
  handler: async (ctx, args): Promise<null> => {
    const found = await ctx.runQuery(internal.jobberActions.followUpContext, args);
    if (!found) return null;
    try {
      const token = await jobberAccess(ctx, found.connectionId, go, wait);
      const { data } = await graphql<Record<string, Record<string, unknown> | null>>(go, token, oneQuery("quote"), { id: found.jobberId }, wait);
      const node = data.quote;
      if (!node) {
        await ctx.runMutation(internal.jobberActions.finishFollowUp, { actionId: args.actionId, problem: "Jobber no longer returns the quote." });
        return null;
      }
      await ctx.runMutation(internal.jobberSync.applyBatch, { connectionId: found.connectionId, records: toRecords("quote", node) });
    } catch (error) {
      await ctx.runMutation(internal.jobberActions.finishFollowUp, { actionId: args.actionId, problem: `Jobber couldn't be checked, so nothing was sent${error instanceof ConnectorError ? `: ${error.message}` : "."}` });
      return null;
    }
    await ctx.runMutation(internal.jobberActions.finishFollowUp, { actionId: args.actionId });
    return null;
  },
});

export const finishFollowUp = internalMutation({
  args: { actionId: v.id("jobberActions"), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const action = await ctx.db.get(args.actionId);
    if (!action || action.status !== "sending" || action.messageId || action.change.kind !== "quote_follow_up") return null;
    if (args.problem) return settle(ctx, action, "failed", args.problem);
    const record = await ctx.db.get(action.record.recordId);
    const wrong = (await stillRight(ctx, action, record)) ?? (record && stampOf(record) !== action.stamp && !FOLLOW_UP_STATUSES.includes(norm(record.status)) ? "The quote changed in Jobber." : null);
    if (wrong) return settle(ctx, action, "cancelled", `Not sent: ${wrong}`);
    const company = (await ctx.db.get(action.companyId))!;
    const customer = (await ctx.db.get(action.customerId!))!;
    const message = await queueSalesMessage(ctx, {
      company,
      customer,
      purpose: "sales_follow_up",
      channel: action.change.channel,
      subject: action.change.subject,
      body: action.change.body,
      links: [],
      dedupeKey: `jobber_action:${action._id}`,
      actor: { kind: "agent", agent: "sales" },
    });
    await ctx.db.patch(message._id, { jobberActionId: action._id });
    await ctx.db.patch(action._id, { messageId: message._id, updatedAt: Date.now() });
    if (message.status === "not_sent") await settle(ctx, action, "failed", `Not sent: ${message.problem ?? "the sending rules refused it."}`);
    return null;
  },
});

/**
 * At the moment of sending (convex/messaging.ts): the quote still open in Jobber, Jobber still connected, no
 * reply from the client and no message from the team since it was queued. Any of those stops it.
 */
export async function jobberClaim(ctx: MutationCtx, message: Doc<"messages">): Promise<{ problem: string } | { ok: true }> {
  const action = message.jobberActionId ? await ctx.db.get(message.jobberActionId) : null;
  if (!action || action.status !== "sending") return { problem: "The follow-up was stopped before it went out." };
  const connection = await ctx.db.get(action.connectionId);
  const fail = async (problem: string) => {
    await settle(ctx, action, "cancelled", `Not sent: ${problem}`);
    return { problem };
  };
  if (!usable(connection)) return fail("Jobber was disconnected before the message went out.");
  const record = await ctx.db.get(action.record.recordId);
  if (!record) return fail("The quote no longer exists.");
  const closed = await quoteClosed(ctx, record);
  if (closed) return fail(closed);
  if (action.customerId) {
    const replied = await ctx.db
      .query("inboundMessages")
      .withIndex("by_company_customer", (q) => q.eq("companyId", action.companyId).eq("customerId", action.customerId).gt("receivedAt", message.queuedAt))
      .first();
    if (replied) return fail("The client wrote before the message went out. Read their message first.");
    const team = await ctx.db
      .query("messages")
      .withIndex("by_company_customer", (q) => q.eq("companyId", action.companyId).eq("customerId", action.customerId).gt("queuedAt", message.queuedAt))
      .take(50);
    if (team.some((m) => m._id !== message._id && m.purpose !== "member_notice" && m.status !== "not_sent" && m.status !== "failed")) return fail("Someone else wrote to the client before the message went out.");
  }
  return { ok: true };
}

// ── Writing to Jobber ───────────────────────────────────────────────────────────────────────────

type Claimed = { mode: "write" | "reconcile"; connectionId: Id<"connectorConnections">; jobberId: string; kind: WriteKind; change: Change };

/** Takes the write for one worker, after checking it may still go: the visit unchanged since it was prepared. */
export const claimWrite = internalMutation({
  args: { actionId: v.id("jobberActions") },
  handler: async (ctx, args): Promise<Claimed | null> => {
    const action = await ctx.db.get(args.actionId);
    if (!action || !isWrite(action.kind) || (action.status !== "queued" && action.status !== "unconfirmed")) return null;
    const now = Date.now();
    if (action.leaseUntil && action.leaseUntil > now) return null;
    const base = { connectionId: action.connectionId, jobberId: action.record.jobberId, kind: action.kind, change: action.change };
    const connection = await ctx.db.get(action.connectionId);
    // Whether it happened is found out first: an unconfirmed write is never simply sent again.
    if (action.status === "unconfirmed") {
      if (!usable(connection)) {
        await settle(ctx, action, "failed", "Not known whether Jobber made this change: Jobber was disconnected before it could be checked. Look at the visit in Jobber.");
        return null;
      }
      await ctx.db.patch(action._id, { leaseUntil: now + LEASE, updatedAt: now });
      return { mode: "reconcile", ...base };
    }
    const may = connection ? await allowed(ctx, connection, action.kind) : { ok: false as const, why: "Jobber isn't connected." };
    const record = await ctx.db.get(action.record.recordId);
    const why = !may.ok ? may.why : !record ? "The visit no longer exists." : stampOf(record) !== action.stamp && !changedBySelestial(record) ? "The visit changed in Jobber after this was prepared." : await stillRight(ctx, action, record);
    if (why) {
      await settle(ctx, action, "cancelled", `Not done: ${why}`);
      return null;
    }
    await ctx.db.patch(action._id, { status: "sending", attempts: action.attempts + 1, leaseUntil: now + LEASE, updatedAt: now });
    return { mode: "write", ...base };
  },
});

export const write = internalAction({
  args: { actionId: v.id("jobberActions") },
  handler: async (ctx, args): Promise<null> => {
    const claimed = await ctx.runMutation(internal.jobberActions.claimWrite, args);
    if (!claimed) return null;
    const def = WRITES[claimed.kind];
    let token: string;
    try {
      token = await jobberAccess(ctx, claimed.connectionId, go, wait);
    } catch (error) {
      // Nothing was sent: safe to say so.
      await ctx.runMutation(internal.jobberActions.writeOutcome, { actionId: args.actionId, outcome: claimed.mode === "reconcile" ? "unconfirmed" : "failed", why: error instanceof ConnectorError ? error.message : "Jobber couldn't be reached." });
      return null;
    }
    if (claimed.mode === "reconcile") {
      try {
        const { data } = await graphql<Record<string, Record<string, unknown> | null>>(go, token, oneQuery("visit"), { id: claimed.jobberId }, wait);
        const visit = data.visit;
        if (visit && def.applied(visit, claimed.change)) {
          await ctx.runMutation(internal.jobberSync.applyBatch, { connectionId: claimed.connectionId, records: toRecords("visit", visit) });
          await ctx.runMutation(internal.jobberActions.writeOutcome, { actionId: args.actionId, outcome: "done", why: "Jobber shows the change (checked by reading the visit back).", updatedAt: toRecords("visit", visit)[0]?.jobberUpdatedAt });
        } else await ctx.runMutation(internal.jobberActions.writeOutcome, { actionId: args.actionId, outcome: "not_applied", why: visit ? "Jobber doesn't show the change." : "Jobber no longer returns the visit." });
      } catch (error) {
        await ctx.runMutation(internal.jobberActions.writeOutcome, { actionId: args.actionId, outcome: "unconfirmed", why: error instanceof ConnectorError ? error.message : "The visit couldn't be read back." });
      }
      return null;
    }
    const { query, variables } = def.request(claimed.jobberId, claimed.change);
    const result = await mutate(go, token, query, variables, wait);
    if (result.outcome === "unknown") {
      await ctx.runMutation(internal.jobberActions.writeOutcome, { actionId: args.actionId, outcome: "unconfirmed", why: result.why });
      return null;
    }
    if (result.outcome === "auth" || result.outcome === "denied") {
      await ctx.runMutation(internal.jobberActions.writeOutcome, { actionId: args.actionId, outcome: result.outcome === "denied" ? "denied" : "failed", why: result.why });
      return null;
    }
    const payload = (result.data?.[def.mutation] ?? null) as { visit?: Record<string, unknown> | null; userErrors?: { message?: string }[] } | null;
    const userErrors = (payload?.userErrors ?? []).map((e) => e.message ?? "").filter(Boolean);
    if (userErrors.length || result.errors.length || !payload) {
      await ctx.runMutation(internal.jobberActions.writeOutcome, { actionId: args.actionId, outcome: "failed", why: `Jobber didn't make the change: ${(userErrors[0] ?? result.errors[0] ?? "it gave no answer for it.").slice(0, 300)}` });
      return null;
    }
    if (!payload.visit || !def.applied(payload.visit, claimed.change)) {
      // Jobber answered, but the visit it returned doesn't show the change: read it back rather than guess.
      await ctx.runMutation(internal.jobberActions.writeOutcome, { actionId: args.actionId, outcome: "unconfirmed", why: "Jobber answered, but the visit it returned doesn't show the change yet." });
      return null;
    }
    const records = toRecords("visit", payload.visit);
    await ctx.runMutation(internal.jobberSync.applyBatch, { connectionId: claimed.connectionId, records });
    await ctx.runMutation(internal.jobberActions.writeOutcome, { actionId: args.actionId, outcome: "done", why: "Jobber confirmed the change.", updatedAt: records[0]?.jobberUpdatedAt });
    return null;
  },
});

export const writeOutcome = internalMutation({
  args: {
    actionId: v.id("jobberActions"),
    outcome: v.union(v.literal("done"), v.literal("failed"), v.literal("denied"), v.literal("unconfirmed"), v.literal("not_applied")),
    why: v.string(),
    updatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const action = await ctx.db.get(args.actionId);
    if (!action || (action.status !== "sending" && action.status !== "unconfirmed")) return null;
    const now = Date.now();
    if (args.outcome === "done") {
      await settle(ctx, action, "done", args.why);
      // The webhook for this change will name a version Selestial wrote, so it reads as Selestial's own change.
      await ctx.db.patch(action.record.recordId, { selestialWrite: { actionId: action._id, at: now, updatedAt: args.updatedAt } });
      const connection = await ctx.db.get(action.connectionId);
      if (connection) await queueRefresh(ctx, connection);
      return null;
    }
    if (args.outcome === "unconfirmed") {
      await ctx.db.patch(action._id, { status: "unconfirmed", result: `Not known yet whether Jobber made the change: ${args.why} Selestial checks the visit before trying anything again.`.slice(0, 500), leaseUntil: undefined, updatedAt: now });
      await ctx.scheduler.runAfter(RECONCILE_AFTER, internal.jobberActions.write, { actionId: action._id });
      return null;
    }
    if (args.outcome === "not_applied") {
      // Read back and not there: it didn't happen, so it may be tried once more, with every check run again.
      if (action.attempts < MAX_WRITE_ATTEMPTS) {
        await ctx.db.patch(action._id, { status: "queued", leaseUntil: undefined, result: `${args.why} Trying once more.`, updatedAt: now });
        await ctx.scheduler.runAfter(0, internal.jobberActions.write, { actionId: action._id });
      } else await settle(ctx, action, "failed", `Not done: ${args.why}`);
      return null;
    }
    if (args.outcome === "denied") {
      const connection = await ctx.db.get(action.connectionId);
      const mutation = isWrite(action.kind) ? WRITES[action.kind].mutation : null;
      if (connection?.jobberWrites && mutation && !connection.jobberWrites.refused.includes(mutation)) await ctx.db.patch(connection._id, { jobberWrites: { ...connection.jobberWrites, refused: [...connection.jobberWrites.refused, mutation] } });
    }
    await settle(ctx, action, "failed", args.why);
    return null;
  },
});

// ── When records change, and when Jobber is disconnected ────────────────────────────────────────

/**
 * A record changed in Jobber: what was prepared on the old version is set aside, so nobody approves a change
 * to a visit that is no longer as it was, or a follow-up to a quote that was accepted. A change Selestial made
 * itself (the version it wrote) sets nothing aside.
 */
export async function afterRecordChanged(ctx: MutationCtx, recordId: Id<"jobberRecords">) {
  const open = (await ctx.db.query("jobberActions").withIndex("by_record_status", (q) => q.eq("record.recordId", recordId)).take(20)).filter((a) => a.status === "awaiting_approval" || a.status === "queued" || (a.status === "sending" && a.kind === "quote_follow_up"));
  if (!open.length) return;
  const record = await ctx.db.get(recordId);
  if (record && changedBySelestial(record)) return;
  for (const action of open) {
    if (record && stampOf(record) === action.stamp) continue;
    const why = action.kind === "quote_follow_up" && record ? ((await quoteClosed(ctx, record)) ?? "The quote changed in Jobber.") : "The record changed in Jobber after this was prepared.";
    // A quote edited in Jobber but still open keeps its follow-up; it is checked again as it goes.
    if (action.kind === "quote_follow_up" && why === "The quote changed in Jobber.") continue;
    if (action.messageId) {
      const message = await ctx.db.get(action.messageId);
      if (message && (message.status === "queued" || message.status === "held")) await ctx.db.patch(message._id, { status: "not_sent", problem: why });
      else if (message && message.status !== "not_sent") continue;
    }
    await settle(ctx, action, "cancelled", `Not done: ${why}`);
  }
}

/** Jobber was disconnected: nothing prepared from it goes ahead. A write already sent is checked, never repeated. */
export async function stopActions(ctx: MutationCtx, connectionId: Id<"connectorConnections">, reason: string) {
  for (const status of OPEN_ACTION_STATUSES) {
    const rows = await ctx.db
      .query("jobberActions")
      .withIndex("by_connection_status", (q) => q.eq("connectionId", connectionId).eq("status", status))
      .take(500);
    for (const action of rows) {
      if (action.messageId) {
        const message = await ctx.db.get(action.messageId);
        if (message && (message.status === "queued" || message.status === "held")) await ctx.db.patch(message._id, { status: "not_sent", problem: reason });
        else if (message && message.status !== "not_sent") continue;
      }
      if (status === "sending" && isWrite(action.kind)) continue; // Its answer is still coming; the outcome is recorded honestly.
      await settle(ctx, action, status === "unconfirmed" ? "failed" : "cancelled", status === "unconfirmed" ? `Not known whether Jobber made this change: ${reason} Look at the visit in Jobber.` : `Not done: ${reason}`);
    }
  }
}

// ── What the screens show ───────────────────────────────────────────────────────────────────────

type Shown = { state: "waiting" | "working" | "done" | "failed" | "cancelled" | "unknown"; words: string };

function shownStatus(action: Action, message: Doc<"messages"> | null): Shown {
  if (action.status === "awaiting_approval") return { state: "waiting", words: "Waiting for approval" };
  if (action.status === "queued") return { state: "working", words: isWrite(action.kind) ? "Approved, waiting to be written to Jobber" : "Approved, checking the quote with Jobber" };
  if (action.status === "unconfirmed") return { state: "unknown", words: action.result ?? "Not known yet whether Jobber made the change. Selestial is checking." };
  if (action.status === "sending" && message) {
    const delivery = deliveryWords(message);
    if (delivery.state === "sent" || delivery.state === "delivered") return { state: "done", words: delivery.words };
    if (delivery.state === "failed" || delivery.state === "not_sent") return { state: "failed", words: `Not sent: ${delivery.words}` };
    if (delivery.state === "unknown") return { state: "unknown", words: delivery.words };
    return { state: "working", words: delivery.words };
  }
  if (action.status === "sending") return { state: "working", words: isWrite(action.kind) ? "Being written to Jobber" : "Checking the quote with Jobber" };
  return { state: action.status === "done" ? "done" : action.status === "failed" ? "failed" : "cancelled", words: action.result ?? action.status };
}

function changeWords(change: Change, timezone: string): string[] {
  const time = (ms: number) => new Date(ms).toLocaleString("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  if (change.kind === "assign_visit") return [`Team on the visit: ${change.names.join(", ") || "no one"}`];
  if (change.kind === "reschedule_visit") return [`New time: ${time(change.startAt)} to ${time(change.endAt)}`];
  return [change.subject ? `Subject: ${change.subject}` : null, change.body].filter((s): s is string => Boolean(s));
}

/** The actions prepared from Jobber, newest first, each saying what changes where, whether anyone is contacted, and where it stands. */
export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("jobberActions")
      .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(100);
    const connection = await connectionOf(ctx, ctx.companyId);
    const manager = ctx.role === "owner" || ctx.role === "manager";
    const offers: Record<ActionKind, { available: boolean; why: string | null }> = {
      assign_visit: { available: false, why: null },
      reschedule_visit: { available: false, why: null },
      quote_follow_up: { available: false, why: null },
    };
    for (const kind of Object.keys(offers) as ActionKind[]) {
      const may = connection ? await allowed(ctx, connection, kind) : { ok: false as const, why: "Jobber isn't connected." };
      offers[kind] = { available: may.ok, why: may.ok ? null : may.why };
    }
    return {
      offers,
      canPrepare: manager,
      actions: await Promise.all(
        rows.map(async (a) => {
          const message = a.messageId ? await ctx.db.get(a.messageId) : null;
          const customer = a.customerId ? await ctx.db.get(a.customerId) : null;
          const write = isWrite(a.kind);
          return {
            id: a._id,
            kind: a.kind,
            agent: a.agent,
            record: a.record.label,
            customer: customer?.name ?? null,
            platform: write ? "Jobber" : a.change.kind === "quote_follow_up" && a.change.channel === "email" ? "Selestial email" : "Selestial texting",
            contactsCustomer: !write,
            change: changeWords(a.change, ctx.company.timezone),
            status: shownStatus(a, message),
            approvalId: a.status === "awaiting_approval" ? (a.approvalId ?? null) : null,
            preparedBy: a.preparedBy.kind === "agent" ? "agent" : "person",
            createdAt: a.createdAt,
            updatedAt: a.updatedAt,
          };
        }),
      ),
    };
  },
});
