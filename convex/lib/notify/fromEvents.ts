/**
 * Which recorded events become notices (docs/email/00-architecture.md §5). Called by recordEvent, the one
 * place every event is written, so every product path that already records what happened sends its notice
 * without each one having to remember to.
 *
 * Only the events listed here do anything. Each plans a notice through notifyMembers, which decides who,
 * whether (their settings), once (dedupe) and when (night hours); what it says is written when it goes.
 * Nothing here can stop the event from being recorded: a notice that can't be planned is skipped.
 */
import { approversFor, OWNER_DECIDES } from "../controls/readiness";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { Actor } from "../events";
import { roleOf } from "../roles";
import type { NoticeFacts } from "./catalog";
import { noticeInApp } from "../activation/notices";
import { notifyMembers } from "./route";

const ROLE_WORDS = { owner: "Owner", manager: "Manager", office: "Office", supervisor: "Supervisor" } as const;
const DAY = 86_400_000;
/** The Privacy notice promises deletion within this many days of a company leaving (convex/dataRights.ts). */
const DELETION_DAYS = 90;

export const NOTICE_EVENT_TYPES = new Set([
  "company.created",
  "member.role_changed",
  "member.removed",
  "company.deletion_requested",
  "export.ready",
  "security.sso_on",
  "security.sso_off",
  "security.sso_certificate_ending",
  "approval.requested",
  "assignment.no_check_in_alerted",
  "assignment.no_show_suspected",
  // Under the owner's callout rule, cover could not be found: the owner is alerted with who was asked (convex/lib/dispatch/coverRule.ts).
  "dispatch.cover_alerted",
  // A building's shift is close and still short (convex/commercialFacilities.ts).
  "facility.shift_short",
  // A crew's report that the visit is done (or done with something left), from their link.
  "assignment.completion_submitted",
  "billing.past_due",
  "billing.zero_balance",
  "billing.usage_alert",
  "payment.failed",
  // An agent acted on its own at "Execute and report" (Act and notify me).
  "dispatch.reported",
  "sales.reported",
  "retention.reported",
  "recruiter.reported",
  "customer-care.reported",
  "marketing.reported",
  // The same, when the agent runtime acted at Act and notify me (convex/agents/runtime/gate.ts).
  "agent_runtime.acted_reported",
  // HighLevel stopped working (convex/highlevel.ts).
  "highlevel.reconnect_required",
  "highlevel.uninstalled",
  // Care requests (docs/care/00-architecture.md).
  "care_request.opened",
  "care_request.waiting_owner",
  "care_request.needs_attention",
  // Customer cases (docs/retention/00-architecture.md §9).
  "retention_case.opened",
  "retention_case.needs_attention",
  "retention_case.closed",
  "retention_signal.raised",
  // Business texting (convex/texting.ts): only the moments an Owner needs, never each internal step.
  "texting.requested",
  "texting.resubmitted",
  "texting.needs_you",
  "texting.campaign_approved",
  "texting.active",
  "texting.interrupted",
  // The request ended without texting: turned down by Selestial review, or stopped by a problem on Selestial's side.
  "texting.rejected",
  "texting.failed",
  // Giving a number up (docs/texting/03-offboarding.md).
  "texting.release_requested",
  "texting.released",
  "texting.transfer_completed",
  // Prospector (docs/prospector/02-architecture.md): a reply that needs a person, and a business handed to Sales.
  "prospector.needs_person",
  "prospector.handed_off",
]);

type Recorded = { id: Id<"events">; companyId: Id<"companies">; type: string; actor: Actor; subject: { table: string; id: string }; data?: Record<string, unknown> };

async function actorName(ctx: MutationCtx, actor: Actor): Promise<string> {
  if (actor.kind === "member") return (await ctx.db.get(actor.memberId))?.name ?? "Someone in your company";
  if (actor.kind === "agent") return `The ${actor.agent} agent`;
  return "Selestial";
}

/** Care request kinds that, arriving through HighLevel, are told at once: the schedule, a cancellation, a complaint. */
const HIGHLEVEL_AT_ONCE = new Set<string>(["reschedule", "cancellation", "complaint"]);

/** Whether the message that opened this request reached Care through the company's HighLevel. */
async function cameThroughHighLevel(ctx: MutationCtx, row: Doc<"careRequests">): Promise<boolean> {
  const messages = await ctx.db
    .query("careMessages")
    .withIndex("by_company_customer", (q) => q.eq("companyId", row.companyId).eq("customerId", row.customerId).eq("receivedAt", row.lastCustomerAt))
    .take(10);
  return messages.some((m) => m.providerKey.startsWith("highlevel:"));
}

/** An in-app notice's link to a Prospector account, opened over its Conversations page. */
function prospectorTarget(org: Doc<"prospectorOrganizations">) {
  return { table: "prospectorOrganizations", id: org._id, label: org.name, href: `/app/agents/prospector/conversations?account=${org._id}` };
}

export async function noticesForEvent(ctx: MutationCtx, event: Recorded): Promise<void> {
  const base = { companyId: event.companyId, now: Date.now() };
  const at = Date.now();
  switch (event.type) {
    case "texting.requested":
    case "texting.resubmitted":
    case "texting.needs_you":
    case "texting.campaign_approved":
    case "texting.active":
    case "texting.interrupted":
    case "texting.rejected":
    case "texting.failed":
    case "texting.release_requested":
    case "texting.released":
    case "texting.transfer_completed": {
      if (event.subject.table !== "textingRequests") return;
      const kind = event.type.slice("texting.".length);
      const attention = kind === "needs_you" || kind === "interrupted" || kind === "rejected" || kind === "failed";
      // One notice per moment: a request's version and its state say which; a repeat of the same moment sends nothing.
      const row = await ctx.db.get(event.subject.id as Id<"textingRequests">);
      if (!row) return;
      const needs = typeof event.data?.kind === "string" ? event.data.kind : "";
      await notifyMembers(ctx, { ...base, event: attention ? "texting_attention" : "texting_progress", ref: row._id, key: `${kind}:${needs}:v${row.submissionVersion ?? 1}:${kind === "requested" || kind === "resubmitted" || kind === "campaign_approved" ? "" : at}`, facts: { kind, needs, at } });
      return;
    }
    case "company.created": {
      // Only to the person who created it: the new Owner.
      if (event.actor.kind !== "member") return;
      await notifyMembers(ctx, { ...base, event: "welcome", ref: event.companyId, only: [event.actor.memberId] });
      return;
    }
    case "member.role_changed": {
      const target = await ctx.db.get(event.subject.id as Id<"members">);
      if (!target) return;
      const facts: NoticeFacts = { kind: "role_changed", memberName: target.name, to: ROLE_WORDS[roleOf(String(event.data?.role ?? target.role))], byName: await actorName(ctx, event.actor), at };
      // The Owner, and the person whose access changed.
      await notifyMembers(ctx, { ...base, event: "security_change", key: `role:${event.id}`, facts, also: [target._id] });
      return;
    }
    case "member.removed": {
      const target = await ctx.db.get(event.subject.id as Id<"members">);
      if (!target) return;
      await notifyMembers(ctx, { ...base, event: "security_change", key: `removed:${event.id}`, facts: { kind: "member_removed", memberName: target.name, byName: await actorName(ctx, event.actor), at } });
      return;
    }
    case "company.deletion_requested": {
      await notifyMembers(ctx, { ...base, event: "security_change", key: `deletion:${event.id}`, facts: { kind: "deletion_requested", deleteAfter: at + DELETION_DAYS * DAY, byName: await actorName(ctx, event.actor), at } });
      return;
    }
    case "export.ready": {
      const row = await ctx.db.get(event.subject.id as Id<"dataExports">);
      if (!row) return;
      const requester = await ctx.db.get(row.requestedBy);
      await notifyMembers(ctx, { ...base, event: "security_change", key: `export:${row._id}`, facts: { kind: "export_ready", expiresAt: row.expiresAt, byName: requester?.name ?? "Someone in your company", at }, ...(requester ? { also: [requester._id] } : {}) });
      return;
    }
    case "security.sso_on":
    case "security.sso_off": {
      await notifyMembers(ctx, { ...base, event: "security_change", key: `sso:${event.id}`, facts: { kind: event.type === "security.sso_on" ? "sso_on" : "sso_off", domain: String(event.data?.domain ?? ""), byName: await actorName(ctx, event.actor), at } });
      return;
    }
    case "security.sso_certificate_ending": {
      await notifyMembers(ctx, { ...base, event: "security_change", key: `sso_certificate:${event.id}`, facts: { kind: "sso_certificate", domain: String(event.data?.domain ?? ""), endsAt: Number(event.data?.endsAt ?? 0), byName: "Selestial", at } });
      return;
    }
    case "approval.requested": {
      const approval = await ctx.db.get(event.subject.id as Id<"approvals">);
      const company = await ctx.db.get(event.companyId);
      const only = approval && company ? await approvalAudience(ctx, company, approval) : undefined;
      await notifyMembers(ctx, { ...base, event: "approval_needed", ref: event.subject.id, ...(only ? { only } : {}) });
      return;
    }
    case "assignment.completion_submitted": {
      if (event.subject.table !== "assignments") return;
      const assignment = await ctx.db.get(event.subject.id as Id<"assignments">);
      if (!assignment?.completion) return;
      // One notice per report: a report sent back and made again is a new report with its own time.
      await notifyMembers(ctx, { ...base, event: "visit_reported", ref: assignment._id, key: `${assignment._id}:${assignment.completion.submittedAt}`, facts: { submittedAt: assignment.completion.submittedAt } });
      return;
    }
    case "dispatch.cover_alerted": {
      if (event.subject.table !== "coverageRequests") return;
      await notifyMembers(ctx, { ...base, event: "dispatch_escalation", ref: event.subject.id, key: "cover_unresolved" });
      return;
    }
    case "facility.shift_short": {
      const alertId = typeof event.data?.alertId === "string" ? ctx.db.normalizeId("facilityAlerts", event.data.alertId) : null;
      const alert = alertId ? await ctx.db.get(alertId) : null;
      const facility = alert ? await ctx.db.get(alert.facilityId) : null;
      if (!alert || !facility) return;
      // The building's supervisor and the Owners. With no supervisor, everyone who hears about uncovered visits.
      const members = await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", event.companyId)).take(500);
      const supervisor = members.find((row) => row._id === facility.supervisorId && row.status === "active");
      const only = supervisor ? members.filter((row) => row._id === supervisor._id || roleOf(row.role) === "owner").map((row) => row._id) : undefined;
      await notifyMembers(ctx, { ...base, event: "dispatch_escalation", ref: alert._id, key: "site_short", ...(only ? { only } : {}) });
      return;
    }
    case "assignment.no_check_in_alerted":
    case "assignment.no_show_suspected": {
      await notifyMembers(ctx, { ...base, event: "dispatch_escalation", ref: event.subject.id, key: event.type === "assignment.no_check_in_alerted" ? "no_check_in" : "no_show" });
      return;
    }
    case "billing.past_due": {
      const account = await ctx.db.get(event.subject.id as Id<"billingAccounts">);
      const period = new Date(at).toISOString().slice(0, 7);
      await notifyMembers(ctx, { ...base, event: "plan_payment_failed", key: period, facts: { planName: planWords(account), failedAt: at } });
      return;
    }
    case "billing.usage_alert": {
      const percent = typeof event.data?.percent === "number" ? event.data.percent : 0;
      await notifyMembers(ctx, { ...base, event: "credits_running_low", key: `${new Date(at).toISOString().slice(0, 7)}:${percent}`, facts: { percent } });
      return;
    }
    case "billing.zero_balance": {
      await notifyMembers(ctx, { ...base, event: "credits_exhausted", key: new Date(at).toISOString().slice(0, 10) });
      return;
    }
    case "retention_case.opened":
    case "retention_case.needs_attention": {
      const row = await ctx.db.get(event.subject.id as Id<"retentionCases">);
      if (!row || row.companyId !== event.companyId) return;
      const except = event.actor.kind === "member" ? [event.actor.memberId] : [];
      if (event.type === "retention_case.opened" && row.serious) {
        // Goes at once, to everyone who can take it, including whoever recorded it.
        await notifyMembers(ctx, { ...base, event: "retention_serious", ref: row._id });
        return;
      }
      if (row.status !== "needs_attention" || row.serious) return;
      // A step waiting for approval already sent its own notice with the decision in it.
      const actions = await ctx.db
        .query("retentionActions")
        .withIndex("by_company_case", (q) => q.eq("companyId", row.companyId).eq("caseId", row._id))
        .take(100);
      if (actions.some((a) => a.status === "awaiting_approval")) return;
      await notifyMembers(ctx, { ...base, event: "retention_attention", ref: row._id, key: `decision:${event.id}`, facts: { kind: "decision" }, except });
      return;
    }
    case "retention_signal.raised": {
      if (event.data?.kind !== "commitment_overdue") return;
      const signal = await ctx.db.get(event.subject.id as Id<"retentionSignals">);
      if (!signal || signal.source.table !== "retentionCases") return;
      const row = await ctx.db.get(signal.source.id as Id<"retentionCases">);
      if (!row || row.companyId !== event.companyId || row.status === "closed") return;
      // Once per deadline: a new promise that is missed again is a new notice.
      await notifyMembers(ctx, { ...base, event: "retention_attention", ref: row._id, key: `overdue:${row.dueAt}`, facts: { kind: "overdue", dueAt: row.dueAt } });
      return;
    }
    case "retention_case.closed": {
      const row = await ctx.db.get(event.subject.id as Id<"retentionCases">);
      if (!row || row.companyId !== event.companyId || !row.outcome) return;
      // Routine follow-through after a visit closes quietly; its result is on the Retention pages.
      if (row.kind === "follow_through") return;
      await notifyMembers(ctx, { ...base, event: "retention_outcome", ref: row._id, facts: { outcome: row.outcome.code, at }, except: event.actor.kind === "member" ? [event.actor.memberId] : [] });
      return;
    }
    case "highlevel.reconnect_required":
    case "highlevel.uninstalled": {
      const row = await ctx.db.get(event.subject.id as Id<"highlevelConnections">);
      if (!row || row.companyId !== event.companyId) return;
      // One notice a day per kind of problem, however many syncs find it.
      await notifyMembers(ctx, { ...base, event: "highlevel_attention", ref: row._id, key: `${event.type}:${Math.floor(at / DAY)}`, facts: { kind: event.type === "highlevel.uninstalled" ? "uninstalled" : "reconnect" } });
      return;
    }
    case "care_request.opened":
    case "care_request.waiting_owner":
    case "care_request.needs_attention": {
      const row = await ctx.db.get(event.subject.id as Id<"careRequests">);
      if (!row || row.companyId !== event.companyId) return;
      const company = await ctx.db.get(event.companyId);
      const chosen = company?.clientCare?.escalationMemberIds;
      const routing = chosen && chosen.length ? { only: chosen } : {};
      if (event.type === "care_request.opened") {
        if (row.urgency === "urgent") await notifyMembers(ctx, { ...base, event: "care_urgent", ref: row._id, ...routing });
        // Through HighLevel, a change to the schedule, a cancellation or a complaint is told at once (the Owner's choice
        // in HighLevel setup); everything else waits for the weekly summary.
        else if (HIGHLEVEL_AT_ONCE.has(row.category) && (await cameThroughHighLevel(ctx, row))) await notifyMembers(ctx, { ...base, event: "highlevel_request", ref: row._id, facts: { category: row.category }, ...routing });
        return;
      }
      if (row.status !== "waiting_owner" && event.type === "care_request.waiting_owner") return;
      // A step waiting for approval already sent its own notice with the decision in it.
      const steps = await ctx.db
        .query("careSteps")
        .withIndex("by_request", (q) => q.eq("requestId", row._id))
        .take(100);
      if (event.type === "care_request.waiting_owner" && steps.some((s) => s.status === "awaiting_approval")) return;
      const except = event.actor.kind === "member" ? [event.actor.memberId] : [];
      await notifyMembers(ctx, { ...base, event: "care_attention", ref: row._id, key: `attention:${event.id}`, facts: { kind: event.type === "care_request.needs_attention" ? "message_failed" : "decision" }, except, ...routing });
      return;
    }
    case "dispatch.reported":
    case "sales.reported":
    case "retention.reported":
    case "recruiter.reported":
    case "customer-care.reported":
    case "marketing.reported": {
      if (event.actor.kind !== "agent") return;
      const data = event.data ?? {};
      // A step that didn't go through moves its case to Needs attention, which sends its own notice.
      if (data.ok === false) return;
      const action = typeof data.action === "string" ? data.action : null;
      const stage = typeof data.stage === "string" ? data.stage : "completed";
      const facts: NoticeFacts = { agent: event.actor.agent, action, kind: typeof data.kind === "string" ? data.kind : null, stage, at };
      for (const key of ["jobId", "cleanerId", "opportunityId", "caseId", "applicationId"] as const) if (typeof data[key] === "string") facts[key] = data[key] as string;
      // One notice per piece of work and stage: a retry that reports the same thing again sends nothing new.
      const ref = typeof data.ref === "string" ? data.ref : event.subject.id;
      await notifyMembers(ctx, { ...base, event: "agent_acted", ref, key: `${event.actor.agent}:${action ?? "-"}:${stage}`, facts });
      return;
    }
    case "agent_runtime.acted_reported": {
      if (event.actor.kind !== "agent") return;
      const data = event.data ?? {};
      const action = typeof data.action === "string" ? data.action : null;
      if (!action) return;
      const facts: NoticeFacts = { agent: event.actor.agent, action, kind: null, stage: "completed", at };
      // The record the run worked on ("applications:<id>"), so the email names it and links to it.
      const [table, id] = typeof data.entityKey === "string" ? data.entityKey.split(":") : [];
      const key = ({ jobs: "jobId", cleaners: "cleanerId", salesOpportunities: "opportunityId", retentionCases: "caseId", applications: "applicationId" } as const)[table as "jobs"];
      if (key && id) facts[key] = id;
      // One notice per run and action: the same action again in the same run sends nothing new.
      await notifyMembers(ctx, { ...base, event: "agent_acted", ref: event.subject.id, key: `${event.actor.agent}:${action}:runtime`, facts });
      return;
    }
    case "prospector.needs_person": {
      const taskId = typeof event.data?.taskId === "string" ? event.data.taskId : null;
      if (!taskId) return;
      // One notice per task: the same reply read twice asks nobody twice.
      await notifyMembers(ctx, { ...base, event: "prospector_attention", ref: taskId, key: taskId });
      const org = await ctx.db.get(event.subject.id as Id<"prospectorOrganizations">);
      if (org && org.companyId === event.companyId) {
        await noticeInApp(ctx, { companyId: event.companyId, kind: "needs_information", agent: "prospector", headline: `A reply from ${org.name} needs you`, summary: "Prospector writes nothing more there until someone decides: hand it to Sales, write to the person they named, or close it.", target: prospectorTarget(org), key: `prospector-task:${taskId}` });
      }
      return;
    }
    case "prospector.handed_off": {
      // Whoever handed it over already knows.
      await notifyMembers(ctx, { ...base, event: "prospector_handoff", ref: event.subject.id, key: event.subject.id, except: event.actor.kind === "member" ? [event.actor.memberId] : [] });
      const org = await ctx.db.get(event.subject.id as Id<"prospectorOrganizations">);
      if (org && org.companyId === event.companyId) {
        await noticeInApp(ctx, { companyId: event.companyId, kind: "task_completed", agent: "prospector", headline: `${org.name} was handed to Sales`, summary: "They wrote back to Prospector. Sales has the thread, the research and what is known, and takes it from here.", target: prospectorTarget(org), key: `prospector-handoff:${org._id}` });
      }
      return;
    }
    case "payment.failed": {
      await notifyMembers(ctx, { ...base, event: "customer_payment_failed", ref: event.subject.id });
      return;
    }
  }
}

function planWords(account: Doc<"billingAccounts"> | null): string {
  const plan = account?.plan;
  return plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : "Selestial";
}

/**
 * Who is told about an approval: the people who can decide it (Agent Controls: a chosen person and backup, or Owners
 * only), or everyone when the action has no routing. The first notice and its reminder use the same list (platform
 * review P4-028: the reminder went to Managers who could not decide an Owner-only approval).
 */
export async function approvalAudience(ctx: MutationCtx, company: Doc<"companies">, approval: Doc<"approvals">): Promise<Id<"members">[] | undefined> {
  const row = await ctx.db
    .query("permissions")
    .withIndex("by_company_action", (q) => q.eq("companyId", company._id).eq("action", approval.action))
    .unique();
  if (!row?.approver && !OWNER_DECIDES.has(approval.action)) return undefined;
  const approvers = await approversFor(ctx, company, { action: approval.action, level: row?.level ?? "propose", approver: row?.approver, backupMemberId: row?.backupMemberId });
  return approvers.people.map((p) => p.memberId);
}
