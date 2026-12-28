/**
 * Help & Support, Selestial staff's side (docs/support/00-architecture.md §Staff workspace). Staff with the
 * "support.requests" capability (admin and support roles) work companies' requests here. Anyone else, staff
 * or not, gets "Not found." as if none of it existed.
 *
 *   queue / counts       the views: unassigned, mine, urgent, waiting on customer, recently resolved, shared incident
 *   request              one request with the account context needed to answer it, and nothing more
 *   reply                a reply the customer sees (and is emailed when support email is on)
 *   note                 a staff-only note: never in a company read, an export, an email or a prompt
 *   setState / resolve / reopen / assign / setPriority / classify / linkIncident
 *   inbox / handleInbox  mail to help@ and replies from senders that couldn't be verified
 *
 * Every change is in supportAudit under the staff member's own id. Nothing here acts in the company's
 * workspace: changing the company's records still needs a support session, opened with its own reason.
 * No response time is promised anywhere (none is configured or staffed).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { staffMutation, staffQuery, type StaffAccess } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { stateWords } from "./lib/operations/incidents";
import { incidentReference, ownerCard } from "./lib/operations/owner";
import { accountHealth } from "./lib/support/health";
import { roleOf } from "./lib/roles";
import { text } from "./lib/text";
import { verifiedPlan, planEnded } from "./lib/billing/access";
import { capabilitiesOf } from "./lib/support/catalog";
import {
  AREA_INFO,
  CATEGORY_WORDS,
  CUSTOMER_STATUS_WORDS,
  LIMITS,
  PRIORITIES,
  REQUEST_STATES,
  STATE_CHANGES,
  STATE_WORDS,
  areaValidator,
  categoryValidator,
  customerStatusOf,
  priorityValidator,
  requestStateValidator,
  type RequestState,
} from "./lib/support/requestCatalog";
import { attachmentView, audit, changeState, conversation, emailRequester, latestMessages, systemMessage } from "./lib/support/requests";
import { countReceiving, FAN_OUT_PAGE, incidentPostValidator, linkedIncidents, postTo, startFanOut } from "./lib/support/incidentUpdates";
import { fixesOn } from "./supportFixes";
import { automationView, caseFor, isActive, staffTook } from "./lib/support/emailCase";
import { firstName, replyAsStaff } from "./lib/support/staffReply";

type StaffCtx = (QueryCtx | MutationCtx) & StaffAccess;

/** The desk is for staff who hold "support.requests". Everyone else sees nothing at all. */
function requireDesk(ctx: StaffCtx) {
  if (!capabilitiesOf(ctx.staff).has("support.requests")) notFound();
}

async function deskRequest(ctx: StaffCtx, requestId: Id<"supportRequests">): Promise<Doc<"supportRequests">> {
  requireDesk(ctx);
  const request = await ctx.db.get(requestId);
  if (!request || request.stage !== "team") notFound();
  return request;
}

const me = (ctx: StaffCtx) => ({ kind: "staff" as const, staffId: ctx.staff._id });

const VIEWS = ["open", "unassigned", "mine", "urgent", "waiting_customer", "resolved", "incident", "all", "ai_handling", "needs_staff", "overdue", "delivery_failed"] as const;
const viewValidator = v.union(...VIEWS.map((view) => v.literal(view)));

const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

const OPEN_STATES = REQUEST_STATES.filter((state) => state !== "resolved");
const PER_STATE = 250;

/**
 * The open requests with the team, read state by state. Resolved requests stay in stage "team" for good, so one read
 * of the most recently updated rows would, once enough had been resolved, leave out the requests waiting longest.
 */
async function openRequests(ctx: StaffCtx): Promise<Doc<"supportRequests">[]> {
  const rows: Doc<"supportRequests">[] = [];
  for (const state of OPEN_STATES)
    rows.push(
      ...(await ctx.db
        .query("supportRequests")
        .withIndex("by_stage_state_updated", (q) => q.eq("stage", "team").eq("state", state))
        .take(PER_STATE)),
    );
  return rows;
}

async function queueRows(ctx: StaffCtx, view: (typeof VIEWS)[number], now: number): Promise<Doc<"supportRequests">[]> {
  if (view === "resolved")
    return ctx.db
      .query("supportRequests")
      .withIndex("by_stage_state_updated", (q) => q.eq("stage", "team").eq("state", "resolved").gt("updatedAt", now - 14 * 24 * 60 * 60 * 1000))
      .order("desc")
      .take(500);
  if (view === "all")
    return ctx.db
      .query("supportRequests")
      .withIndex("by_stage_updated", (q) => q.eq("stage", "team"))
      .order("desc")
      .take(500);
  return openRequests(ctx);
}

export const queue = staffQuery({
  args: {
    view: viewValidator,
    area: v.optional(areaValidator),
    category: v.optional(categoryValidator),
    priority: v.optional(priorityValidator),
    /** A reference ("S-7KQ2MD") or part of a company name. */
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireDesk(ctx);
    const now = Date.now();
    const rows = await queueRows(ctx, args.view, now);
    const search = args.search?.trim().toLowerCase() ?? "";
    const companies = new Map<string, Doc<"companies"> | null>();
    const people = new Map<string, string>();
    const out = [];
    for (const row of rows) {
      const open = row.state !== "resolved";
      const keep =
        args.view === "all"
          ? true
          : args.view === "open"
            ? open
            : args.view === "unassigned"
              ? open && row.assigneeId === undefined
              : args.view === "mine"
                ? open && row.assigneeId === ctx.staff._id
                : args.view === "urgent"
                  ? open && (row.priority === "urgent" || row.priority === "high")
                  : args.view === "waiting_customer"
                    ? row.state === "waiting_customer"
                    : args.view === "resolved"
                      ? !open && (row.resolvedAt ?? 0) > now - 14 * 24 * 60 * 60 * 1000
                      : args.view === "needs_staff"
                        ? open && row.awaitingStaff
                        : args.view === "incident"
                          ? open && row.incidentId !== undefined
                          : open;
      if (!keep) continue;
      const automation = open && (args.view === "ai_handling" || args.view === "overdue" || args.view === "delivery_failed") ? await caseFor(ctx, row._id) : null;
      if (args.view === "ai_handling" && !(automation && isActive(automation))) continue;
      if (args.view === "overdue" && !(automation?.overdueAt !== undefined && (row.awaitingStaff || row.state === "waiting_provider" || row.state === "waiting_engineering"))) continue;
      if (args.view === "delivery_failed" && !(automation && (automation.delivery === "failed" || automation.delivery === "unconfirmed"))) continue;
      if (args.area && row.area !== args.area) continue;
      if (args.category && row.category !== args.category) continue;
      if (args.priority && row.priority !== args.priority) continue;
      if (!companies.has(row.companyId)) companies.set(row.companyId, await ctx.db.get(row.companyId));
      const company = companies.get(row.companyId);
      if (search && !row.reference.toLowerCase().includes(search) && !(company?.name.toLowerCase().includes(search) ?? false)) continue;
      if (!people.has(row.requesterId)) people.set(row.requesterId, (await ctx.db.get(row.requesterId))?.name ?? "Former member");
      if (row.assigneeId && !people.has(row.assigneeId)) people.set(row.assigneeId, (await ctx.db.get(row.assigneeId))?.name ?? "Former staff");
      out.push({
        id: row._id,
        reference: row.reference,
        subject: row.subject,
        companyId: row.companyId,
        companyName: company?.name ?? "Deleted company",
        requesterName: people.get(row.requesterId)!,
        area: row.area,
        areaLabel: AREA_INFO[row.area].label,
        category: row.category,
        categoryLabel: CATEGORY_WORDS[row.category],
        priority: row.priority,
        state: row.state,
        stateLabel: STATE_WORDS[row.state],
        customerStatusLabel: CUSTOMER_STATUS_WORDS[customerStatusOf(row.state)],
        assigneeName: row.assigneeId ? people.get(row.assigneeId)! : null,
        mine: row.assigneeId === ctx.staff._id,
        awaitingStaff: row.awaitingStaff,
        blocking: row.blocking,
        locked: row.lockedWhenSent ?? false,
        incident: row.incidentId ? incidentReference(row.incidentId) : null,
        source: row.source,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
    }
    // Waiting on staff first, then by priority, then the longest waiting.
    out.sort((a, b) => Number(b.awaitingStaff) - Number(a.awaitingStaff) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.updatedAt - b.updatedAt);
    // The email support agent's part, for the rows shown only: a short state beside each.
    const shown = [];
    for (const row of out.slice(0, 200)) {
      const automation = row.source === "email" ? await caseFor(ctx, row.id) : null;
      shown.push({ ...row, automation: automation && row.state !== "resolved" ? { phase: automation.phase, mode: automation.mode, overdue: automation.overdueAt !== undefined && row.awaitingStaff, deliveryFailed: automation.delivery === "failed" || automation.delivery === "unconfirmed" } : null });
    }
    return shown;
  },
});

/** The numbers on the staff nav and the queue's tabs. */
export const counts = staffQuery({
  args: {},
  handler: async (ctx) => {
    if (!capabilitiesOf(ctx.staff).has("support.requests")) return null;
    const open = await openRequests(ctx);
    const inbox = await ctx.db
      .query("supportInbox")
      .withIndex("by_handled_received", (q) => q.eq("handledAt", undefined))
      .take(100);
    return {
      needsStaff: open.filter((row) => row.awaitingStaff && (row.assigneeId === undefined || row.assigneeId === ctx.staff._id)).length,
      unassigned: open.filter((row) => row.assigneeId === undefined).length,
      mine: open.filter((row) => row.assigneeId === ctx.staff._id).length,
      urgent: open.filter((row) => row.priority === "urgent" || row.priority === "high").length,
      waitingCustomer: open.filter((row) => row.state === "waiting_customer").length,
      incident: open.filter((row) => row.incidentId !== undefined).length,
      inbox: inbox.length,
    };
  },
});

/**
 * One request and the account context to answer it: the company's plan and billing footing, who asked and their
 * role, the incident it's about, the company's open issues and earlier requests, and support sessions opened for
 * it. Not the company's customers, messages or records: those need a support session, with its own reason.
 */
export const request = staffQuery({
  args: { requestId: v.id("supportRequests") },
  handler: async (ctx, args) => {
    const request = await deskRequest(ctx, args.requestId);
    const now = Date.now();
    const company = await ctx.db.get(request.companyId);
    const requester = await ctx.db.get(request.requesterId);
    const assignee = request.assigneeId ? await ctx.db.get(request.assigneeId) : null;
    const notes = await ctx.db
      .query("supportNotes")
      .withIndex("by_request_at", (q) => q.eq("requestId", request._id))
      .take(200);
    const staffNames = new Map<string, string>();
    const staffName = async (id: Id<"staff">) => {
      if (!staffNames.has(id)) staffNames.set(id, (await ctx.db.get(id))?.name ?? "Former staff");
      return staffNames.get(id)!;
    };
    const auditRows = await ctx.db
      .query("supportAudit")
      .withIndex("by_request_at", (q) => q.eq("requestId", request._id))
      .order("desc")
      .take(100);
    const memberName = async (id: Id<"members">) => (await ctx.db.get(id))?.name ?? "Former member";
    const history = [];
    for (const row of auditRows) {
      const who = row.actor.kind === "staff" ? await staffName(row.actor.staffId) : row.actor.kind === "member" ? `${await memberName(row.actor.memberId)} (company)` : "Selestial";
      history.push({ id: row._id, who, kind: row.kind, from: row.from ?? null, to: row.to ?? null, at: row.at });
    }
    const incident = request.incidentId ? await ctx.db.get(request.incidentId) : null;
    const openIssues = company
      ? (
          await ctx.db
            .query("incidents")
            .withIndex("by_company_resolved", (q) => q.eq("companyId", company._id).eq("resolvedAt", 0))
            .order("desc")
            .take(6)
        )
          .map((row) => ({ id: row._id, reference: incidentReference(row._id), title: ownerCard(row)?.title ?? row.title, state: stateWords(row.state) }))
      : [];
    const earlier = (
      await ctx.db
        .query("supportRequests")
        .withIndex("by_company_created", (q) => q.eq("companyId", request.companyId))
        .order("desc")
        .take(12)
    )
      .filter((row) => row._id !== request._id && row.stage === "team")
      .slice(0, 8)
      .map((row) => ({ id: row._id, reference: row.reference, subject: row.subject, stateLabel: STATE_WORDS[row.state], createdAt: row.createdAt }));
    const sessions = (
      await ctx.db
        .query("supportSessions")
        .withIndex("by_company_started", (q) => q.eq("companyId", request.companyId))
        .order("desc")
        .take(30)
    ).filter((row) => row.requestId === request._id);
    const sessionRows = [];
    for (const row of sessions) sessionRows.push({ id: row._id, staffName: await staffName(row.staffId), mode: row.mode, startedAt: row.startedAt, endedAt: row.endedAt ?? null });
    const desk = (await ctx.db.query("staff").take(200)).filter((row) => row.status === "active" && capabilitiesOf(row).has("support.requests")).map((row) => ({ id: row._id, name: row.name }));
    const plan = company ? verifiedPlan(company) : null;
    const messages = await conversation(ctx, request, now, { kind: "staff" });
    // The same newest messages the conversation shows, so every reply in it has its writer's full name.
    const stored = await latestMessages(ctx, request._id);
    const staffIdOf = new Map(stored.map((row) => [row._id as string, row.staffId ?? null]));
    const messageRows = [];
    for (const message of messages) {
      const staffId = staffIdOf.get(message.id) ?? null;
      messageRows.push({ ...message, staffFullName: staffId ? await staffName(staffId) : null });
    }
    const noteRows = [];
    for (const row of notes) noteRows.push({ id: row._id, staffName: await staffName(row.staffId), body: row.body, at: row.at });
    return {
      request: {
        id: request._id,
        reference: request.reference,
        subject: request.subject,
        description: request.description,
        category: request.category,
        area: request.area,
        areaLabel: AREA_INFO[request.area].label,
        blocking: request.blocking,
        state: request.state,
        stateLabel: STATE_WORDS[request.state],
        nextStates: STATE_CHANGES[request.state].filter((state) => state !== "resolved").map((state) => ({ state, label: STATE_WORDS[state] })),
        customerStatusLabel: CUSTOMER_STATUS_WORDS[customerStatusOf(request.state)],
        priority: request.priority,
        assigneeId: request.assigneeId ?? null,
        assigneeName: assignee?.name ?? null,
        source: request.source,
        context: request.context,
        references: request.references,
        createdAt: request.createdAt,
        updatedAt: request.updatedAt,
        firstStaffReplyAt: request.firstStaffReplyAt ?? null,
        resolvedAt: request.resolvedAt ?? null,
        resolution: request.resolution ?? null,
        reopenedCount: request.reopenedCount,
        awaitingStaff: request.awaitingStaff,
        lockedWhenSent: request.lockedWhenSent ?? false,
      },
      /**
       * Set when the request came from the support assistant: the summary the person reviewed and sent, and
       * whether they shared the conversation. Unshared, the conversation is not in `messages` and isn't read here.
       */
      escalation: request.escalation
        ? { at: request.escalation.at, issue: request.escalation.issue, checked: request.escalation.checked, unknown: request.escalation.unknown, impact: request.escalation.impact, nextStep: request.escalation.nextStep, sharedConversation: request.escalation.shareConversation, sharedStatus: request.escalation.shareStatus }
        : null,
      company: company
        ? {
            id: company._id,
            name: company.name,
            timezone: company.timezone,
            plan,
            locked: company.billingLockedAt !== undefined,
            cancelled: plan === null && (await planEnded(ctx, company)),
            closing: company.closingAt !== undefined || company.deletedAt !== undefined,
            createdAt: company.createdAt,
          }
        : null,
      requester: requester ? { name: requester.name, email: requester.email, role: roleOf(requester.role), active: requester.status === "active" } : null,
      incident: incident ? { id: incident._id, reference: incidentReference(incident._id), title: ownerCard(incident)?.title ?? incident.title, state: stateWords(incident.state), resolved: incident.resolvedAt > 0 } : null,
      openIssues,
      /** Account health for the request's area when it was sent, as the company's Owner saw it then. */
      snapshot: request.diagnostics ?? null,
      /**
       * The company's account health now, every part, at staff detail: states and timestamps only. No customers,
       * messages or records; seeing those still takes a support session with its own reason.
       */
      health: company ? await accountHealth(ctx, company, "staff") : [],
      earlier,
      sessions: sessionRows,
      /** The email support agent on this request: what it checked, wrote, sent and does next. Null for any other request. */
      automation: await automationView(ctx, request),
      /** Help & Support fixes confirmed for this request, by the company or by staff in a support session. */
      fixes: await fixesOn(ctx, request),
      messages: messageRows,
      notes: noteRows,
      history,
      desk,
      priorities: PRIORITIES,
    };
  },
});

// ── Answering ────────────────────────────────────────────────────────────────────────────────────

export const reply = staffMutation({
  args: { requestId: v.id("supportRequests"), body: v.string(), asksForInfo: v.boolean() },
  handler: async (ctx, args) => {
    const request = await deskRequest(ctx, args.requestId);
    if (request.state === "resolved") throw userError("This request is resolved. Reopen it before replying.");
    return replyAsStaff(ctx, request, { body: text(args.body, "The reply", LIMITS.message), asksForInfo: args.asksForInfo });
  },
});

export const note = staffMutation({
  args: { requestId: v.id("supportRequests"), body: v.string() },
  handler: async (ctx, args) => {
    const request = await deskRequest(ctx, args.requestId);
    const body = text(args.body, "The note", LIMITS.note);
    const now = Date.now();
    const noteId = await ctx.db.insert("supportNotes", { requestId: request._id, companyId: request.companyId, staffId: ctx.staff._id, body, at: now });
    await audit(ctx, request, me(ctx), "noted");
    return { noteId };
  },
});

export const setState = staffMutation({
  args: { requestId: v.id("supportRequests"), state: requestStateValidator },
  handler: async (ctx, args) => {
    const request = await deskRequest(ctx, args.requestId);
    if (args.state === "resolved") throw userError("Resolve it with a summary of what fixed it.");
    if (request.state === args.state) return { changed: false };
    if (!STATE_CHANGES[request.state].includes(args.state as RequestState)) throw userError(`A request that is ${STATE_WORDS[request.state].toLowerCase()} can't move to ${STATE_WORDS[args.state].toLowerCase()}.`);
    if (request.state === "resolved") throw userError("Use Reopen for a resolved request.");
    // A staff decision about where it stands takes it from the email agent. Waiting on someone outside is looked at again.
    await staffTook(ctx, request._id, Date.now(), args.state === "waiting_provider" || args.state === "waiting_engineering");
    await changeState(ctx, request, args.state, me(ctx), Date.now());
    return { changed: true };
  },
});

/**
 * Resolved, with what fixed it in words the customer reads. Only a person resolves a request: a reply going out,
 * or the customer going quiet, never does.
 */
export const resolve = staffMutation({
  args: { requestId: v.id("supportRequests"), summary: v.string() },
  handler: async (ctx, args) => {
    const request = await deskRequest(ctx, args.requestId);
    if (request.state === "resolved") return { changed: false };
    const summary = text(args.summary, "What fixed it", LIMITS.resolution);
    if (summary.length < 10) throw userError("Say what fixed it, in a sentence the customer can read.");
    const now = Date.now();
    const resolved = await changeState(ctx, request, "resolved", me(ctx), now);
    await ctx.db.patch(request._id, { resolution: { summary, by: "staff", at: now }, awaitingStaff: false, ...(request.assigneeId === undefined ? { assigneeId: ctx.staff._id } : {}) });
    await systemMessage(ctx, resolved, `Selestial marked this resolved: ${summary}`, now);
    await emailRequester(ctx, (await ctx.db.get(request._id))!, "support_resolved", String(now));
    return { changed: true };
  },
});

export const reopen = staffMutation({
  args: { requestId: v.id("supportRequests") },
  handler: async (ctx, args) => {
    const request = await deskRequest(ctx, args.requestId);
    if (request.state !== "resolved") return { changed: false };
    const now = Date.now();
    await changeState(ctx, request, "investigating", me(ctx), now);
    await ctx.db.patch(request._id, { reopenedCount: request.reopenedCount + 1 });
    // Reopened by a person, so a person has it: the email agent only comes back if staff resume it.
    const automation = await caseFor(ctx, request._id);
    if (automation) await ctx.db.patch(automation._id, { phase: "staff", staffTouched: true, handoff: { reason: "staff", at: now }, updatedAt: now });
    await audit(ctx, request, me(ctx), "reopened");
    return { changed: true };
  },
});

export const assign = staffMutation({
  args: { requestId: v.id("supportRequests"), staffId: v.union(v.id("staff"), v.null()) },
  handler: async (ctx, args) => {
    const request = await deskRequest(ctx, args.requestId);
    if (args.staffId) {
      const person = await ctx.db.get(args.staffId);
      if (!person || person.status !== "active" || !capabilitiesOf(person).has("support.requests")) throw userError("That person can't work support requests.");
    }
    const to = args.staffId ?? undefined;
    if (request.assigneeId === to) return { changed: false };
    await ctx.db.patch(request._id, { assigneeId: to, updatedAt: Date.now() });
    // Given to a person: theirs from now on.
    if (to) await staffTook(ctx, request._id, Date.now());
    await audit(ctx, request, me(ctx), "assigned", { from: request.assigneeId ?? "none", to: to ?? "none" });
    return { changed: true };
  },
});

export const setPriority = staffMutation({
  args: { requestId: v.id("supportRequests"), priority: priorityValidator },
  handler: async (ctx, args) => {
    const request = await deskRequest(ctx, args.requestId);
    if (request.priority === args.priority) return { changed: false };
    await ctx.db.patch(request._id, { priority: args.priority });
    await audit(ctx, request, me(ctx), "priority", { from: request.priority, to: args.priority });
    return { changed: true };
  },
});

/** What it's about. Moving it into billing or account access narrows who in the company sees it (requestCatalog `canSee`). */
export const classify = staffMutation({
  args: { requestId: v.id("supportRequests"), category: categoryValidator, area: areaValidator },
  handler: async (ctx, args) => {
    const request = await deskRequest(ctx, args.requestId);
    if (request.category === args.category && request.area === args.area) return { changed: false };
    await ctx.db.patch(request._id, { category: args.category, area: args.area });
    if (request.category !== args.category) await audit(ctx, request, me(ctx), "category", { from: request.category, to: args.category });
    if (request.area !== args.area) await audit(ctx, request, me(ctx), "area", { from: request.area, to: args.area });
    return { changed: true };
  },
});

/** Ties a request to an incident: the company's own, or a shared provider outage it is part of. */
export const linkIncident = staffMutation({
  args: { requestId: v.id("supportRequests"), incidentId: v.union(v.id("incidents"), v.null()) },
  handler: async (ctx, args) => {
    const request = await deskRequest(ctx, args.requestId);
    if (args.incidentId) {
      const incident = await ctx.db.get(args.incidentId);
      if (!incident || (incident.companyId !== undefined && incident.companyId !== request.companyId)) throw userError("That incident isn't this company's or a shared one.");
    }
    const to = args.incidentId ?? undefined;
    if (request.incidentId === to) return { changed: false };
    await ctx.db.patch(request._id, { incidentId: to });
    await audit(ctx, request, me(ctx), "linked", { from: request.incidentId ?? "none", to: to ?? "none" });
    return { changed: true };
  },
});

// ── Shared incident updates ──────────────────────────────────────────────────────────────────────

/** Who an update about this incident would reach: open requests linked to it, or to a company's part of it. */
export const incidentAudience = staffQuery({
  args: { incidentId: v.id("incidents") },
  handler: async (ctx, args) => {
    requireDesk(ctx);
    const incident = await ctx.db.get(args.incidentId);
    if (!incident) notFound();
    const ids = await linkedIncidents(ctx, incident);
    return { reference: incidentReference(incident._id), shared: incident.kind === "provider_outage", requests: await countReceiving(ctx, ids), resolved: incident.resolvedAt > 0 };
  },
});

/**
 * One update, written once, posted as a reply on every open request linked to the incident (lib/support/
 * incidentUpdates.ts). Written as the customer will read it: it goes to every company affected, each on its own
 * request. Never a staff-only note.
 */
export const postIncidentUpdate = staffMutation({
  args: { incidentId: v.id("incidents"), body: v.string() },
  handler: async (ctx, args) => {
    requireDesk(ctx);
    const incident = await ctx.db.get(args.incidentId);
    if (!incident) notFound();
    const body = text(args.body, "The update", LIMITS.message);
    if (body.length < 10) throw userError("Write the update as the customer will read it.");
    const ids = await linkedIncidents(ctx, incident);
    const requests = await countReceiving(ctx, ids);
    if (!requests) throw userError("No open request is linked to this incident.");
    const now = Date.now();
    // On the incident's own timeline, for staff: what went out and to how many.
    await ctx.db.insert("incidentUpdates", { incidentId: incident._id, kind: "note", words: `Update posted to ${requests} linked ${requests === 1 ? "request" : "requests"}: ${body}`.slice(0, 1000), by: ctx.staff._id, at: now });
    await startFanOut(ctx, ids, { kind: "update", body, staffId: ctx.staff._id, staffName: firstName(ctx.staff.name), at: now });
    return { requests };
  },
});

/** One page of an incident post. Schedules the next page, then the next incident, until every request has it. */
export const fanOut = internalMutation({
  args: { incidentIds: v.array(v.id("incidents")), position: v.number(), cursor: v.union(v.string(), v.null()), post: incidentPostValidator },
  handler: async (ctx, args) => {
    const incidentId = args.incidentIds[args.position];
    if (!incidentId) return { posted: 0 };
    const page = await ctx.db
      .query("supportRequests")
      .withIndex("by_incident", (q) => q.eq("incidentId", incidentId))
      .paginate({ cursor: args.cursor, numItems: FAN_OUT_PAGE });
    let posted = 0;
    for (const request of page.page) if (await postTo(ctx, request, args.post)) posted += 1;
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.supportDesk.fanOut, { ...args, cursor: page.continueCursor });
    else if (args.position + 1 < args.incidentIds.length) await ctx.scheduler.runAfter(0, internal.supportDesk.fanOut, { ...args, position: args.position + 1, cursor: null });
    return { posted };
  },
});

// ── Mail that needs a person ─────────────────────────────────────────────────────────────────────

/**
 * Mail to help@ and replies whose sender couldn't be matched to someone allowed to see the request. Shown to
 * staff as plain text: it is untrusted, grants nothing, and was never added to a conversation.
 */
export const inbox = staffQuery({
  args: {},
  handler: async (ctx) => {
    requireDesk(ctx);
    const rows = await ctx.db
      .query("supportInbox")
      .withIndex("by_handled_received", (q) => q.eq("handledAt", undefined))
      .order("desc")
      .take(100);
    const out = [];
    for (const row of rows) {
      const request = row.requestId ? await ctx.db.get(row.requestId) : null;
      out.push({ id: row._id, kind: row.kind, to: row.to ?? null, from: row.from, subject: row.subject, body: row.body.slice(0, 4000), automatic: row.automatic, failedAuthentication: row.failedAuthentication, receivedAt: row.receivedAt, autoReplied: row.autoReplied, request: request ? { id: request._id, reference: request.reference } : null });
    }
    return out;
  },
});

export const handleInbox = staffMutation({
  args: { inboxId: v.id("supportInbox"), outcome: v.union(v.literal("dismissed"), v.literal("filed")) },
  handler: async (ctx, args) => {
    requireDesk(ctx);
    const row = await ctx.db.get(args.inboxId);
    if (!row) notFound();
    if (row.handledAt !== undefined) return { changed: false };
    const now = Date.now();
    if (args.outcome === "filed") {
      const request = row.requestId ? await ctx.db.get(row.requestId) : null;
      if (!request) throw userError("This email isn't tied to a request. Dismiss it, or answer the sender from the support inbox.");
      // Kept as a staff-only note: the sender wasn't verified, so it never becomes the customer's words.
      await ctx.db.insert("supportNotes", { requestId: request._id, companyId: request.companyId, staffId: ctx.staff._id, body: `Email from ${row.from} (sender not verified${row.failedAuthentication ? ", failed sender checks" : ""}):\n\n${row.body}`.slice(0, LIMITS.note), at: now });
      await audit(ctx, request, me(ctx), "email_filed");
    }
    await ctx.db.patch(row._id, { handledAt: now, handledBy: ctx.staff._id, outcome: args.outcome });
    return { changed: true };
  },
});

/** A staff member's own file links on a request, for when a link in the page has expired. */
export const attachment = staffQuery({
  args: { attachmentId: v.id("supportAttachments") },
  handler: async (ctx, args) => {
    requireDesk(ctx);
    const row = await ctx.db.get(args.attachmentId);
    if (!row || !row.requestId) notFound();
    return attachmentView(row, Date.now());
  },
});
