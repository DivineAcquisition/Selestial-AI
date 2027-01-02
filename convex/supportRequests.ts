/**
 * Help & Support, the company's side (docs/support/00-architecture.md). A member asks Selestial for help,
 * follows their requests, replies, adds screenshots, and says when it's solved.
 *
 *   overview          whether requests are open to this company, and what needs the person
 *   list / get        requests this person may see (convex/lib/support/requestCatalog.ts `canSee`)
 *   create            Report a problem, or a question for the team: one request per send, however often it's clicked
 *   reply             a message on a request; on a resolved one within 30 days it reopens it
 *   confirmResolved   "This solved it"
 *   markSeen          the requester opened it, so Selestial's replies are no longer new
 *   draft / saveDraft / discardDraft
 *   uploadUrl / addAttachment / attachmentStates / removeAttachment
 *   fromIssue         Contact support on an issue card: a request with the incident already attached
 *
 * Every function answers while the company is locked for an unpaid plan: that is when people most need help.
 * Support sessions can read (as the preview role) and never write here: a request is the company's own words.
 * Nothing here reads staff-only notes or the staff inbox.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { companyMutation, companyQuery, managerMutation } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { stateWords } from "./lib/operations/incidents";
import { incidentReference, ownerCard } from "./lib/operations/owner";
import { allow } from "./lib/rateLimit";
import { optionalText, text } from "./lib/text";
import { deleteStored, freshUpload } from "./lib/uploads";
import { ATTACHMENT_LIMITS, checkAttachmentBytes, checkDeclared, cleanFileName } from "./lib/support/attachments";
import { AREA_INFO, LIMITS, REFERABLE_TABLES, areaValidator, canSee, initialPriority, seesCompanyRequests, type Category } from "./lib/support/requestCatalog";
import { referenceValidator, requestContextValidator } from "./lib/support/requestSchema";
import { automationFor, customerSpoke } from "./lib/support/emailCase";
import { incidentArea, requestSnapshot } from "./lib/support/health";
import { requireAdmitted } from "./lib/files/intake";
import {
  NOT_ELIGIBLE_WORDS,
  attachTo,
  attachmentView,
  audit,
  canReopen,
  changeState,
  claimAttachments,
  conversation,
  customerRow,
  customerView,
  eligibility,
  emailRequester,
  noteRequestOnIncident,
  newReference,
  queueAlert,
  randomKey,
  repliedAt,
  supportDomain,
  supportEmailsOn,
  viewerFor,
  visibleRequest,
} from "./lib/support/requests";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Records a request may point at, by table. Each is checked to be this company's before it's kept. */
const REFERABLE: readonly TableNames[] = REFERABLE_TABLES;

async function requireOpen(ctx: Parameters<typeof eligibility>[0], company: Doc<"companies">) {
  const footing = await eligibility(ctx, company);
  if (!footing) throw userError(NOT_ELIGIBLE_WORDS, "plan");
  return footing;
}

function cleanContext(context: typeof requestContextValidator.type) {
  const short = (value: string | undefined, max: number) => (value ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) || undefined : undefined);
  // Only the path: a query string can hold a search, a token or a name.
  const page = context.page && context.page.startsWith("/") ? short(context.page.split(/[?#]/)[0], LIMITS.page) : undefined;
  return {
    ...(page ? { page } : {}),
    ...(short(context.browser, 80) ? { browser: short(context.browser, 80) } : {}),
    ...(context.viewport && /^\d{2,5}×\d{2,5}$/.test(context.viewport) ? { viewport: context.viewport } : {}),
    ...(short(context.timezone, 60) ? { timezone: short(context.timezone, 60) } : {}),
    ...(short(context.appVersion, 40) ? { appVersion: short(context.appVersion, 40) } : {}),
  };
}

/** The records named, kept only when each is this company's. A browser can name anything; it proves nothing. */
async function checkedReferences(ctx: Parameters<typeof eligibility>[0], companyId: Id<"companies">, references: (typeof referenceValidator.type)[]) {
  const out: (typeof referenceValidator.type)[] = [];
  for (const row of references.slice(0, LIMITS.references)) {
    if (!(REFERABLE as readonly string[]).includes(row.table)) continue;
    const id = ctx.db.normalizeId(row.table as TableNames, row.id);
    const doc = id ? ((await ctx.db.get(id)) as { companyId?: Id<"companies"> } | null) : null;
    if (!doc || doc.companyId !== companyId) continue;
    out.push({ table: row.table, id: row.id, label: row.label.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120) || row.table });
  }
  return out;
}

function attachmentWords(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  if (code === "too_many") return `Attach up to ${ATTACHMENT_LIMITS.perMessage} files to one message.`;
  if (code === "rejected") return "One of the files was refused. Remove it and send again.";
  return "One of the files isn't available. Remove it and add it again.";
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

export const overview = companyQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    const footing = await eligibility(ctx, ctx.company);
    const mine = await ctx.db
      .query("supportRequests")
      .withIndex("by_company_requester", (q) => q.eq("companyId", ctx.companyId).eq("requesterId", ctx.member._id))
      .order("desc")
      .take(100);
    const team = mine.filter((row) => row.stage === "team");
    return {
      open: footing !== null,
      footing,
      notOpenWords: footing ? null : NOT_ELIGIBLE_WORDS,
      /** My requests that need me: waiting on me, or a reply from Selestial I haven't opened. */
      attention: team.filter((row) => row.state === "waiting_customer" || repliedAt(row) > (row.customerSeenAt ?? 0)).length,
      openCount: team.filter((row) => row.state !== "resolved").length,
      seesCompany: seesCompanyRequests(ctx.role),
      emailUpdates: supportEmailsOn(),
      replyByEmail: supportEmailsOn() && supportDomain() !== null,
      inSupportSession: ctx.support !== null,
    };
  },
});

export const list = companyQuery({
  args: { scope: v.union(v.literal("mine"), v.literal("company")), status: v.union(v.literal("open"), v.literal("resolved"), v.literal("all")) },
  whileLocked: true,
  handler: async (ctx, args) => {
    const viewer = viewerFor(ctx.member, ctx.role);
    const company = args.scope === "company" && seesCompanyRequests(ctx.role);
    const rows = company
      ? await ctx.db
          .query("supportRequests")
          .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
          .order("desc")
          .take(300)
      : await ctx.db
          .query("supportRequests")
          .withIndex("by_company_requester", (q) => q.eq("companyId", ctx.companyId).eq("requesterId", ctx.member._id))
          .order("desc")
          .take(300);
    const names = new Map<string, string>();
    const out = [];
    for (const row of rows) {
      if (row.stage !== "team") continue;
      if (!(await visibleRequest(ctx, viewer, row._id))) continue;
      if (args.status === "open" && row.state === "resolved") continue;
      if (args.status === "resolved" && row.state !== "resolved") continue;
      if (!names.has(row.requesterId)) names.set(row.requesterId, (await ctx.db.get(row.requesterId))?.name ?? "A former team member");
      out.push(customerRow(row, viewer, names.get(row.requesterId)!));
    }
    // What changed most recently first.
    out.sort((a, b) => b.updatedAt - a.updatedAt);
    return out.slice(0, 200);
  },
});

export const get = companyQuery({
  args: { requestId: v.id("supportRequests") },
  whileLocked: true,
  handler: async (ctx, args) => {
    const viewer = viewerFor(ctx.member, ctx.role);
    const request = await visibleRequest(ctx, viewer, args.requestId);
    if (!request) notFound();
    const now = Date.now();
    return { request: { ...(await customerView(ctx, request, viewer, now)), automation: await automationFor(ctx, request, ctx.member._id) }, messages: await conversation(ctx, request, now, { kind: "member", memberId: ctx.member._id }) };
  },
});

// ── Asking ───────────────────────────────────────────────────────────────────────────────────────

const createArgs = {
  subject: v.string(),
  description: v.string(),
  area: areaValidator,
  kind: v.union(v.literal("problem"), v.literal("question"), v.literal("feedback")),
  blocking: v.boolean(),
  context: requestContextValidator,
  references: v.array(referenceValidator),
  attachmentIds: v.array(v.id("supportAttachments")),
  /** Made by the browser for this send. The same key again is the same request. */
  clientKey: v.string(),
  /**
   * Send the account status for the area with it (lib/support/health.ts). On unless the person took it off in
   * the preview. Office are told it goes to Selestial's team; they don't see its details.
   */
  includeStatus: v.optional(v.boolean()),
};

export const create = companyMutation({
  anyArea: true,
  args: createArgs,
  whileLocked: true,
  handler: async (ctx, args) => {
    const footing = await requireOpen(ctx, ctx.company);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(args.clientKey)) throw userError("Something went wrong preparing your request. Reload and try again.");
    const earlier = await ctx.db
      .query("supportRequests")
      .withIndex("by_company_clientKey", (q) => q.eq("companyId", ctx.companyId).eq("clientKey", args.clientKey))
      .first();
    if (earlier) {
      if (earlier.requesterId !== ctx.member._id) notFound();
      return { requestId: earlier._id, reference: earlier.reference, existing: true };
    }
    const subject = text(args.subject, "The summary", LIMITS.subject);
    if (subject.length < 3) throw userError("Add a few words saying what this is about.");
    const description = text(args.description, "What happened", LIMITS.description);
    if (!(await allow(ctx, `support-request:${ctx.member._id}`, LIMITS.perMemberHour, HOUR)) || !(await allow(ctx, `support-request-company:${ctx.companyId}`, LIMITS.perCompanyDay, DAY))) {
      throw userError("You've sent a lot of requests in a short time. Add to one of your open requests in My requests, or try again in a little while. Your draft is saved.", "limit");
    }
    let files: Doc<"supportAttachments">[];
    try {
      files = await claimAttachments(ctx, ctx.companyId, ctx.member._id, args.attachmentIds);
    } catch (error) {
      throw userError(attachmentWords(error));
    }
    const category: Category = AREA_INFO[args.area].category ?? args.kind;
    const now = Date.now();
    const locked = footing === "locked";
    // Read from what Selestial recorded, at the moment of sending: never from the browser.
    const diagnostics = args.includeStatus === false ? undefined : await requestSnapshot(ctx, ctx.company, args.area, now);
    const requestId = await ctx.db.insert("supportRequests", {
      companyId: ctx.companyId,
      reference: await newReference(ctx),
      stage: "team",
      requesterId: ctx.member._id,
      subject,
      description,
      category,
      area: args.area,
      blocking: args.blocking,
      state: "new",
      priority: initialPriority({ blocking: args.blocking, locked, category }),
      source: "app",
      context: cleanContext(args.context),
      references: await checkedReferences(ctx, ctx.companyId, args.references),
      clientKey: args.clientKey,
      replyKey: randomKey(),
      ...(locked ? { lockedWhenSent: true } : {}),
      ...(diagnostics ? { diagnostics } : {}),
      createdAt: now,
      updatedAt: now,
      lastCustomerAt: now,
      reopenedCount: 0,
      awaitingStaff: true,
      customerSeenAt: now,
    });
    const request = (await ctx.db.get(requestId))!;
    const messageId = await ctx.db.insert("supportMessages", { requestId, companyId: ctx.companyId, author: "customer", memberId: ctx.member._id, body: description, via: "app", attachmentIds: files.map((file) => file._id), at: now });
    await attachTo(ctx, files, requestId, messageId);
    await audit(ctx, request, { kind: "member", memberId: ctx.member._id }, "created", { to: "new" });
    await queueAlert(ctx, { requestId, reason: "new", urgent: args.blocking || locked });
    await emailRequester(ctx, request, "support_received", "created");
    const draft = await ctx.db
      .query("supportDrafts")
      .withIndex("by_company_member", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id))
      .first();
    if (draft) await ctx.db.delete(draft._id);
    return { requestId, reference: request.reference, existing: false };
  },
});

export const reply = companyMutation({
  anyArea: true,
  args: { requestId: v.id("supportRequests"), body: v.string(), attachmentIds: v.array(v.id("supportAttachments")) },
  whileLocked: true,
  handler: async (ctx, args) => {
    await requireOpen(ctx, ctx.company);
    const request = await visibleRequest(ctx, viewerFor(ctx.member, ctx.role), args.requestId);
    if (!request) notFound();
    const now = Date.now();
    if (request.state === "resolved" && !canReopen(request, now)) {
      throw userError("This request was resolved more than 30 days ago, so it can't be reopened. Start a new request and mention its reference; we'll link them.");
    }
    const body = text(args.body, "Your message", LIMITS.message);
    if (!(await allow(ctx, `support-message:${ctx.member._id}`, LIMITS.messagesPerTenMinutes, 10 * MINUTE))) throw userError("That's a lot of messages in a few minutes. Wait a moment and send again.", "limit");
    let files: Doc<"supportAttachments">[];
    try {
      files = await claimAttachments(ctx, ctx.companyId, ctx.member._id, args.attachmentIds);
    } catch (error) {
      throw userError(attachmentWords(error));
    }
    const actor = { kind: "member" as const, memberId: ctx.member._id };
    let current = request;
    let reason: "customer_replied" | "reopened" = "customer_replied";
    if (request.state === "resolved") {
      // Reopening is the same request with its history, never a new one.
      current = await changeState(ctx, request, "investigating", actor, now, { silent: true });
      await ctx.db.patch(request._id, { reopenedCount: request.reopenedCount + 1 });
      await audit(ctx, request, actor, "reopened");
      reason = "reopened";
    } else if (request.state === "waiting_customer") {
      current = await changeState(ctx, request, "investigating", { kind: "system" }, now, { silent: true });
    }
    const messageId = await ctx.db.insert("supportMessages", { requestId: request._id, companyId: ctx.companyId, author: "customer", memberId: ctx.member._id, body, via: "app", attachmentIds: files.map((file) => file._id), at: now });
    await attachTo(ctx, files, request._id, messageId);
    await ctx.db.patch(request._id, { lastCustomerAt: now, updatedAt: now, awaitingStaff: true, ...(request.requesterId === ctx.member._id ? { customerSeenAt: now } : {}) });
    await audit(ctx, current, actor, "replied");
    // A request the email agent is answering stays with it; anything it hands over tells staff itself.
    if (await customerSpoke(ctx, { request: (await ctx.db.get(request._id))!, messageId, member: ctx.member, body, proven: true, via: "app" })) await ctx.db.patch(request._id, { awaitingStaff: false });
    else await queueAlert(ctx, { requestId: request._id, reason, urgent: request.priority === "urgent" });
    return { messageId, reopened: reason === "reopened" };
  },
});

/** "This solved it": the person who asked, or the Owner, says it's fixed. Never inferred from silence. */
export const confirmResolved = companyMutation({
  anyArea: true,
  args: { requestId: v.id("supportRequests") },
  whileLocked: true,
  handler: async (ctx, args) => {
    const request = await visibleRequest(ctx, viewerFor(ctx.member, ctx.role), args.requestId);
    if (!request) notFound();
    if (request.requesterId !== ctx.member._id && ctx.role !== "owner") throw userError("Only the person who asked, or the Owner, can mark this solved.", "not_allowed");
    if (request.state === "resolved") return { changed: false };
    const now = Date.now();
    await changeState(ctx, request, "resolved", { kind: "member", memberId: ctx.member._id }, now);
    await ctx.db.patch(request._id, { resolution: { summary: `${ctx.member.name} confirmed this is solved.`, by: "customer", at: now }, awaitingStaff: false });
    await ctx.db.insert("supportMessages", { requestId: request._id, companyId: ctx.companyId, author: "system", body: `${ctx.member.name} marked this solved.`, via: "app", attachmentIds: [], at: now });
    return { changed: true };
  },
});

export const markSeen = companyMutation({
  anyArea: true,
  args: { requestId: v.id("supportRequests") },
  whileLocked: true,
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!request || request.companyId !== ctx.companyId || request.requesterId !== ctx.member._id) return null;
    if ((request.customerSeenAt ?? 0) >= repliedAt(request)) return null;
    await ctx.db.patch(request._id, { customerSeenAt: Date.now() });
    return null;
  },
});

// ── Drafts ───────────────────────────────────────────────────────────────────────────────────────

export const draft = companyQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    const row = await ctx.db
      .query("supportDrafts")
      .withIndex("by_company_member", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id))
      .first();
    return row ? { subject: row.subject, description: row.description, area: row.area ?? null, blocking: row.blocking, updatedAt: row.updatedAt } : null;
  },
});

export const saveDraft = companyMutation({
  anyArea: true,
  args: { subject: v.string(), description: v.string(), area: v.optional(areaValidator), blocking: v.boolean() },
  whileLocked: true,
  handler: async (ctx, args) => {
    const subject = optionalText(args.subject, "The summary", LIMITS.subject) ?? "";
    const description = optionalText(args.description, "What happened", LIMITS.description) ?? "";
    const row = await ctx.db
      .query("supportDrafts")
      .withIndex("by_company_member", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id))
      .first();
    const now = Date.now();
    if (!subject && !description) {
      if (row) await ctx.db.delete(row._id);
      return null;
    }
    const fields = { subject, description, area: args.area, blocking: args.blocking, updatedAt: now };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert("supportDrafts", { companyId: ctx.companyId, memberId: ctx.member._id, ...fields });
    return now;
  },
});

export const discardDraft = companyMutation({
  anyArea: true,
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    const row = await ctx.db
      .query("supportDrafts")
      .withIndex("by_company_member", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id))
      .first();
    if (row) await ctx.db.delete(row._id);
    return null;
  },
});

// ── Attachments ──────────────────────────────────────────────────────────────────────────────────

export const uploadUrl = companyMutation({
  anyArea: true,
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    await requireOpen(ctx, ctx.company);
    if (!(await allow(ctx, `support-upload:${ctx.member._id}`, ATTACHMENT_LIMITS.perMemberHour, HOUR))) throw userError("Too many files in the last hour. Try again later.", "limit");
    return ctx.storage.generateUploadUrl();
  },
});

export const addAttachment = companyMutation({
  anyArea: true,
  args: { storageId: v.id("_storage"), name: v.string() },
  whileLocked: true,
  handler: async (ctx, args) => {
    await requireOpen(ctx, ctx.company);
    const file = await freshUpload(ctx, args.storageId);
    if (!file) throw userError("That upload isn't available. Choose the file again.");
    const name = cleanFileName(args.name);
    const declared = checkDeclared({ name, contentType: file.contentType, size: file.size });
    if (!declared.ok) {
      await ctx.storage.delete(args.storageId);
      throw userError(declared.why);
    }
    await requireAdmitted(ctx, { storageId: args.storageId, policy: "any_attachment", source: "support.attachment", companyId: ctx.companyId, fromLink: false });
    const id = await ctx.db.insert("supportAttachments", {
      companyId: ctx.companyId,
      uploadedBy: { kind: "member", memberId: ctx.member._id },
      storageId: args.storageId,
      name,
      contentType: declared.contentType,
      size: file.size,
      state: "checking",
      scan: "not_scanned",
      at: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.supportRequests.inspect, { attachmentId: id });
    return id;
  },
});

/** Where the files a person is about to send stand: checking, ready, or refused and why. Their own unsent files only. */
export const attachmentStates = companyQuery({
  args: { ids: v.array(v.id("supportAttachments")) },
  whileLocked: true,
  handler: async (ctx, args) => {
    const now = Date.now();
    const out = [];
    for (const id of args.ids.slice(0, ATTACHMENT_LIMITS.perMessage * 2)) {
      const row = await ctx.db.get(id);
      if (!row || row.companyId !== ctx.companyId || row.uploadedBy.kind !== "member" || row.uploadedBy.memberId !== ctx.member._id || row.requestId !== undefined) continue;
      const view = await attachmentView(row, now);
      out.push({ ...view, url: null });
    }
    return out;
  },
});

export const removeAttachment = companyMutation({
  anyArea: true,
  args: { attachmentId: v.id("supportAttachments") },
  whileLocked: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.attachmentId);
    if (!row || row.companyId !== ctx.companyId || row.uploadedBy.kind !== "member" || row.uploadedBy.memberId !== ctx.member._id || row.requestId !== undefined) notFound();
    if (row.storageId) await ctx.storage.delete(row.storageId);
    await ctx.db.delete(row._id);
    return null;
  },
});

export const toInspect = internalQuery({
  args: { attachmentId: v.id("supportAttachments") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.attachmentId);
    return row && row.state === "checking" && row.storageId ? { storageId: row.storageId, contentType: row.contentType } : null;
  },
});

/** Reads the stored file's first bytes: it is kept only if it is what its type says. It is never opened or run. */
export const inspect = internalAction({
  args: { attachmentId: v.id("supportAttachments") },
  handler: async (ctx, args): Promise<null> => {
    const row = await ctx.runQuery(internal.supportRequests.toInspect, args);
    if (!row) return null;
    const blob = await ctx.storage.get(row.storageId);
    if (!blob) {
      await ctx.runMutation(internal.supportRequests.inspected, { attachmentId: args.attachmentId, ok: false, why: "The file couldn't be read from storage. Add it again." });
      return null;
    }
    const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
    const checked = checkAttachmentBytes(row.contentType, head);
    await ctx.runMutation(internal.supportRequests.inspected, checked.ok ? { attachmentId: args.attachmentId, ok: true } : { attachmentId: args.attachmentId, ok: false, why: checked.why });
    return null;
  },
});

export const inspected = internalMutation({
  args: { attachmentId: v.id("supportAttachments"), ok: v.boolean(), why: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.attachmentId);
    if (!row || row.state !== "checking") return null;
    if (args.ok) {
      await ctx.db.patch(row._id, { state: "ready" });
      return null;
    }
    // A file that isn't what it claims is removed at once; only its name and the reason stay.
    if (row.storageId) await deleteStored(ctx, row.storageId);
    await ctx.db.patch(row._id, { state: "rejected", why: args.why, storageId: undefined, size: 0 });
    return null;
  },
});

// ── From an issue card ───────────────────────────────────────────────────────────────────────────

/**
 * "Contact support" on an issue card. Opens a request with the incident attached, so nobody describes what
 * Selestial already knows; asking again while it's open returns the same request. A company that can't open
 * requests yet gets the handoff text for an email instead.
 */
export const fromIssue = managerMutation({
  anyArea: true,
  args: { incidentId: v.id("incidents"), clientKey: v.string() },
  whileLocked: true,
  handler: async (ctx, args) => {
    const incident = await ctx.db.get(args.incidentId);
    if (!incident || incident.companyId !== ctx.companyId) notFound();
    const card = ownerCard(incident);
    if (!card) notFound();
    const reference = incidentReference(incident._id);
    const when = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: ctx.company.timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(at));
    const lines = [`Problem: ${card.title}`, `Affected: ${card.affected}`, `First noticed: ${when(incident.firstSeenAt)}`, `Last checked: ${when(incident.lastCheckedAt)}`, `Status: ${incident.resolvedAt ? "Fixed" : stateWords(incident.state)}`, `What Selestial has done: ${card.done}`];
    const footing = await eligibility(ctx, ctx.company);
    if (!footing) return { kind: "mail" as const, subject: `Help with ${reference}: ${card.title}`, body: `Reference: ${reference}\nCompany: ${ctx.company.name}\n${lines.join("\n")}\n\n(Add anything else you'd like us to know here.)` };

    const linked = await ctx.db
      .query("supportRequests")
      .withIndex("by_incident", (q) => q.eq("incidentId", incident._id))
      .take(20);
    // Only one this member may open: another member's billing or sign-in request stays theirs (canSee).
    const open = linked.find((row) => row.companyId === ctx.companyId && row.state !== "resolved" && row.stage === "team" && canSee({ memberId: ctx.member._id, role: ctx.role }, row));
    if (open) return { kind: "request" as const, requestId: open._id, reference: open.reference, existing: true };
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(args.clientKey)) throw userError("Something went wrong preparing your request. Reload and try again.");
    if (!(await allow(ctx, `support-request:${ctx.member._id}`, LIMITS.perMemberHour, HOUR))) throw userError("You've sent a lot of requests in a short time. Try again in a little while.", "limit");
    const now = Date.now();
    const description = `${lines.join("\n")}\n\nSent from the issue card ${reference}.`;
    const area = incidentArea(incident);
    const diagnostics = await requestSnapshot(ctx, ctx.company, area, now);
    const requestId = await ctx.db.insert("supportRequests", {
      companyId: ctx.companyId,
      reference: await newReference(ctx),
      stage: "team",
      requesterId: ctx.member._id,
      subject: `Help with ${reference}: ${card.title}`.slice(0, LIMITS.subject),
      description,
      category: "problem",
      area,
      blocking: card.tone === "action",
      state: "new",
      priority: initialPriority({ blocking: card.tone === "action", locked: footing === "locked", category: "problem" }),
      source: "issue",
      context: {},
      references: [{ table: "incidents", id: incident._id, label: reference }],
      incidentId: incident._id,
      clientKey: args.clientKey,
      replyKey: randomKey(),
      ...(diagnostics ? { diagnostics } : {}),
      createdAt: now,
      updatedAt: now,
      lastCustomerAt: now,
      reopenedCount: 0,
      awaitingStaff: true,
      customerSeenAt: now,
    });
    const request = (await ctx.db.get(requestId))!;
    await ctx.db.insert("supportMessages", { requestId, companyId: ctx.companyId, author: "customer", memberId: ctx.member._id, body: description, via: "app", attachmentIds: [], at: now });
    await audit(ctx, request, { kind: "member", memberId: ctx.member._id }, "created", { to: "new" });
    await noteRequestOnIncident(ctx, incident, ctx.member.name, request.reference, now);
    await queueAlert(ctx, { requestId, reason: "new", urgent: request.blocking });
    await emailRequester(ctx, request, "support_received", "created");
    return { kind: "request" as const, requestId, reference: request.reference, existing: false };
  },
});
