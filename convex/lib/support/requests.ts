/**
 * Help & Support requests: the rules both sides share (docs/support/00-architecture.md).
 *
 * convex/supportRequests.ts is the company's side, convex/supportDesk.ts is Selestial staff's, and
 * convex/supportMail.ts is email in and out. Each goes through these helpers, so who may see a request, how
 * its status moves and what the customer is shown are decided in one place.
 *
 * Staff-only notes are never read here. A view built for a company (`customerView`, `conversation`) is made
 * only from fields chosen for it, never by spreading a stored row.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { verifiedPlan, planEnded } from "../billing/access";
import { notifyMembers } from "../notify/route";
import { replyDomain } from "../sales/replyAddress";
import { roleOf, type Role } from "../roles";
import { SUPPORT_NAME } from "./catalog";
import { opensInline, signedFileUrl, ATTACHMENT_LIMITS } from "./attachments";
import { AI_NAME } from "./emailPolicy";
import { closeCase } from "./emailStop";
import { snapshotFor } from "./health";
import {
  AREA_INFO,
  CATEGORY_WORDS,
  CUSTOMER_STATUS_WORDS,
  REOPEN_WINDOW_MS,
  STATE_CHANGES,
  canSee,
  customerStatusOf,
  referenceHref,
  supportReference,
  type RequestState,
} from "./requestCatalog";

type Ctx = QueryCtx | MutationCtx;
export type SupportActor = { kind: "member"; memberId: Id<"members"> } | { kind: "staff"; staffId: Id<"staff"> } | { kind: "system" };

// ── Who can ask ──────────────────────────────────────────────────────────────────────────────────

/**
 * Whether a company can open requests, and on what footing. A paid plan can; so can a company locked for an
 * unpaid plan, or one whose subscription ended: those are exactly the people who need to reach Selestial. A
 * company still in setup without a plan cannot yet (the Owner's decision); Setup guides stay open to it.
 */
export type Eligibility = "plan" | "locked" | "cancelled" | null;

export async function eligibility(ctx: Ctx, company: Doc<"companies">): Promise<Eligibility> {
  if (company.billingLockedAt !== undefined) return "locked";
  if (verifiedPlan(company)) return "plan";
  if (await planEnded(ctx, company)) return "cancelled";
  return null;
}

export const NOT_ELIGIBLE_WORDS = "Help & Support requests open once your company has a Selestial plan. Setup guides are open now, and you can write to support@selestial.io.";

// ── Incidents ────────────────────────────────────────────────────────────────────────────────────

/** A request to the team about an open issue: noted on the issue, so its card says support has been told. */
export async function noteRequestOnIncident(ctx: MutationCtx, incident: Doc<"incidents">, by: string, reference: string, now: number) {
  await ctx.db.insert("incidentUpdates", { incidentId: incident._id, kind: "note", words: `${by} at the company opened support request ${reference}.`, by: "system", at: now });
  await ctx.db.patch(incident._id, { notified: { ...(incident.notified ?? {}), support: now } });
}

// ── Keys and references ──────────────────────────────────────────────────────────────────────────

function randomBytes(count: number): Uint8Array {
  const bytes = new Uint8Array(count);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function randomKey(): string {
  return [...randomBytes(16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A reference no other request has. Six characters from 31 give about 887 million; a clash is tried again. */
export async function newReference(ctx: MutationCtx): Promise<string> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const reference = supportReference(randomBytes(6));
    const taken = await ctx.db
      .query("supportRequests")
      .withIndex("by_reference", (q) => q.eq("reference", reference))
      .first();
    if (!taken) return reference;
  }
  throw new Error("Could not find a free support reference.");
}

// ── Reply addresses ──────────────────────────────────────────────────────────────────────────────

/**
 * The receiving domain for support mail: SUPPORT_REPLY_DOMAIN, or the Sales receiving domain when only that is
 * set up (one receiving domain takes any address). Null when replies by email are not set up.
 */
export function supportDomain(): string | null {
  const own = process.env.SUPPORT_REPLY_DOMAIN?.trim().toLowerCase();
  if (own && /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(own)) return own;
  return replyDomain();
}

/** s-<128-bit key>@domain: names one request. It does not say who sent a reply; the sender is checked on arrival. */
export function replyAddressFor(request: Pick<Doc<"supportRequests">, "replyKey">): string | null {
  const domain = supportDomain();
  return domain ? `s-${request.replyKey}@${domain}` : null;
}

export function helpAddress(): string | null {
  const domain = supportDomain();
  return domain ? `help@${domain}` : null;
}

/**
 * Whether Selestial sends support email to companies at all: acknowledgements, replies, requests for
 * information, resolutions and the help@ auto-answer. Off until SUPPORT_EMAILS=on is set on the deployment,
 * so turning on outbound support mail is its own decision. Every reply is in the app either way.
 */
export function supportEmailsOn(): boolean {
  return process.env.SUPPORT_EMAILS?.trim().toLowerCase() === "on";
}

// ── Seeing a request ─────────────────────────────────────────────────────────────────────────────

export type Viewer = { memberId: Id<"members">; role: Role; companyId: Id<"companies"> };

/** The request if this member may see it, otherwise null. Another company's request and a hidden one look the same. */
export async function visibleRequest(ctx: Ctx, viewer: Viewer, requestId: Id<"supportRequests">): Promise<Doc<"supportRequests"> | null> {
  const request = await ctx.db.get(requestId);
  if (!request || request.companyId !== viewer.companyId) return null;
  if (request.stage !== "team" && request.requesterId !== viewer.memberId) return null;
  return canSee({ memberId: viewer.memberId, role: viewer.role }, request) ? request : null;
}

/** Whether the customer may reopen it now: resolved, and within the window. */
export function canReopen(request: Doc<"supportRequests">, now: number): boolean {
  return request.state === "resolved" && request.resolvedAt !== undefined && now - request.resolvedAt <= REOPEN_WINDOW_MS;
}

/** When Selestial last replied here, a person or the email support agent. 0: not yet. */
export const repliedAt = (request: Pick<Doc<"supportRequests">, "lastStaffAt" | "lastAiAt">) => Math.max(request.lastStaffAt ?? 0, request.lastAiAt ?? 0);

/** What the company sees of a request. Built field by field: priority, assignee and internal state stay with staff. */
export async function customerView(ctx: Ctx, request: Doc<"supportRequests">, viewer: Viewer, now: number) {
  const requester = await ctx.db.get(request.requesterId);
  const status = customerStatusOf(request.state);
  return {
    id: request._id,
    reference: request.reference,
    subject: request.subject,
    description: request.description,
    category: request.category,
    categoryLabel: CATEGORY_WORDS[request.category],
    area: request.area,
    areaLabel: AREA_INFO[request.area].label,
    blocking: request.blocking,
    status,
    statusLabel: CUSTOMER_STATUS_WORDS[status],
    mine: request.requesterId === viewer.memberId,
    requesterName: requester?.name ?? "A former team member",
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    resolvedAt: request.resolvedAt ?? null,
    resolution: request.resolution ? { summary: request.resolution.summary, by: request.resolution.by, at: request.resolution.at } : null,
    canReopen: canReopen(request, now),
    canReply: request.state !== "resolved" || canReopen(request, now),
    /** A Selestial reply the requester hasn't opened yet. */
    unread: request.requesterId === viewer.memberId && repliedAt(request) > (request.customerSeenAt ?? 0),
    context: { page: request.context.page ?? null, browser: request.context.browser ?? null, viewport: request.context.viewport ?? null, timezone: request.context.timezone ?? null, appVersion: request.context.appVersion ?? null },
    references: request.references.map((row) => ({ table: row.table, id: row.id, label: row.label, href: referenceHref(row) })),
    /** Account status for its area as it read when sent: the Owner and Managers only (lib/support/health.ts). */
    diagnostics: snapshotFor(request.diagnostics, viewer.role),
    incidentId: request.incidentId ?? null,
    source: request.source,
    /** Came from the support assistant: what the requester chose to share. Only the requester is told. */
    escalation: request.escalation && request.requesterId === viewer.memberId ? { at: request.escalation.at, sharedConversation: request.escalation.shareConversation, sharedStatus: request.escalation.shareStatus } : null,
  };
}

/** A short row for lists. */
export function customerRow(request: Doc<"supportRequests">, viewer: Viewer, requesterName: string) {
  const status = customerStatusOf(request.state);
  return {
    id: request._id,
    reference: request.reference,
    subject: request.subject,
    areaLabel: AREA_INFO[request.area].label,
    status,
    statusLabel: CUSTOMER_STATUS_WORDS[status],
    mine: request.requesterId === viewer.memberId,
    requesterName,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    unread: request.requesterId === viewer.memberId && repliedAt(request) > (request.customerSeenAt ?? 0),
  };
}

export type AttachmentView = { id: Id<"supportAttachments">; name: string; contentType: string; size: number; state: "checking" | "ready" | "rejected" | "deleted"; why: string | null; url: string | null; inline: boolean; scanned: false };

export async function attachmentView(row: Doc<"supportAttachments">, now: number): Promise<AttachmentView> {
  const state = row.deletedAt !== undefined ? "deleted" : row.state;
  return {
    id: row._id,
    name: row.name,
    contentType: row.contentType,
    size: row.size,
    state,
    why: state === "deleted" ? "Removed 180 days after the request was resolved." : (row.why ?? null),
    url: state === "ready" ? await signedFileUrl(row._id, now) : null,
    inline: opensInline(row.contentType),
    scanned: false,
  };
}

/** Who is reading a conversation: a member of the company, or Selestial's team at the support desk. */
export type Audience = { kind: "member"; memberId: Id<"members"> } | { kind: "staff" };

/**
 * Whether the words exchanged with the support assistant before escalation are shown. They are the
 * requester's own: other members never see them, and Selestial's team only when the person chose to share
 * them when they sent it (decision 4 of Phase 3).
 */
export function showsAssistantPhase(request: Pick<Doc<"supportRequests">, "requesterId" | "escalation">, audience: Audience): boolean {
  return audience.kind === "member" ? audience.memberId === request.requesterId : request.escalation?.shareConversation === true;
}

/** How many of a request's messages are read at once: its newest ones. */
export const MESSAGES_SHOWN = 500;

/**
 * A request's newest messages, oldest first. A long conversation shows its latest words: reading from the start
 * once hid every message past the 500th from the customer, the team and the assistant.
 */
export async function latestMessages(ctx: Ctx, requestId: Id<"supportRequests">, count: number = MESSAGES_SHOWN): Promise<Doc<"supportMessages">[]> {
  const newestFirst = await ctx.db
    .query("supportMessages")
    .withIndex("by_request_at", (q) => q.eq("requestId", requestId))
    .order("desc")
    .take(count);
  return newestFirst.reverse();
}

/**
 * The conversation as the company sees it: their words, Selestial's replies and automated updates, each with
 * who wrote it. Staff appear as "Selestial Support" and a first name. Notes are not messages and never appear.
 * Messages from before an escalation (phase "assistant") follow `showsAssistantPhase`.
 */
export async function conversation(ctx: Ctx, request: Doc<"supportRequests">, now: number, audience: Audience) {
  const shown = showsAssistantPhase(request, audience);
  const messages = (await latestMessages(ctx, request._id)).filter((message) => message.phase !== "assistant" || shown);
  const names = new Map<string, string>();
  const out = [];
  for (const message of messages) {
    let name: string;
    if (message.author === "customer") {
      const key = message.memberId ?? "";
      if (!names.has(key)) names.set(key, (message.memberId ? (await ctx.db.get(message.memberId))?.name : null) ?? "A former team member");
      name = names.get(key)!;
    } else if (message.author === "staff") name = message.staffName ? `${SUPPORT_NAME} · ${message.staffName}` : SUPPORT_NAME;
    else if (message.author === "assistant") name = message.ai ? AI_NAME : "Support assistant";
    else name = "Update";
    const attachments: AttachmentView[] = [];
    for (const id of message.attachmentIds) {
      const row = await ctx.db.get(id);
      if (row && row.requestId === request._id) attachments.push(await attachmentView(row, now));
    }
    out.push({
      id: message._id,
      author: message.author,
      name,
      body: message.body,
      via: message.via,
      asksForInfo: message.asksForInfo ?? false,
      at: message.at,
      attachments,
      /** "assistant": said to the support assistant before the request went to the team. */
      phase: message.phase ?? null,
      /** Sent by the email support agent: an AI reply on the team's thread. */
      ai: message.ai ?? false,
      cards: message.cards ?? [],
      notice: message.notice ?? null,
    });
  }
  return out;
}

// ── Changing a request ───────────────────────────────────────────────────────────────────────────

export async function audit(ctx: MutationCtx, request: Pick<Doc<"supportRequests">, "_id" | "companyId">, actor: SupportActor, kind: string, change?: { from?: string; to?: string }) {
  await ctx.db.insert("supportAudit", { requestId: request._id, companyId: request.companyId, actor, kind, ...(change?.from !== undefined ? { from: change.from } : {}), ...(change?.to !== undefined ? { to: change.to } : {}), at: Date.now() });
}

/** An automated update in the conversation, for a change the customer should see. */
export async function systemMessage(ctx: MutationCtx, request: Doc<"supportRequests">, body: string, at: number) {
  await ctx.db.insert("supportMessages", { requestId: request._id, companyId: request.companyId, author: "system", body, via: "app", attachmentIds: [], at });
}

const STATUS_UPDATE: Record<string, string> = {
  investigating: "Selestial is looking into this.",
  waiting_on_you: "Selestial needs something from you to carry on.",
  received: "Your request is back with Selestial.",
};

/**
 * Moves a request to a new internal state. Staff changes follow STATE_CHANGES; the system's (a customer reply
 * moving "waiting on you" back, a reopen) are its own. The customer sees an update only when their status changes.
 */
export async function changeState(ctx: MutationCtx, request: Doc<"supportRequests">, to: RequestState, actor: SupportActor, now: number, options: { silent?: boolean } = {}): Promise<Doc<"supportRequests">> {
  if (request.state === to) return request;
  if (actor.kind === "staff" && !STATE_CHANGES[request.state].includes(to)) throw new Error(`A request can't move from ${request.state} to ${to}.`);
  const patch: Partial<Doc<"supportRequests">> = { state: to, updatedAt: now };
  if (to === "resolved") patch.resolvedAt = now;
  if (request.state === "resolved") {
    patch.resolvedAt = undefined;
    patch.resolution = undefined;
  }
  // A staff decision to wait on someone else is also staff having looked at it.
  if (actor.kind === "staff") patch.awaitingStaff = false;
  await ctx.db.patch(request._id, patch);
  await audit(ctx, request, actor, "state", { from: request.state, to });
  // However it was resolved, nothing automatic goes after it.
  if (to === "resolved") await closeCase(ctx, request._id, actor.kind, now);
  const before = customerStatusOf(request.state);
  const after = customerStatusOf(to);
  if (before !== after && after !== "resolved" && !options.silent && STATUS_UPDATE[after]) await systemMessage(ctx, request, STATUS_UPDATE[after], now);
  // Files on a resolved request are kept for 180 days; reopening keeps them again.
  const keepUntil = to === "resolved" ? now + ATTACHMENT_LIMITS.keepDays * 24 * 60 * 60 * 1000 : undefined;
  if (to === "resolved" || request.state === "resolved") {
    const files = await ctx.db
      .query("supportAttachments")
      .withIndex("by_request", (q) => q.eq("requestId", request._id))
      .take(200);
    for (const file of files) if (file.deletedAt === undefined) await ctx.db.patch(file._id, { deleteAfter: keepUntil });
  }
  return (await ctx.db.get(request._id))!;
}

/**
 * Attachments a member uploaded for the message they're sending: their own, in this company, not yet on a
 * message, and not refused. Anything else is refused as a whole, so nothing is half-sent.
 */
export async function claimAttachments(ctx: MutationCtx, companyId: Id<"companies">, memberId: Id<"members">, ids: Id<"supportAttachments">[]): Promise<Doc<"supportAttachments">[]> {
  if (ids.length > ATTACHMENT_LIMITS.perMessage) throw new Error("too_many");
  const unique = [...new Set(ids)];
  const rows: Doc<"supportAttachments">[] = [];
  for (const id of unique) {
    const row = await ctx.db.get(id);
    if (!row || row.companyId !== companyId || row.uploadedBy.kind !== "member" || row.uploadedBy.memberId !== memberId || row.messageId !== undefined || row.requestId !== undefined) throw new Error("not_yours");
    if (row.state === "rejected") throw new Error("rejected");
    rows.push(row);
  }
  return rows;
}

export async function attachTo(ctx: MutationCtx, rows: Doc<"supportAttachments">[], requestId: Id<"supportRequests">, messageId: Id<"supportMessages">) {
  for (const row of rows) await ctx.db.patch(row._id, { requestId, messageId });
}

// ── Telling people ───────────────────────────────────────────────────────────────────────────────

/** A staff alert: new requests go at once, the rest are grouped every five minutes (convex/supportMail.ts). */
export async function queueAlert(ctx: MutationCtx, input: { requestId?: Id<"supportRequests">; inboxId?: Doc<"supportAlerts">["inboxId"]; reason: Doc<"supportAlerts">["reason"]; urgent: boolean }) {
  const now = Date.now();
  await ctx.db.insert("supportAlerts", { ...(input.requestId ? { requestId: input.requestId } : {}), ...(input.inboxId ? { inboxId: input.inboxId } : {}), reason: input.reason, urgent: input.urgent, at: now, sentAt: 0 });
  if (input.reason === "new" || input.urgent) await ctx.scheduler.runAfter(0, internal.supportMail.sendStaffAlerts, {});
}

/**
 * An email to the person who opened the request, through the shared notice outbox: planned once, sent once,
 * written when it goes. Only when support email is on (SUPPORT_EMAILS=on); the app always has every reply.
 */
export async function emailRequester(ctx: MutationCtx, request: Doc<"supportRequests">, event: "support_received" | "support_reply" | "support_needs_info" | "support_resolved", key: string) {
  if (!supportEmailsOn()) return;
  const requester = await ctx.db.get(request.requesterId);
  if (!requester || requester.status !== "active" || requester.companyId !== request.companyId) return;
  // A reply names its message, so the email quotes that message as it is when it goes.
  const facts = event === "support_reply" || event === "support_needs_info" ? { messageId: key } : undefined;
  await notifyMembers(ctx, { companyId: request.companyId, event, ref: request._id, key, only: [request.requesterId], ...(facts ? { facts } : {}) });
}

/** The member's role, read from the row as it is now. */
export function viewerFor(member: Doc<"members">, role?: Role): Viewer {
  return { memberId: member._id, role: role ?? roleOf(member.role), companyId: member.companyId };
}
